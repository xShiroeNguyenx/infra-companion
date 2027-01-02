import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import {
  AiService,
  PluginBroker,
  PluginCallError,
  createSealKeyPair,
  openSealedPassword,
  sealLabel,
  type SealKeyPair,
  applyConsent,
  appMayLoadPluginFile,
  brokerPluginsFrom,
  buildConsentRequest,
  buildPluginsV2Overview,
  classifySshError,
  consentStatus,
  discoverPluginsV2,
  execStream,
  grantPluginHost,
  isCompatibleWithApp,
  parsePluginsState,
  pluginFilePath,
  scrubHostnames,
  serializePluginsState,
  setPluginConsent,
  setPluginEnabled,
  setPluginFavorite,
  syncDiscovered,
  type BrokerHost,
  type DiscoverV2Result,
  type DiscoveredPluginV2,
  type PluginBrokerAdapters,
  type PluginsV2State,
  type StreamHandle
} from '@infra/core'
import {
  IPC,
  hostTagViews,
  parseThemeRef,
  pluginThemeProblem,
  redactOutput,
  themeRef,
  type McpApprovalQuestion,
  type MarketplaceV2Dto,
  type PluginV2ActionError,
  type PluginV2ActionResult,
  type PluginV2CodeResult,
  type PluginV2ContactOpenResult,
  type PluginV2ContactPreview,
  type PluginV2GithubResult,
  type PluginV2GithubStart,
  type PluginV2InstallResult,
  type PluginV2ConsentRequestDto,
  PLUGIN_DB_PICK_TIMEOUT_MS,
  type PluginV2FrameCheck,
  type PluginV2NotifyDto,
  type PluginV2OpenChatDto,
  type PluginV2ResultMessage,
  type PluginV2ThemeApplyResult,
  type PluginsV2OverviewDto
} from '@infra/shared'
import { PluginDistribution } from '../plugins/distribution'
import { guardPluginFrames, isFromMainFrame, pluginSchemeHandled, servePluginScheme, verifyPluginFrame } from '../plugins/v2Scheme'
import { onTrayThemeReset, setTrayPluginThemeActive, uiLanguage } from '../tray'
import { aiRuntimeConfig } from './aiRuntime'
import { CodexTextError } from './codex'
import { NeedsDesktopError, makeHostKeyVerifier, makeKnownHostVerifier, prepareConnection } from './connection'
import { registerPluginChecks, type PluginChecksHandle } from './pluginChecks'
import { clearPluginDb, pluginDbAdapter, registerPluginDbIpc } from './pluginDb'
import { askRenderer } from './prompts'
import type { TerminalBridge } from './terminal'
import { getVault, onVaultLocked, onVaultUnlocked, touchActivity } from './vault'
import { recordDailyActivity } from './dailyReport'
import { getPluginProposalHooks } from './localApi'

/**
 * Plugin v2 ở main (docs/PLUGIN-V2.md): quét thư mục plugins, giữ `state-v2.json`, phục vụ scheme
 * `infra-plugin`, và nối `PluginBroker` (core, có test) vào vault / SSH / AI / hộp thoại.
 *
 * Mọi quyết định (quyền, đồng ý, lệnh nào chạy luôn, lệnh nào phải hỏi) nằm trong core. Ở đây chỉ
 * có dây nối và những kiểm tra phải làm ở main: lời gọi đến từ đúng trang app, vault mở hay khoá,
 * lỗi SSH chỉ chuyển MÃ cho plugin (câu lỗi thô có thể chứa địa chỉ host).
 *
 * Lời gọi của plugin KHÔNG gọi `touchActivity()`: plugin chạy nền gọi liên tục sẽ giữ vault mở mãi,
 * vô hiệu hoá auto-lock. Chỉ thao tác của người dùng trên Plugin Center mới tính là hoạt động.
 */

const PLUGIN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const isPluginId = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && PLUGIN_ID_RE.test(v)
const isSourceId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z]{12}$/.test(v)
const isLicenseId = (v: unknown): v is string => typeof v === 'string' && /^[0-9A-Z]{8,26}$/.test(v)

/** Mã lỗi kết nối cho plugin — không bao giờ là câu lỗi thô. */
function execErrorCode(error: unknown): string {
  if (error instanceof NeedsDesktopError) return 'needs-user'
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string') {
    return (error as { code: string }).code
  }
  const message = error instanceof Error ? error.message : String(error)
  if (/Vault đang khoá/.test(message)) return 'vault-locked'
  if (/not found|không tìm thấy/i.test(message)) return 'host-not-found'
  return classifySshError(error instanceof Error ? error : new Error(message))
}

