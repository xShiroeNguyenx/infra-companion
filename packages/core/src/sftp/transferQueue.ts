import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import type {
  TransferEvent,
  TransferJobDto,
  TransferJobStatus,
  TransferQueueSessionDto,
  TransferQueueSnapshotDto,
  TransferQueueSummaryDto
} from '@infra/shared'

/**
 * Hàng đợi truyền file SFTP — mốc 1: xếp hàng + tự thử lại + tốc độ/ETA.
 *
 * Nửa trên file là **hàm thuần** (chọn mục chạy tiếp, phân loại lỗi, tính tốc độ, tóm tắt) —
 * mọi quyết định nằm ở đó để test được không cần mạng. Nửa dưới là `TransferQueue`, lớp mỏng
 * giữ danh sách + hẹn giờ và gọi `run` do nơi dùng bơm vào (thật: `fastGet`/`fastPut`).
 *
 * CỐ Ý chưa có: tạm dừng / nối lại / huỷ mục đang truyền. `fastGet`/`fastPut` của ssh2 không
 * dừng giữa chừng được; làm thật phải viết lại đường truyền theo offset (mốc 2).
 */

/** Tổng số lượt chạy cho một file, tính cả lượt đầu. */
export const TRANSFER_MAX_ATTEMPTS = 3
/** Chờ bao lâu trước lượt thử lại thứ 1, thứ 2… (lượt quá danh sách dùng giá trị cuối). */
export const TRANSFER_RETRY_DELAYS_MS: readonly number[] = [2_000, 8_000]
/** Số file truyền song song trên MỘT phiên SFTP. */
export const TRANSFER_PER_SESSION = 2
/** Cửa sổ trung bình trượt để tính tốc độ. */
export const TRANSFER_SPEED_WINDOW_MS = 5_000
/** Giới hạn số dòng gửi sang giao diện cho mỗi phiên. */
export const TRANSFER_VISIBLE_PENDING = 60
export const TRANSFER_VISIBLE_FINISHED = 30

export interface QueueJob {
  id: string
  /** Thứ tự vào hàng đợi — quyết định ai chạy trước. */
  seq: number
  sessionId: string
  kind: TransferEvent['kind']
  /** Đường dẫn nguồn (remote nếu download, local nếu upload). */
  source: string
  /** Đường dẫn ĐÍCH đầy đủ của file. */
  target: string
  label: string
  total: number
  transferred: number
  status: TransferJobStatus
  /** Số lượt đã bắt đầu chạy. */
  attempts: number
  error?: string
  retryAt?: number
  finishedAt?: number
}

export interface QueueJobInput {
  sessionId: string
  kind: TransferEvent['kind']
  source: string
  target: string
  label: string
  total: number
}

// ── Hàm thuần ────────────────────────────────────────────────────────────────

const isFinished = (job: QueueJob): boolean => job.status === 'done' || job.status === 'error'

/** Hai mục trùng nhau khi cùng phiên, cùng chiều, cùng nguồn và cùng đích. */
export function jobKey(job: Pick<QueueJob, 'sessionId' | 'kind' | 'source' | 'target'>): string {
  const direction = job.kind === 'download' ? 'down' : 'up'
  return [job.sessionId, direction, job.source, job.target].join('\u0000')
}

/** Mục CHƯA xong trùng với mục định thêm — bấm → hai lần không được truyền một file hai lượt. */
export function findDuplicate(jobs: readonly QueueJob[], input: QueueJobInput): QueueJob | undefined {
  const key = jobKey(input)
  return jobs.find((job) => !isFinished(job) && jobKey(job) === key)
}

/**
 * Chọn các mục được bắt đầu ngay: theo thứ tự vào hàng, mỗi phiên tối đa `perSession` mục
 * chạy cùng lúc. Mục `waiting` chỉ đủ điều kiện khi đã tới giờ thử lại.
 */
export function pickRunnable(jobs: readonly QueueJob[], now: number, perSession = TRANSFER_PER_SESSION): QueueJob[] {
  const running = new Map<string, number>()
  for (const job of jobs) {
    if (job.status === 'running') running.set(job.sessionId, (running.get(job.sessionId) ?? 0) + 1)
  }
  const picked: QueueJob[] = []
  const candidates = jobs
    .filter((job) => job.status === 'queued' || (job.status === 'waiting' && (job.retryAt ?? 0) <= now))
    .sort((a, b) => a.seq - b.seq)
  for (const job of candidates) {
    const busy = running.get(job.sessionId) ?? 0
    if (busy >= perSession) continue
    running.set(job.sessionId, busy + 1)
    picked.push(job)
  }
  return picked
}

