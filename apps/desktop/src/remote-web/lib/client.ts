import {
  REMOTE_CLOSE,
  REMOTE_IDLE_MS,
  REMOTE_MAX_SESSION_MS,
  REMOTE_WS_PATH,
  buildAuthMessage,
  buildPairMessage,
  generateSigningKeyPair,
  parseServerPlain,
  verifyHello,
  type RemoteByeReason,
  type RemotePairDenyReason,
  type RemoteServerSealedMsg,
  type SecureChannel
} from '@infra/shared'
import { clearDevice, loadDevice, saveDevice, type StoredDevice } from './storage'

/**
 * Phía điện thoại của giao thức (docs/PLAN-PHONE-REMOTE.md §3–§4): ghép, đăng nhập, PIN, gọi thao
 * tác, nhận sự kiện, tự nối lại.
 *
 * Tự nối lại CHỈ khi kết nối đứt bất thường (tắt màn hình, đổi mạng). Bị desktop ngắt có chủ ý
 * (hết phiên, bấm Ngắt, thu hồi) thì dừng và nói lý do. PIN chỉ nằm trong bộ nhớ trang, để nối lại
 * không phải gõ lại — và bị quên khi người dùng không chạm vào trang 15 phút, khi phiên hết hạn,
 * khi bị ngắt, hay quá 12 giờ kể từ lần vào đầu.
 */

export type OfflineReason =
  | 'network'
  | 'locked'
  | 'shutdown'
  | 'kicked'
  | 'expired'
  | 'busy'
  | 'protocol'
  | 'bad-desktop'
  | 'logout'
  | 'no-page'

export type Phase =
  | { k: 'boot' }
  | { k: 'unpaired' }
  | { k: 'pairing'; step: 'connecting' | 'waiting'; sas: string | null }
  | { k: 'pair-failed'; reason: RemotePairDenyReason | 'bad-desktop' | 'network' | 'locked' | 'storage' }
  | { k: 'connecting'; attempt: number }
  | { k: 'pin'; mode: 'enter' | 'set'; device: string; bad: { left: number; retryAt: number | null } | null; busy: boolean }
  | { k: 'ready'; desktop: string; device: string }
  | { k: 'offline'; reason: OfflineReason; retryAt: number | null }
  | { k: 'revoked' }

export class RemoteCallError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'RemoteCallError'
  }
}

interface Pending {
  resolve(value: unknown): void
  reject(error: unknown): void
  timer: ReturnType<typeof setTimeout>
}

interface Conn {
  ws: WebSocket
  mode: 'pair' | 'auth'
  channel: SecureChannel | null
  queue: Promise<void>
  /** Lý do đã biết trước khi socket đóng (tin `bye`, `pair-denied`…). */
  bye: RemoteByeReason | null
  denied: RemotePairDenyReason | null
  paired: boolean
  authFailed: boolean
  ended: boolean
}

const RETRY_STEPS_MS = [1000, 2000, 4000, 8000, 15000, 30000]
/** Quá chừng này lần (~10 phút) thì thôi tự thử, chờ người dùng bấm. */
const MAX_AUTO_RETRIES = 24
const SLOW_RETRY_MS = 15000
const CALL_TIMEOUT_MS = 20000

function wsUrl(): string {
  const url = new URL(REMOTE_WS_PATH, window.location.href)
  url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  url.hash = ''
  url.search = ''
  return url.toString()
}

export class RemoteClient {
  phase: Phase = { k: 'boot' }
  device: StoredDevice | null = null
  private conn: Conn | null = null
  private pin: string | null = null
  private firstReadyAt: number | null = null
  private lastTouch = Date.now()
  private attempt = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private reqSeq = 0
  private readonly pending = new Map<number, Pending>()
  private readonly phaseListeners = new Set<() => void>()
  private readonly eventListeners = new Map<string, Set<(data: unknown) => void>>()

  constructor() {
    const touch = (): void => {
      this.lastTouch = Date.now()
    }
    window.addEventListener('pointerdown', touch, { passive: true })
    window.addEventListener('keydown', touch, { passive: true })
    document.addEventListener('visibilitychange', () => {
      // Mở lại màn hình → nối lại ngay thay vì chờ hết nhịp thử
      if (document.visibilityState === 'visible' && this.phase.k === 'offline' && this.phase.reason === 'network') this.reconnectNow()
    })
  }

  // ── Đăng ký ─────────────────────────────────────────────────────────────────────────────

  subscribe(fn: () => void): () => void {
    this.phaseListeners.add(fn)
    return () => {
      this.phaseListeners.delete(fn)
    }
  }

