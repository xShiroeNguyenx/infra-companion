import { randomUUID } from 'node:crypto'
import type { HostProposalRecord, HostProposalRow, McpApprovalReason, PluginCheckReason, PluginCheckSignal, PluginCheckTargetKind } from '@infra/shared'
import { pluginProposalView } from '../../localApi/proposals'
import { isCompatibleWithApp, type PluginLang, type PluginManifestV2, type PluginScriptV2 } from './manifest'
import { UNATTENDED_METHODS, checkPluginCall, consentStatus, decideHostExec, grantHost, type PluginConsent } from './permissions'
import { PLUGIN_RPC_VERSION, parsePluginMessage, validatePluginParams, type PluginNotifyKind, type PluginParamsMap, type PluginSaveFormat } from './rpc'
import { buildScriptCommand, scriptDigest } from './script'
import { parseSqlScript, type SqlScriptRun, type SqlStatement } from './sqlScript'

/**
 * Bộ môi giới của plugin v2: MỌI lời gọi từ iframe plugin đi qua `handleMessage`. Thứ tự kiểm cố định:
 * message đúng hình → plugin đang bật và hợp phiên bản app → quyền đã khai + bản đồng ý còn hiệu
 * lực → tham số hợp lệ → mới làm việc qua adapter. Thuần Node + adapter inject (giống PluginHost
 * v1) → test được bằng adapter giả; main chỉ nối adapter vào Electron/vault/SSH.
 *
 * Những điều broker giữ mà adapter không phải lo:
 *  - lỗi SSH KHÔNG chuyển nguyên văn cho plugin (thông báo kiểu "ECONNREFUSED <ip>:22" làm lộ địa
 *    chỉ host): adapter đưa mã lỗi đã phân loại, broker chỉ chuyển mã;
 *  - script đọc lại lúc chạy và so digest với bản đồng ý (file trên đĩa đổi sau lúc quét → dừng);
 *  - `ui.copy` / `terminal.insert` chỉ khi người dùng đang thao tác trong plugin (chống thay nội dung
 *    clipboard hay chèn chữ vào dòng lệnh đúng lúc người dùng sắp bấm Enter);
 *  - chống dội hộp thoại: mỗi plugin một hộp duyệt/chọn host/lưu file tại một thời điểm, bị từ chối
 *    3 lần liên tiếp thì tự từ chối tới khi plugin được bật lại;
 *  - lượt kiểm tra định kỳ (`ctx.check`): chạy lúc không có ai, nên chỉ gọi được `UNATTENDED_METHODS`,
 *    chỉ chạm đúng mục tiêu của lượt và đúng script phép kiểm đã khai. Việc của nó tách hẳn khỏi việc
 *    người dùng đang làm trong tab của cùng plugin (hạn mức, huỷ, sự kiện).
 */

export type PluginErrorCode =
  | 'invalid-message'
  | 'unavailable'
  | 'disabled'
  | 'incompatible'
  | 'unknown-method'
  | 'not-declared'
  | 'needs-consent'
  | 'invalid-params'
  | 'host-not-granted'
  | 'host-not-found'
  | 'blocked'
  | 'denied'
  | 'busy'
  | 'not-found'
  | 'needs-focus'
  | 'vault-locked'
  | 'no-terminal'
  | 'rate-limited'
  /** Method không được gọi trong lượt kiểm tra định kỳ (không có người dùng trước máy). */
  | 'unattended'
  | 'failed'

/** Lỗi có chủ đích — message của nó được chuyển cho plugin. Lỗi khác chỉ thành "failed" chung chung. */
export class PluginCallError extends Error {
  constructor(
    readonly code: PluginErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'PluginCallError'
  }
}

export type PluginResultMessage =
  | { v: 2; kind: 'result'; id: string | null; ok: true; value: unknown }
  | { v: 2; kind: 'result'; id: string | null; ok: false; error: { code: PluginErrorCode; message: string } }

export interface PluginEventMessage {
  v: 2
  kind: 'event'
  name: string
  data: unknown
}

/** Thông tin một plugin broker cần — main dựng từ kết quả quét + state-v2.json. */
export interface BrokerPluginInfo {
  id: string
  name: string
  manifest: PluginManifestV2
  scriptDigests: Record<string, string>
  /** id theme → digest file của theme (thiếu = plugin không có theme). */
  themeDigests?: Record<string, string>
  enabled: boolean
  consent: PluginConsent | null
}

export interface BrokerHost {
  id: string
  label: string
  tags: string[]
}

/** Kết nối DB người dùng khai cho plugin: không địa chỉ, không tài khoản. */
export interface BrokerDbConnection {
  id: string
  label: string
}

export interface BrokerExecHandle {
  stop(): void
}

export interface BrokerExecCallbacks {
  onLines(lines: string[], stream: 'stdout' | 'stderr'): void
  /** `errorCode`: mã đã phân loại (auth, timeout, refused, host-key…) — KHÔNG phải câu lỗi thô. */
  onClose(info: { exitCode: number | null; errorCode?: string }): void
}

/** Do renderer cấp (tin cậy): iframe của plugin có đang giữ focus không. */
export interface CallContext {
  focused: boolean
  /** Có = lời gọi đến từ iframe của một lượt kiểm tra định kỳ. Main tra từ `runId`, không tin nội dung message. */
  check?: CheckRunContext | null
}

