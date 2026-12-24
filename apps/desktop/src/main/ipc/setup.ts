import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { app, BrowserWindow, clipboard, ipcMain, shell, type WebContents } from 'electron'
import {
  SETUP_INSTRUCTIONS,
  SETUP_TOOLS,
  SETUP_TOOL_NAMES,
  SetupManager,
  execOnce,
  execStream,
  loginTargetPassword,
  planExecAsLoginUser,
  wrapAsRoot,
  type ChainEndpoint,
  type HostKeyVerifier,
  type LoginPassword,
  type McpToolDef,
  type SetupBackend,
  type SetupToolOutcome
} from '@infra/core'
import {
  IPC,
  SETUP_APPROVAL_MODES,
  SETUP_DEFAULT_DURATION_MIN,
  SETUP_DEFAULT_JOB_TIMEOUT_MIN,
  SETUP_DURATION_OPTIONS,
  SETUP_JOB_TIMEOUT_OPTIONS,
  SETUP_REQUEST_MAX,
  SETUP_ROOT_PROBE,
  clampSetupMinutes,
  parseRootProbe,
  setupReportFileName,
  setupReportFolderName,
  type LoginStep,
  type SetupApprovalMode,
  type SetupDecision,
  type SetupReportEntryDto,
  type SetupReportLang,
  type SetupRootMode,
  type SetupStartInput,
  type SetupStartResult,
  type SetupStateDto
} from '@infra/shared'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { reauthorize } from './reveal'
import { getVault, onVaultLocked } from './vault'
import { recordDailyActivity } from './dailyReport'
import { revealWindow } from '../mainWindow'

/**
 * MCP Installer — phần main: nối `SetupManager` (thuần, ở core) với SSH thật, cửa sổ, đĩa.
 *
 * Quyền root chỉ tồn tại trong một phiên do người dùng bật (nhập lại master password), sống trong
 * bộ nhớ, hết khi: agent gọi `setup_finish`, người dùng bấm Dừng/Hoàn tất, hết giờ, vault khoá,
 * app thoát. Mật khẩu sudo nằm trong `contexts` đúng chừng ấy và không bao giờ vào lệnh hay DTO.
 */

interface RootContext {
  chain: ChainEndpoint[]
  loginSteps: LoginStep[]
  verifier: HostKeyVerifier
  rootMode: SetupRootMode
  sudoPassword: string | null
}

/** Chạy lệnh ngắn (dò quyền, chụp hiện trạng): trần output để một lệnh lạ không dồn bộ nhớ main. */
const RUN_MAX_OUTPUT_BYTES = 20_000_000
const PROBE_TIMEOUT_MS = 45_000
const MAX_REPORTS = 200
/** Bí mật chép ra clipboard tự xoá sau chừng này (nếu người dùng chưa chép gì khác đè lên). */
const SECRET_CLIPBOARD_MS = 60_000

export interface SetupMcpExtension {
  tools: readonly McpToolDef[]
  instructions: string
  handles(name: string): boolean
  call(name: string, args: Record<string, unknown>, client: string): Promise<SetupToolOutcome>
}

function setupRoot(): string {
  return join(app.getPath('documents'), 'Infra Companion', 'Setup')
}

/** Đường dẫn renderer gửi lên phải là một biên bản `.md` NẰM TRONG thư mục Setup — không mở file nào khác. */
function insideSetupRoot(path: unknown): string | null {
  if (typeof path !== 'string' || !path.toLowerCase().endsWith('.md')) return null
  const root = resolve(setupRoot())
  const target = resolve(path)
  const rel = relative(root, target)
  if (!rel || rel.startsWith('..') || resolve(root, rel) !== target || rel.split(sep).length !== 2) return null
  return existsSync(target) ? target : null
}