  on(name: string, fn: (data: unknown) => void): () => void {
    let set = this.eventListeners.get(name)
    if (!set) {
      set = new Set()
      this.eventListeners.set(name, set)
    }
    set.add(fn)
    return () => {
      set?.delete(fn)
    }
  }

  private emit(name: string, data: unknown): void {
    for (const fn of this.eventListeners.get(name) ?? []) {
      try {
        fn(data)
      } catch (error) {
        console.error('[remote] listener failed', error)
      }
    }
  }

  private setPhase(phase: Phase): void {
    this.phase = phase
    for (const fn of this.phaseListeners) fn()
  }

  // ── Khởi động ───────────────────────────────────────────────────────────────────────────

  /** Chỉ nạp thiết bị đã ghép (không kết nối) — màn ghép cần biết để báo "sẽ thay thế". */
  async load(): Promise<StoredDevice | null> {
    this.device = await loadDevice()
    return this.device
  }

  /** Mở trang bình thường: đã ghép thì đăng nhập, chưa thì hiện hướng dẫn. */
  async start(): Promise<void> {
    await this.load()
    if (!this.device) return this.setPhase({ k: 'unpaired' })
    this.connectAuth()
  }

  // ── Ghép ────────────────────────────────────────────────────────────────────────────────

  async pair(secret: string, fingerprint: string, rawName: string): Promise<void> {
    this.stopConn()
    this.setPhase({ k: 'pairing', step: 'connecting', sas: null })
    let keys: CryptoKeyPair | null = null
    let desktopPub = ''
    let name = rawName
    const conn = this.openConn('pair', async (text) => {
      const msg = parseServerPlain(text)
      if (!msg) return this.fail(conn, 'protocol')
      if (msg.t === 'locked') return this.endPair(conn, 'locked')
      if (msg.t === 'hello') {
        if (!(await verifyHello(msg, { fingerprint }))) return this.endPair(conn, 'bad-desktop')
        // Khoá riêng sinh ra là non-extractable — không trang nào (kể cả trang này) xuất được byte của nó
        keys = await generateSigningKeyPair(false)
        desktopPub = msg.desktopPub
        const built = await buildPairMessage(msg, secret, keys.publicKey, rawName)
        name = built.msg.name
        conn.ws.send(JSON.stringify(built.msg))
        this.setPhase({ k: 'pairing', step: 'waiting', sas: built.sas })
        return
      }
      if (msg.t === 'pair-wait') return
      if (msg.t === 'pair-denied') {
        conn.denied = msg.reason
        return
      }
      if (msg.t === 'pair-ok' && keys) {
        try {
          const device: StoredDevice = { deviceId: msg.deviceId, privateKey: keys.privateKey, desktopPub, fingerprint, name, pairedAt: Date.now() }
          await saveDevice(device)
          this.device = device
          conn.paired = true
        } catch {
          this.endPair(conn, 'storage')
        }
      }
    })
  }

  private endPair(conn: Conn, reason: Extract<Phase, { k: 'pair-failed' }>['reason']): void {
    conn.ended = true
    conn.ws.close()
    if (this.conn === conn) this.conn = null
    this.setPhase({ k: 'pair-failed', reason })
  }

  // ── Đăng nhập ───────────────────────────────────────────────────────────────────────────

  private connectAuth(): void {
    const device = this.device
    if (!device) return this.setPhase({ k: 'unpaired' })
    this.stopConn()
    this.setPhase({ k: 'connecting', attempt: this.attempt })
    const conn = this.openConn('auth', async (text) => {
      // Khung mã hoá luôn là `{"s":…,"c":…}`; tin chưa mã hoá luôn có `t`
      if (conn.channel && text.startsWith('{"s"')) {
        const sealed = (await conn.channel.open(text)) as RemoteServerSealedMsg
        return this.onSealed(conn, sealed)
      }
      const msg = parseServerPlain(text)
      if (!msg) return this.fail(conn, 'protocol')
      if (msg.t === 'locked') {
        conn.bye = 'locked'
        return
      }
      if (msg.t === 'auth-fail') {
        conn.authFailed = true
        return
      }
      if (msg.t !== 'hello') return this.fail(conn, 'protocol')
      // Khoá desktop phải đúng khoá đã ghim — khác là có máy khác đứng giữa
      if (!(await verifyHello(msg, { desktopPub: device.desktopPub }))) return this.fail(conn, 'bad-desktop')
      const auth = await buildAuthMessage(msg, device.deviceId, device.privateKey)
      conn.channel = auth.channel
      conn.ws.send(JSON.stringify(auth.msg))
    })
  }