/** Một lượt kiểm tra định kỳ đang chạy (`CheckRunner` giữ). */
export interface CheckRunContext {
  runId: string
  checkId: string
  target: { kind: PluginCheckTargetKind; id: string; label: string }
  scripts: readonly string[]
  /** Một script trong lượt vừa xong: null = chạy được, còn lại = mã lỗi kết nối. */
  onScriptDone(errorCode: string | null): void
  report(signals: PluginCheckSignal[]): void
  fail(message: string): void
}

export interface PluginBrokerAdapters {
  appVersion: string
  locale(): PluginLang
  listHosts(): BrokerHost[]
  pickHost(req: { pluginId: string; pluginName: string; title: string | null; suggestedHostId: string | null }): Promise<string | null>
  /** `unattended`: không có ai trước máy, thiếu mật khẩu hay host key lạ thì dừng, không bật hộp hỏi. */
  execStream(hostId: string, command: string, cb: BrokerExecCallbacks, opts: { unattended: boolean }): BrokerExecHandle
  askApproval(req: { pluginId: string; pluginName: string; hostId: string; hostLabel: string; command: string; reason: McpApprovalReason }): Promise<boolean>
  /** Đọc file trong gói plugin (đường dẫn đã chuẩn hoá bởi manifest). */
  readPluginFile(pluginId: string, path: string): string
  aiAsk(req: { pluginId: string; system: string; input: string; maxTokens: number | null }): Promise<{ text: string; truncated: boolean }>
  aiOpenChat(req: { pluginId: string; pluginName: string; title: string; brief: string; question: string | null; hostIds: string[] }): void | Promise<void>
  storageGet(pluginId: string, key: string): unknown
  storageSet(pluginId: string, key: string, value: unknown): void
  storageDelete(pluginId: string, key: string): void
  storageKeys(pluginId: string, prefix: string | null): string[]
  saveFile(req: { pluginName: string; suggestedName: string; format: PluginSaveFormat; content: string }): Promise<{ ok: true; path: string } | { ok: false; reason: 'canceled' | 'io' }>
  notify(req: { pluginId: string; pluginName: string; message: string; kind: PluginNotifyKind }): void
  copy(text: string): void
  /** Chèn vào phiên terminal đang active; false nếu không có phiên nào. */
  terminalInsert(text: string): boolean
  persistConsent(pluginId: string, consent: PluginConsent): void
  /** `checkRunId`: chỉ gửi cho iframe của lượt kiểm đó; null = các iframe người dùng đang mở. */
  emit(pluginId: string, event: PluginEventMessage, checkRunId: string | null): void
  log?(pluginId: string, line: string): void
  /**
   * Một lượt chạy lệnh của plugin vừa bắt đầu (cho nhật ký Báo cáo hằng ngày). Không được ném. Lượt kiểm
   * tra định kỳ không gọi hàm này: báo cáo chỉ gồm việc người dùng làm.
   */
  onJobStart?(req: { pluginId: string; pluginName: string; hostId: string; command: string }): void
  /**
   * Quyền `hosts.propose`: đưa đề xuất vào CÙNG hàng chờ với API cho công cụ ngoài — người dùng duyệt
   * trong tab API mới có hiệu lực. Host mới KHÔNG tự cấp cho plugin (muốn chạy lệnh vẫn phải pick).
   * Thiếu adapter → `unavailable`.
   */
  proposeHosts?(req: { pluginId: string; pluginName: string; rows: HostProposalRow[]; note: string | null; sealed: Array<string | null> }): BrokerProposalResult | Promise<BrokerProposalResult>
  /** Khoá công khai (RSA-OAEP) để SDK mã hoá mật khẩu gửi kèm ngay trong iframe; nhãn gắn với plugin. */
  sealKey?(pluginId: string): Promise<{ keyId: string; publicKey: string; label: string }>
  /** Chỉ host do CHÍNH plugin này thêm (qua đề xuất đã duyệt); một id không thuộc → từ chối cả lượt. */
  proposeHostRemoval?(req: { pluginId: string; pluginName: string; hostIds: string[]; note: string | null }): BrokerProposalResult
  /** Chỉ đề xuất do chính plugin này gửi. */
  hostProposal?(pluginId: string, id: string): HostProposalRecord | null
  /** Host do plugin này thêm mà người dùng chưa gỡ. */
  ownedHosts?(pluginId: string): BrokerOwnedHostsResult
  /**
   * Quyền `db.query`. Kết nối thuộc riêng từng plugin; adapter tự nối bằng mật khẩu trong vault và chỉ trả
   * mã lỗi đã phân loại. Thiếu adapter → `unavailable`.
   */
  db?: {
    list(pluginId: string): BrokerDbConnection[]
    pick(req: { pluginId: string; pluginName: string; title: string | null; suggestedId: string | null }): Promise<string | null>
    run(req: { pluginId: string; pluginName: string; connectionId: string; statements: SqlStatement[]; timeoutMs: number | null; signal: AbortSignal; unattended: boolean }): Promise<SqlScriptRun>
  }
  /** Lịch kiểm tra định kỳ của plugin. Thiếu adapter → `unavailable`. */
  schedules?: {
    list(pluginId: string): BrokerCheckSchedule[]
    /** Hộp của app để người dùng bật / chỉnh lịch cho một mục tiêu; false = đóng mà không lưu. */
    setup(req: { pluginId: string; pluginName: string; target: { kind: PluginCheckTargetKind; id: string; label: string } }): Promise<boolean>
  }
}

