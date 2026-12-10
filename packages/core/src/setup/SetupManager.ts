import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  checkSetupSecretValue,
  classifySetupCommand,
  findSetupSecrets,
  SETUP_MAX_FILE_BYTES,
  SETUP_SECRET_NAME,
  type SetupFileChangeDto,
  type SetupSecretDto,
  type SetupSecretResult,
  diffSetupSnapshots,
  isSetupJobFinal,
  isSetupSessionEnded,
  matchPlanCommand,
  normalizeSetupCommand,
  parseChangedFiles,
  parseSetupSnapshot,
  redactCommand,
  redactOutput,
  renderSetupReport,
  sanitizeSetupPlan,
  setupChangedFilesCommand,
  setupMarkerPath,
  SETUP_ALWAYS_ASK,
  SETUP_MAX_COMMAND_LENGTH,
  SETUP_MAX_JOB_TIMEOUT_MIN,
  SETUP_MAX_PLAN_COMMANDS,
  SETUP_MAX_PLAN_STEPS,
  SETUP_SNAPSHOT_COMMAND,
  type McpActivityDto,
  type SetupApprovalMode,
  type SetupJobDto,
  type SetupLogEvent,
  type SetupLogLineDto,
  type SetupOsDto,
  type SetupPlanStatus,
  type SetupPlanStepDto,
  type SetupReportLang,
  type SetupRootMode,
  type SetupSessionDto,
  type SetupSessionStatus,
  type SetupSnapshot
} from '@infra/shared'
import type { McpToolResult } from '../mcp/protocol'
import { scrubAddresses } from '../mcp/tools'
import {
  checkSetupPath,
  diffSetupText,
  isTextContent,
  normalizeSetupMode,
  parseSetupFileProbe,
  setupFileHazards,
  setupFileProbeCommand,
  setupStdinCommandScript,
  setupWriteFileScript
} from './fileWrite'
import { setupJobScript, setupKillCommand, setupPgidPath } from './rootExec'
import { fillSetupSecrets, generateSetupSecret, maskSetupSecrets } from './secrets'
import { SETUP_DEFAULT_WAIT_S, SETUP_MAX_RESULT_CHARS, SETUP_MAX_WAIT_S } from './tools'

/**
 * MCP Installer — quản lý MỘT phiên cài đặt server: hàng đợi lệnh, duyệt, chạy bằng root dưới mắt
 * người dùng, đo hiện trạng trước/sau và ghi biên bản.
 *
 * Mọi quyết định nằm ở đây, trên một `SetupBackend` giả lập được (main cắm SSH thật vào), nên cả
 * luồng duyệt → chạy → báo cáo test được mà không cần Electron hay máy thật.
 *
 * Các cửa một lệnh phải qua trước khi chạy, theo thứ tự:
 *  1. không bị chặn cứng (`classifySetupCommand`);
 *  2. được duyệt: người dùng bấm, hoặc nằm trong danh sách đã duyệt VÀ không mang nhãn nguy hiểm;
 *  3. trang giám sát đang mở, phiên không tạm dừng, không có lệnh nào khác đang chạy.
 *
 * Trước cả các cửa đó: lời gọi phải kèm đúng MÃ PHIÊN. Tool `setup_*` nằm chung cổng và chung token
 * với MCP thường, nên mọi agent có token đều thấy chúng; mã phiên (chỉ có trong lời nhắn giao việc)
 * là thứ gắn phiên với đúng agent người dùng giao — agent khác không đọc được output, không gửi được
 * lệnh, không kết thúc được phiên.
 */

export interface SetupExecResult {
  ok: boolean
  stdout: string
  stderr: string
  code: number | null
  error?: string
}

export interface SetupStreamHandlers {
  onLines(lines: string[], source: 'stdout' | 'stderr'): void
  /** Gọi đúng một lần: lệnh tự thoát, lỗi kết nối, hoặc sau `stop()`. */
  onClose(info: { code: number | null; error?: string }): void
}

export interface SetupBackend {
  /** Dò cách lên root cho host và chuẩn bị đường chạy lệnh. Không lên được → ném Error có câu nói rõ vì sao. */
  prepare(hostId: string): Promise<{ rootMode: SetupRootMode }>
  /** Chạy một lệnh ngắn bằng root (chụp hiện trạng, tìm file đã sửa). */
  run(hostId: string, command: string, timeoutMs: number): Promise<SetupExecResult>
  /**
   * Chạy một lệnh dài bằng root, đẩy output ra theo dòng. `stdin` (nội dung file, script có bí mật)
   * được ghi vào stdin của lệnh sau khi đã nạp xong mật khẩu sudo, rồi đóng lại.
   */
  stream(hostId: string, command: string, handlers: SetupStreamHandlers, stdin?: Buffer): { stop(): void }
  /** Bỏ thông tin root đã chuẩn bị cho host (phiên kết thúc). */
  release(hostId: string): void
  /** Địa chỉ của mọi host — để xoá khỏi chuỗi trả cho agent. */
  hostnames(): string[]
  emitState(session: SetupSessionDto | null): void
  emitLog(lines: SetupLogLineDto[]): void
  /** Có câu hỏi duyệt mới: kéo sự chú ý của người dùng (nháy taskbar…). */
  attention(): void
  writeReport(hostLabel: string, startedAt: number, markdown: string): Promise<string>
  lang(): SetupReportLang
  appVersion(): string
  now(): number
}

export interface SetupStartOptions {
  hostId: string
  hostLabel: string
  request: string
  approvalMode: SetupApprovalMode
  durationMinutes: number
  jobTimeoutMinutes: number
}

export interface SetupToolOutcome {
  result: McpToolResult
  log: Partial<McpActivityDto>
}

/** Số dòng output giữ trong bộ nhớ cho mỗi lệnh / cho cả phiên (giao diện). */
const JOB_LINES_KEEP = 5_000
const SESSION_LOG_KEEP = 4_000
/** Số dòng cuối của lệnh lỗi đưa vào biên bản. */
const TAIL_LINES = 30
const MAX_AWAITING = 5
const SNAPSHOT_TIMEOUT_MS = 120_000
const FIND_TIMEOUT_MS = 60_000
const LOG_FLUSH_MS = 150
const SUMMARY_MAX = 20_000
/** Thời gian chờ lệnh đang chạy thoát hẳn khi phiên kết thúc (đủ cho TERM → chờ → KILL). */
const STOP_GRACE_MS = 15_000
/** Sau TERM chờ bấy lâu rồi mới KILL; sau KILL chờ thêm bấy lâu rồi đóng kênh dù sao đi nữa. */
const TERM_GRACE_MS = 5_000
const KILL_GRACE_MS = 3_000
const KILL_TIMEOUT_MS = 15_000
/** App thoát / vault khoá mà không ghi biên bản: chờ lệnh dừng tối đa bấy lâu rồi thu quyền root. */
const QUIT_GRACE_MS = 3_000

const NO_SESSION =
  'There is no active setup session for this host. Ask the user to open MCP Installer in Infra Companion, pick the host, write the request and start the session; then call setup_get_task.'

const WRONG_KEY =
  'A setup session is running, but it was handed to another agent: every setup_* call needs the session_key from the message the user ' +
  'gave you. If the user asked you to do this setup, ask them to copy the task message again from MCP Installer in Infra Companion.'

/** Giữ tối đa bấy nhiêu tên client bị từ chối — đủ để người dùng thấy, không để một client spam làm phình phiên. */
const MAX_REJECTED_CLIENTS = 10

/** 128 bit ngẫu nhiên, dạng hex: agent chép lại nguyên văn không lẫn ký tự. */
export function newSetupAgentKey(): string {
  return randomBytes(16).toString('hex')
}

/** So mã phiên trong thời gian hằng — mã sai không lộ dần từng ký tự qua thời gian trả lời. */
export function setupKeyMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false
  const a = Buffer.from(expected)
  const b = Buffer.from(given.trim())
  return a.length === b.length && timingSafeEqual(a, b)
}

interface OutLine {
  ts: number
  text: string
  source: 'stdout' | 'stderr'
}

