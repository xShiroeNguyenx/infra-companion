import {
  REMOTE_TERM_BACKLOG_CHARS,
  REMOTE_TERM_MAX_COLS,
  REMOTE_TERM_MAX_PER_DEVICE,
  REMOTE_TERM_MAX_ROWS,
  REMOTE_TERM_MIN_COLS,
  REMOTE_TERM_MIN_ROWS,
  checkRemoteCommand,
  remoteCommandGate,
  typePhraseMatches,
  type RemoteCommandReason,
  type RemoteEventName,
  type RemoteHostAccess,
  type RemoteTermAttachResult,
  type RemoteTermInfo,
  type RemoteTermStatus
} from '@infra/shared'
import { classifyMcpCommand } from '../mcp/commandPolicy'
import { RemoteOpError } from './gateway'

/**
 * Terminal do điện thoại mở (giai đoạn 4 — docs/PLAN-PHONE-REMOTE.md §5).
 *
 * Phiên SSH thật vẫn nằm trong `SessionManager` của main và hiện ở desktop thành tab 📱; lớp này chỉ
 * giữ phần riêng của điện thoại:
 *  - **cách ly theo thiết bị**: điện thoại B không đọc/gõ được phiên của điện thoại A, kể cả khi
 *    đoán được id;
 *  - **backlog**: điện thoại tắt màn hình là rớt WebSocket; nối lại thì phát lại output gần nhất;
 *  - **gom output**: SSH đẩy từng mẩu vài byte, mỗi mẩu một khung mã hoá là phí — gom theo nhịp,
 *    và một lệnh xả output quá nhanh thì bỏ bớt phần đầu thay vì dồn ứ trên đường truyền.
 */

export interface RemoteTermOwner {
  /** Id kết nối của gateway (`RemoteSessionInfo.id`). */
  id: string
  deviceId: string
  deviceName: string
}

export interface RemoteTermHubDeps {
  /** Mở phiên SSH; ném lỗi khi không mở được (thiếu mật khẩu, host lạ…). */
  create(input: { hostId: string; cols: number; rows: number; owner: RemoteTermOwner }): Promise<{ sid: string; title: string }>
  write(sid: string, data: string): void
  resize(sid: string, cols: number, rows: number): void
  kill(sid: string): void
  /** Đẩy một sự kiện tới đúng một kết nối. */
  push(connId: string, name: RemoteEventName, data: unknown): void
  /**
   * Đẩy tới MỌI kết nối của thiết bị chủ phiên — cho `term.status`/`term.exit`, để danh sách phiên trên
   * điện thoại đúng cả với phiên đang không xem. Không có thì chỉ người đang xem nhận.
   */
  pushDevice?: (deviceId: string, name: RemoteEventName, data: unknown) => void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  now?: () => number
  flushMs?: number
  /** Một lần đẩy cho một phiên tối đa chừng này ký tự; dư thì bỏ phần đầu. */
  flushMaxChars?: number
  backlogChars?: number
  maxPerDevice?: number
}

interface HubTerm {
  sid: string
  hostId: string
  deviceId: string
  title: string
  status: RemoteTermStatus
  cols: number
  rows: number
  raw: boolean
  startedAt: number
  backlog: string
  pending: string
  trimmed: boolean
  attached: Set<string>
}

export const REMOTE_TERM_TRIM_MARK = '\r\n\x1b[2m[… output trimmed …]\x1b[0m\r\n'

/**
 * Giữ `max` ký tự cuối, cắt ở đầu dòng kế tiếp nếu có (đỡ cắt giữa một chuỗi escape) — không thấy
 * xuống dòng trong phần giữ lại thì cắt cứng.
 */