/** Một lịch kiểm tra của chính plugin. Không có tên máy và không có câu lỗi. */
export interface BrokerCheckSchedule {
  checkId: string
  target: { kind: PluginCheckTargetKind; id: string }
  everyMinutes: number
  enabled: boolean
  /** false = tới hạn cũng không chạy được (cần duyệt lại, máy không còn…). */
  ready: boolean
  running: boolean
  lastAttemptAt: number | null
  /** Lần gần nhất có kết quả thật. */
  lastOkAt: number | null
  nextDueAt: number | null
  /** Lượt hỏng gần nhất, nếu sau nó chưa có lượt nào kiểm được. */
  lastFailure: { at: number; reason: PluginCheckReason } | null
}

export type BrokerProposalResult =
  | { ok: true; record: HostProposalRecord }
  | { ok: false; code: 'too-many-pending' | 'vault-locked' | 'not-owned' }

export type BrokerOwnedHostsResult = { ok: true; hosts: Array<{ id: string; label: string }> } | { ok: false; code: 'vault-locked' }

export const EXEC_DEFAULT_TIMEOUT_MS = 120_000
export const EXEC_MAX_OUTPUT_BYTES = 8 * 1024 * 1024
export const EXEC_MAX_JOBS_PER_PLUGIN = 4
export const DB_MAX_RUNS_PER_PLUGIN = 2
export const MAX_CONSECUTIVE_DENIALS = 3
const NOTIFY_WINDOW_MS = 10_000
const NOTIFY_MAX_PER_WINDOW = 5

interface Job {
  pluginId: string
  /** Lượt kiểm định kỳ đã mở việc này; null = người dùng, trong tab / trang nền. */
  checkRunId: string | null
  handle: BrokerExecHandle | null
  bytes: number
  timedOut: boolean
  truncated: boolean
  cancelled: boolean
  timer: ReturnType<typeof setTimeout> | null
  done: boolean
}

interface Guard {
  approvalPending: boolean
  pickPending: boolean
  savePending: boolean
  denials: number
  notifies: number[]
}

export class PluginBroker {
  private plugins = new Map<string, BrokerPluginInfo>()
  private readonly jobs = new Map<string, Job>()
  /** `<plugin>/<lượt kiểm>/<runId>` → lượt chạy SQL đang mở. */
  private readonly dbRuns = new Map<string, { pluginId: string; checkRunId: string | null; abort: AbortController }>()
  private readonly guards = new Map<string, Guard>()
  private readonly terminalSubscribers = new Set<string>()

  constructor(private readonly adapters: PluginBrokerAdapters) {}

  /**
   * Thay danh sách plugin (sau mỗi lần quét / bật / tắt / đồng ý). Plugin biến mất, bị tắt, hay có
   * bản đồng ý lỗi thời thì dừng hết việc đang chạy của nó; plugin được bật lại thì đếm từ chối về 0.
   */
  setPlugins(list: readonly BrokerPluginInfo[]): void {
    const next = new Map(list.map((p) => [p.id, p]))
    for (const [id, prev] of this.plugins) {
      const now = next.get(id)
      if (!now || !this.runnable(now)) this.stopPlugin(id)
      else if (!prev.enabled && now.enabled) this.guards.delete(id)
    }
    this.plugins = next
  }

  /** Output terminal → plugin đã đăng ký và còn đủ điều kiện (xét lại mỗi lần, không tin trạng thái cũ). */
  onTerminalData(sessionId: string, data: string): void {
    for (const id of this.terminalSubscribers) {
      const p = this.plugins.get(id)
      if (!p || !this.runnable(p) || !this.permitted(p, 'terminal.subscribe')) {
        this.terminalSubscribers.delete(id)
        continue
      }
      this.adapters.emit(id, { v: 2, kind: 'event', name: 'terminal.data', data: { sessionId, data } }, null)
    }
  }

  hasTerminalSubscribers(): boolean {
    return this.terminalSubscribers.size > 0
  }

  /** Dừng mọi việc của một plugin (tắt, gỡ, iframe bị huỷ). */
  stopPlugin(pluginId: string): void {
    this.stopWork((w) => w.pluginId === pluginId)
    this.terminalSubscribers.delete(pluginId)
    this.guards.delete(pluginId)
  }

  /** Người dùng đóng hết tab / trang nền của plugin: dừng việc của các iframe đó, không đụng lượt kiểm định kỳ. */
  stopAttended(pluginId: string): void {
    this.stopWork((w) => w.pluginId === pluginId && w.checkRunId === null)
    this.terminalSubscribers.delete(pluginId)
    this.guards.delete(pluginId)
  }

  /** Lượt kiểm định kỳ đã xong hoặc hết giờ: lệnh nó còn chạy trên server phải dừng theo. */
  stopCheckRun(runId: string): void {
    this.stopWork((w) => w.checkRunId === runId)
  }