interface Job {
  dto: SetupJobDto
  /** Lệnh agent gửi, nguyên văn. */
  raw: string
  /** Lệnh người dùng sửa, nguyên văn. */
  edited: string | null
  out: OutLine[]
  /** Số dòng đầu đã bị bỏ vì quá `JOB_LINES_KEEP`. */
  dropped: number
  handle: { stop(): void } | null
  timer: ReturnType<typeof setTimeout> | null
  stopReason: 'user' | 'agent' | 'timeout' | 'session' | null
  /** Tệp ghi nhóm tiến trình của lệnh trên máy đích — để dừng được thật. */
  pgidFile: string
  /** Đang gửi tín hiệu dừng (TERM → KILL → đóng kênh). */
  killing: Promise<void> | null
  /** Bí mật giữ chỗ mà lệnh / file dùng (theo lệnh đã sửa nếu người dùng sửa). */
  secrets: string[]
  /** Ghi file (`setup_write_file`) thay vì chạy lệnh. */
  file: FileJob | null
}

interface FileJob {
  path: string
  /** Nội dung agent gửi, NGUYÊN VĂN (còn chỗ giữ bí mật). */
  content: string
  mode: string | null
  /** Hiện trạng lúc đọc để so: lúc ghi mà khác đi thì không ghi. */
  expect: { kind: 'new' } | { kind: 'same'; sha256: string }
  tmpPath: string
  backupPath: string
}

interface SecretValue {
  value: string
  source: 'user' | 'generated'
}

interface Session {
  id: string
  hostId: string
  hostLabel: string
  status: SetupSessionStatus
  approvalMode: SetupApprovalMode
  request: string
  startedAt: number
  expiresAt: number
  endedAt?: number
  jobTimeoutMinutes: number
  rootMode?: SetupRootMode
  os?: SetupOsDto
  planStatus: SetupPlanStatus
  /** Kế hoạch nguyên văn (lệnh chưa che) — để khớp lệnh agent gửi. */
  plan: SetupPlanStepDto[]
  jobs: Job[]
  seq: number
  changedFiles: string[]
  watching: boolean
  agentKey: string
  agentClient?: string
  lastAgentCallAt?: number
  rejectedClients: string[]
  agentSummary?: string
  error?: string
  reportPath?: string
  baseline: SetupSnapshot | null
  marker: string
  log: SetupLogLineDto[]
  expiryTimer: ReturnType<typeof setTimeout> | null
  /** Giá trị bí mật giữ chỗ — chỉ trong bộ nhớ, không vào DTO, nhật ký hay biên bản. */
  secrets: Map<string, SecretValue>
  /** Bí mật đã được một lệnh dùng để chạy: đổi giá trị lúc này là lệch với thứ đã cài. */
  lockedSecrets: Set<string>
  /** File tạm trên máy đích (script có bí mật, file ghi dở) — dọn khi phiên kết thúc nếu còn sót. */
  strayFiles: string[]
}

function json(value: unknown): McpToolResult {
  return { text: JSON.stringify(value, null, 1) }
}

function fail(text: string): McpToolResult {
  return { text, isError: true }
}

function int(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined
}

/** Có `{{secret:` mà không đúng dạng `{{secret:tên}}` — agent viết sai, chạy ra sẽ là chữ trơn. */
function badPlaceholder(text: string): boolean {
  const opened = text.split('{{secret:').length - 1
  return opened !== [...text.matchAll(/\{\{secret:[A-Za-z][A-Za-z0-9_]{0,39}\}\}/g)].length
}

const PLACEHOLDER_HELP =
  'Write secret placeholders as {{secret:name}}: name starts with a letter, then letters, digits or _ (max 40). ' +
  'Put a placeholder inside single quotes in a command, e.g. -p\'{{secret:db_root_password}}\'.'

const ACTIVE_JOB = (job: Job): boolean => job.dto.status === 'awaiting' || job.dto.status === 'queued' || job.dto.status === 'running'