/**
 * Mốc sớm nhất trong TƯƠNG LAI có mục chờ thử lại tới giờ; null khi không có.
 *
 * Mục đã quá giờ mà chưa chạy (phiên đang kín chỗ) cố ý KHÔNG tính: nó sẽ được chọn khi một
 * mục khác chạy xong. Tính cả nó thì đồng hồ hẹn 0ms, chạy lại, vẫn kín chỗ, hẹn tiếp — một
 * vòng quay ăn CPU cho tới khi có chỗ trống.
 */
export function nextWakeAt(jobs: readonly QueueJob[], now: number): number | null {
  let earliest: number | null = null
  for (const job of jobs) {
    if (job.status !== 'waiting' || job.retryAt === undefined || job.retryAt <= now) continue
    if (earliest === null || job.retryAt < earliest) earliest = job.retryAt
  }
  return earliest
}

/** Mã lỗi của phiên đã đóng — gắn vào Error để hàng đợi biết thử lại là vô ích. */
export const SESSION_CLOSED_CODE = 'ESESSIONCLOSED'

/** Mã trạng thái SFTP không bao giờ tự hết: 2 không có file, 3 không có quyền, 8 không hỗ trợ. */
const PERMANENT_SFTP_STATUS = new Set([2, 3, 8])
/** Lỗi hệ file local mà chạy lại y nguyên vẫn sẽ lỗi. */
const PERMANENT_FS_CODES = new Set([
  'ENOENT',
  'EACCES',
  'EPERM',
  'ENOSPC',
  'EISDIR',
  'ENOTDIR',
  'EROFS',
  'ENAMETOOLONG',
  'EDQUOT',
  SESSION_CLOSED_CODE
])

/**
 * Lỗi nào đáng tự thử lại? Mặc định là CÓ (đứt gói, timeout, server bận), trừ những lỗi mà
 * chạy lại chắc chắn ra y hệt: thiếu quyền, không có file, đĩa đầy, phiên đã đóng.
 */
export function classifyTransferError(error: unknown): { message: string; retryable: boolean } {
  const message = error instanceof Error ? error.message : String(error)
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'number' && PERMANENT_SFTP_STATUS.has(code)) return { message, retryable: false }
  if (typeof code === 'string' && PERMANENT_FS_CODES.has(code)) return { message, retryable: false }
  return { message, retryable: true }
}

/** Thời gian chờ trước lượt thử lại, theo số lượt ĐÃ chạy (1 = vừa hỏng lượt đầu). */
export function retryDelayMs(attempts: number, delays: readonly number[] = TRANSFER_RETRY_DELAYS_MS): number {
  if (delays.length === 0) return 0
  const index = Math.min(Math.max(attempts, 1), delays.length) - 1
  return delays[index] ?? 0
}

/** Trạng thái mới của một mục vừa chạy hỏng: chờ thử lại, hoặc dừng hẳn ở `error`. */
export function failJob(
  job: QueueJob,
  error: unknown,
  now: number,
  maxAttempts = TRANSFER_MAX_ATTEMPTS,
  delays: readonly number[] = TRANSFER_RETRY_DELAYS_MS
): QueueJob {
  const { message, retryable } = classifyTransferError(error)
  if (retryable && job.attempts < maxAttempts) {
    return {
      ...job,
      status: 'waiting',
      error: message,
      // lượt sau truyền lại từ đầu (chưa có nối lại), nên tiến độ về 0
      transferred: 0,
      retryAt: now + retryDelayMs(job.attempts, delays)
    }
  }
  return { ...job, status: 'error', error: message, retryAt: undefined, finishedAt: now }
}

/**
 * Đo tốc độ bằng trung bình trượt. Nhận thời gian từ ngoài vào nên test không cần đồng hồ thật.
 * Chia cho khoảng thời gian thật sự đã đo (không phải cả cửa sổ), nếu không vài giây đầu sẽ
 * báo tốc độ thấp giả.
 */
export class SpeedMeter {
  private samples: Array<{ at: number; bytes: number }> = []
  private startedAt: number | null = null

  constructor(private readonly windowMs = TRANSFER_SPEED_WINDOW_MS) {}

  add(at: number, bytes: number): void {
    if (bytes <= 0) return
    this.startedAt ??= at
    this.samples.push({ at, bytes })
    this.trim(at)
  }