  private stopWork(mine: (w: { pluginId: string; checkRunId: string | null }) => boolean): void {
    for (const job of this.jobs.values()) if (mine(job)) this.cancelJob(job)
    for (const run of this.dbRuns.values()) if (mine(run)) run.abort.abort()
  }

  disposeAll(): void {
    for (const id of [...this.plugins.keys()]) this.stopPlugin(id)
  }

  async handleMessage(pluginId: string, raw: unknown, ctx: CallContext): Promise<PluginResultMessage> {
    const parsed = parsePluginMessage(raw)
    if (!parsed.ok) return this.fail(parsed.id, 'invalid-message', parsed.error)
    const { id, method } = parsed.call
    try {
      const plugin = this.plugins.get(pluginId)
      if (!plugin) throw new PluginCallError('unavailable', 'Plugin không còn được cài')
      this.requireRunnable(plugin)
      if (ctx.check && !UNATTENDED_METHODS.has(method)) {
        throw new PluginCallError('unattended', `"${method}" không dùng được trong lượt kiểm tra định kỳ (không có người dùng trước máy)`)
      }
      const status = consentStatus(plugin.manifest, plugin.scriptDigests, plugin.consent, plugin.themeDigests ?? {})
      const check = checkPluginCall(method, plugin.manifest.permissions, plugin.consent, status)
      if (!check.ok) {
        const msg =
          check.code === 'not-declared'
            ? `Plugin chưa khai quyền cần cho "${method}" trong manifest`
            : check.code === 'needs-consent'
              ? 'Người dùng chưa đồng ý (hoặc phải duyệt lại sau khi plugin cập nhật)'
              : `Method không hỗ trợ: ${method}`
        throw new PluginCallError(check.code, msg)
      }
      const params = validatePluginParams(method, parsed.call.params)
      if (!params.ok) throw new PluginCallError('invalid-params', params.error)
      const value = await this.dispatch(plugin, method, params.value, ctx)
      return { v: PLUGIN_RPC_VERSION, kind: 'result', id, ok: true, value: value ?? null }
    } catch (e) {
      if (e instanceof PluginCallError) return this.fail(id, e.code, e.message)
      // Lỗi lạ: không chuyển câu lỗi thô (có thể chứa đường dẫn, địa chỉ) — chỉ ghi log ở main
      this.adapters.log?.(pluginId, `${method} failed: ${e instanceof Error ? e.message : String(e)}`)
      return this.fail(id, 'failed', `"${method}" thất bại`)
    }
  }

  // ── điều phối ───────────────────────────────────────────────────────────────

