import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, ipcMain, type WebContents } from 'electron'
import {
  MCP_INSTRUCTIONS,
  MCP_LOG_WORK_INSTRUCTIONS,
  MCP_SKILL_INSTRUCTIONS,
  MCP_SKILL_TOOLS,
  McpHttpServer,
  createMcpToolRunner,
  execOnce,
  generateMcpToken,
  hashMcpToken,
  isMcpWorkTool,
  mcpLogWorkTool,
  mcpToolList,
  verifyMcpToken,
  type McpBackend,
  type McpSkillStore
} from '@infra/core'
import {
  IPC,
  MCP_HOST_ACCESS,
  hostTagViews,
  mcpUrl,
  normalizeMcpHosts,
  normalizeMcpPort,
  type McpActivityDto,
  type McpHostAccess,
  type McpSettingsDto,
  type McpStateDto,
  type McpStatusDto
} from '@infra/shared'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { getEventStore } from './events'
import { infraMapEnabled, infraMapForMcp } from './infraMap'
import { latestInventory } from './inventory'
import { getLatestSample } from './monitor'
import { askRenderer } from './prompts'
import type { SetupMcpExtension } from './setup'
import { notifySkillsChanged, recordSkillProposals } from './skillNotify'
import { getVault } from './vault'
import { dailyWorkNotesLang, recordDailyActivity, recordDailyWork, setDailyMcpActivitySource } from './dailyReport'
import { revealWindow } from '../mainWindow'

/**
 * MCP server của app (F50) — phần main: giữ cấu hình, mở/đóng cổng, và nối bộ tool thuần ở
 * `@infra/core` với vault / monitoring / kiểm kê / SSH thật.
 *
 * Hai điều cố ý:
 *  · KHÔNG gọi `touchActivity()` ở bất cứ đâu trong đường của AI: một agent gọi đều đặn sẽ giữ
 *    vault không bao giờ tự khoá. Vault khoá thì tool trả lỗi, thế thôi.
 *  · Cấu hình nằm NGOÀI vault (`mcp-settings.json`) vì nó phải đọc được khi vault còn khoá, và
 *    nó không chứa bí mật: token chỉ lưu dạng băm, host chỉ là id.
 */

interface StoredSettings {
  enabled: boolean
  port: number
  tokenHash: string | null
  hosts: Record<string, McpHostAccess>
  skills: boolean
}

const MAX_ACTIVITY = 300
const ACTIVITY_SAVE_DELAY_MS = 1500

function settingsPath(): string {
  return join(app.getPath('userData'), 'mcp-settings.json')
}

function activityPath(): string {
  return join(app.getPath('userData'), 'mcp-activity.json')
}

function readSettings(): StoredSettings {
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Record<string, unknown>
    const tokenHash = typeof raw.tokenHash === 'string' && /^[0-9a-f]{64}$/.test(raw.tokenHash) ? raw.tokenHash : null
    return {
      // Không có token hợp lệ thì coi như tắt — không bao giờ mở cổng mà không có khoá
      enabled: raw.enabled === true && tokenHash !== null,
      port: normalizeMcpPort(raw.port),
      tokenHash,
      hosts: normalizeMcpHosts(raw.hosts),
      skills: raw.skills === true
    }
  } catch {
    return { enabled: false, port: normalizeMcpPort(undefined), tokenHash: null, hosts: {}, skills: false }
  }
}

function writeJson(path: string, value: unknown): void {
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 })
  } catch (error) {
    console.error('[mcp] cannot write', path, error instanceof Error ? error.message : error)
  }
}

function readActivity(): McpActivityDto[] {
  try {
    const raw: unknown = JSON.parse(readFileSync(activityPath(), 'utf8'))
    if (!Array.isArray(raw)) return []
    return raw
      .filter((entry): entry is McpActivityDto => typeof entry === 'object' && entry !== null && typeof (entry as McpActivityDto).ts === 'number' && typeof (entry as McpActivityDto).tool === 'string')
      .slice(-MAX_ACTIVITY)
  } catch {
    return []
  }
}

let getMainWindow: () => BrowserWindow | null = () => null

/**
 * Token cho phiên Codex NHÚNG trong app (panel 🤖 Codex) — sinh mỗi lần app chạy, CHỈ nằm trong
 * bộ nhớ, không bao giờ ghi xuống đĩa hay hiện ra. Nhờ nó phiên nhúng nối được vào server của app
 * mà user không phải dán token (token user tạo chỉ còn bản băm nên app cũng không có để đưa).
 * Đi tới Codex qua biến môi trường của tiến trình con, không qua đối số.
 *
 * Không mở thêm cửa nào: chỉ dùng được khi user đã BẬT MCP server, và cùng chịu mức chia sẻ theo
 * host, bộ lọc chỉ-đọc, hộp duyệt như mọi client khác.
 */