export function keepTail(text: string, max: number): string {
  if (text.length <= max) return text
  const from = text.length - max
  const nl = text.indexOf('\n', from)
  return nl === -1 || nl === text.length - 1 ? text.slice(from) : text.slice(nl + 1)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

export class RemoteTerminalHub {
  private readonly terms = new Map<string, HubTerm>()
  /** Tăng khi thiết bị bị thu hồi / tính năng tắt — `open` đang chờ thì biết mà huỷ phiên vừa mở. */
  private readonly epochs = new Map<string, number>()
  private epochAll = 0
  private timer: unknown = null
  private readonly flushMs: number
  private readonly flushMaxChars: number
  private readonly backlogChars: number
  private readonly maxPerDevice: number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void
  private readonly now: () => number

  constructor(private readonly deps: RemoteTermHubDeps) {
    this.flushMs = deps.flushMs ?? 30
    this.flushMaxChars = deps.flushMaxChars ?? 64_000
    this.backlogChars = deps.backlogChars ?? REMOTE_TERM_BACKLOG_CHARS
    this.maxPerDevice = deps.maxPerDevice ?? REMOTE_TERM_MAX_PER_DEVICE
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.now = deps.now ?? Date.now
  }

  // ── Điện thoại gọi ──────────────────────────────────────────────────────────────────────

  async open(owner: RemoteTermOwner, hostId: string, cols: number, rows: number): Promise<RemoteTermAttachResult> {
    this.pruneExited(owner.deviceId)
    if (this.ofDevice(owner.deviceId).length >= this.maxPerDevice) throw new RemoteOpError('too-many-terms')
    const size = { cols: clamp(cols, REMOTE_TERM_MIN_COLS, REMOTE_TERM_MAX_COLS), rows: clamp(rows, REMOTE_TERM_MIN_ROWS, REMOTE_TERM_MAX_ROWS) }
    const epoch = this.epochOf(owner.deviceId)
    const { sid, title } = await this.deps.create({ hostId, ...size, owner })
    if (this.epochOf(owner.deviceId) !== epoch) {
      // Bị thu hồi / tắt tính năng trong lúc đang kết nối → phiên này không còn chủ
      this.deps.kill(sid)
      throw new RemoteOpError('revoked')
    }
    const term: HubTerm = {
      sid,
      hostId,
      deviceId: owner.deviceId,
      title,
      status: 'connecting',
      ...size,
      raw: false,
      startedAt: this.now(),
      backlog: '',
      pending: '',
      trimmed: false,
      attached: new Set([owner.id])
    }
    this.terms.set(sid, term)
    return { info: this.info(term), backlog: '' }
  }

  attach(owner: RemoteTermOwner, sid: string): RemoteTermAttachResult {
    const term = this.mine(owner, sid)
    // Phần đang chờ đẩy đã nằm trong backlog → đẩy cho người đang xem TRƯỚC khi thêm người mới,
    // nếu không người mới nhận nó hai lần (một lần trong backlog, một lần qua `term.data`).
    this.flushTerm(term)
    term.attached.add(owner.id)
    return { info: this.info(term), backlog: term.backlog }
  }

  detach(owner: RemoteTermOwner, sid: string): void {
    this.mine(owner, sid).attached.delete(owner.id)
  }

  /** Kết nối đóng (tắt màn hình, rớt mạng, hết phiên) — phiên SSH vẫn chạy để nối lại. */
  detachConnection(connId: string): void {
    for (const term of this.terms.values()) term.attached.delete(connId)
  }

  list(deviceId: string): RemoteTermInfo[] {
    return this.ofDevice(deviceId)
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((t) => this.info(t))
  }

  /** Thông tin một phiên của thiết bị — main dùng để biết host nào trước khi phân loại lệnh. */
  get(owner: RemoteTermOwner, sid: string): RemoteTermInfo {
    return this.info(this.mine(owner, sid))
  }

  resize(owner: RemoteTermOwner, sid: string, cols: number, rows: number): RemoteTermInfo {
    const term = this.live(owner, sid)
    const nextCols = clamp(cols, REMOTE_TERM_MIN_COLS, REMOTE_TERM_MAX_COLS)
    const nextRows = clamp(rows, REMOTE_TERM_MIN_ROWS, REMOTE_TERM_MAX_ROWS)
    if (nextCols !== term.cols || nextRows !== term.rows) {
      term.cols = nextCols
      term.rows = nextRows
      this.deps.resize(sid, nextCols, nextRows)
    }
    return this.info(term)
  }

  write(owner: RemoteTermOwner, sid: string, data: string): void {
    this.live(owner, sid)
    this.deps.write(sid, data)
  }

  setRaw(owner: RemoteTermOwner, sid: string, on: boolean): RemoteTermInfo {
    const term = this.live(owner, sid)
    term.raw = on
    return this.info(term)
  }

  close(owner: RemoteTermOwner, sid: string): void {
    const term = this.mine(owner, sid)
    this.drop(term, 'closed')
  }

  // ── Main gọi ────────────────────────────────────────────────────────────────────────────

  /** Thiết bị bị thu hồi → mọi phiên của nó đóng luôn (kể cả phiên đang kết nối dở). */
  closeDevice(deviceId: string): void {
    this.epochs.set(deviceId, (this.epochs.get(deviceId) ?? 0) + 1)
    for (const term of this.ofDevice(deviceId)) this.drop(term, 'revoked')
  }

  /**
   * Host không còn được chia sẻ (người ở máy đặt lại "Ẩn") → đóng terminal tới nó: điện thoại đang
   * xem sẽ không nhận thêm output của một host nó đã hết quyền thấy.
   */
  retainHosts(visible: ReadonlySet<string>): void {
    for (const term of [...this.terms.values()]) if (!visible.has(term.hostId)) this.drop(term, 'no-access')
  }

  /** Tắt tính năng → đóng mọi phiên do điện thoại mở. */
  closeAll(): void {
    this.epochAll += 1
    for (const term of [...this.terms.values()]) this.drop(term, 'shutdown')
    if (this.timer !== null) this.clearTimer(this.timer)
    this.timer = null
  }

  owns(sid: string): boolean {
    return this.terms.has(sid)
  }

  /** Mọi phiên đang chạy (cho thanh trạng thái / log) — không lọc theo thiết bị. */
  liveCount(): number {
    let count = 0
    for (const term of this.terms.values()) if (term.status !== 'exited') count += 1
    return count
  }

  onData(sid: string, data: string): void {
    const term = this.terms.get(sid)
    if (!term) return
    term.backlog = keepTail(term.backlog + data, this.backlogChars)
    if (term.attached.size === 0) return
    term.pending += data
    if (term.pending.length > this.flushMaxChars) {
      term.pending = keepTail(term.pending, this.flushMaxChars)
      term.trimmed = true
    }
    this.scheduleFlush()
  }

  onStatus(sid: string, status: Exclude<RemoteTermStatus, 'exited'>): void {
    const term = this.terms.get(sid)
    if (!term || term.status === 'exited' || term.status === status) return
    term.status = status
    this.flushTerm(term)
    this.pushState(term, 'term.status', { sid, status })
  }

  /** Phiên kết thúc (shell thoát, mất kết nối, đóng tab ở desktop) — giữ lại để điện thoại còn đọc. */
  onExit(sid: string, reason: string | null): void {
    const term = this.terms.get(sid)
    if (!term || term.status === 'exited') return
    term.status = 'exited'
    term.raw = false
    this.flushTerm(term)
    this.pushState(term, 'term.exit', { sid, reason })
  }

  // ── Nội bộ ──────────────────────────────────────────────────────────────────────────────

  private epochOf(deviceId: string): string {
    return `${this.epochAll}:${this.epochs.get(deviceId) ?? 0}`
  }

  private ofDevice(deviceId: string): HubTerm[] {
    return [...this.terms.values()].filter((t) => t.deviceId === deviceId)
  }

  /** Phiên đã thoát không tính vào giới hạn — bỏ cái cũ nhất đi nhường chỗ. */
  private pruneExited(deviceId: string): void {
    const mine = this.ofDevice(deviceId)
    if (mine.length < this.maxPerDevice) return
    for (const term of mine.filter((t) => t.status === 'exited').sort((a, b) => a.startedAt - b.startedAt)) {
      this.terms.delete(term.sid)
      if (this.ofDevice(deviceId).length < this.maxPerDevice) return
    }
  }

  /** Không thuộc thiết bị này thì trả lỗi y như không tồn tại — không lộ là id đó có thật. */
  private mine(owner: RemoteTermOwner, sid: string): HubTerm {
    const term = this.terms.get(sid)
    if (!term || term.deviceId !== owner.deviceId) throw new RemoteOpError('no-term')
    return term
  }

  private live(owner: RemoteTermOwner, sid: string): HubTerm {
    const term = this.mine(owner, sid)
    if (term.status === 'exited') throw new RemoteOpError('term-exited')
    return term
  }

  private drop(term: HubTerm, reason: string): void {
    this.terms.delete(term.sid)
    if (term.status !== 'exited') this.deps.kill(term.sid)
    this.flushTerm(term)
    this.pushState(term, 'term.exit', { sid: term.sid, reason, closed: true })
  }

  private info(term: HubTerm): RemoteTermInfo {
    return {
      sid: term.sid,
      hostId: term.hostId,
      title: term.title,
      status: term.status,
      cols: term.cols,
      rows: term.rows,
      raw: term.raw,
      startedAt: term.startedAt
    }
  }

  private pushTo(term: HubTerm, name: RemoteEventName, data: unknown): void {
    for (const connId of term.attached) this.deps.push(connId, name, data)
  }

  private pushState(term: HubTerm, name: RemoteEventName, data: unknown): void {
    if (this.deps.pushDevice) this.deps.pushDevice(term.deviceId, name, data)
    else this.pushTo(term, name, data)
  }

  private scheduleFlush(): void {
    if (this.timer !== null) return
    this.timer = this.setTimer(() => {
      this.timer = null
      for (const term of this.terms.values()) this.flushTerm(term)
    }, this.flushMs)
  }

  private flushTerm(term: HubTerm): void {
    if (!term.pending) return
    const data = term.trimmed ? REMOTE_TERM_TRIM_MARK + term.pending : term.pending
    term.pending = ''
    term.trimmed = false
    this.pushTo(term, 'term.data', { sid: term.sid, data })
  }
}

// ── Lệnh từ ô lệnh ──────────────────────────────────────────────────────────────────────────

export type RemoteCommandDecision =
  | { action: 'run'; command: string }
  | { action: 'confirm'; reason: RemoteCommandReason | null; typePhrase: string | null }
  | { action: 'invalid'; reason: 'empty' | 'too-long' | 'control' }
  | { action: 'denied'; reason: 'no-access' | 'view-only' | 'phrase-mismatch' }

/**
 * Lệnh gõ ở ô lệnh trên điện thoại có được chạy không. Điện thoại tự hỏi người dùng rồi gửi lại với
 * `confirmed`; main vẫn phân loại lại từ đầu — không tin cờ nào điện thoại tự nói về lệnh.
 */
export function decideRemoteCommand(input: {
  access: RemoteHostAccess | undefined
  production: boolean
  hostLabel: string
  command: string
  confirmed: boolean
  typed: string
}): RemoteCommandDecision {
  const checked = checkRemoteCommand(input.command)
  if (!checked.ok) return { action: 'invalid', reason: checked.reason }
  const gate = remoteCommandGate({
    access: input.access,
    verdict: classifyMcpCommand(checked.command),
    production: input.production,
    hostLabel: input.hostLabel
  })
  if (gate.run === 'denied') return { action: 'denied', reason: gate.reason }
  if (gate.run === 'now') return { action: 'run', command: checked.command }
  if (!input.confirmed) return { action: 'confirm', reason: gate.reason ?? null, typePhrase: gate.typePhrase ?? null }
  if (gate.typePhrase !== undefined && !typePhraseMatches(input.typed, gate.typePhrase)) {
    return { action: 'denied', reason: 'phrase-mismatch' }
  }
  return { action: 'run', command: checked.command }
}