  private async dispatch(p: BrokerPluginInfo, method: keyof PluginParamsMap, params: unknown, ctx: CallContext): Promise<unknown> {
    const a = this.adapters
    const check = ctx.check ?? null
    switch (method) {
      case 'app.info':
        return { apiVersion: PLUGIN_RPC_VERSION, appVersion: a.appVersion, locale: a.locale(), pluginId: p.id, pluginVersion: p.manifest.version }
      case 'hosts.list': {
        const granted = new Set(p.consent?.hosts ?? [])
        return a.listHosts().filter((h) => granted.has(h.id)).map((h) => ({ id: h.id, label: h.label, tags: [...h.tags] }))
      }
      case 'hosts.pick':
        return this.pickHost(p, params as PluginParamsMap['hosts.pick'])
      case 'hosts.exec': {
        const q = params as PluginParamsMap['hosts.exec']
        const host = this.grantedHost(p, q.hostId)
        const decision = decideHostExec(q.command, host.id, p.consent)
        if (decision.action === 'deny') {
          if (decision.code === 'host-not-granted') throw new PluginCallError('host-not-granted', 'Người dùng chưa chọn host này cho plugin')
          throw new PluginCallError('blocked', `Lệnh bị chặn: ${decision.reason}`)
        }
        if (decision.action === 'ask') {
          await this.askApproval(p, host, q.command, decision.reason)
          // Trong lúc chờ duyệt, plugin có thể đã bị tắt / gỡ
          const still = this.plugins.get(p.id)
          if (!still) throw new PluginCallError('unavailable', 'Plugin không còn được cài')
          this.requireRunnable(still)
        }
        return this.startJob(p.id, host.id, q.command, q.timeoutMs, null)
      }
      case 'hosts.runScript': {
        const q = params as PluginParamsMap['hosts.runScript']
        const host = check ? this.checkHost(check, q.hostId, q.scriptId) : this.grantedHost(p, q.hostId)
        const { script, source } = this.agreedScript(p, q.scriptId)
        const built = buildScriptCommand({ interpreter: script.interpreter, source, vars: q.vars, positional: q.positional })
        if (!built.ok) throw new PluginCallError('invalid-params', built.error)
        return this.startJob(p.id, host.id, built.command, q.timeoutMs, check)
      }
      case 'db.list':
        return this.dbAdapter().list(p.id).map((c) => ({ id: c.id, label: c.label }))
      case 'db.pick': {
        const q = params as PluginParamsMap['db.pick']
        const db = this.dbAdapter()
        const g = this.guard(p.id)
        if (g.pickPending) throw new PluginCallError('busy', 'Hộp chọn đang mở')
        g.pickPending = true
        let id: string | null
        try {
          id = await db.pick({ pluginId: p.id, pluginName: p.name, title: q.title, suggestedId: q.suggestedId })
        } finally {
          g.pickPending = false
        }
        const picked = id ? db.list(p.id).find((c) => c.id === id) : undefined
        return picked ? { id: picked.id, label: picked.label } : null
      }
      case 'db.runScript':
        return this.runSql(p, params as PluginParamsMap['db.runScript'], check)
      case 'db.cancel': {
        const run = this.dbRuns.get(`${p.id}/${check?.runId ?? ''}/${(params as PluginParamsMap['db.cancel']).runId}`)
        if (!run) throw new PluginCallError('not-found', 'Không có lượt chạy này')
        run.abort.abort()
        return null
      }
      // Ngoài lượt kiểm (tab đang mở) trả null: plugin dùng chung một trang cho cả hai vẫn biết mình ở đâu
      case 'checks.current':
        return check ? { runId: check.runId, checkId: check.checkId, target: { ...check.target } } : null
      case 'checks.report': {
        const q = params as PluginParamsMap['checks.report']
        this.requireRun(check, q.runId).report(q.signals)
        return null
      }
      case 'checks.fail': {
        const q = params as PluginParamsMap['checks.fail']
        this.requireRun(check, q.runId).fail(q.message)
        return null
      }
      case 'checks.schedules':
        return this.scheduleAdapter().list(p.id)
      case 'checks.setup': {
        const schedules = this.scheduleAdapter()
        this.requireFocus(ctx, 'mở hộp đặt lịch')
        const target = this.setupTarget(p, (params as PluginParamsMap['checks.setup']).targetId)
        const g = this.guard(p.id)
        if (g.pickPending) throw new PluginCallError('busy', 'Hộp chọn đang mở')
        g.pickPending = true
        try {
          return await schedules.setup({ pluginId: p.id, pluginName: p.name, target })
        } finally {
          g.pickPending = false
        }
      }
      case 'hosts.cancel': {
        const { jobId } = params as PluginParamsMap['hosts.cancel']
        const job = this.jobs.get(jobId)
        if (!job || job.pluginId !== p.id || job.checkRunId !== (check?.runId ?? null)) throw new PluginCallError('not-found', 'Không có lượt chạy này')
        this.cancelJob(job)
        return null
      }
      case 'hosts.proposeAdd': {
        const q = params as PluginParamsMap['hosts.proposeAdd']
        if (!a.proposeHosts) throw new PluginCallError('unavailable', 'Bản app này chưa nhận đề xuất host từ plugin')
        if (q.sealed.some((s) => s !== null) && !a.sealKey) throw new PluginCallError('unavailable', 'Bản app này chưa nhận mật khẩu kèm theo')
        return pluginProposalView(this.proposalResult(await a.proposeHosts({ pluginId: p.id, pluginName: p.name, rows: q.rows, note: q.note, sealed: q.sealed })))
      }
      case 'hosts.proposeRemove': {
        const q = params as PluginParamsMap['hosts.proposeRemove']
        if (!a.proposeHostRemoval) throw new PluginCallError('unavailable', 'Bản app này chưa nhận đề xuất gỡ host từ plugin')
        return pluginProposalView(this.proposalResult(a.proposeHostRemoval({ pluginId: p.id, pluginName: p.name, hostIds: q.hostIds, note: q.note })))
      }
      case 'hosts.proposal': {
        const { id } = params as PluginParamsMap['hosts.proposal']
        const record = a.hostProposal?.(p.id, id) ?? null
        if (!record) throw new PluginCallError('not-found', 'Không có đề xuất này của plugin')
        return pluginProposalView(record)
      }
      case 'hosts.sealKey': {
        if (!a.sealKey) throw new PluginCallError('unavailable', 'Bản app này chưa nhận mật khẩu kèm theo')
        const key = await a.sealKey(p.id)
        return { keyId: key.keyId, publicKey: key.publicKey, label: key.label }
      }
      case 'hosts.owned': {
        if (!a.ownedHosts) throw new PluginCallError('unavailable', 'Bản app này chưa hỗ trợ hosts.owned')
        const res = a.ownedHosts(p.id)
        if (!res.ok) throw new PluginCallError('vault-locked', 'Vault đang khoá')
        return res.hosts.map((h) => ({ id: h.id, label: h.label }))
      }
      case 'ai.ask': {
        const q = params as PluginParamsMap['ai.ask']
        const res = await a.aiAsk({ pluginId: p.id, system: q.system, input: q.input, maxTokens: q.maxTokens })
        return { text: res.text, truncated: res.truncated }
      }
      case 'ai.openChat': {
        const q = params as PluginParamsMap['ai.openChat']
        // Mở khung chat (và gửi luôn câu hỏi nếu có) là việc user bấm, không phải việc của trang nền:
        // plugin chạy nền không được tự bật panel lên giữa lúc user đang gõ, hay tự gửi câu hỏi tốn tiền.
        this.requireFocus(ctx, 'mở chat AI')
        for (const h of q.hostIds) this.grantedHost(p, h)
        await a.aiOpenChat({ pluginId: p.id, pluginName: p.name, ...q })
        return null
      }
      case 'storage.get':
        return a.storageGet(p.id, (params as PluginParamsMap['storage.get']).key) ?? null
      case 'storage.set': {
        const q = params as PluginParamsMap['storage.set']
        a.storageSet(p.id, q.key, q.value)
        return null
      }
      case 'storage.delete':
        a.storageDelete(p.id, (params as PluginParamsMap['storage.delete']).key)
        return null
      case 'storage.keys':
        return a.storageKeys(p.id, (params as PluginParamsMap['storage.keys']).prefix)
      case 'files.save':
        return this.saveFile(p, params as PluginParamsMap['files.save'])
      case 'ui.notify': {
        const q = params as PluginParamsMap['ui.notify']
        this.rateLimitNotify(p.id)
        a.notify({ pluginId: p.id, pluginName: p.name, message: q.message, kind: q.kind })
        return null
      }
      case 'ui.copy':
        this.requireFocus(ctx, 'chép vào clipboard')
        a.copy((params as PluginParamsMap['ui.copy']).text)
        return null
      case 'terminal.subscribe':
        this.terminalSubscribers.add(p.id)
        return null
      case 'terminal.unsubscribe':
        this.terminalSubscribers.delete(p.id)
        return null
      case 'terminal.insert': {
        this.requireFocus(ctx, 'chèn chữ vào terminal')
        const { text } = params as PluginParamsMap['terminal.insert']
        if (text === '') return null
        if (!a.terminalInsert(text)) throw new PluginCallError('no-terminal', 'Không có phiên terminal nào đang mở')
        return null
      }
    }
  }