  private async onSealed(conn: Conn, msg: RemoteServerSealedMsg): Promise<void> {
    switch (msg.t) {
      case 'need-pin': {
        if (msg.mode === 'enter' && this.pin && this.mayReusePin()) {
          await this.sendSealed(conn, { t: 'pin', pin: this.pin })
          return
        }
        this.pin = null
        this.setPhase({ k: 'pin', mode: msg.mode, device: msg.device, bad: null, busy: false })
        return
      }
      case 'pin-bad':
        this.pin = null
        this.pendingPin = null
        if (msg.revoked) {
          await clearDevice()
          this.device = null
          return this.setPhase({ k: 'revoked' })
        }
        if (this.phase.k === 'pin') {
          this.setPhase({ ...this.phase, bad: { left: msg.left, retryAt: msg.retryAt }, busy: false })
        } else {
          this.setPhase({ k: 'pin', mode: 'enter', device: this.device?.name ?? '', bad: { left: msg.left, retryAt: msg.retryAt }, busy: false })
        }
        return
      case 'ready':
        if (this.pendingPin) this.pin = this.pendingPin
        this.pendingPin = null
        this.attempt = 0
        this.firstReadyAt ??= Date.now()
        this.setPhase({ k: 'ready', desktop: msg.desktop, device: this.device?.name ?? '' })
        this.emit('ready', null)
        return
      case 'res': {
        const entry = this.pending.get(msg.id)
        if (!entry) return
        this.pending.delete(msg.id)
        clearTimeout(entry.timer)
        if (msg.ok) entry.resolve(msg.data)
        else entry.reject(new RemoteCallError(msg.error))
        return
      }
      case 'evt':
        this.emit(msg.name, msg.data)
        return
      case 'bye':
        conn.bye = msg.reason
        return
    }
  }

  private pendingPin: string | null = null

  /** Gửi PIN (hoặc đặt PIN lần đầu). Chỉ nhớ nó sau khi desktop nói đúng. */
  async submitPin(pin: string): Promise<void> {
    const conn = this.conn
    if (!conn?.channel || this.phase.k !== 'pin') return
    this.pendingPin = pin
    this.setPhase({ ...this.phase, busy: true })
    await this.sendSealed(conn, { t: this.phase.mode === 'set' ? 'set-pin' : 'pin', pin })
  }

  private mayReusePin(): boolean {
    const now = Date.now()
    if (now - this.lastTouch >= REMOTE_IDLE_MS) return false
    return this.firstReadyAt === null || now - this.firstReadyAt < REMOTE_MAX_SESSION_MS
  }

  // ── Gọi thao tác ────────────────────────────────────────────────────────────────────────