const appToken = generateMcpToken()
const appTokenHash = hashMcpToken(appToken)

let appAccess: () => { url: string; token: string } | null = () => null

/** Địa chỉ + token cho phiên Codex nhúng, hoặc `null` khi MCP server đang không chạy. */
export function getAppMcpAccess(): { url: string; token: string } | null {
  return appAccess()
}

let baseBackend: McpBackend | null = null

/**
 * Backend của MCP (vault, monitoring, kiểm kê, SSH thật, hộp duyệt, nhật ký Hoạt động AI) với một
 * phạm vi host KHÁC — cho Trợ lý AI trong app (`ipc/aiChat.ts`). Không phụ thuộc MCP server có
 * đang bật hay không: chỉ dùng chung đường nối, không dùng chung cổng hay danh sách chia sẻ.
 */
export function mcpBackendWithAccess(access: () => Record<string, McpHostAccess>): McpBackend {
  if (!baseBackend) throw new Error('MCP backend is not ready')
  return { ...baseBackend, access }
}

/**
 * Cửa sổ CHÍNH — nơi duy nhất vẽ hộp hỏi (`PromptsHost` nằm trong `App`).
 *
 * KHÔNG lấy "cửa sổ đầu tiên" của `getAllWindows()`: monitor tách rời, bảng tunnel và nhân vật
 * ngoài desktop cũng là BrowserWindow nhưng nạp route riêng, không có `PromptsHost`. Câu hỏi
 * duyệt gửi nhầm vào đó thì không ai thấy, chỉ hết 2 phút rồi bị coi là từ chối.
 */