  /** Nội dung script đã khai, đọc LẠI và so với bản đồng ý: file trên đĩa có thể đã đổi sau lần quét. */
  private agreedScript(p: BrokerPluginInfo, scriptId: string): { script: PluginScriptV2; source: string } {
    const script = p.manifest.contributes.scripts.find((s) => s.id === scriptId)
    if (!script) throw new PluginCallError('not-found', `Không có script "${scriptId}" trong manifest`)
    let source: string
    try {
      source = this.adapters.readPluginFile(p.id, script.file)
    } catch {
      throw new PluginCallError('not-found', `Không đọc được script "${script.file}"`)
    }
    const agreed = p.consent?.scripts[script.id]
    if (!agreed || scriptDigest(source) !== agreed) {
      throw new PluginCallError('needs-consent', `Script "${script.id}" đã đổi so với lúc người dùng đồng ý`)
    }
    return { script, source }
  }

  // ── DB ──────────────────────────────────────────────────────────────────────

  private dbAdapter(): NonNullable<PluginBrokerAdapters['db']> {
    if (!this.adapters.db) throw new PluginCallError('unavailable', 'Bản app này chưa nối được DB cho plugin')
    return this.adapters.db
  }

  private scheduleAdapter(): NonNullable<PluginBrokerAdapters['schedules']> {
    if (!this.adapters.schedules) throw new PluginCallError('unavailable', 'Bản app này chưa cho plugin xem lịch kiểm tra')
    return this.adapters.schedules
  }

  /** Chỉ mục tiêu plugin đã được dùng ở tab: host đã cấp, hoặc kết nối DB của chính nó. */
  private setupTarget(p: BrokerPluginInfo, id: string): { kind: PluginCheckTargetKind; id: string; label: string } {
    const kinds = new Set(p.manifest.contributes.checks.map((c) => c.target))
    if (kinds.size === 0) throw new PluginCallError('invalid-params', 'Plugin không khai phép kiểm nào (contributes.checks)')
    const db = kinds.has('db') ? this.adapters.db?.list(p.id).find((c) => c.id === id) : undefined
    if (db) return { kind: 'db', id, label: db.label }
    if (!kinds.has('host')) throw new PluginCallError('not-found', 'Không có kết nối này')
    return { kind: 'host', id, label: this.grantedHost(p, id).label }
  }

  private async runSql(p: BrokerPluginInfo, q: PluginParamsMap['db.runScript'], check: CheckRunContext | null): Promise<SqlScriptRun> {
    const db = this.dbAdapter()
    if (check) this.requireCheckTarget(check, 'db', q.connectionId, q.scriptId)
    if (!db.list(p.id).some((c) => c.id === q.connectionId)) throw new PluginCallError('not-found', 'Không có kết nối này')
    const { script, source } = this.agreedScript(p, q.scriptId)
    if (script.interpreter !== 'sql') throw new PluginCallError('invalid-params', `Script "${script.id}" không phải SQL`)
    const parsed = parseSqlScript(source)
    if (!parsed.ok) throw new PluginCallError('invalid-params', `Script "${script.id}": ${parsed.error}`)
    const checkRunId = check?.runId ?? null
    const key = `${p.id}/${checkRunId ?? ''}/${q.runId}`
    const running = [...this.dbRuns.values()].filter((r) => r.pluginId === p.id && r.checkRunId === checkRunId).length
    if (running >= DB_MAX_RUNS_PER_PLUGIN || this.dbRuns.has(key)) throw new PluginCallError('busy', `Tối đa ${DB_MAX_RUNS_PER_PLUGIN} lượt chạy SQL cùng lúc`)
    const abort = new AbortController()
    this.dbRuns.set(key, { pluginId: p.id, checkRunId, abort })
    try {
      const run = await db.run({
        pluginId: p.id,
        pluginName: p.name,
        connectionId: q.connectionId,
        statements: parsed.statements,
        timeoutMs: q.timeoutMs,
        signal: abort.signal,
        unattended: check !== null
      })
      check?.onScriptDone(run.connected ? null : run.code)
      return run
    } finally {
      this.dbRuns.delete(key)
    }
  }