  call<T>(op: string, args?: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
    const conn = this.conn
    if (!conn?.channel || this.phase.k !== 'ready') return Promise.reject(new RemoteCallError('offline'))
    const id = ++this.reqSeq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new RemoteCallError('timeout'))
      }, timeoutMs)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      this.sendSealed(conn, { t: 'req', id, op, ...(args !== undefined ? { args } : {}) }).catch(() => {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new RemoteCallError('offline'))
      })
    })
  }

  private async sendSealed(conn: Conn, message: unknown): Promise<void> {
    if (!conn.channel) throw new RemoteCallError('offline')
    const frame = await conn.channel.seal(message)
    if (conn.ws.readyState !== WebSocket.OPEN) throw new RemoteCallError('offline')
    conn.ws.send(frame)
  }

  // ── Người dùng chủ động ─────────────────────────────────────────────────────────────────

  /** Đăng xuất: báo desktop đóng phiên, quên PIN. Thiết bị vẫn ghép. */
  async logout(): Promise<void> {
    const conn = this.conn
    this.pin = null
    if (conn?.channel && conn.ws.readyState === WebSocket.OPEN) {
      conn.bye = 'logout'
      await this.sendSealed(conn, { t: 'bye' }).catch(() => undefined)
    }
    this.stopConn()
    this.setPhase({ k: 'offline', reason: 'logout', retryAt: null })
  }

  /** Quên thiết bị trên điện thoại này (người ở máy nên thu hồi nó ở desktop nữa). */
  async forget(): Promise<void> {
    await this.logout()
    await clearDevice()
    this.device = null
    this.firstReadyAt = null
    this.setPhase({ k: 'unpaired' })
  }

  reconnectNow(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.attempt = 0
    this.connectAuth()
  }

  // ── Kết nối ─────────────────────────────────────────────────────────────────────────────

  private openConn(mode: Conn['mode'], onText: (text: string) => Promise<void>): Conn {
    const ws = new WebSocket(wsUrl())
    const conn: Conn = { ws, mode, channel: null, queue: Promise.resolve(), bye: null, denied: null, paired: false, authFailed: false, ended: false }
    this.conn = conn
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return this.fail(conn, 'protocol')
      const text = event.data
      // Xử lý tuần tự: giải mã khung sau phải chờ khung trước (số thứ tự của kênh mã hoá)
      conn.queue = conn.queue.then(() => onText(text)).catch((error: unknown) => {
        console.error('[remote] message failed', error)
        this.fail(conn, 'protocol')
      })
    }
    ws.onclose = (event) => {
      void conn.queue.then(() => this.onClosed(conn, event.code))
    }
    return conn
  }

  private stopConn(): void {
    const conn = this.conn
    this.conn = null
    if (conn) {
      conn.ended = true
      if (conn.ws.readyState === WebSocket.OPEN || conn.ws.readyState === WebSocket.CONNECTING) conn.ws.close()
    }
    this.rejectAll('offline')
  }

  private fail(conn: Conn, reason: OfflineReason): void {
    if (conn.ended) return
    conn.ended = true
    conn.ws.close()
    if (this.conn === conn) this.conn = null
    this.rejectAll('offline')
    this.setPhase({ k: 'offline', reason, retryAt: null })
  }

  private rejectAll(code: string): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new RemoteCallError(code))
      this.pending.delete(id)
    }
  }

  private async onClosed(conn: Conn, code: number): Promise<void> {
    if (this.conn === conn) this.conn = null
    this.rejectAll('offline')
    if (conn.ended) return
    conn.ended = true
    this.emit('closed', null)

    if (conn.mode === 'pair') {
      if (conn.paired) {
        this.attempt = 0
        this.connectAuth()
        return
      }
      if (conn.denied) return this.setPhase({ k: 'pair-failed', reason: conn.denied })
      return this.setPhase({ k: 'pair-failed', reason: code === REMOTE_CLOSE.locked ? 'locked' : 'network' })
    }

    if (conn.authFailed || code === REMOTE_CLOSE.revoked || code === REMOTE_CLOSE.denied) {
      // Desktop không còn nhận thiết bị này (đã thu hồi / quên)
      await clearDevice()
      this.device = null
      this.pin = null
      return this.setPhase({ k: 'revoked' })
    }
    if (code === REMOTE_CLOSE.expired || conn.bye === 'idle' || conn.bye === 'max') {
      this.pin = null
      return this.setPhase({ k: 'offline', reason: 'expired', retryAt: null })
    }
    if (conn.bye === 'kicked') {
      this.pin = null
      return this.setPhase({ k: 'offline', reason: 'kicked', retryAt: null })
    }
    if (conn.bye === 'logout') return
    if (code === REMOTE_CLOSE.locked || conn.bye === 'locked') return this.retryLater('locked', SLOW_RETRY_MS)
    if (code === REMOTE_CLOSE.busy) return this.retryLater('busy', SLOW_RETRY_MS)
    if (code === REMOTE_CLOSE.protocol) return this.setPhase({ k: 'offline', reason: 'protocol', retryAt: null })
    if (code === REMOTE_CLOSE.shutdown || conn.bye === 'shutdown') return this.retryLater('shutdown', SLOW_RETRY_MS)
    // Đứt bất thường (tắt màn hình, đổi mạng, Cloudflare cắt) → thử lại dần thưa ra
    const delay = RETRY_STEPS_MS[Math.min(this.attempt, RETRY_STEPS_MS.length - 1)] ?? 30000
    this.attempt += 1
    if (this.attempt > MAX_AUTO_RETRIES) return this.setPhase({ k: 'offline', reason: 'network', retryAt: null })
    if (this.firstReadyAt !== null && Date.now() - this.firstReadyAt >= REMOTE_MAX_SESSION_MS) {
      this.pin = null
      return this.setPhase({ k: 'offline', reason: 'expired', retryAt: null })
    }
    this.retryLater('network', delay)
  }

  private retryLater(reason: OfflineReason, delay: number): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    const retryAt = Date.now() + delay
    this.setPhase({ k: 'offline', reason, retryAt })
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.phase.k === 'offline' && this.phase.retryAt === retryAt) this.connectAuth()
    }, delay)
  }
}

export const client = new RemoteClient()