function mainSender(): WebContents | null {
  const win = getMainWindow()
  return win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

/** Công cụ MCP Installer chỉ ghi vào nhật ký Hoạt động AI khi có việc thật, không ghi các lần hỏi vòng. */
const SETUP_LOGGED_TOOLS = new Set(['setup_submit_plan', 'setup_run', 'setup_stop', 'setup_finish'])

export function registerMcpIpc(mainWindow: () => BrowserWindow | null, setup?: SetupMcpExtension): () => void {
  getMainWindow = mainWindow
  let settings = readSettings()
  let status: McpStatusDto = { running: false, url: mcpUrl(settings.port) }
  const activity = readActivity()
  setDailyMcpActivitySource(() => activity)
  let activityTimer: NodeJS.Timeout | null = null

  const saveActivitySoon = (): void => {
    if (activityTimer) return
    activityTimer = setTimeout(() => {
      activityTimer = null
      writeJson(activityPath(), activity)
    }, ACTIVITY_SAVE_DELAY_MS)
  }

  const backend: McpBackend = {
    vaultUnlocked: () => getVault().state() === 'unlocked',
    hosts: () => {
      const vault = getVault()
      const groupList = vault.listGroups()
      const groups = new Map(groupList.map((group) => [group.id, group.name]))
      return vault.listHosts().map((host) => ({
        id: host.id,
        label: host.label,
        group: host.groupId ? (groups.get(host.groupId) ?? null) : null,
        protocol: host.protocol,
        hostname: host.hostname,
        tags: hostTagViews(host, groupList).map((tag) => tag.id)
      }))
    },
    access: () => settings.hosts,
    latestSample: getLatestSample,
    events: (query) => getEventStore().list(query),
    inventory: latestInventory,
    // Sơ đồ đang ẩn ở bản phát hành → không có backend → runner coi hai công cụ sơ đồ như công cụ lạ
    ...(infraMapEnabled() ? { infraMap: infraMapForMcp } : {}),
    approve: async (question) => {
      const sender = mainSender()
      if (!sender) return false
      // askRenderer tự hiện lại cửa sổ nếu app đang ở khay, và hết 120s thì trả null (= từ chối).
      // Người dùng lúc này đang ở cửa sổ của AI client, không nhìn app: thu nhỏ thì bung ra, và
      // nháy nút taskbar để họ biết có câu hỏi đang chờ. Không cướp focus — Enter đang gõ dở ở
      // chỗ khác không được rơi vào hộp hỏi.
      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) revealWindow(win, { focus: false })
        win.flashFrame(true)
      }
      try {
        return (await askRenderer<boolean>(sender, IPC.PROMPT_MCP_APPROVAL, question)) === true
      } finally {
        if (win && !win.isDestroyed()) win.flashFrame(false)
      }
    },
    exec: async (hostId, command, opts) => {
      const sender = mainSender()
      if (!sender) return { ok: false, stdout: '', stderr: '', code: null, error: 'the Infra Companion window is not available' }
      const prepared = await prepareConnection(sender, hostId)
      const res = await execOnce(prepared.chain, command, makeHostKeyVerifier(sender), {
        loginSteps: prepared.loginSteps,
        timeoutMs: opts.timeoutMs,
        maxOutputBytes: opts.maxOutputBytes
      })
      return { ok: res.status === 'done', stdout: res.stdout, stderr: res.stderr, code: res.code, error: res.error, truncated: res.truncated }
    },
    log: (entry) => {
      activity.push(entry)
      // Chỉ lời gọi đã chạy thật; lệnh bị chặn / bị từ chối / còn chờ duyệt không phải việc đã làm
      if (isMcpWorkTool(entry.tool) && (entry.outcome === 'ok' || entry.outcome === 'error')) {
        recordDailyActivity('mcp', {
          hostIds: [entry.hostId],
          hostLabels: entry.hostLabel ? [entry.hostLabel] : [],
          detail: entry.client,
          samples: entry.command ? [entry.command] : [],
          failed: entry.outcome === 'error' ? 1 : 0
        })
      }
      if (activity.length > MAX_ACTIVITY) activity.splice(0, activity.length - MAX_ACTIVITY)
      saveActivitySoon()
      broadcast(IPC.MCP_ACTIVITY_EVENT, entry)
    },
    now: () => Date.now()
  }
  baseBackend = backend

  // Chỉ MCP server có `log_work`: trợ lý trong app dùng chung `baseBackend` nhưng câu hỏi của nó đã
  // vào báo cáo sẵn. Người dùng tắt giữa chừng thì `recordDailyWork` từ chối.
  // Kỹ năng cũng vậy: trợ lý trong app có đường riêng (`ipc/aiChat.ts`), công tắc này không đụng tới nó.
  const skillStore = (): McpSkillStore | null => {
    if (!settings.skills) return null
    const store = getVault().agentSkills
    return {
      listDetails: () => store.listDetails(),
      findByName: (name) => store.findByName(name),
      recordUse: (id, now) => store.recordUse(id, now),
      proposals: () => store.proposals(),
      addProposal: (input) => {
        const added = store.addProposal(input)
        notifySkillsChanged()
        recordSkillProposals(1)
        return added
      }
    }
  }
  const runTool = createMcpToolRunner({ ...backend, logWork: recordDailyWork, skills: skillStore })
  const baseTools = setup ? [...mcpToolList({ infraMap: infraMapEnabled() }), ...setup.tools] : mcpToolList({ infraMap: infraMapEnabled() })
  const baseInstructions = setup ? `${MCP_INSTRUCTIONS}\n\n${setup.instructions}` : MCP_INSTRUCTIONS
  const server = new McpHttpServer({
    serverInfo: { name: 'infra-companion', title: 'Infra Companion', version: app.getVersion() },
    // Tính lại mỗi lần client hỏi: bật / tắt đầu việc hay đổi ngôn ngữ báo cáo không phải mở lại cổng
    get instructions() {
      return [baseInstructions, dailyWorkNotesLang() ? MCP_LOG_WORK_INSTRUCTIONS : null, settings.skills ? MCP_SKILL_INSTRUCTIONS : null]
        .filter(Boolean)
        .join('\n\n')
    },
    get tools() {
      const lang = dailyWorkNotesLang()
      return [...baseTools, ...(lang ? [mcpLogWorkTool(lang)] : []), ...(settings.skills ? MCP_SKILL_TOOLS : [])]
    },
    callTool: async (name, args, ctx) => {
      if (!setup?.handles(name)) return runTool(name, args, ctx)
      if (!backend.vaultUnlocked()) return { text: 'Infra Companion is locked. Ask the user to unlock it.', isError: true }
      const { result, log } = await setup.call(name, args, ctx.client)
      if (SETUP_LOGGED_TOOLS.has(name)) backend.log({ ts: Date.now(), client: ctx.client, tool: name, outcome: 'ok', ...log })
      return result
    },
    // Đọc `settings` mỗi lần: tạo token mới là token cũ chết ngay, không cần khởi động lại cổng.
    // Token của phiên Codex nhúng là khoá thứ hai, sống theo lần chạy app.
    verifyToken: (token) => verifyMcpToken(token, settings.tokenHash) || verifyMcpToken(token, appTokenHash)
  })

  appAccess = () => (status.running ? { url: status.url, token: appToken } : null)

  const settingsDto = (): McpSettingsDto => ({
    enabled: settings.enabled,
    port: settings.port,
    hasToken: settings.tokenHash !== null,
    hosts: { ...settings.hosts },
    skills: settings.skills
  })
  const state = (): McpStateDto => ({ settings: settingsDto(), status })

  // Nối đuôi các lần áp cấu hình: bật/tắt/đổi cổng liên tiếp không được chạy chồng lên nhau
  let applying: Promise<void> = Promise.resolve()
  const apply = (): Promise<McpStateDto> => {
    applying = applying.then(async () => {
      const url = mcpUrl(settings.port)
      await server.stop()
      if (!settings.enabled) {
        status = { running: false, url }
      } else if (settings.tokenHash === null) {
        status = { running: false, url, errorCode: 'no-token' }
      } else {
        try {
          await server.start(settings.port)
          // `listen` báo xong chưa đủ để tin: kiểm cổng thật sự đang mở đúng số mình xin
          status = server.port === settings.port ? { running: true, url } : { running: false, url, errorCode: 'failed', error: 'server did not bind the requested port' }
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          status =
            code === 'EADDRINUSE'
              ? { running: false, url, errorCode: 'port-in-use' }
              : { running: false, url, errorCode: 'failed', error: error instanceof Error ? error.message : String(error) }
          console.error('[mcp] server did not start:', code ?? error)
        }
      }
      broadcast(IPC.MCP_STATE_EVENT, state())
    })
    return applying.then(state)
  }

  const save = (next: StoredSettings): void => {
    settings = next
    const { enabled, port, tokenHash, hosts, skills } = settings
    writeJson(settingsPath(), { enabled, port, tokenHash, hosts, skills })
  }

  /** Đổi cấu hình MCP là mở cửa vào hạ tầng → chỉ làm được khi vault đang mở (tức người dùng đang ngồi đó). */
  const requireUnlocked = (): void => {
    if (getVault().state() !== 'unlocked') throw new Error('Vault đang khoá — mở khoá trước khi đổi cấu hình MCP')
  }

  ipcMain.handle(IPC.MCP_GET, (): McpStateDto => state())

  ipcMain.handle(IPC.MCP_SET_ENABLED, (_e, enabled: unknown): Promise<McpStateDto> => {
    // Tắt thì lúc nào cũng được (kể cả vault khoá) — đóng cửa không cần xin phép
    if (enabled === true) requireUnlocked()
    save({ ...settings, enabled: enabled === true })
    return apply()
  })

  ipcMain.handle(IPC.MCP_SET_PORT, (_e, port: unknown): Promise<McpStateDto> => {
    requireUnlocked()
    const next = typeof port === 'number' ? Math.trunc(port) : Number.NaN
    if (!Number.isInteger(next) || next < 1024 || next > 65535) throw new Error('Cổng phải nằm trong khoảng 1024–65535')
    save({ ...settings, port: next })
    return apply()
  })

  ipcMain.handle(IPC.MCP_SET_HOST_ACCESS, (_e, changes: unknown): McpStateDto => {
    requireUnlocked()
    const hosts = { ...settings.hosts }
    if (changes && typeof changes === 'object' && !Array.isArray(changes)) {
      for (const [hostId, access] of Object.entries(changes as Record<string, unknown>)) {
        if (!hostId || typeof access !== 'string' || !(MCP_HOST_ACCESS as readonly string[]).includes(access)) continue
        if (access === 'hidden') delete hosts[hostId]
        else hosts[hostId] = access as McpHostAccess
      }
    }
    save({ ...settings, hosts })
    const next = state()
    broadcast(IPC.MCP_STATE_EVENT, next)
    return next
  })

  ipcMain.handle(IPC.MCP_SET_SKILLS, (_e, enabled: unknown): McpStateDto => {
    // Như công tắc chính: mở thì vault phải đang mở, đóng thì lúc nào cũng được
    if (enabled === true) requireUnlocked()
    save({ ...settings, skills: enabled === true })
    const next = state()
    broadcast(IPC.MCP_STATE_EVENT, next)
    return next
  })

  ipcMain.handle(IPC.MCP_GENERATE_TOKEN, async (): Promise<{ token: string; state: McpStateDto }> => {
    requireUnlocked()
    const token = generateMcpToken()
    save({ ...settings, tokenHash: hashMcpToken(token) })
    // Đang bật mà trước đó thiếu token → giờ mở được cổng
    return { token, state: await apply() }
  })

  ipcMain.handle(IPC.MCP_ACTIVITY, (): McpActivityDto[] => [...activity].reverse())

  ipcMain.handle(IPC.MCP_CLEAR_ACTIVITY, (): void => {
    activity.length = 0
    writeJson(activityPath(), activity)
  })

  void apply()

  return () => {
    if (activityTimer) {
      clearTimeout(activityTimer)
      activityTimer = null
      writeJson(activityPath(), activity)
    }
    void server.stop()
  }
}