  // ── host ────────────────────────────────────────────────────────────────────

  private proposalResult(res: BrokerProposalResult): HostProposalRecord {
    if (res.ok) return res.record
    if (res.code === 'too-many-pending') throw new PluginCallError('rate-limited', 'Plugin đã có quá nhiều đề xuất đang chờ người dùng duyệt')
    if (res.code === 'vault-locked') throw new PluginCallError('vault-locked', 'Vault đang khoá')
    // Không nói host có tồn tại hay không: plugin không được dò id host của người khác
    throw new PluginCallError('denied', 'Chỉ đề xuất gỡ được host do chính plugin này thêm')
  }

  private grantedHost(p: BrokerPluginInfo, hostId: string): BrokerHost {
    if (!p.consent?.hosts.includes(hostId)) throw new PluginCallError('host-not-granted', 'Người dùng chưa chọn host này cho plugin')
    const host = this.adapters.listHosts().find((h) => h.id === hostId)
    if (!host) throw new PluginCallError('host-not-found', 'Host không còn trong danh sách')
    return host
  }

  private requireRun(check: CheckRunContext | null, runId: string): CheckRunContext {
    if (!check || check.runId !== runId) throw new PluginCallError('not-found', 'Không có lượt kiểm này')
    return check
  }

  /**
   * Lượt kiểm định kỳ chỉ chạm mục tiêu người dùng đã chọn khi bật lịch, bằng script phép kiểm đã khai.
   * Host được cấp cho plugin ở chỗ khác không tính, và bật lịch cũng không cấp host đó cho tab của plugin.
   */
  private requireCheckTarget(check: CheckRunContext, kind: PluginCheckTargetKind, targetId: string, scriptId: string): void {
    if (check.target.kind !== kind || check.target.id !== targetId) throw new PluginCallError('unattended', 'Lượt kiểm này chỉ được dùng đúng mục tiêu của nó (checks.current)')
    if (!check.scripts.includes(scriptId)) throw new PluginCallError('unattended', `Script "${scriptId}" không nằm trong danh sách scripts của phép kiểm "${check.checkId}"`)
  }

  private checkHost(check: CheckRunContext, hostId: string, scriptId: string): BrokerHost {
    this.requireCheckTarget(check, 'host', hostId, scriptId)
    const host = this.adapters.listHosts().find((h) => h.id === hostId)
    if (!host) throw new PluginCallError('host-not-found', 'Host không còn trong danh sách')
    return host
  }

  private async pickHost(p: BrokerPluginInfo, q: PluginParamsMap['hosts.pick']): Promise<BrokerHost | null> {
    const g = this.guard(p.id)
    if (g.pickPending) throw new PluginCallError('busy', 'Hộp chọn host đang mở')
    g.pickPending = true
    let hostId: string | null
    try {
      hostId = await this.adapters.pickHost({ pluginId: p.id, pluginName: p.name, title: q.title, suggestedHostId: q.suggestedHostId })
    } finally {
      g.pickPending = false
    }
    if (!hostId) return null
    const host = this.adapters.listHosts().find((h) => h.id === hostId)
    const current = this.plugins.get(p.id)
    if (!host || !current?.consent) return null
    const consent = grantHost(current.consent, host.id)
    if (consent !== current.consent) {
      this.plugins.set(p.id, { ...current, consent })
      this.adapters.persistConsent(p.id, consent)
    }
    return { id: host.id, label: host.label, tags: [...host.tags] }
  }

  private async askApproval(p: BrokerPluginInfo, host: BrokerHost, command: string, reason: McpApprovalReason): Promise<void> {
    const g = this.guard(p.id)
    if (g.denials >= MAX_CONSECUTIVE_DENIALS) {
      throw new PluginCallError('denied', `Người dùng đã từ chối ${MAX_CONSECUTIVE_DENIALS} lần liên tiếp; tắt rồi bật lại plugin để được hỏi tiếp`)
    }
    if (g.approvalPending) throw new PluginCallError('busy', 'Đang chờ người dùng duyệt một lệnh khác')
    g.approvalPending = true
    let approved = false
    try {
      approved = await this.adapters.askApproval({ pluginId: p.id, pluginName: p.name, hostId: host.id, hostLabel: host.label, command, reason })
    } catch {
      approved = false
    } finally {
      g.approvalPending = false
    }
    if (!approved) {
      g.denials += 1
      throw new PluginCallError('denied', 'Người dùng không duyệt lệnh này')
    }
    g.denials = 0
  }

  // ── lượt chạy ───────────────────────────────────────────────────────────────