  /** Byte/giây tại thời điểm `now`; 0 khi chưa có mẫu nào trong cửa sổ. */
  bytesPerSec(now: number): number {
    this.trim(now)
    if (this.samples.length === 0 || this.startedAt === null) return 0
    const windowStart = Math.max(this.startedAt, now - this.windowMs)
    // sàn 1 giây: mẫu đầu tiên vừa tới không được thổi thành tốc độ khổng lồ
    const spanMs = Math.max(1_000, now - windowStart)
    const bytes = this.samples.reduce((sum, sample) => sum + sample.bytes, 0)
    return Math.round((bytes * 1_000) / spanMs)
  }

  /** Gọi khi phiên không còn gì đang truyền, để lượt sau không tính cả quãng nghỉ. */
  reset(): void {
    this.samples = []
    this.startedAt = null
  }

  private trim(now: number): void {
    const cutoff = now - this.windowMs
    while (this.samples.length > 0 && (this.samples[0]?.at ?? 0) < cutoff) this.samples.shift()
  }
}

/** Thời gian còn lại (ms); null khi không đo được tốc độ hoặc không còn gì để truyền. */
export function etaMs(remainingBytes: number, bytesPerSec: number): number | null {
  if (remainingBytes <= 0 || bytesPerSec <= 0) return null
  return Math.round((remainingBytes / bytesPerSec) * 1_000)
}

export interface CompletedCounters {
  downloads: number
  uploads: number
}

/** Gộp các mục của MỘT phiên thành số liệu cho dòng tiêu đề. */
export function summarize(
  jobs: readonly QueueJob[],
  bytesPerSec: number,
  completed: CompletedCounters = { downloads: 0, uploads: 0 }
): TransferQueueSummaryDto {
  const summary: TransferQueueSummaryDto = {
    queued: 0,
    running: 0,
    waiting: 0,
    done: 0,
    failed: 0,
    bytesDone: 0,
    bytesTotal: 0,
    bytesPerSec: 0,
    etaMs: null,
    completedDownloads: completed.downloads,
    completedUploads: completed.uploads
  }
  let remaining = 0
  for (const job of jobs) {
    if (job.status === 'error') summary.failed += 1
    else summary[job.status] += 1
    // mục đã lỗi hẳn không tính vào tổng: nó sẽ không bao giờ được truyền nốt
    if (job.status === 'error') continue
    summary.bytesTotal += job.total
    summary.bytesDone += Math.min(job.transferred, job.total)
    if (job.status !== 'done') remaining += Math.max(0, job.total - job.transferred)
  }
  summary.bytesPerSec = summary.running > 0 ? bytesPerSec : 0
  summary.etaMs = etaMs(remaining, summary.bytesPerSec)
  return summary
}

const STATUS_ORDER: Record<TransferJobStatus, number> = { running: 0, waiting: 1, queued: 2, error: 3, done: 4 }

/**
 * Chọn các dòng gửi sang giao diện: đang chạy → chờ thử lại → đang chờ (theo thứ tự vào hàng)
 * → lỗi → xong (mới nhất trước). Cắt bớt để kéo một thư mục vạn file không làm nghẽn IPC.
 */
export function visibleJobs(
  jobs: readonly QueueJob[],
  maxPending = TRANSFER_VISIBLE_PENDING,
  maxFinished = TRANSFER_VISIBLE_FINISHED
): { jobs: QueueJob[]; hidden: number } {
  const pending = jobs
    .filter((job) => !isFinished(job))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.seq - b.seq)
  const finished = jobs
    .filter(isFinished)
    .sort(
      (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (b.finishedAt ?? 0) - (a.finishedAt ?? 0) || b.seq - a.seq
    )
  const shown = [...pending.slice(0, maxPending), ...finished.slice(0, maxFinished)]
  return { jobs: shown, hidden: jobs.length - shown.length }
}

export function toJobDto(job: QueueJob, maxAttempts = TRANSFER_MAX_ATTEMPTS): TransferJobDto {
  return {
    id: job.id,
    sessionId: job.sessionId,
    kind: job.kind,
    label: job.label,
    transferred: job.transferred,
    total: job.total,
    status: job.status,
    attempt: job.attempts,
    maxAttempts,
    error: job.error,
    retryAt: job.status === 'waiting' ? job.retryAt : undefined
  }
}

// ── Bộ chạy ──────────────────────────────────────────────────────────────────

export interface TransferQueueOptions {
  /** Truyền MỘT file. Gọi `onProgress(byte đã truyền)` trong lúc chạy; reject khi lỗi. */
  run: (job: Readonly<QueueJob>, onProgress: (transferred: number) => void) => Promise<void>
  now?: () => number
  perSession?: number
  maxAttempts?: number
  retryDelaysMs?: readonly number[]
  /** Khoảng gộp các lần phát `change` (tiến độ tới hàng chục lần mỗi giây). */
  emitIntervalMs?: number
}