function listReports(): SetupReportEntryDto[] {
  const root = setupRoot()
  const out: SetupReportEntryDto[] = []
  let folders: string[] = []
  try {
    folders = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
  for (const folder of folders) {
    let files: string[] = []
    try {
      files = readdirSync(join(root, folder)).filter((name) => name.toLowerCase().endsWith('.md'))
    } catch {
      continue
    }
    for (const name of files) {
      const path = join(root, folder, name)
      try {
        const stat = statSync(path)
        out.push({ path, name, hostLabel: folder, createdAt: stat.mtimeMs, sizeBytes: stat.size })
      } catch {
        /* file vừa bị xoá */
      }
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_REPORTS)
}

function writeReportFile(hostLabel: string, startedAt: number, markdown: string): string {
  const dir = join(setupRoot(), setupReportFolderName(hostLabel))
  mkdirSync(dir, { recursive: true })
  const base = setupReportFileName(startedAt).replace(/\.md$/, '')
  let path = join(dir, `${base}.md`)
  for (let n = 2; existsSync(path); n++) path = join(dir, `${base}-${n}.md`)
  writeFileSync(path, markdown, 'utf8')
  return path
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

export function registerSetupIpc(mainWindow: () => BrowserWindow | null): { mcp: SetupMcpExtension; dispose(): Promise<void> } {
  const contexts = new Map<string, RootContext>()
  let lang: SetupReportLang = 'vi'
  let rendererWatching = false
  const trackedWindows = new WeakSet<BrowserWindow>()

  const sender = (): WebContents | null => {
    const win = mainWindow()
    return win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null
  }

  /** Bọc lệnh để chạy dưới user cuối của login script (đã su), cộng thêm mật khẩu cần nạp sau đó. */
  const asLoginUser = (chainSteps: LoginStep[], command: string, extra: LoginPassword[]): { command: string; passwords: LoginPassword[] } => {
    const plan = chainSteps.length > 0 ? planExecAsLoginUser(chainSteps, command) : null
    return plan ? { command: plan.command, passwords: [...plan.passwords, ...extra] } : { command, passwords: extra }
  }

  const rootPlan = (ctx: RootContext, command: string): { command: string; passwords: LoginPassword[] } => {
    const root = wrapAsRoot(command, ctx.rootMode, ctx.sudoPassword)
    return asLoginUser(ctx.loginSteps, root.command, root.passwords)
  }

  const contextFor = (hostId: string): RootContext => {
    const ctx = contexts.get(hostId)
    if (!ctx) throw new Error('Root access for this host has been withdrawn.')
    return ctx
  }

  const backend: SetupBackend = {
    async prepare(hostId) {
      const wc = sender()
      if (!wc) throw new Error('The Infra Companion window is not available.')
      const prepared = await prepareConnection(wc, hostId)
      const verifier = makeHostKeyVerifier(wc)
      const probe = asLoginUser(prepared.loginSteps, SETUP_ROOT_PROBE, [])
      const res = await execOnce(prepared.chain, probe.command, verifier, { passwords: probe.passwords, timeoutMs: PROBE_TIMEOUT_MS })
      if (res.status !== 'done') throw new Error(`Could not connect to the host: ${res.error ?? 'unknown error'}`)
      const found = parseRootProbe(res.stdout)
      if (found.uid === null) throw new Error('Could not read the user id on the host (the login script may not reach a shell).')

      let rootMode: SetupRootMode
      let sudoPassword: string | null = null
      if (found.uid === 0) rootMode = 'root'
      else if (found.sudoNoPassword) rootMode = 'sudo-nopasswd'
      else {
        rootMode = 'sudo-password'
        const fromScript = prepared.loginSteps.length > 0 ? loginTargetPassword(prepared.loginSteps) : undefined
        sudoPassword = fromScript === undefined ? (prepared.chain.at(-1)?.password ?? null) : fromScript
        if (!sudoPassword) {
          throw new Error('sudo asks for a password, but no password is stored for the login user of this host. Save the password in the host settings, or allow this user to use sudo without a password.')
        }
      }
      const ctx: RootContext = { chain: prepared.chain, loginSteps: prepared.loginSteps, verifier, rootMode, sudoPassword }
      if (rootMode !== 'root') {
        // Thử lên root thật một lần: sudo từ chối mật khẩu / user không có quyền sudo thì nói ngay, đừng để từng lệnh hỏng
        const check = rootPlan(ctx, 'id -u')
        const verify = await execOnce(ctx.chain, check.command, verifier, { passwords: check.passwords, timeoutMs: PROBE_TIMEOUT_MS })
        if (verify.status !== 'done' || verify.stdout.trim().split(/\s+/).pop() !== '0') {
          throw new Error(
            rootMode === 'sudo-password'
              ? 'sudo did not accept the stored password, or this user is not allowed to use sudo.'
              : 'sudo did not give root access to this user.'
          )
        }
      }
      contexts.set(hostId, ctx)
      return { rootMode }
    },

    async run(hostId, command, timeoutMs) {
      const ctx = contextFor(hostId)
      const plan = rootPlan(ctx, command)
      const res = await execOnce(ctx.chain, plan.command, ctx.verifier, { passwords: plan.passwords, timeoutMs, maxOutputBytes: RUN_MAX_OUTPUT_BYTES })
      return { ok: res.status === 'done', stdout: res.stdout, stderr: res.stderr, code: res.code, error: res.error }
    },

    stream(hostId, command, handlers, stdin) {
      const ctx = contextFor(hostId)
      const plan = rootPlan(ctx, command)
      return execStream(ctx.chain, plan.command, ctx.verifier, {
        passwords: plan.passwords,
        closeStdin: true,
        stdinData: stdin,
        onLines: handlers.onLines,
        onClose: handlers.onClose
      })
    },

    release(hostId) {
      contexts.delete(hostId)
    },

    hostnames() {
      return getVault()
        .listHosts()
        .map((host) => host.hostname)
    },

    emitState(session) {
      broadcast(IPC.SETUP_STATE_EVENT, session)
    },

    emitLog(lines) {
      broadcast(IPC.SETUP_LOG_EVENT, lines)
    },

    attention() {
      const win = mainWindow()
      if (!win || win.isDestroyed() || win.isFocused()) return
      if (win.isMinimized()) revealWindow(win, { focus: false })
      win.flashFrame(true)
      win.once('focus', () => {
        if (!win.isDestroyed()) win.flashFrame(false)
      })
    },

    writeReport: async (hostLabel, startedAt, markdown) => writeReportFile(hostLabel, startedAt, markdown),
    lang: () => lang,
    appVersion: () => app.getVersion(),
    now: () => Date.now()
  }

  const manager = new SetupManager(backend)

  /** "Giám sát 100%": màn hình MCP Installer đang mở VÀ cửa sổ đang hiện (không thu nhỏ, không ẩn vào khay). */
  const recomputeWatching = (): void => {
    const win = mainWindow()
    const visible = !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()
    manager.setWatching(rendererWatching && visible)
  }

  const trackWindow = (): void => {
    const win = mainWindow()
    if (!win || win.isDestroyed() || trackedWindows.has(win)) return
    trackedWindows.add(win)
    for (const event of ['minimize', 'restore', 'hide', 'show', 'closed'] as const) {
      win.on(event as 'minimize', recomputeWatching)
    }
  }

  const stopLockListener = onVaultLocked(() => {
    // Vault khoá = người dùng rời máy: thu quyền root ngay, biên bản ghi những gì đã có
    rendererWatching = false
    void manager.shutdown('vault locked', true)
  })

  ipcMain.handle(IPC.SETUP_GET, (): SetupStateDto => manager.getState())

  ipcMain.handle(IPC.SETUP_START, (_e, raw: SetupStartInput): SetupStartResult => {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<SetupStartInput>
    if (manager.activeHostIds().length > 0) return { ok: false, code: 'busy' }
    const hostId = typeof input.hostId === 'string' ? input.hostId : ''
    if (hostId) recordDailyActivity('setup', { hostIds: [hostId], count: 1 })
    const request = typeof input.request === 'string' ? input.request.trim() : ''
    const approvalMode: SetupApprovalMode | null = SETUP_APPROVAL_MODES.includes(input.approvalMode as SetupApprovalMode) ? (input.approvalMode as SetupApprovalMode) : null
    if (!hostId || !request || request.length > SETUP_REQUEST_MAX || !approvalMode) return { ok: false, code: 'invalid' }

    const auth = reauthorize(input.masterPassword)
    if (!auth.ok) return { ok: false, code: auth.code, retryAfterMs: auth.retryAfterMs, remaining: auth.remaining }

    const host = getVault().getHost(hostId)
    if (!host) return { ok: false, code: 'no-host' }
    if (host.protocol !== 'ssh') return { ok: false, code: 'not-ssh' }

    lang = input.lang === 'en' || input.lang === 'ja' ? input.lang : 'vi'
    trackWindow()
    const session = manager.start({
      hostId,
      hostLabel: host.label,
      request,
      approvalMode,
      durationMinutes: clampSetupMinutes(input.durationMinutes, SETUP_DURATION_OPTIONS, SETUP_DEFAULT_DURATION_MIN),
      jobTimeoutMinutes: clampSetupMinutes(input.jobTimeoutMinutes, SETUP_JOB_TIMEOUT_OPTIONS, SETUP_DEFAULT_JOB_TIMEOUT_MIN)
    })
    recomputeWatching()
    return { ok: true, session }
  })

  ipcMain.handle(IPC.SETUP_DECIDE, (_e, raw: SetupDecision) => {
    if (!raw || typeof raw.jobId !== 'string') return { ok: false, error: 'invalid' }
    return manager.decide(raw.jobId, raw.approve === true, typeof raw.command === 'string' ? raw.command : undefined)
  })
  ipcMain.handle(IPC.SETUP_DECIDE_PLAN, (_e, approve: unknown) => manager.decidePlan(approve === true))
  ipcMain.handle(IPC.SETUP_STOP_JOB, (_e, jobId: unknown) => {
    if (typeof jobId === 'string') manager.stopJob(jobId)
  })
  ipcMain.handle(IPC.SETUP_PAUSE, () => manager.pause())
  ipcMain.handle(IPC.SETUP_RESUME, () => manager.resume())
  ipcMain.handle(IPC.SETUP_EXTEND, (_e, minutes: unknown) => {
    if (typeof minutes === 'number') manager.extend(minutes)
  })
  ipcMain.handle(IPC.SETUP_STOP, () => manager.stop())
  ipcMain.handle(IPC.SETUP_FINISH, () => manager.finish())
  ipcMain.handle(IPC.SETUP_CLEAR, () => manager.clear())
  ipcMain.handle(IPC.SETUP_ROTATE_KEY, () => manager.rotateKey())
  ipcMain.handle(IPC.SETUP_SET_SECRET, (_e, name: unknown, value: unknown) => manager.setSecret(name, value === null ? null : typeof value === 'string' ? value : ''))
  ipcMain.handle(IPC.SETUP_COPY_SECRET, (_e, name: unknown): boolean => {
    // Giá trị đi thẳng main → clipboard, không qua renderer; tự xoá sau ít lâu nếu clipboard vẫn còn nó
    const value = manager.secretValue(name)
    if (value === null) return false
    clipboard.writeText(value)
    setTimeout(() => {
      if (clipboard.readText() === value) clipboard.clear()
    }, SECRET_CLIPBOARD_MS)
    return true
  })
  ipcMain.handle(IPC.SETUP_WATCH, (_e, watching: unknown) => {
    rendererWatching = watching === true
    trackWindow()
    recomputeWatching()
  })
  ipcMain.handle(IPC.SETUP_REPORTS, (): SetupReportEntryDto[] => listReports())
  ipcMain.handle(IPC.SETUP_OPEN_REPORT, async (_e, path: unknown) => {
    const target = insideSetupRoot(path)
    if (!target) throw new Error('Report not found')
    const error = await shell.openPath(target)
    if (error) throw new Error(error)
  })
  ipcMain.handle(IPC.SETUP_REVEAL_REPORT, (_e, path: unknown) => {
    const target = insideSetupRoot(path)
    if (!target) throw new Error('Report not found')
    shell.showItemInFolder(target)
  })

  return {
    mcp: {
      tools: SETUP_TOOLS,
      instructions: SETUP_INSTRUCTIONS,
      handles: (name) => SETUP_TOOL_NAMES.has(name),
      call: (name, args, client) => manager.callTool(name, args, client)
    },
    dispose: async () => {
      stopLockListener()
      await manager.shutdown('app quit', false)
    }
  }
}