  private startJob(pluginId: string, hostId: string, command: string, timeoutMs: number | null, check: CheckRunContext | null): { jobId: string } {
    const checkRunId = check?.runId ?? null
    let running = 0
    for (const j of this.jobs.values()) if (j.pluginId === pluginId && j.checkRunId === checkRunId) running += 1
    if (running >= EXEC_MAX_JOBS_PER_PLUGIN) throw new PluginCallError('busy', `Tối đa ${EXEC_MAX_JOBS_PER_PLUGIN} lượt chạy cùng lúc`)

    const jobId = randomUUID()
    const job: Job = { pluginId, checkRunId, handle: null, bytes: 0, timedOut: false, truncated: false, cancelled: false, timer: null, done: false }
    this.jobs.set(jobId, job)
    const emit = (name: string, data: unknown): void => this.adapters.emit(pluginId, { v: 2, kind: 'event', name, data }, checkRunId)
    try {
      if (!check) this.adapters.onJobStart?.({ pluginId, pluginName: this.plugins.get(pluginId)?.name ?? pluginId, hostId, command })
    } catch {
      // nhật ký hỏng không được chặn lượt chạy
    }

    try {
      const callbacks: BrokerExecCallbacks = {
        onLines: (lines, stream) => {
          if (job.done || job.truncated) return
          let size = 0
          for (const l of lines) size += Buffer.byteLength(l, 'utf8') + 1
          job.bytes += size
          if (job.bytes > EXEC_MAX_OUTPUT_BYTES) {
            job.truncated = true
            job.handle?.stop()
            return
          }
          emit('exec.data', { jobId, stream, lines })
        },
        onClose: (info) => {
          if (job.done) return
          job.done = true
          if (job.timer) clearTimeout(job.timer)
          this.jobs.delete(jobId)
          check?.onScriptDone(info.errorCode ?? null)
          emit('exec.exit', {
            jobId,
            exitCode: info.exitCode,
            error: info.errorCode ?? null,
            timedOut: job.timedOut,
            truncated: job.truncated,
            cancelled: job.cancelled
          })
        }
      }
      job.handle = this.adapters.execStream(hostId, command, callbacks, { unattended: check !== null })
    } catch (e) {
      this.jobs.delete(jobId)
      this.adapters.log?.(pluginId, `exec start failed: ${e instanceof Error ? e.message : String(e)}`)
      throw new PluginCallError('failed', 'Không bắt đầu được lệnh trên host')
    }
    if (!job.done) {
      job.timer = setTimeout(() => {
        job.timedOut = true
        job.handle?.stop()
      }, timeoutMs ?? EXEC_DEFAULT_TIMEOUT_MS)
    }
    return { jobId }
  }

  private cancelJob(job: Job): void {
    if (job.done) return
    job.cancelled = true
    job.handle?.stop()
  }

  // ── chặn dội ────────────────────────────────────────────────────────────────

  private async saveFile(p: BrokerPluginInfo, q: PluginParamsMap['files.save']): Promise<{ saved: boolean; canceled: boolean }> {
    const g = this.guard(p.id)
    if (g.savePending) throw new PluginCallError('busy', 'Hộp lưu file đang mở')
    g.savePending = true
    try {
      const res = await this.adapters.saveFile({ pluginName: p.name, suggestedName: q.suggestedName, format: q.format, content: q.content })
      if (res.ok) return { saved: true, canceled: false }
      if (res.reason === 'canceled') return { saved: false, canceled: true }
      throw new PluginCallError('failed', 'Không ghi được file')
    } finally {
      g.savePending = false
    }
  }

  private rateLimitNotify(pluginId: string): void {
    const g = this.guard(pluginId)
    const now = Date.now()
    g.notifies = g.notifies.filter((t) => now - t < NOTIFY_WINDOW_MS)
    if (g.notifies.length >= NOTIFY_MAX_PER_WINDOW) throw new PluginCallError('rate-limited', 'Thông báo quá dày, thử lại sau ít giây')
    g.notifies.push(now)
  }

  private requireFocus(ctx: CallContext, what: string): void {
    if (!ctx.focused) throw new PluginCallError('needs-focus', `Chỉ được ${what} khi người dùng đang thao tác trong plugin`)
  }

  // ── tiện ích ────────────────────────────────────────────────────────────────

  private runnable(p: BrokerPluginInfo): boolean {
    return p.enabled && isCompatibleWithApp(p.manifest, this.adapters.appVersion) && consentStatus(p.manifest, p.scriptDigests, p.consent, p.themeDigests ?? {}).state !== 'changed'
  }

  private requireRunnable(p: BrokerPluginInfo): void {
    if (!p.enabled) throw new PluginCallError('disabled', 'Plugin đang tắt')
    if (!isCompatibleWithApp(p.manifest, this.adapters.appVersion)) {
      throw new PluginCallError('incompatible', `Plugin cần app ${p.manifest.minAppVersion} trở lên`)
    }
  }

  private permitted(p: BrokerPluginInfo, method: 'terminal.subscribe'): boolean {
    return checkPluginCall(method, p.manifest.permissions, p.consent, consentStatus(p.manifest, p.scriptDigests, p.consent, p.themeDigests ?? {})).ok
  }

  private guard(pluginId: string): Guard {
    let g = this.guards.get(pluginId)
    if (!g) {
      g = { approvalPending: false, pickPending: false, savePending: false, denials: 0, notifies: [] }
      this.guards.set(pluginId, g)
    }
    return g
  }

  private fail(id: string | null, code: PluginErrorCode, message: string): PluginResultMessage {
    return { v: PLUGIN_RPC_VERSION, kind: 'result', id, ok: false, error: { code, message } }
  }
}