export interface TransferQueueEvents {
  change: [TransferQueueSnapshotDto]
}

export class TransferQueue extends EventEmitter<TransferQueueEvents> {
  private jobs: QueueJob[] = []
  private seq = 0
  private readonly meters = new Map<string, SpeedMeter>()
  private readonly completed = new Map<string, CompletedCounters>()
  /** Lượt chạy hiện hành của từng mục — kết quả của lượt cũ (mục đã bị gỡ/đổi) sẽ bị bỏ qua. */
  private readonly runTokens = new Map<string, symbol>()
  private emitTimer: NodeJS.Timeout | null = null
  private wakeTimer: NodeJS.Timeout | null = null
  private disposed = false

  private readonly run: TransferQueueOptions['run']
  private readonly now: () => number
  private readonly perSession: number
  private readonly maxAttempts: number
  private readonly retryDelaysMs: readonly number[]
  private readonly emitIntervalMs: number

  constructor(options: TransferQueueOptions) {
    super()
    this.run = options.run
    this.now = options.now ?? Date.now
    this.perSession = options.perSession ?? TRANSFER_PER_SESSION
    this.maxAttempts = options.maxAttempts ?? TRANSFER_MAX_ATTEMPTS
    this.retryDelaysMs = options.retryDelaysMs ?? TRANSFER_RETRY_DELAYS_MS
    this.emitIntervalMs = options.emitIntervalMs ?? 150
  }

  /** Thêm một file. Trùng với mục chưa xong thì không thêm, trả `duplicate: true`. */
  add(input: QueueJobInput): { id: string; duplicate: boolean } {
    const existing = findDuplicate(this.jobs, input)
    if (existing) return { id: existing.id, duplicate: true }
    const job: QueueJob = {
      ...input,
      id: randomUUID(),
      seq: this.seq++,
      transferred: 0,
      status: 'queued',
      attempts: 0
    }
    this.jobs.push(job)
    this.pump()
    this.scheduleEmit()
    return { id: job.id, duplicate: false }
  }

  /** Đưa một mục đã lỗi về hàng chờ, tính lại lượt thử từ đầu. */
  retry(jobId: string): void {
    const job = this.jobs.find((item) => item.id === jobId)
    if (!job || job.status !== 'error') return
    this.requeue(job)
    this.pump()
    this.scheduleEmit()
  }

  retryFailed(sessionId: string): void {
    for (const job of this.jobs) {
      if (job.sessionId === sessionId && job.status === 'error') this.requeue(job)
    }
    this.pump()
    this.scheduleEmit()
  }

  /** Bỏ một mục. Mục đang truyền KHÔNG bỏ được — trả false. */
  remove(jobId: string): boolean {
    const job = this.jobs.find((item) => item.id === jobId)
    if (!job || job.status === 'running') return false
    this.jobs = this.jobs.filter((item) => item.id !== jobId)
    this.rearmWake()
    this.scheduleEmit()
    return true
  }

  clearFinished(sessionId: string): void {
    this.jobs = this.jobs.filter((job) => job.sessionId !== sessionId || !isFinished(job))
    this.scheduleEmit()
  }

  /**
   * Phiên đã đóng: mọi mục chưa xong của nó dừng ở `error` ngay, không thử lại. Phát `change`
   * tức thì để màn hình còn mở kịp thấy, rồi gỡ sạch dữ liệu của phiên.
   */
  closeSession(sessionId: string, message: string): void {
    const now = this.now()
    let touched = false
    for (const job of this.jobs) {
      if (job.sessionId !== sessionId || isFinished(job)) continue
      this.runTokens.delete(job.id)
      Object.assign(job, { status: 'error', error: message, retryAt: undefined, finishedAt: now })
      touched = true
    }
    if (touched) this.emitNow()
    const had = this.jobs.some((job) => job.sessionId === sessionId)
    this.jobs = this.jobs.filter((job) => job.sessionId !== sessionId)
    this.meters.delete(sessionId)
    this.completed.delete(sessionId)
    this.rearmWake()
    if (had) this.scheduleEmit()
  }