/** Tên file gợi ý từ plugin → chỉ giữ ký tự an toàn, không đường dẫn. */
function safeFileName(name: string, ext: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 100) || 'plugin-export'
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`
}

const SAVE_FILTERS: Record<string, { name: string; extensions: string[] }> = {
  md: { name: 'Markdown', extensions: ['md'] },
  html: { name: 'HTML', extensions: ['html'] },
  txt: { name: 'Text', extensions: ['txt'] },
  json: { name: 'JSON', extensions: ['json'] },
  csv: { name: 'CSV', extensions: ['csv'] }
}

export interface PluginsV2Handle {
  /** Gắn rào + nghe cửa sổ chính (gọi sau mỗi lần tạo cửa sổ). */
  attachWindow(win: BrowserWindow): void
  dispose(): void
}

export function registerPluginsV2Ipc(getWin: () => BrowserWindow | null, terminal: TerminalBridge): PluginsV2Handle {
  const pluginsDir = join(app.getPath('userData'), 'plugins')
  const statePath = join(pluginsDir, 'state-v2.json')
  try {
    mkdirSync(pluginsDir, { recursive: true })
  } catch {
    /* không tạo được — quét sẽ ra rỗng, không chặn app */
  }

  const ai = new AiService()
  let scan: DiscoverV2Result = { valid: [], invalid: [] }
  let state: PluginsV2State = (() => {
    try {
      return parsePluginsState(readFileSync(statePath, 'utf8'))
    } catch {
      return parsePluginsState(null)
    }
  })()
  /**
   * Iframe đã qua kiểm "tiến trình riêng": id plugin (tab + trang nền) hoặc id lượt kiểm tra định kỳ. Chưa
   * qua thì main không nhận lời gọi nào của nó.
   */
  const verified = new Set<string>()

  // Nguồn plugin, Marketplace, mã kích hoạt, khoá nội dung của plugin hạn chế (plugins/distribution.ts)
  const dist = new PluginDistribution({
    pluginsDir,
    workDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    getVault,
    scanned: () => scan.valid,
    onChanged: () => {
      rescan()
      notifyChanged()
    }
  })

  const send = (channel: string, payload: unknown): void => {
    const win = getWin()
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }

  /** Ghi qua file tạm rồi rename: mất điện giữa lúc ghi không để lại file nửa vời. */
  const saveState = (next: PluginsV2State): void => {
    if (next === state) return
    state = next
    try {
      const tmp = `${statePath}.tmp`
      writeFileSync(tmp, serializePluginsState(state))
      renameSync(tmp, statePath)
    } catch (e) {
      console.error('[plugins-v2] cannot write state', e instanceof Error ? e.message : e)
    }
  }

  const find = (id: string): DiscoveredPluginV2 | undefined => scan.valid.find((d) => d.id === id)
  const overview = (): PluginsV2OverviewDto => dist.decorate(buildPluginsV2Overview(scan, state, app.getVersion(), Date.now()))

  // ---------------------------------------------------------------- theme plugin cho trang app
  // (docs/PLUGIN-V2.md, mục "Theme"). Renderer chọn theme; main quyết định file nào trang app được
  // nạp, nên theme hết dùng được (tắt plugin, khoá vault, bản cập nhật đổi CSS) là file thôi phục vụ
  // ngay, không chờ renderer.

  /** Theme đang tô trang app. Chỉ giữ khi dùng được; renderer đặt lại khi nó dùng được trở lại. */
  let activeTheme: { pluginId: string; themeId: string } | null = null
  /** Plugin có theme dùng được lúc này (cùng điều kiện `pluginThemeProblem` mà renderer hiện ra). */
  let themePlugins = new Set<string>()
  const setActiveTheme = (next: { pluginId: string; themeId: string } | null): void => {
    activeTheme = next
    setTrayPluginThemeActive(next !== null)
  }
  const refreshThemes = (): void => {
    const plugins = overview().plugins
    themePlugins = new Set(plugins.filter((p) => p.themes.some((t) => pluginThemeProblem(plugins, themeRef(p.id, t.id)) === null)).map((p) => p.id))
    if (activeTheme && pluginThemeProblem(plugins, themeRef(activeTheme.pluginId, activeTheme.themeId)) !== null) setActiveTheme(null)
  }

  /** Trang app (không phải frame plugin) được nạp file này của gói plugin không. */
  const appMayLoad = (pluginId: string, path: string, resourceType: string): boolean => {
    const d = find(pluginId)
    if (!d) return false
    const activeThemeId = activeTheme?.pluginId === pluginId ? activeTheme.themeId : null
    return appMayLoadPluginFile({
      resourceType,
      path,
      manifest: d.manifest,
      themesUsable: themePlugins.has(pluginId),
      activeThemeId,
      activeThemeFiles: activeThemeId ? (d.themeFiles[activeThemeId] ?? []).map((f) => f.path) : []
    })
  }

  let rescanTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * File theme phải trùng đúng nội dung đã ghim (digest người dùng đã duyệt). Sửa trên đĩa sau lần
   * quét → không phục vụ, và quét lại sớm để Plugin Center hiện "cần duyệt lại" thay vì chỉ thấy theme
   * nạp lỗi.
   */
  const verifyBody = (pluginId: string, path: string, body: Buffer): boolean => {
    const d = find(pluginId)
    if (!d) return false
    let pinned: string | undefined
    for (const files of Object.values(d.themeFiles)) {
      pinned = files.find((f) => f.path === path)?.sha256
      if (pinned !== undefined) break
    }
    if (pinned === undefined) return true
    if (createHash('sha256').update(body).digest('hex') === pinned) return true
    console.warn(`[plugins-v2] ${pluginId}: theme file ${path} changed since the last scan, not served`)
    if (!rescanTimer) {
      rescanTimer = setTimeout(() => {
        rescanTimer = null
        rescan()
        notifyChanged()
      }, 200)
    }
    return false
  }

  // Plugin hạn chế chưa có quyền chạy (chưa mở khoá, mã hết hạn / bị thu hồi…) không vào broker: không nhận lời gọi nào
  const syncBroker = (): void => {
    broker.setPlugins(brokerPluginsFrom({ valid: scan.valid.filter((d) => dist.isRunnable(d)), invalid: scan.invalid }, state))
    refreshThemes()
    checks?.onPluginsChanged()
  }
  const notifyChanged = (): void => send(IPC.PLUGINS_V2_CHANGED, overview())

  const rescan = (): void => {
    scan = discoverPluginsV2(pluginsDir)
    saveState(syncDiscovered(state, scan.valid.map((d) => ({ id: d.id, name: d.manifest.name, version: d.manifest.version })), Date.now()))
    syncBroker()
  }

  /** File thường trong thư mục plugin, chặn symlink trỏ ra ngoài thư mục plugin. */
  const readPlainFile = (d: DiscoveredPluginV2, rel: string): Buffer => {
    const full = pluginFilePath(d.dir, rel)
    if (!full) throw new Error('path')
    const base = realpathSync(d.dir)
    const real = realpathSync(full)
    if (!real.startsWith(base + sep)) throw new Error('path')
    return readFileSync(real)
  }

  /** Đọc file trong gói (script, để duyệt / chạy). Gói mã hoá: giải bằng khoá trong vault. */
  const readPackageFile = (d: DiscoveredPluginV2, rel: string): string => {
    if (!d.encrypted) return readPlainFile(d, rel).toString('utf8')
    const data = dist.readEncryptedFile(d, rel)
    if (!data) throw new PluginCallError('vault-locked', 'Plugin này chưa được mở khoá trên máy này')
    return data.toString('utf8')
  }

  const requireUnlocked = (): void => {
    if (getVault().state() !== 'unlocked') throw new PluginCallError('vault-locked', 'Infra Companion đang khoá')
  }

  const listHosts = (): BrokerHost[] => {
    requireUnlocked()
    const vault = getVault()
    const groups = vault.listGroups()
    return vault.listHosts().map((h) => ({ id: h.id, label: h.label, tags: hostTagViews(h, groups).map((t) => t.label) }))
  }

  const mainSender = (): WebContents | null => {
    const win = getWin()
    return win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null
  }

  let sealPair: Promise<SealKeyPair> | null = null
  const sealKeyPair = (): Promise<SealKeyPair> =>
    (sealPair ??= createSealKeyPair().catch((error: unknown) => {
      sealPair = null
      throw error
    }))

  const dbAdapter = pluginDbAdapter(mainSender)
  /** Kiểm tra định kỳ; null = chưa dựng xong (nó cần `broker`). */
  let checks: PluginChecksHandle | null = null

  const adapters: PluginBrokerAdapters = {
    appVersion: app.getVersion(),
    onJobStart: ({ pluginName, hostId, command }) => recordDailyActivity('plugin', { hostIds: [hostId], detail: pluginName, command }),
    // Hàng chờ đề xuất host nằm ở localApi.ts — chưa đăng ký thì báo `unavailable`, không giả vờ thành công
    // Khoá công khai cho SDK mã hoá mật khẩu ngay trong iframe: sinh lúc cần, chỉ trong bộ nhớ lần chạy này
    sealKey: async (pluginId) => {
      const pair = await sealKeyPair()
      return { keyId: pair.keyId, publicKey: pair.publicKey, label: sealLabel(pluginId, pair.keyId) }
    },
    proposeHosts: async ({ pluginId, pluginName, rows, note, sealed }) => {
      const hooks = getPluginProposalHooks()
      if (!hooks) throw new PluginCallError('unavailable', 'Hàng chờ đề xuất host chưa sẵn sàng')
      let passwords: Array<string | null> = rows.map(() => null)
      if (sealed.some((s) => s !== null)) {
        if (!sealPair) throw new PluginCallError('invalid-params', 'Mật khẩu không được mã hoá bằng khoá của lần chạy này — gửi lại đề xuất')
        const pair = await sealPair
        // Lời lỗi chỉ nêu dòng nào, không bao giờ chép bản mã hay giá trị (broker ghi lời lỗi vào log)
        passwords = sealed.map((s, index) => {
          if (s === null) return null
          const opened = openSealedPassword(pair, pluginId, s)
          if (!opened.ok) {
            throw new PluginCallError('invalid-params', opened.reason === 'stale-key' ? `hosts[${index}]: khoá mã hoá đã đổi (app vừa khởi động lại) — gửi lại đề xuất` : `hosts[${index}]: không giải được mật khẩu kèm theo`)
          }
          return opened.password
        })
      }
      return hooks.proposeHosts({ pluginId, pluginName, rows, note, passwords })
    },
    proposeHostRemoval: (req) => {
      const hooks = getPluginProposalHooks()
      if (!hooks) throw new PluginCallError('unavailable', 'Hàng chờ đề xuất host chưa sẵn sàng')
      return hooks.proposeHostRemoval(req)
    },
    hostProposal: (pluginId, id) => getPluginProposalHooks()?.hostProposal(pluginId, id) ?? null,
    ownedHosts: (pluginId) => {
      const hooks = getPluginProposalHooks()
      if (!hooks) throw new PluginCallError('unavailable', 'Hàng chờ đề xuất host chưa sẵn sàng')
      return hooks.ownedHosts(pluginId)
    },
    db: dbAdapter,
    schedules: {
      list: (pluginId) => checks?.schedulesOf(pluginId) ?? [],
      setup: async (req) => {
        const sender = mainSender()
        return sender !== null && (await askRenderer<boolean>(sender, IPC.PLUGIN_CHECKS_SETUP, { ...req }, PLUGIN_DB_PICK_TIMEOUT_MS)) === true
      }
    },
    locale: () => uiLanguage(),
    listHosts,
    pickHost: async (req) => {
      const sender = mainSender()
      if (!sender) return null
      const answer = await askRenderer<string | null>(sender, IPC.PLUGINS_V2_PICK_HOST, {
        pluginId: req.pluginId,
        pluginName: req.pluginName,
        title: req.title,
        suggestedHostId: req.suggestedHostId
      })
      return typeof answer === 'string' ? answer : null
    },
    execStream: (hostId, command, cb, { unattended }) => {
      let handle: StreamHandle | null = null
      let stopped = false
      let closed = false
      const close = (info: { exitCode: number | null; errorCode?: string }): void => {
        if (closed) return
        closed = true
        cb.onClose(info)
      }
      // Lượt không người: không đưa cửa sổ nào cho phần kết nối thì nó không có cách nào bật hộp hỏi
      const sender = unattended ? null : mainSender()
      if (!sender && !unattended) {
        queueMicrotask(() => close({ exitCode: null, errorCode: 'other' }))
        return { stop: () => undefined }
      }
      prepareConnection(sender, hostId)
        .then((prepared) => {
          if (stopped) {
            close({ exitCode: null })
            return
          }
          handle = execStream(prepared.chain, command, sender ? makeHostKeyVerifier(sender) : makeKnownHostVerifier(() => undefined), {
            loginSteps: prepared.loginSteps,
            closeStdin: true,
            onLines: (lines, source) => {
              if (!closed) cb.onLines(lines, source)
            },
            onClose: (info) => close({ exitCode: info.code, ...(info.error ? { errorCode: info.errorCode ?? execErrorCode(new Error(info.error)) } : {}) })
          })
        })
        .catch((error: unknown) => close({ exitCode: null, errorCode: execErrorCode(error) }))
      return {
        stop: () => {
          stopped = true
          handle?.stop()
        }
      }
    },
    askApproval: async (req) => {
      const sender = mainSender()
      if (!sender) return false
      // Dùng chung hộp duyệt lệnh với MCP: cùng câu chữ, cùng hết giờ 120 giây = từ chối
      const question: Omit<McpApprovalQuestion, 'requestId'> = {
        client: `${req.pluginName} (plugin)`,
        hostId: req.hostId,
        hostLabel: req.hostLabel,
        command: req.command,
        reason: req.reason
      }
      return (await askRenderer<boolean>(sender, IPC.PROMPT_MCP_APPROVAL, question)) === true
    },
    readPluginFile: (pluginId, path) => {
      const d = find(pluginId)
      if (!d) throw new Error('not-found')
      return readPackageFile(d, path)
    },
    aiAsk: async (req) => {
      requireUnlocked()
      const vault = getVault()
      const cfg = aiRuntimeConfig()
      if (!cfg) throw new PluginCallError('failed', 'Chưa cấu hình AI (Cài đặt → AI)')
      // Che bí mật + địa chỉ host đã lưu trước khi gửi ra nhà cung cấp AI, như khung chat AI
      const hostnames = vault.listHosts().map((h) => h.hostname)
      const clean = (text: string): string => scrubHostnames(redactOutput(text).text, hostnames)
      const res = await ai.askPlugin(cfg, { system: clean(req.system), input: clean(req.input), maxTokens: req.maxTokens }).catch((error: unknown) => {
        // Broker giấu câu lỗi lạ. Câu của CodexTextError do app viết và nói việc phải làm, nên cho plugin thấy
        throw error instanceof CodexTextError ? new PluginCallError('failed', error.message) : error
      })
      // Rỗng không phải exception → nói rõ thay vì để plugin nhận chuỗi rỗng mà không biết vì sao
      if (!res.text.trim()) throw new PluginCallError('failed', `AI trả về câu rỗng${res.finish ? ` (${res.finish})` : ''}`)
      return { text: res.text, truncated: res.truncated }
    },
    aiOpenChat: (req) => {
      const payload: PluginV2OpenChatDto = { ...req }
      send(IPC.PLUGINS_V2_OPEN_CHAT, payload)
    },
    storageGet: (pluginId, key) => {
      requireUnlocked()
      return getVault().pluginDataGet(pluginId, key)
    },
    storageSet: (pluginId, key, value) => {
      requireUnlocked()
      try {
        getVault().pluginDataSet(pluginId, key, value)
      } catch (e) {
        if (e instanceof Error && e.name === 'PluginStorageQuotaError') throw new PluginCallError('failed', e.message)
        throw e
      }
    },
    storageDelete: (pluginId, key) => {
      requireUnlocked()
      getVault().pluginDataDelete(pluginId, key)
    },
    storageKeys: (pluginId, prefix) => {
      requireUnlocked()
      return getVault().pluginDataKeys(pluginId, prefix)
    },
    saveFile: async (req) => {
      const win = getWin()
      const options = { defaultPath: safeFileName(req.suggestedName, req.format), filters: [SAVE_FILTERS[req.format]!] }
      const picked = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (picked.canceled || !picked.filePath) return { ok: false, reason: 'canceled' }
      try {
        await writeFile(picked.filePath, req.content, 'utf8')
        return { ok: true, path: picked.filePath }
      } catch {
        return { ok: false, reason: 'io' }
      }
    },
    notify: (req) => {
      const payload: PluginV2NotifyDto = { ...req }
      send(IPC.PLUGINS_V2_NOTIFY, payload)
    },
    copy: (text) => clipboard.writeText(text),
    terminalInsert: (text) => {
      const sessionId = terminal.getActiveSessionId()
      if (!sessionId) return false
      terminal.write(sessionId, text)
      return true
    },
    persistConsent: (pluginId, consent) => {
      let next = state
      for (const hostId of consent.hosts) next = grantPluginHost(next, pluginId, hostId)
      saveState(next)
      notifyChanged()
    },
    emit: (pluginId, event, checkRunId) => send(IPC.PLUGINS_V2_EVENT, { pluginId, checkRunId, event }),
    log: (pluginId, line) => console.warn(`[plugin:${pluginId}] ${line}`)
  }

  const broker = new PluginBroker(adapters)
  rescan()
  checks = registerPluginChecks({
    find,
    isUnlocked: (d) => dist.isRunnable(d),
    pluginState: (id) => state.plugins[id],
    pickDb: dbAdapter.pick,
    fromApp: (event) => fromApp(event),
    mainSender,
    stopRun: (runId) => {
      verified.delete(runId)
      broker.stopCheckRun(runId)
    }
  })

  // Phục vụ file cho plugin đã quét thấy và hợp lệ (cả lúc tắt: Plugin Center cần icon). Gói mã
  // hoá: giải bằng khoá trong vault; chưa mở khoá thì chỉ có icon (cài kèm ở dạng thường).
  servePluginScheme(
    pluginsDir,
    (id) => find(id) !== undefined,
    (id, rel) => {
      const d = find(id)
      if (!d || !d.encrypted) return undefined
      const data = dist.readEncryptedFile(d, rel)
      if (data) return data
      if (!dist.isPublicIcon(d, rel)) return null
      try {
        return readPlainFile(d, rel)
      } catch {
        return null
      }
    },
    verifyBody
  )
  if (!pluginSchemeHandled()) console.error('[plugins-v2] infra-plugin scheme is not handled: plugin pages will not load')

  // Vault khoá → khoá nội dung trong bộ nhớ bỏ đi, plugin hạn chế rời broker
  const offVaultLocked = onVaultLocked(() => {
    dist.onVaultLocked()
    syncBroker()
    notifyChanged()
  })
  // Vault mở → plugin hạn chế có khoá trong vault được nạp lại
  const offVaultUnlocked = onVaultUnlocked(() => {
    syncBroker()
    notifyChanged()
  })
  dist.startBackground()

  const offTerminal = terminal.onSession({
    data: (sessionId, data) => {
      if (broker.hasTerminalSubscribers()) broker.onTerminalData(sessionId, data)
    }
  })

  const result = (error: PluginV2ActionError | null): PluginV2ActionResult =>
    error ? { ok: false, error, overview: overview() } : { ok: true, overview: overview() }

  const fromApp = (event: Pick<IpcMainInvokeEvent, 'senderFrame'>): boolean => isFromMainFrame(getWin(), event.senderFrame)

  registerPluginDbIpc(
    fromApp,
    (id): id is string => isPluginId(id) && find(id) !== undefined,
    (pluginId, connectionId) => checks?.onDbConnectionRemoved(pluginId, connectionId)
  )

  ipcMain.handle(IPC.PLUGINS_V2_OVERVIEW, (): PluginsV2OverviewDto => overview())

  ipcMain.handle(IPC.PLUGINS_V2_RESCAN, (): PluginsV2OverviewDto => {
    touchActivity()
    rescan()
    return overview()
  })

  ipcMain.handle(IPC.PLUGINS_V2_SET_ENABLED, (_e, id: unknown, enabled: unknown): PluginV2ActionResult => {
    touchActivity()
    if (!isPluginId(id) || typeof enabled !== 'boolean') return result('not-found')
    rescan()
    const d = find(id)
    if (!d) return result('not-found')
    if (enabled) {
      if (!isCompatibleWithApp(d.manifest, app.getVersion())) return result('incompatible')
      if (!dist.isRunnable(d)) return result('locked')
      if (consentStatus(d.manifest, d.scriptDigests, state.plugins[id]?.consent ?? null, d.themeDigests).state !== 'ok') return result('needs-consent')
    }
    saveState(setPluginEnabled(state, id, enabled, d.manifest.name, Date.now()))
    syncBroker()
    return result(null)
  })

  ipcMain.handle(IPC.PLUGINS_V2_SET_FAVORITE, (_e, id: unknown, favorite: unknown): PluginV2ActionResult => {
    if (!isPluginId(id) || typeof favorite !== 'boolean') return result('not-found')
    if (!find(id)) return result('not-found')
    saveState(setPluginFavorite(state, id, favorite))
    return result(null)
  })

  ipcMain.handle(IPC.PLUGINS_V2_CONSENT_REQUEST, (_e, id: unknown): PluginV2ConsentRequestDto | null => {
    touchActivity()
    if (!isPluginId(id)) return null
    rescan()
    const d = find(id)
    if (!d) return null
    try {
      return buildConsentRequest(d, state.plugins[id]?.consent ?? null, (file) => readPackageFile(d, file))
    } catch (e) {
      console.error(`[plugins-v2] consent request for ${id} failed`, e instanceof Error ? e.message : e)
      return null
    }
  })

  ipcMain.handle(IPC.PLUGINS_V2_GRANT_CONSENT, (_e, id: unknown, token: unknown): PluginV2ActionResult => {
    touchActivity()
    if (!isPluginId(id) || typeof token !== 'string') return result('not-found')
    // Quét lại ngay lúc bấm: digest phải là của gói trên đĩa BÂY GIỜ, không phải lúc mở hộp
    rescan()
    const d = find(id)
    if (!d) return result('not-found')
    if (!isCompatibleWithApp(d.manifest, app.getVersion())) return result('incompatible')
    const applied = applyConsent(d, state.plugins[id]?.consent ?? null, token)
    if (!applied.ok) return result('stale')
    const now = Date.now()
    saveState(setPluginEnabled(setPluginConsent(state, id, applied.consent, d.manifest.name, now), id, true, d.manifest.name, now))
    syncBroker()
    return result(null)
  })

  ipcMain.handle(IPC.PLUGINS_V2_REMOVE, (_e, id: unknown): PluginV2ActionResult => {
    touchActivity()
    if (!isPluginId(id)) return result('not-found')
    const dir = resolve(pluginsDir, id)
    if (!dir.startsWith(resolve(pluginsDir) + sep)) return result('not-found')
    if (!find(id) && !scan.invalid.some((i) => i.id === id)) return result('not-found')
    verified.delete(id)
    checks?.abortPlugin(id)
    broker.stopPlugin(id)
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      return result('io')
    }
    dist.onPluginRemoved(id)
    checks?.onPluginRemoved(id)
    try {
      getVault().pluginDataClear(id)
      clearPluginDb(id)
    } catch {
      // Vault khoá: dữ liệu (đã mã hoá) còn lại trong vault, cài lại plugin cùng id sẽ thấy lại
      console.warn(`[plugins-v2] ${id}: vault locked, plugin data kept`)
    }
    rescan()
    return result(null)
  })

  ipcMain.on(IPC.PLUGINS_V2_OPEN_FOLDER, (_e, id?: unknown) => {
    const target = isPluginId(id) && find(id) ? join(pluginsDir, id) : pluginsDir
    void shell.openPath(target)
  })

  // `checkRunId`: iframe của một lượt kiểm tra định kỳ. Lượt đã xong (hoặc không phải của plugin này) thì
  // không còn ngữ cảnh, và lời gọi bị từ chối chứ không rơi về vai của tab.
  ipcMain.handle(IPC.PLUGINS_V2_CALL, async (event, pluginId: unknown, raw: unknown, focused: unknown, checkRunId: unknown): Promise<PluginV2ResultMessage> => {
    const refused: PluginV2ResultMessage = { v: 2, kind: 'result', id: null, ok: false, error: { code: 'unavailable', message: 'Lời gọi không hợp lệ' } }
    if (!fromApp(event) || !isPluginId(pluginId)) return refused
    if (checkRunId === null) return verified.has(pluginId) ? broker.handleMessage(pluginId, raw, { focused: focused === true }) : refused
    const check = typeof checkRunId === 'string' && verified.has(checkRunId) ? checks?.context(pluginId, checkRunId) : null
    return check ? broker.handleMessage(pluginId, raw, { focused: false, check }) : refused
  })

  ipcMain.handle(IPC.PLUGINS_V2_VERIFY_FRAME, async (event, pluginId: unknown, checkRunId: unknown): Promise<PluginV2FrameCheck> => {
    if (!fromApp(event) || !isPluginId(pluginId)) return { ok: false, reason: 'not-found' }
    const isLiveRun = (run: string | null): boolean => run !== null && checks?.context(pluginId, run) != null
    if (checkRunId !== null) {
      if (typeof checkRunId !== 'string' || !isLiveRun(checkRunId)) return { ok: false, reason: 'not-found' }
      const check = await verifyPluginFrame(getWin(), pluginId, (run) => run === checkRunId)
      // Lượt có thể đã hết giờ trong lúc kiểm
      if (check.ok && isLiveRun(checkRunId)) verified.add(checkRunId)
      else if (!check.ok) {
        console.error(`[plugins-v2] ${pluginId}: check frame failed (${check.reason})`)
        // Cách ly hỏng là hỏng cho cả plugin; trang nạp lỗi hay treo thì chỉ hỏng lượt này
        if (check.reason === 'same-process' || check.reason === 'leak') {
          verified.delete(pluginId)
          broker.stopPlugin(pluginId)
        }
      }
      return check
    }
    const check = await verifyPluginFrame(getWin(), pluginId, (run) => !isLiveRun(run))
    if (check.ok) verified.add(pluginId)
    else {
      verified.delete(pluginId)
      broker.stopPlugin(pluginId)
      console.error(`[plugins-v2] ${pluginId}: frame check failed (${check.reason})`)
    }
    return check
  })

  // ---------------------------------------------------------------- nguồn plugin + Marketplace

  const marketplace = (): Promise<MarketplaceV2Dto> => dist.marketplace()

  ipcMain.handle(IPC.PLUGINS_V2_MARKETPLACE, (): Promise<MarketplaceV2Dto> => marketplace())

  ipcMain.handle(IPC.PLUGINS_V2_REFRESH_SOURCES, async (): Promise<MarketplaceV2Dto> => {
    touchActivity()
    await dist.refresh()
    return marketplace()
  })

  ipcMain.handle(IPC.PLUGINS_V2_ADD_CODE, async (_e, text: unknown): Promise<PluginV2CodeResult> => {
    touchActivity()
    if (typeof text !== 'string' || text.length > 8192) return { ok: false, error: 'format', marketplace: await marketplace() }
    const r = await dist.addCode(text)
    return { ...r, marketplace: await marketplace() } as PluginV2CodeResult
  })

  ipcMain.handle(IPC.PLUGINS_V2_REMOVE_SOURCE, async (_e, sourceId: unknown): Promise<MarketplaceV2Dto> => {
    touchActivity()
    if (isSourceId(sourceId)) dist.removeSource(sourceId)
    return marketplace()
  })

  ipcMain.handle(IPC.PLUGINS_V2_REMOVE_LICENSE, async (_e, lid: unknown): Promise<MarketplaceV2Dto> => {
    touchActivity()
    if (isLicenseId(lid)) dist.removeLicense(lid)
    return marketplace()
  })

  ipcMain.handle(IPC.PLUGINS_V2_INSTALL, async (_e, sourceId: unknown, pluginId: unknown): Promise<PluginV2InstallResult> => {
    touchActivity()
    if (!isSourceId(sourceId) || !isPluginId(pluginId)) return { ok: false, error: 'not-found', detail: null, marketplace: await marketplace() }
    // Bản cũ đang chạy: dừng lệnh của nó trước khi thay thư mục
    verified.delete(pluginId)
    checks?.abortPlugin(pluginId)
    broker.stopPlugin(pluginId)
    const r = await dist.install(sourceId, pluginId)
    rescan()
    notifyChanged()
    return r.ok
      ? { ok: true, pluginId, updated: r.updated, marketplace: await marketplace(), overview: overview() }
      : { ok: false, error: r.error, detail: r.detail, marketplace: await marketplace() }
  })

  ipcMain.handle(IPC.PLUGINS_V2_GITHUB_START, async (_e, sourceId: unknown): Promise<PluginV2GithubStart> => {
    touchActivity()
    if (!isSourceId(sourceId)) return { ok: false, error: 'no-github', detail: null }
    return dist.githubStart(sourceId)
  })

  ipcMain.handle(IPC.PLUGINS_V2_GITHUB_WAIT, async (_e, sourceId: unknown): Promise<PluginV2GithubResult> => {
    if (!isSourceId(sourceId)) return { ok: false, error: 'canceled', detail: null, marketplace: await marketplace() }
    const r = await dist.githubWait(sourceId)
    return { ...r, marketplace: await marketplace() } as PluginV2GithubResult
  })

  ipcMain.on(IPC.PLUGINS_V2_GITHUB_CANCEL, (_e, sourceId: unknown) => {
    if (isSourceId(sourceId)) dist.githubCancel(sourceId)
  })

  ipcMain.handle(IPC.PLUGINS_V2_GITHUB_SIGNOUT, async (_e, sourceId: unknown): Promise<MarketplaceV2Dto> => {
    touchActivity()
    if (isSourceId(sourceId)) dist.githubSignOut(sourceId)
    return marketplace()
  })

  // Chỉ đúng trang nhập mã thiết bị của GitHub — renderer không đưa URL nào vào đây
  ipcMain.on(IPC.PLUGINS_V2_GITHUB_OPEN, () => void shell.openExternal('https://github.com/login/device'))

  // Nút "Mua" / "Xin mã": renderer chỉ gửi id nguồn + id plugin (null = liên hệ chung của nguồn).
  // URL do main dựng từ danh mục đã kiểm chữ ký, chỉ https / mailto (core: resolveContact).
  ipcMain.handle(IPC.PLUGINS_V2_CONTACT_PREVIEW, async (_e, sourceId: unknown, pluginId: unknown): Promise<PluginV2ContactPreview> => {
    if (!isSourceId(sourceId) || (pluginId !== null && !isPluginId(pluginId))) return { ok: false, error: 'not-found' }
    return dist.contactPreview(sourceId, pluginId)
  })

  ipcMain.handle(IPC.PLUGINS_V2_OPEN_CONTACT, async (_e, sourceId: unknown, pluginId: unknown): Promise<PluginV2ContactOpenResult> => {
    touchActivity()
    if (!isSourceId(sourceId) || (pluginId !== null && !isPluginId(pluginId))) return { ok: false, error: 'not-found', detail: null }
    return dist.openContact(sourceId, pluginId)
  })

  ipcMain.on(IPC.PLUGINS_V2_FRAME_GONE, (event, pluginId: unknown) => {
    if (!isFromMainFrame(getWin(), event.senderFrame) || !isPluginId(pluginId)) return
    verified.delete(pluginId)
    // Người dùng đóng tab không làm dừng lượt kiểm tra định kỳ đang chạy của cùng plugin
    broker.stopAttended(pluginId)
  })

  // Renderer chọn theme plugin (hoặc null = theme có sẵn). Main kiểm lại đủ điều kiện, nhớ theme đang
  // dùng (rào ở session chỉ cho nạp file của nó) và trả URL file style kèm digest để đổi CSS là đổi URL.
  ipcMain.handle(IPC.PLUGINS_V2_SET_THEME, (event, raw: unknown): PluginV2ThemeApplyResult => {
    if (!fromApp(event)) return { ok: false, problem: 'missing' }
    if (raw === null) {
      setActiveTheme(null)
      return { ok: true, theme: null }
    }
    const ref = parseThemeRef(raw)
    const d = ref ? find(ref.pluginId) : undefined
    const theme = ref ? d?.manifest.contributes.themes.find((t) => t.id === ref.themeId) : undefined
    const problem = ref ? pluginThemeProblem(overview().plugins, themeRef(ref.pluginId, ref.themeId)) : 'missing'
    if (!ref || !d || !theme || problem !== null) {
      setActiveTheme(null)
      return { ok: false, problem: problem ?? 'missing' }
    }
    themePlugins.add(d.id)
    setActiveTheme({ pluginId: d.id, themeId: theme.id })
    const style = theme.style.split('/').map(encodeURIComponent).join('/')
    return {
      ok: true,
      theme: {
        ref: themeRef(d.id, theme.id),
        pluginId: d.id,
        themeId: theme.id,
        base: theme.base,
        href: `infra-plugin://${d.id}/${style}?v=${(d.themeDigests[theme.id] ?? '').slice(0, 16)}`,
        terminal: theme.terminal ? { ...theme.terminal } : null
      }
    }
  })

  // Khay "Dùng theme mặc định": thôi phục vụ file theme ngay, rồi khay báo renderer gỡ theme
  onTrayThemeReset(() => setActiveTheme(null))

  return {
    attachWindow(win) {
      guardPluginFrames(win, appMayLoad)
      // Trang app nạp lại / sập: mọi iframe plugin đã mất → dừng lệnh của chúng
      win.webContents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) {
          checks?.onPageGone()
          verified.clear()
          broker.disposeAll()
          // Trang mới tự chọn lại theme sau khi nạp danh sách plugin
          setActiveTheme(null)
        }
      })
      win.webContents.on('render-process-gone', () => {
        checks?.onPageGone()
        verified.clear()
        broker.disposeAll()
      })
    },
    dispose() {
      if (rescanTimer) clearTimeout(rescanTimer)
      offTerminal()
      offVaultLocked()
      offVaultUnlocked()
      checks?.dispose()
      dist.dispose()
      broker.disposeAll()
    }
  }
}