export class SetupManager {
  private session: Session | null = null
  private readonly changes = new EventEmitter()
  private pendingLog: SetupLogLineDto[] = []
  private flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly backend: SetupBackend) {
    this.changes.setMaxListeners(100)
  }

  // ── Trạng thái ────────────────────────────────────────────────────────────

  /** Host đang có phiên còn sống — main dùng để từ chối mở phiên thứ hai. */
  activeHostIds(): string[] {
    const s = this.session
    return s && !isSetupSessionEnded(s.status) ? [s.hostId] : []
  }

  getState(): { session: SetupSessionDto | null; log: SetupLogLineDto[] } {
    const s = this.session
    return { session: s ? this.toDto(s) : null, log: s ? [...s.log] : [] }
  }

  private jobDto(s: Session, job: Job): SetupJobDto {
    const dto: SetupJobDto = { ...job.dto, hazards: [...job.dto.hazards], lines: job.dropped + job.out.length }
    if (job.dto.file) dto.file = { ...job.dto.file, diff: [...job.dto.file.diff] }
    if (job.dto.status === 'awaiting' && !job.file) dto.pendingCommand = job.raw
    if (job.secrets.length > 0) {
      dto.secrets = [...job.secrets]
      const missing = job.secrets.filter((name) => !s.secrets.has(name))
      if (missing.length > 0 && job.dto.status === 'awaiting') dto.missingSecrets = missing
    }
    return dto
  }

  /** Mọi bí mật phiên biết tới: đã có giá trị, hoặc được một lệnh / kế hoạch nhắc tới. */
  private secretDtos(s: Session): SetupSecretDto[] {
    const names: string[] = [...s.secrets.keys()]
    const add = (name: string): void => {
      if (!names.includes(name)) names.push(name)
    }
    for (const step of s.plan) for (const command of step.commands) findSetupSecrets(command).forEach(add)
    for (const job of s.jobs) job.secrets.forEach(add)
    return names.map((name) => {
      const entry = s.secrets.get(name)
      return { name, set: !!entry, source: entry?.source, locked: s.lockedSecrets.has(name) }
    })
  }

  private secretValues(s: Session | null): Map<string, string> {
    return new Map(s ? [...s.secrets].map(([name, entry]) => [name, entry.value]) : [])
  }

  private missingSecrets(s: Session, job: Job): string[] {
    return job.secrets.filter((name) => !s.secrets.has(name))
  }

  private toDto(s: Session): SetupSessionDto {
    const redactStep = (step: SetupPlanStepDto): SetupPlanStepDto => ({ title: step.title, commands: step.commands.map((command) => redactCommand(command).text) })
    return {
      id: s.id,
      hostId: s.hostId,
      hostLabel: s.hostLabel,
      status: s.status,
      approvalMode: s.approvalMode,
      request: s.request,
      startedAt: s.startedAt,
      expiresAt: s.expiresAt,
      endedAt: s.endedAt,
      rootMode: s.rootMode,
      os: s.os,
      jobTimeoutMinutes: s.jobTimeoutMinutes,
      plan: {
        status: s.planStatus,
        steps: s.plan.map(redactStep),
        pending: s.planStatus === 'awaiting' ? s.plan.map((step) => ({ title: step.title, commands: [...step.commands] })) : undefined
      },
      jobs: s.jobs.map((job) => this.jobDto(s, job)),
      changedFiles: [...s.changedFiles],
      watching: s.watching,
      // Phiên đã xong thì mã hết tác dụng — đừng để nó đi tiếp ra renderer, biên bản hay nhật ký
      agentKey: isSetupSessionEnded(s.status) ? undefined : s.agentKey,
      agentClient: s.agentClient,
      rejectedClients: [...s.rejectedClients],
      lastAgentCallAt: s.lastAgentCallAt,
      agentSummary: s.agentSummary,
      error: s.error,
      reportPath: s.reportPath,
      secrets: this.secretDtos(s)
    }
  }

  private emit(): void {
    const s = this.session
    this.backend.emitState(s ? this.toDto(s) : null)
    this.changes.emit('change')
  }

  private sysLog(s: Session, jobId: string | null, event: SetupLogEvent, text = '', code?: number | null): void {
    this.pushLog(s, { jobId, ts: this.backend.now(), text, source: 'system', event, code })
  }

  private pushLog(s: Session, line: SetupLogLineDto): void {
    s.log.push(line)
    if (s.log.length > SESSION_LOG_KEEP) s.log.splice(0, s.log.length - SESSION_LOG_KEEP)
    this.pendingLog.push(line)
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flushLog(), LOG_FLUSH_MS)
  }

  private flushLog(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    if (this.pendingLog.length === 0) return
    const lines = this.pendingLog
    this.pendingLog = []
    this.backend.emitLog(lines)
    // Số dòng của lệnh đang chạy đổi theo → cập nhật trạng thái cùng nhịp, không mỗi dòng một lần
    this.emit()
  }

  private waitUntil(predicate: () => boolean, ms: number): Promise<void> {
    if (predicate() || ms <= 0) return Promise.resolve()
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.changes.off('change', check)
        resolve()
      }
      const check = (): void => {
        if (predicate()) done()
      }
      const timer = setTimeout(done, ms)
      this.changes.on('change', check)
    })
  }

  private hostnames(): string[] {
    try {
      return this.backend.hostnames()
    } catch {
      return []
    }
  }

  /** Xoá địa chỉ máy và che giá trị bí mật — mọi chuỗi đi ra agent / nhật ký / biên bản qua đây. */
  private scrub(text: string): string {
    return maskSetupSecrets(scrubAddresses(text, this.hostnames()), this.secretValues(this.session))
  }

  // ── Vòng đời phiên ────────────────────────────────────────────────────────

  start(options: SetupStartOptions): SetupSessionDto {
    if (this.session && !isSetupSessionEnded(this.session.status)) throw new Error('A setup session is already active.')
    const now = this.backend.now()
    const id = randomUUID()
    const s: Session = {
      id,
      hostId: options.hostId,
      hostLabel: options.hostLabel,
      status: 'checking',
      approvalMode: options.approvalMode,
      request: options.request,
      startedAt: now,
      expiresAt: now + options.durationMinutes * 60_000,
      jobTimeoutMinutes: options.jobTimeoutMinutes,
      planStatus: 'none',
      plan: [],
      jobs: [],
      seq: 0,
      changedFiles: [],
      watching: false,
      agentKey: newSetupAgentKey(),
      rejectedClients: [],
      baseline: null,
      marker: setupMarkerPath(id),
      log: [],
      expiryTimer: null,
      secrets: new Map(),
      lockedSecrets: new Set(),
      strayFiles: []
    }
    this.session = s
    this.armExpiry(s)
    this.emit()
    void this.prepare(s)
    return this.toDto(s)
  }

  private async prepare(s: Session): Promise<void> {
    try {
      const { rootMode } = await this.backend.prepare(s.hostId)
      if (this.session !== s || isSetupSessionEnded(s.status)) return
      s.rootMode = rootMode
      // Tệp mốc TRƯỚC khi chụp: mọi file sửa sau mốc này là do phiên làm
      const snap = await this.backend.run(s.hostId, `touch ${s.marker}; ${SETUP_SNAPSHOT_COMMAND}`, SNAPSHOT_TIMEOUT_MS)
      if (this.session !== s || isSetupSessionEnded(s.status)) return
      if (!snap.ok) throw new Error(snap.error ?? 'could not inspect the host')
      s.baseline = parseSetupSnapshot(snap.stdout)
      s.os = s.baseline.os ?? undefined
      s.status = 'ready'
      this.sysLog(s, null, 'ready', rootMode)
      this.emit()
      this.pump()
    } catch (error) {
      if (this.session !== s || isSetupSessionEnded(s.status)) return
      s.status = 'failed'
      s.error = this.scrub(error instanceof Error ? error.message : String(error))
      s.endedAt = this.backend.now()
      this.clearExpiry(s)
      this.backend.release(s.hostId)
      this.sysLog(s, null, 'error', s.error)
      this.flushLog()
      this.emit()
    }
  }

  private armExpiry(s: Session): void {
    this.clearExpiry(s)
    s.expiryTimer = setTimeout(() => {
      if (this.session === s && !isSetupSessionEnded(s.status)) void this.end(s, 'stopped', 'expired')
    }, Math.max(0, s.expiresAt - this.backend.now()))
  }

  private clearExpiry(s: Session): void {
    if (s.expiryTimer) clearTimeout(s.expiryTimer)
    s.expiryTimer = null
  }

  /** Trang giám sát mở / đóng (và cửa sổ hiện / ẩn). Đóng thì lệnh mới đứng chờ. */
  setWatching(watching: boolean): void {
    const s = this.session
    if (!s || s.watching === watching) return
    s.watching = watching
    this.emit()
    if (watching) this.pump()
  }

  pause(): void {
    const s = this.session
    if (!s || isSetupSessionEnded(s.status) || s.status === 'checking' || s.status === 'finishing' || s.status === 'paused') return
    s.status = 'paused'
    this.sysLog(s, null, 'paused')
    this.emit()
  }

  resume(): void {
    const s = this.session
    if (!s || s.status !== 'paused') return
    s.status = 'ready'
    this.sysLog(s, null, 'resumed')
    this.refreshStatus(s)
    this.emit()
    this.pump()
  }

  extend(minutes: number): void {
    const s = this.session
    if (!s || isSetupSessionEnded(s.status) || !Number.isFinite(minutes) || minutes <= 0) return
    s.expiresAt = Math.max(s.expiresAt, this.backend.now()) + Math.min(minutes, 240) * 60_000
    this.armExpiry(s)
    this.emit()
  }

  /** Người dùng bấm "Dừng": dừng lệnh đang chạy, huỷ lệnh đang chờ, ghi biên bản dở dang. */
  stop(): Promise<void> {
    const s = this.session
    if (!s || isSetupSessionEnded(s.status) || s.status === 'finishing') return Promise.resolve()
    return this.end(s, 'stopped')
  }

  /** Người dùng bấm "Hoàn tất": như agent gọi `setup_finish` nhưng không có tóm tắt của agent. */
  finish(): Promise<void> {
    const s = this.session
    if (!s || isSetupSessionEnded(s.status) || s.status === 'finishing' || s.status === 'checking') return Promise.resolve()
    return this.end(s, 'finished')
  }

  /** Vault khoá / app thoát: thu quyền root ngay. `writeReport=false` khi không kịp đợi ghi file. */
  shutdown(reason: string, writeReport: boolean): Promise<void> {
    const s = this.session
    if (!s) return Promise.resolve()
    // Vault khoá / app thoát = người dùng rời máy: giá trị bí mật (kể cả mật khẩu app vừa sinh) không
    // được nằm lại trong bộ nhớ chờ ai đó mở màn hình ra chép
    const forget = (): void => {
      s.secrets.clear()
      this.emit()
    }
    if (isSetupSessionEnded(s.status)) {
      forget()
      return Promise.resolve()
    }
    return this.shutdownLive(s, reason, writeReport).then(forget)
  }

  private shutdownLive(s: Session, reason: string, writeReport: boolean): Promise<void> {
    if (!writeReport) {
      // Trạng thái trước, huỷ lệnh sau: lệnh vừa dừng không được kéo lệnh kế tiếp lên chạy
      s.status = 'stopped'
      for (const job of s.jobs) this.cancelJob(s, job, 'session')
      s.error = reason
      s.endedAt = this.backend.now()
      this.clearExpiry(s)
      const kills = s.jobs.flatMap((job) => (job.killing ? [job.killing] : []))
      const release = (): void => {
        this.backend.release(s.hostId)
        this.emit()
      }
      if (kills.length === 0) {
        release()
        return Promise.resolve()
      }
      // Gửi tín hiệu dừng xong (hoặc hết giờ) rồi mới bỏ quyền root — bỏ trước thì lệnh dừng không chạy được
      return Promise.race([Promise.allSettled(kills), new Promise<void>((resolve) => setTimeout(resolve, QUIT_GRACE_MS))]).then(release)
    }
    return this.end(s, 'stopped', reason, { skipRemote: true })
  }

  /** Bỏ phiên đã kết thúc khỏi màn hình. */
  clear(): void {
    if (this.session && isSetupSessionEnded(this.session.status)) {
      this.session.secrets.clear()
      this.session = null
      this.emit()
    }
  }

  private async end(s: Session, status: 'finished' | 'stopped', error?: string, opts: { skipRemote?: boolean } = {}): Promise<void> {
    // 'finishing' TRƯỚC khi huỷ: lệnh vừa dừng không được kéo lệnh kế tiếp trong hàng lên chạy
    s.status = 'finishing'
    this.clearExpiry(s)
    for (const job of s.jobs) this.cancelJob(s, job, 'session')
    this.emit()
    // Chờ lệnh đang chạy thật sự thoát để biên bản ghi đúng trạng thái; máy không trả lời thì thôi
    await this.waitUntil(() => !s.jobs.some((job) => job.dto.status === 'running'), STOP_GRACE_MS)
    for (const job of s.jobs) {
      if (job.dto.status !== 'running') continue
      if (job.timer) clearTimeout(job.timer)
      job.timer = null
      job.handle = null
      job.dto.status = 'stopped'
      job.dto.endedAt = this.backend.now()
      job.dto.detail = 'session ended'
    }

    let diff = null
    if (!opts.skipRemote && s.rootMode && s.baseline) {
      try {
        const after = await this.backend.run(s.hostId, SETUP_SNAPSHOT_COMMAND, SNAPSHOT_TIMEOUT_MS)
        if (after.ok) diff = diffSetupSnapshots(s.baseline, parseSetupSnapshot(after.stdout))
        await this.refreshChangedFiles(s)
        // Tệp mốc + tệp pgid + script có bí mật + file ghi dở còn sót (lệnh bị KILL thì trap không kịp dọn)
        const prefix = s.marker.replace(/\.mark$/, '')
        const stray = s.strayFiles.map((path) => `'${path}'`).join(' ')
        await this.backend.run(s.hostId, `rm -f ${s.marker} ${prefix}-*.pgid ${prefix}-*.sh ${stray}`.trim(), FIND_TIMEOUT_MS)
      } catch {
        /* máy không trả lời — biên bản nói rõ là không so sánh được */
      }
    }
    s.status = status
    s.endedAt = this.backend.now()
    if (error) s.error = error
    this.sysLog(s, null, 'finished', status)
    this.backend.release(s.hostId)

    const failedTails: Record<string, string[]> = {}
    for (const job of s.jobs) {
      if (job.dto.status !== 'failed' && job.dto.status !== 'timeout') continue
      const tail = job.out.slice(-TAIL_LINES).map((line) => line.text).join('\n')
      failedTails[job.dto.id] = this.scrub(redactOutput(tail).text).split('\n')
    }
    try {
      const markdown = renderSetupReport({ lang: this.backend.lang(), appVersion: this.backend.appVersion(), session: this.toDto(s), diff, failedTails })
      s.reportPath = await this.backend.writeReport(s.hostLabel, s.startedAt, markdown)
    } catch (writeError) {
      s.error = `report: ${writeError instanceof Error ? writeError.message : String(writeError)}`
    }
    this.flushLog()
    this.emit()
  }

  // ── Lệnh ──────────────────────────────────────────────────────────────────

  private refreshStatus(s: Session): void {
    if (s.status !== 'ready' && s.status !== 'running') return
    s.status = s.jobs.some(ACTIVE_JOB) ? 'running' : 'ready'
  }

  private pump(): void {
    const s = this.session
    if (!s || (s.status !== 'ready' && s.status !== 'running')) return
    this.refreshStatus(s)
    if (!s.watching || s.jobs.some((job) => job.dto.status === 'running')) return
    const next = s.jobs.find((job) => job.dto.status === 'queued')
    if (next) this.startJob(s, next)
  }

  /**
   * Dựng thứ thật sự gửi xuống máy. Có bí mật hoặc là ghi file thì phần quan trọng đi qua stdin,
   * không nằm trong lệnh (`ps` của máy đích không thấy mật khẩu, file dài không đụng trần dòng lệnh).
   */
  private buildRemote(s: Session, job: Job): { script: string; stdin?: Buffer } {
    const values = this.secretValues(s)
    if (job.file) {
      const body = Buffer.from(fillSetupSecrets(job.file.content, values), 'utf8')
      s.strayFiles.push(job.file.tmpPath)
      return {
        script: setupWriteFileScript({
          path: job.file.path,
          tmpPath: job.file.tmpPath,
          backupPath: job.file.backupPath,
          size: body.length,
          sha256: createHash('sha256').update(body).digest('hex'),
          expect: job.file.expect,
          mode: job.file.mode,
          pgidFile: job.pgidFile
        }),
        stdin: body
      }
    }
    const command = job.edited ?? job.raw
    if (job.secrets.length === 0) return { script: setupJobScript(command, job.pgidFile) }
    const body = Buffer.from(fillSetupSecrets(command, values), 'utf8')
    const scriptFile = job.pgidFile.replace(/\.pgid$/, `-${randomBytes(6).toString('hex')}.sh`)
    s.strayFiles.push(scriptFile)
    return { script: setupStdinCommandScript(job.pgidFile, scriptFile, body.length), stdin: body }
  }

  private startJob(s: Session, job: Job): void {
    const command = job.edited ?? job.raw
    job.dto.status = 'running'
    job.dto.startedAt = this.backend.now()
    s.status = 'running'
    this.sysLog(s, job.dto.id, 'command', job.file ? job.dto.command : redactCommand(command).text)
    job.timer = setTimeout(() => this.stopRunning(job, 'timeout'), job.dto.timeoutMinutes * 60_000)
    // Từ đây giá trị đã nằm trên máy (mật khẩu DB đã đặt…): đổi giá trị sau này là lệch
    for (const name of job.secrets) s.lockedSecrets.add(name)
    this.emit()
    try {
      const remote = this.buildRemote(s, job)
      job.handle = this.backend.stream(
        s.hostId,
        remote.script,
        {
          onLines: (lines, source) => this.appendOutput(s, job, lines, source),
          onClose: (info) => this.jobClosed(s, job, info.code, info.error)
        },
        remote.stdin
      )
    } catch (error) {
      this.jobClosed(s, job, null, error instanceof Error ? error.message : String(error))
    }
  }

  private appendOutput(s: Session, job: Job, rawLines: string[], source: 'stdout' | 'stderr'): void {
    const ts = this.backend.now()
    // Che giá trị bí mật NGAY khi nhận: từ đây trở đi (giao diện, agent, biên bản) không nơi nào thấy nó
    const values = this.secretValues(s)
    const lines = values.size > 0 ? rawLines.map((line) => maskSetupSecrets(line, values)) : rawLines
    if (job.file && job.dto.file) {
      const backup = lines.find((line) => line.startsWith('backup: '))
      if (backup) job.dto.file.backupPath = backup.slice('backup: '.length).trim()
    }
    for (const text of lines) {
      job.out.push({ ts, text, source })
      this.pushLog(s, { jobId: job.dto.id, ts, text, source })
    }
    if (job.out.length > JOB_LINES_KEEP) {
      const extra = job.out.length - JOB_LINES_KEEP
      job.out.splice(0, extra)
      job.dropped += extra
    }
  }

  private jobClosed(s: Session, job: Job, code: number | null, error?: string): void {
    if (isSetupJobFinal(job.dto.status)) return
    if (job.timer) clearTimeout(job.timer)
    job.timer = null
    job.handle = null
    job.dto.endedAt = this.backend.now()
    if (job.stopReason === 'timeout') {
      job.dto.status = 'timeout'
      job.dto.detail = `stopped after ${job.dto.timeoutMinutes} min`
      this.sysLog(s, job.dto.id, 'timeout')
    } else if (job.stopReason) {
      job.dto.status = 'stopped'
      job.dto.detail = `stopped by the ${job.stopReason === 'agent' ? 'agent' : 'user'}`
      this.sysLog(s, job.dto.id, 'stopped', job.stopReason)
    } else if (error) {
      job.dto.status = 'failed'
      job.dto.detail = this.scrub(error)
      this.sysLog(s, job.dto.id, 'error', job.dto.detail)
    } else {
      job.dto.status = code === 0 ? 'done' : 'failed'
      job.dto.exitCode = code
      if (code !== 0) job.dto.detail = `exit ${code ?? '?'}`
      this.sysLog(s, job.dto.id, 'exit', '', code)
    }
    this.flushLog()
    this.refreshStatus(s)
    this.emit()
    if (s.status === 'ready' || s.status === 'running') void this.refreshChangedFiles(s)
    this.pump()
  }

  private async refreshChangedFiles(s: Session): Promise<void> {
    if (!s.rootMode) return
    try {
      const res = await this.backend.run(s.hostId, setupChangedFilesCommand(s.marker), FIND_TIMEOUT_MS)
      if (!res.ok || this.session !== s) return
      const files = parseChangedFiles(res.stdout, s.marker)
      if (files.join('\n') === s.changedFiles.join('\n')) return
      s.changedFiles = files
      this.emit()
    } catch {
      /* không đo được lần này — lần sau đo lại */
    }
  }

  private stopRunning(job: Job, reason: 'user' | 'agent' | 'timeout' | 'session'): void {
    const s = this.session
    if (job.dto.status !== 'running' || job.killing || !s) return
    job.stopReason = reason
    job.killing = this.killJob(s, job)
  }

  /**
   * Dừng lệnh trên máy đích: TERM cho cả nhóm tiến trình, chờ, chưa thoát thì KILL, rồi đóng kênh.
   * Chỉ đóng kênh thì không đủ — xem `setupJobScript`.
   */
  private async killJob(s: Session, job: Job): Promise<void> {
    // Giữ kênh từ trước: lệnh thoát thì `jobClosed` xoá `job.handle`, mà kênh vẫn phải đóng hẳn
    const handle = job.handle
    const signal = async (name: 'TERM' | 'KILL', graceMs: number): Promise<void> => {
      try {
        await this.backend.run(s.hostId, setupKillCommand(job.pgidFile, name), KILL_TIMEOUT_MS)
      } catch {
        /* không gửi được — vẫn đóng kênh bên dưới */
      }
      await this.waitUntil(() => isSetupJobFinal(job.dto.status), graceMs)
    }
    await signal('TERM', TERM_GRACE_MS)
    if (!isSetupJobFinal(job.dto.status)) await signal('KILL', KILL_GRACE_MS)
    handle?.stop()
  }

  private cancelJob(s: Session, job: Job, reason: 'user' | 'agent' | 'session'): void {
    if (job.dto.status === 'running') return this.stopRunning(job, reason)
    if (job.dto.status !== 'awaiting' && job.dto.status !== 'queued') return
    job.dto.status = 'stopped'
    job.dto.waitingPlan = undefined
    job.dto.endedAt = this.backend.now()
    job.dto.detail = reason === 'session' ? 'session ended' : `withdrawn by the ${reason}`
    this.sysLog(s, job.dto.id, 'stopped', reason)
  }

  /** Người dùng duyệt / từ chối một lệnh (có thể sửa lệnh trước khi duyệt). */
  decide(jobId: string, approve: boolean, command?: string): { ok: true } | { ok: false; error: string } {
    const s = this.session
    const job = s?.jobs.find((candidate) => candidate.dto.id === jobId)
    if (!s || !job || job.dto.status !== 'awaiting') return { ok: false, error: 'not-awaiting' }
    // File thì không sửa được ở đây (người dùng duyệt phần khác nhau, không phải một dòng lệnh)
    if (approve && !job.file && command !== undefined && normalizeSetupCommand(command) !== normalizeSetupCommand(job.raw)) {
      const edited = command.trim()
      if (!edited || edited.length > SETUP_MAX_COMMAND_LENGTH) return { ok: false, error: 'invalid' }
      const verdict = classifySetupCommand(edited)
      if (verdict.blocked) return { ok: false, error: 'blocked' }
      if (badPlaceholder(edited)) return { ok: false, error: 'invalid' }
      job.edited = edited
      job.dto.editedCommand = redactCommand(edited).text
      job.dto.hazards = verdict.hazards
      job.secrets = findSetupSecrets(edited)
    }
    if (approve && this.missingSecrets(s, job).length > 0) {
      this.emit()
      return { ok: false, error: 'missing-secret' }
    }
    job.dto.waitingPlan = undefined
    if (approve) {
      job.dto.status = 'queued'
      job.dto.approvedBy = 'user'
      this.sysLog(s, job.dto.id, 'approved')
    } else {
      job.dto.status = 'denied'
      job.dto.endedAt = this.backend.now()
      this.sysLog(s, job.dto.id, 'denied')
    }
    this.refreshStatus(s)
    this.emit()
    this.pump()
    return { ok: true }
  }

  /** Người dùng duyệt / từ chối cả danh sách agent gửi. */
  decidePlan(approve: boolean): void {
    const s = this.session
    if (!s || s.planStatus !== 'awaiting') return
    s.planStatus = approve ? 'approved' : 'rejected'
    this.sysLog(s, null, 'plan', s.planStatus)
    for (const job of s.jobs) {
      if (job.dto.status !== 'awaiting' || !job.dto.waitingPlan) continue
      job.dto.waitingPlan = undefined
      if (approve && !job.dto.hazards.some((hazard) => SETUP_ALWAYS_ASK.includes(hazard)) && this.missingSecrets(s, job).length === 0) {
        job.dto.status = 'queued'
        job.dto.approvedBy = 'plan'
        this.sysLog(s, job.dto.id, 'approved-plan')
      }
    }
    if (s.jobs.some((job) => job.dto.status === 'awaiting')) this.backend.attention()
    this.refreshStatus(s)
    this.emit()
    this.pump()
  }

  /**
   * Giao phiên cho agent khác: mã cũ chết ngay. Lệnh agent cũ gửi mà chưa chạy (chờ duyệt, đã duyệt
   * nhưng đang xếp hàng) bị rút, danh sách lệnh đang chờ duyệt bị bỏ — để người dùng không duyệt nhầm
   * thứ của agent cũ tưởng là của agent mới. Lệnh ĐANG chạy thì để yên: người dùng tự dừng nếu muốn.
   * Danh sách đã duyệt thì giữ: đó là lệnh người dùng đã đồng ý, không phụ thuộc agent nào gửi.
   */
  rotateKey(): SetupSessionDto | null {
    const s = this.session
    if (!s || isSetupSessionEnded(s.status)) return null
    s.agentKey = newSetupAgentKey()
    s.agentClient = undefined
    s.lastAgentCallAt = undefined
    for (const job of s.jobs) if (job.dto.status === 'awaiting' || job.dto.status === 'queued') this.cancelJob(s, job, 'user')
    if (s.planStatus === 'awaiting') s.planStatus = 'rejected'
    this.sysLog(s, null, 'rekeyed')
    this.refreshStatus(s)
    this.flushLog()
    this.emit()
    this.pump()
    return this.toDto(s)
  }

  /**
   * Người dùng đặt giá trị cho một bí mật giữ chỗ (`value` = null: app sinh ngẫu nhiên). Giá trị chỉ
   * nằm trong bộ nhớ của phiên; đã có lệnh dùng nó chạy rồi thì khoá, vì máy đã mang giá trị cũ.
   */
  setSecret(rawName: unknown, value: unknown): SetupSecretResult {
    const s = this.session
    if (!s || isSetupSessionEnded(s.status)) return { ok: false, error: 'no-session' }
    const name = typeof rawName === 'string' ? rawName.trim().toLowerCase() : ''
    if (!SETUP_SECRET_NAME.test(name)) return { ok: false, error: 'invalid-name' }
    if (s.lockedSecrets.has(name)) return { ok: false, error: 'locked' }
    let entry: SecretValue
    if (value === null) entry = { value: generateSetupSecret(), source: 'generated' }
    else {
      const text = typeof value === 'string' ? value : ''
      const check = checkSetupSecretValue(text)
      if (check !== 'ok') return { ok: false, error: check }
      entry = { value: text, source: 'user' }
    }
    s.secrets.set(name, entry)
    this.sysLog(s, null, 'secret', name)
    this.flushLog()
    this.emit()
    return { ok: true }
  }

  /** Giá trị một bí mật — CHỈ cho main chép vào clipboard theo yêu cầu của người dùng, không đi qua IPC. */
  secretValue(rawName: unknown): string | null {
    const s = this.session
    const name = typeof rawName === 'string' ? rawName.trim().toLowerCase() : ''
    return s?.secrets.get(name)?.value ?? null
  }

  /** Ghi lại (một lần cho mỗi tên) một client gọi vào phiên mà thiếu / sai mã. */
  private noteRejected(s: Session, client: string): void {
    const name = client.trim().slice(0, 80) || 'unknown client'
    if (s.rejectedClients.includes(name) || s.rejectedClients.length >= MAX_REJECTED_CLIENTS) return
    s.rejectedClients.push(name)
    this.sysLog(s, null, 'rejected', name)
    this.flushLog()
    this.emit()
  }

  /** Người dùng dừng một lệnh đang chạy / rút một lệnh đang chờ. */
  stopJob(jobId: string): void {
    const s = this.session
    const job = s?.jobs.find((candidate) => candidate.dto.id === jobId)
    if (!s || !job) return
    this.cancelJob(s, job, 'user')
    this.refreshStatus(s)
    this.flushLog()
    this.emit()
    this.pump()
  }

  // ── Công cụ MCP ───────────────────────────────────────────────────────────

  private sessionFor(hostId: unknown): Session | null {
    const s = this.session
    if (!s || isSetupSessionEnded(s.status) || typeof hostId !== 'string' || s.hostId !== hostId) return null
    return s
  }

  private findJob(jobId: unknown): { s: Session; job: Job } | null {
    const s = this.session
    if (!s || typeof jobId !== 'string') return null
    const job = s.jobs.find((candidate) => candidate.dto.id === jobId)
    return job ? { s, job } : null
  }

  private waitMs(value: unknown): number {
    const seconds = int(value)
    return Math.min(SETUP_MAX_WAIT_S, Math.max(0, seconds ?? SETUP_DEFAULT_WAIT_S)) * 1000
  }

  /** Trạng thái + output của một lệnh, dạng trả cho agent. */
  private jobReport(s: Session, job: Job, fromLine: number | undefined): string {
    const total = job.dropped + job.out.length
    const from = Math.min(total, Math.max(0, fromLine ?? 0))
    const lines = job.out.slice(Math.max(0, from - job.dropped))
    const skipped = Math.max(0, job.dropped - from)
    let output = this.scrub(redactOutput(lines.map((line) => line.text).join('\n')).text)
    let cut = false
    if (output.length > SETUP_MAX_RESULT_CHARS) {
      output = output.slice(-SETUP_MAX_RESULT_CHARS)
      output = output.slice(output.indexOf('\n') + 1)
      cut = true
    }
    const status = job.dto.status === 'awaiting' ? 'waiting_for_approval' : job.dto.status
    const notes: string[] = []
    const missing = job.dto.status === 'awaiting' ? this.missingSecrets(s, job) : []
    if (missing.length > 0) {
      notes.push(
        `Waiting for the user to enter a value for ${missing.map((name) => `{{secret:${name}}}`).join(', ')} in Infra Companion and approve. You never see the value; it is filled in on the host when the command runs.`
      )
    } else if (job.dto.status === 'awaiting') {
      notes.push(
        job.dto.waitingPlan
          ? 'This command is in your plan, which the user has not approved yet. Tell the user the plan is waiting in Infra Companion, then call setup_status with this job_id.'
          : 'The user has not approved this command yet. Tell the user a command is waiting in Infra Companion, then call setup_status with this job_id.'
      )
    }
    if (job.dto.status === 'queued') {
      if (s.status === 'paused') notes.push('Approved, but the user paused the session. It starts when they resume.')
      else if (!s.watching) notes.push('Approved, but the monitoring screen in Infra Companion is closed, so nothing runs. Ask the user to open MCP Installer.')
      else notes.push('Approved and queued behind another command.')
    }
    if (job.dto.status === 'running') notes.push('Still running. Call setup_status with from_line = next_line.')
    if (job.dto.status === 'denied') notes.push('The user declined this command. Do not retry it unless the user asks; adjust your plan or ask the user.')
    if (job.dto.status === 'stopped') notes.push(job.dto.detail ?? 'Stopped.')
    if (job.dto.status === 'timeout') notes.push(`${job.dto.detail ?? 'Timed out'}. If it needs longer, rerun with a larger timeout_minutes.`)
    if (job.dto.status === 'failed' && job.dto.detail && job.dto.exitCode === undefined) notes.push(job.dto.detail)
    if (job.edited !== null) notes.push(`The user edited the command before approving it. This ran instead: ${redactCommand(job.edited).text}`)
    if (skipped > 0) notes.push(`${skipped} earlier lines are no longer kept.`)
    if (cut) notes.push('Output was long; only the end is shown.')
    if (lines.length > 0 && redactOutput(lines.map((line) => line.text).join('\n')).redacted) notes.push('Some values that look like secrets were masked.')
    return [
      `job_id: ${job.dto.id}`,
      `status: ${status}`,
      ...(job.dto.exitCode !== undefined ? [`exit_code: ${job.dto.exitCode ?? 'unknown'}`] : []),
      `next_line: ${total}`,
      ...notes.map((note) => `note: ${note}`),
      '--- output ---',
      output
    ].join('\n')
  }

  /**
   * `setup_write_file`: đọc file đang có trên máy, dựng phần khác nhau, rồi đứng chờ người dùng duyệt
   * như một lệnh — nhưng LUÔN hỏi riêng, kể cả khi cả danh sách đã được duyệt: thứ cần nhìn là nội
   * dung, mà danh sách lệnh không có nội dung đó.
   */
  private async writeFileTool(
    live: Session | null,
    args: Record<string, unknown>,
    done: (result: McpToolResult, log?: Partial<McpActivityDto>) => SetupToolOutcome
  ): Promise<SetupToolOutcome> {
    const s = live && typeof args.host_id === 'string' && live.hostId === args.host_id ? live : null
    const path = typeof args.path === 'string' ? args.path.trim() : ''
    if (!s) return done(fail(NO_SESSION))
    const base = { hostId: s.hostId, hostLabel: s.hostLabel, command: `write ${path}`.slice(0, 600) }
    if (s.status === 'checking') return done(fail('The session is still checking root access. Call setup_get_task again in a few seconds.'), base)
    if (s.status === 'finishing') return done(fail('The session is ending.'), base)
    const pathError = checkSetupPath(path)
    if (pathError) return done(fail(pathError), { ...base, outcome: 'blocked' })
    if (typeof args.content !== 'string') return done(fail('The "content" argument is required (the whole new file).'), base)
    const content = args.content
    if (Buffer.byteLength(content, 'utf8') > SETUP_MAX_FILE_BYTES) return done(fail(`The file is too large (max ${SETUP_MAX_FILE_BYTES} bytes).`), { ...base, outcome: 'blocked' })
    if (content.includes('\u0000')) return done(fail('Only text files can be written.'), { ...base, outcome: 'blocked' })
    if (badPlaceholder(content)) return done(fail(`Malformed secret placeholder. ${PLACEHOLDER_HELP}`), base)
    const mode = args.mode === undefined || args.mode === null || args.mode === '' ? null : normalizeSetupMode(args.mode)
    if (args.mode !== undefined && args.mode !== null && args.mode !== '' && !mode) return done(fail('"mode" must be octal like "0644" or "0600" (no setuid bits).'), base)
    if (s.jobs.filter((job) => job.dto.status === 'awaiting').length >= MAX_AWAITING) {
      return done(fail(`Too many commands are waiting for approval (max ${MAX_AWAITING}). Wait for the user to answer them.`), base)
    }

    // Đọc hiện trạng TRƯỚC khi hỏi: người dùng duyệt phần khác nhau so với file thật, không phải so với rỗng
    const probe = await this.backend.run(s.hostId, setupFileProbeCommand(path), FIND_TIMEOUT_MS).catch(
      (error: unknown) => ({ ok: false, stdout: '', stderr: '', code: null, error: error instanceof Error ? error.message : String(error) }) as SetupExecResult
    )
    if (this.session !== s || isSetupSessionEnded(s.status)) return done(fail(NO_SESSION))
    if (!probe.ok) return done(fail(`Could not read the current file on the host: ${this.scrub(probe.error ?? (probe.stderr.trim() || `exit ${probe.code ?? '?'}`))}`), base)
    const found = parseSetupFileProbe(probe.stdout)
    if (!found) return done(fail('Could not read the current file on the host (it may be changing). Try again.'), base)
    if (found.state === 'no-dir') return done(fail(`The directory ${path.slice(0, path.lastIndexOf('/')) || '/'} does not exist. Create it with setup_run first (mkdir -p).`), base)
    if (found.state === 'not-regular') return done(fail(`${path} is a ${found.kind}, not a regular file. Write the real file instead.`), { ...base, outcome: 'blocked' })
    if (found.state === 'too-large') return done(fail(`The current file is too large to review (${found.size} bytes, max ${SETUP_MAX_FILE_BYTES}). Edit it with a command instead.`), base)
    if (found.state === 'file' && !isTextContent(found.content)) return done(fail('The current file is not a text file, so it cannot be reviewed. Edit it with a command instead.'), base)

    const before = found.state === 'file' ? found.content.toString('utf8') : ''
    if (found.state === 'file' && before === content && (mode === null || mode === found.mode)) {
      return done({ text: `${path} already has exactly this content. Nothing was written.` }, { ...base, detail: 'unchanged' })
    }

    const diff = diffSetupText(before, content)
    // Phần khác nhau đi ra giao diện + biên bản: che mật khẩu trông thấy được (của file cũ lẫn mới)
    const values = this.secretValues(s)
    const shown = diff.lines.map((line) => (line.kind === '@' ? line : { kind: line.kind, text: maskSetupSecrets(redactOutput(line.text).text, values) }))
    const stamp = new Date(this.backend.now()).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
    const token = randomBytes(4).toString('hex')
    const fileDto: SetupFileChangeDto = {
      path,
      newFile: found.state === 'new',
      mode,
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      added: diff.added,
      removed: diff.removed,
      diff: shown,
      diffTruncated: diff.truncated
    }
    const hazards = setupFileHazards(path)
    if (redactOutput(content).redacted) hazards.push('secret')
    const now = this.backend.now()
    s.seq += 1
    const job: Job = {
      dto: {
        id: randomUUID(),
        kind: 'file',
        file: fileDto,
        seq: s.seq,
        step: null,
        planIndex: null,
        command: `write ${path} (+${diff.added} -${diff.removed})`,
        hazards,
        status: 'awaiting',
        approvedBy: null,
        requestedAt: now,
        lines: 0,
        timeoutMinutes: Math.min(5, s.jobTimeoutMinutes)
      },
      raw: `write ${path}`,
      edited: null,
      out: [],
      dropped: 0,
      handle: null,
      timer: null,
      stopReason: null,
      pgidFile: setupPgidPath(s.marker, String(s.seq)),
      killing: null,
      secrets: findSetupSecrets(content),
      file: {
        path,
        content,
        mode,
        expect: found.state === 'file' ? { kind: 'same', sha256: createHash('sha256').update(found.content).digest('hex') } : { kind: 'new' },
        tmpPath: `${path}.infra-tmp-${token}`,
        backupPath: `${path}.infra-bak-${stamp}`
      }
    }
    const step = int(args.step)
    if (step !== undefined && step >= 1 && step <= s.plan.length) job.dto.step = step - 1
    s.jobs.push(job)
    this.backend.attention()
    this.refreshStatus(s)
    this.emit()
    this.pump()

    await this.waitUntil(() => isSetupJobFinal(job.dto.status), this.waitMs(args.wait_seconds))
    const outcome = job.dto.status === 'awaiting' ? 'pending' : job.dto.status === 'denied' ? 'denied' : job.dto.status === 'failed' || job.dto.status === 'timeout' ? 'error' : 'ok'
    const header = `file: ${path} (${fileDto.newFile ? 'new file' : 'changes'}: +${diff.added} -${diff.removed} lines)`
    return done(
      { text: `${header}\n${this.jobReport(s, job, 0)}`, isError: outcome === 'error' || outcome === 'denied' ? true : undefined },
      { ...base, outcome, detail: `#${job.dto.seq} ${job.dto.status}` }
    )
  }

  async callTool(name: string, args: Record<string, unknown>, client: string): Promise<SetupToolOutcome> {
    const done = (result: McpToolResult, log: Partial<McpActivityDto> = {}): SetupToolOutcome => ({ result, log: { outcome: result.isError ? 'error' : 'ok', ...log } })
    const current = this.session
    if (current && !setupKeyMatches(current.agentKey, args.session_key)) {
      // Phiên đã xong: với agent không có mã thì coi như không có phiên — không lộ job hay output cũ
      if (isSetupSessionEnded(current.status)) return done(fail(NO_SESSION))
      this.noteRejected(current, client)
      return done(fail(WRONG_KEY), { outcome: 'denied', detail: 'missing or wrong session_key' })
    }
    const live = current && !isSetupSessionEnded(current.status) ? current : null
    if (live) {
      live.agentClient = client
      live.lastAgentCallAt = this.backend.now()
    }

    switch (name) {
      case 'setup_get_task': {
        const s = live
        if (!s) return done(fail(NO_SESSION))
        this.emit()
        return done(
          json({
            host_id: s.hostId,
            host: s.hostLabel,
            status: s.status,
            note:
              s.status === 'checking'
                ? 'Still checking root access and inspecting the host. Call setup_get_task again in a few seconds.'
                : s.status === 'paused'
                  ? 'The user paused the session.'
                  : undefined,
            os: s.os ? `${s.os.name}` : undefined,
            root: s.rootMode,
            approval: s.approvalMode === 'plan' ? 'the user approves your plan once (setup_submit_plan); risky commands still ask' : 'the user approves every command',
            request: s.request,
            plan: { status: s.planStatus, steps: s.plan.map((step, index) => ({ step: index + 1, title: step.title, commands: step.commands.length })) },
            monitoring_screen_open: s.watching,
            secrets: this.secretDtos(s).map((secret) => ({ placeholder: `{{secret:${secret.name}}}`, has_value: secret.set })),
            expires_in_minutes: Math.max(0, Math.round((s.expiresAt - this.backend.now()) / 60_000)),
            default_timeout_minutes: s.jobTimeoutMinutes,
            commands: s.jobs.slice(-30).map((job) => ({
              job_id: job.dto.id,
              seq: job.dto.seq,
              status: job.dto.status === 'awaiting' ? 'waiting_for_approval' : job.dto.status,
              exit_code: job.dto.exitCode,
              command: job.dto.command
            }))
          })
        )
      }

      case 'setup_submit_plan': {
        const s = this.sessionFor(args.host_id)
        if (!s) return done(fail(NO_SESSION))
        if (s.status === 'checking') return done(fail('The session is still checking root access. Call setup_get_task again in a few seconds.'))
        const plan = sanitizeSetupPlan(args.steps, { maxSteps: SETUP_MAX_PLAN_STEPS, maxCommands: SETUP_MAX_PLAN_COMMANDS, maxCommandLength: SETUP_MAX_COMMAND_LENGTH })
        if (!plan.ok) return done(fail(plan.error), { hostId: s.hostId, hostLabel: s.hostLabel })
        s.plan = plan.steps
        s.planStatus = s.approvalMode === 'plan' ? 'awaiting' : 'recorded'
        this.sysLog(s, null, 'plan', s.planStatus)
        if (s.planStatus === 'awaiting') this.backend.attention()
        this.emit()
        await this.waitUntil(() => s.planStatus !== 'awaiting' || this.session !== s, this.waitMs(args.wait_seconds))
        // Đọc lại sau khi chờ: người dùng có thể đã duyệt / từ chối trong lúc đó
        const status = s.planStatus as SetupPlanStatus
        const count = plan.steps.reduce((sum, step) => sum + step.commands.length, 0)
        const log = { hostId: s.hostId, hostLabel: s.hostLabel, detail: `${plan.steps.length} steps · ${count} commands · ${status}` }
        if (status === 'recorded') return done({ text: 'Plan recorded. The user approves each command; run them with setup_run (pass step).' }, log)
        if (status === 'approved') return done({ text: 'Plan approved. Run the commands with setup_run (pass step); commands that match the plan run without asking again, risky ones still ask.' }, log)
        if (status === 'rejected') return done(fail('The user rejected the plan. Ask the user what to change, then submit a new plan.'), { ...log, outcome: 'denied' })
        return done(
          { text: 'The plan is waiting for the user to approve it in Infra Companion. Tell the user, then call setup_get_task to see plan.status (or just start with setup_run: commands from the plan wait for the approval).' },
          { ...log, outcome: 'pending' }
        )
      }

      case 'setup_run': {
        const s = this.sessionFor(args.host_id)
        const command = typeof args.command === 'string' ? args.command.trim() : ''
        const shown = redactCommand(command.slice(0, SETUP_MAX_COMMAND_LENGTH)).text
        if (!s) return done(fail(NO_SESSION), { command: shown || undefined })
        const base = { hostId: s.hostId, hostLabel: s.hostLabel, command: shown }
        if (s.status === 'checking') return done(fail('The session is still checking root access. Call setup_get_task again in a few seconds.'), base)
        if (s.status === 'finishing') return done(fail('The session is ending.'), base)
        if (!command) return done(fail('The "command" argument is required.'), base)
        if (command.length > SETUP_MAX_COMMAND_LENGTH) return done(fail(`Command is too long (max ${SETUP_MAX_COMMAND_LENGTH} characters).`), { ...base, outcome: 'blocked' })
        if (s.jobs.filter((job) => job.dto.status === 'awaiting').length >= MAX_AWAITING) {
          return done(fail(`Too many commands are waiting for approval (max ${MAX_AWAITING}). Wait for the user to answer them.`), base)
        }
        if (badPlaceholder(command)) return done(fail(`Malformed secret placeholder. ${PLACEHOLDER_HELP}`), base)

        const verdict = classifySetupCommand(command)
        const stepArg = int(args.step)
        const preferStep = stepArg !== undefined && stepArg >= 1 && stepArg <= s.plan.length ? stepArg - 1 : null
        const match = verdict.blocked ? null : matchPlanCommand(s.plan, s.jobs.map((job) => job.dto), command, preferStep)
        const timeout = Math.min(SETUP_MAX_JOB_TIMEOUT_MIN, Math.max(1, int(args.timeout_minutes) ?? s.jobTimeoutMinutes))
        const now = this.backend.now()
        s.seq += 1
        const job: Job = {
          dto: {
            id: randomUUID(),
            seq: s.seq,
            step: match?.step ?? preferStep,
            planIndex: match?.index ?? null,
            command: shown,
            hazards: verdict.hazards,
            status: 'awaiting',
            approvedBy: null,
            requestedAt: now,
            lines: 0,
            timeoutMinutes: timeout
          },
          raw: command,
          edited: null,
          out: [],
          dropped: 0,
          handle: null,
          timer: null,
          stopReason: null,
          pgidFile: setupPgidPath(s.marker, String(s.seq)),
          killing: null,
          secrets: findSetupSecrets(command),
          file: null
        }
        s.jobs.push(job)

        if (verdict.blocked) {
          job.dto.status = 'blocked'
          job.dto.detail = verdict.blocked
          job.dto.endedAt = now
          this.sysLog(s, job.dto.id, 'blocked', verdict.blocked)
          this.flushLog()
          this.emit()
          return done(fail(`Refused: ${verdict.blocked}. MCP Installer never runs this command.`), { ...base, outcome: 'blocked', detail: verdict.blocked })
        }

        // Bí mật chưa có giá trị thì người dùng phải điền rồi bấm duyệt — kế hoạch đã duyệt cũng không đủ
        const risky = verdict.hazards.some((hazard) => SETUP_ALWAYS_ASK.includes(hazard)) || this.missingSecrets(s, job).length > 0
        if (s.approvalMode === 'plan' && match && !risky && s.planStatus === 'approved') {
          job.dto.status = 'queued'
          job.dto.approvedBy = 'plan'
          this.sysLog(s, job.dto.id, 'approved-plan')
        } else {
          if (s.approvalMode === 'plan' && match && !risky && s.planStatus === 'awaiting') job.dto.waitingPlan = true
          this.backend.attention()
        }
        this.refreshStatus(s)
        this.emit()
        this.pump()

        await this.waitUntil(() => isSetupJobFinal(job.dto.status), this.waitMs(args.wait_seconds))
        const outcome = job.dto.status === 'awaiting' ? 'pending' : job.dto.status === 'denied' ? 'denied' : job.dto.status === 'failed' || job.dto.status === 'timeout' ? 'error' : 'ok'
        return done({ text: this.jobReport(s, job, 0), isError: outcome === 'error' || outcome === 'denied' ? true : undefined }, {
          ...base,
          outcome,
          detail: `#${job.dto.seq} ${job.dto.status}${job.dto.exitCode !== undefined ? ` · exit ${job.dto.exitCode ?? '?'}` : ''}`
        })
      }

      case 'setup_write_file':
        return this.writeFileTool(live, args, done)

      case 'setup_status': {
        const found = this.findJob(args.job_id)
        if (!found) return done(fail('Unknown job_id. Call setup_get_task to see the commands of the session.'))
        const { s, job } = found
        await this.waitUntil(() => isSetupJobFinal(job.dto.status), this.waitMs(args.wait_seconds))
        return done({ text: this.jobReport(s, job, int(args.from_line)) }, { hostId: s.hostId, hostLabel: s.hostLabel, command: job.dto.command, detail: `#${job.dto.seq} ${job.dto.status}` })
      }

      case 'setup_stop': {
        const found = this.findJob(args.job_id)
        if (!found) return done(fail('Unknown job_id.'))
        const { s, job } = found
        this.cancelJob(s, job, 'agent')
        this.refreshStatus(s)
        this.flushLog()
        this.emit()
        this.pump()
        await this.waitUntil(() => isSetupJobFinal(job.dto.status), 5_000)
        return done({ text: this.jobReport(s, job, job.dropped + job.out.length) }, { hostId: s.hostId, hostLabel: s.hostLabel, command: job.dto.command, detail: `#${job.dto.seq} stop` })
      }

      case 'setup_finish': {
        const s = this.sessionFor(args.host_id)
        if (!s) return done(fail(NO_SESSION))
        const busy = s.jobs.filter(ACTIVE_JOB).length
        if (busy > 0) return done(fail(`${busy} command(s) are still running or waiting for approval. Wait for them (setup_status) or stop them (setup_stop) first.`))
        const summary = typeof args.summary_markdown === 'string' ? args.summary_markdown.trim() : ''
        // Agent có chép lại mã phiên vào tóm tắt thì cũng không để nó vào biên bản
        if (summary) s.agentSummary = this.scrub(redactOutput(summary.slice(0, SUMMARY_MAX)).text).split(s.agentKey).join('[session key]')
        await this.end(s, 'finished')
        const dto = this.toDto(s)
        return done(
          {
            text: [
              'Setup finished. Root access for this host is withdrawn.',
              dto.reportPath ? `The report was saved in Infra Companion (${dto.reportPath.split(/[\\/]/).pop()}).` : `The report could not be saved: ${dto.error ?? 'unknown error'}.`,
              `Commands: ${dto.jobs.filter((job) => job.status === 'done').length} done, ${dto.jobs.filter((job) => job.status === 'failed' || job.status === 'timeout').length} failed.`,
              `Changed configuration files: ${dto.changedFiles.length}.`
            ].join('\n')
          },
          { hostId: s.hostId, hostLabel: s.hostLabel, detail: 'finished' }
        )
      }

      default:
        return done(fail(`Unknown tool: ${name}`))
    }
  }
}