  snapshot(): TransferQueueSnapshotDto {
    const now = this.now()
    const bySession = new Map<string, QueueJob[]>()
    for (const job of this.jobs) {
      const list = bySession.get(job.sessionId)
      if (list) list.push(job)
      else bySession.set(job.sessionId, [job])
    }
    const sessions: Record<string, TransferQueueSessionDto> = {}
    for (const [sessionId, list] of bySession) {
      const speed = this.meters.get(sessionId)?.bytesPerSec(now) ?? 0
      const visible = visibleJobs(list)
      sessions[sessionId] = {
        summary: summarize(list, speed, this.completed.get(sessionId)),
        jobs: visible.jobs.map((job) => toJobDto(job, this.maxAttempts)),
        hidden: visible.hidden
      }
    }
    // phiên đã dọn hết danh sách vẫn phải báo bộ đếm, nếu không lần xong kế tiếp sẽ bị đọc sai
    for (const [sessionId, counters] of this.completed) {
      sessions[sessionId] ??= { summary: summarize([], 0, counters), jobs: [], hidden: 0 }
    }
    return { sessions }
  }

  /** Phát `change` ngay (không đợi gộp) — cho test và cho lúc đóng phiên. */
  emitNow(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer)
      this.emitTimer = null
    }
    if (!this.disposed) this.emit('change', this.snapshot())
  }

  dispose(): void {
    this.disposed = true
    if (this.emitTimer) clearTimeout(this.emitTimer)
    if (this.wakeTimer) clearTimeout(this.wakeTimer)
    this.emitTimer = null
    this.wakeTimer = null
    this.runTokens.clear()
    this.jobs = []
  }

  // ── nội bộ ──

  private requeue(job: QueueJob): void {
    Object.assign(job, {
      status: 'queued',
      attempts: 0,
      transferred: 0,
      error: undefined,
      retryAt: undefined,
      finishedAt: undefined
    })
  }

  /** Bắt đầu mọi mục đủ điều kiện, rồi hẹn giờ cho mục đang chờ thử lại. */
  private pump(): void {
    if (this.disposed) return
    for (const job of pickRunnable(this.jobs, this.now(), this.perSession)) this.start(job)
    this.rearmWake()
  }

  private start(job: QueueJob): void {
    const token = Symbol(job.id)
    this.runTokens.set(job.id, token)
    Object.assign(job, { status: 'running', attempts: job.attempts + 1, transferred: 0, retryAt: undefined })
    const isCurrent = (): boolean => this.runTokens.get(job.id) === token

    const onProgress = (transferred: number): void => {
      if (!isCurrent()) return
      this.advance(job, transferred)
      this.scheduleEmit()
    }

    // Bọc trong Promise.resolve().then để `run` ném đồng bộ cũng đi vào nhánh lỗi
    void Promise.resolve()
      .then(() => this.run(job, onProgress))
      .then(
        () => {
          if (!isCurrent()) return
          this.runTokens.delete(job.id)
          this.advance(job, job.total)
          Object.assign(job, { status: 'done', error: undefined, finishedAt: this.now() })
          const counters = this.completed.get(job.sessionId) ?? { downloads: 0, uploads: 0 }
          if (job.kind === 'download') counters.downloads += 1
          else counters.uploads += 1
          this.completed.set(job.sessionId, counters)
          this.afterSettle(job.sessionId)
        },
        (error: unknown) => {
          if (!isCurrent()) return
          this.runTokens.delete(job.id)
          Object.assign(job, failJob(job, error, this.now(), this.maxAttempts, this.retryDelaysMs))
          this.afterSettle(job.sessionId)
        }
      )
  }

  /** Ghi tiến độ và nạp phần byte vừa tăng vào đồng hồ tốc độ của phiên. */
  private advance(job: QueueJob, transferred: number): void {
    const delta = transferred - job.transferred
    if (delta <= 0) return
    job.transferred = transferred
    let meter = this.meters.get(job.sessionId)
    if (!meter) {
      meter = new SpeedMeter()
      this.meters.set(job.sessionId, meter)
    }
    meter.add(this.now(), delta)
  }

  private afterSettle(sessionId: string): void {
    this.pump()
    // hết việc đang chạy thì xoá mẫu cũ: lượt sau không được tính cả quãng nghỉ vào tốc độ
    if (!this.jobs.some((job) => job.sessionId === sessionId && job.status === 'running')) {
      this.meters.get(sessionId)?.reset()
    }
    this.scheduleEmit()
  }

  private rearmWake(): void {
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer)
      this.wakeTimer = null
    }
    if (this.disposed) return
    const at = nextWakeAt(this.jobs, this.now())
    if (at === null) return
    this.wakeTimer = setTimeout(
      () => {
        this.wakeTimer = null
        this.pump()
        this.scheduleEmit()
      },
      Math.max(0, at - this.now())
    )
    this.wakeTimer.unref()
  }

  private scheduleEmit(): void {
    if (this.disposed || this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      if (!this.disposed) this.emit('change', this.snapshot())
    }, this.emitIntervalMs)
    this.emitTimer.unref()
  }
}
