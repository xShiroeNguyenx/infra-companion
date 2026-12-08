import { randomUUID } from 'node:crypto'
import {
  PAIR_TTL_MS,
  PIN_LOCK_INITIAL,
  REMOTE_CLOSE,
  REMOTE_IDLE_MS,
  REMOTE_MAX_SESSION_MS,
  REMOTE_PIN_REVOKE_AT,
  REMOTE_PROTOCOL_VERSION,
  RemoteProtocolError,
  SecureChannel,
  applyPinAttempt,
  authTranscript,
  b64uDecode,
  checkPairOffer,
  deriveSessionKeys,
  exportPublicKey,
  generateEphemeralKeyPair,
  helloTranscript,
  isValidRemotePin,
  keyFingerprint,
  normalizeDeviceName,
  pairSasCode,
  pairTranscript,
  parseClientOpening,
  parseClientSealed,
  pinAttemptAllowed,
  randomToken,
  remoteSessionExpiry,
  signBytes,
  verifyBytes,
  verifyPairMac,
  type PairOfferState,
  type PinLockState,
  type RemoteAuthMsg,
  type RemoteByeReason,
  type RemoteClientSealedMsg,
  type RemotePairDenyReason,
  type RemotePairMsg,
  type RemoteServerPlainMsg,
  type RemoteServerSealedMsg
} from '@infra/shared'

/**
 * Phía desktop của giao thức điều khiển từ điện thoại (docs/PLAN-PHONE-REMOTE.md §3–§4).
 *
 * Không biết gì về WebSocket hay vault: nhận chuỗi, trả chuỗi qua `RemoteTransport`, đọc/ghi thiết
 * bị qua `RemoteDeviceStore`, hỏi người ở máy qua `approvePairing`. Nhờ vậy test lái được toàn bộ
 * bằng chính mã phía điện thoại (`remoteWire.ts`), không cần mạng.
 *
 * Nguyên tắc khi có gì sai: KHÔNG giải thích. Khung hỏng, sai thứ tự, giải mã không được → đóng
 * với `REMOTE_CLOSE.protocol`, không trả lời gì — mỗi câu trả lời là một manh mối cho kẻ dò.
 */

export interface RemoteDeviceRecord {
  id: string
  name: string
  /** Khoá ký ECDSA P-256 của thiết bị (raw, base64url) — ghim lúc ghép. */
  publicKey: string
  fingerprint: string
  origin: string
  pairedAt: number
  lastSeenAt: number | null
  /** `null` = vừa ghép, chưa đặt PIN (lần đăng nhập đầu tiên bắt đặt). */
  pinHash: string | null
  pinLock: PinLockState
}

export interface RemoteDeviceStore {
  get(id: string): RemoteDeviceRecord | null
  /** Thêm mới hoặc ghi đè theo `id`. */
  put(record: RemoteDeviceRecord): void
  remove(id: string): void
}

export interface RemoteIdentity {
  publicKey: string
  privateKey: CryptoKey
}

export interface RemotePairApproval {
  requestId: string
  deviceName: string
  /** "123 456" — điện thoại hiện cùng mã này. */
  sas: string
  fingerprint: string
  expiresAt: number
}

export interface RemoteSessionInfo {
  id: string
  deviceId: string
  deviceName: string
  startedAt: number
  lastActiveAt: number
}

export type RemoteSessionEndReason = RemoteByeReason | 'disconnected' | 'protocol'

export type RemoteGatewayEvent =
  | { kind: 'paired'; deviceId: string; deviceName: string }
  | { kind: 'pair-denied'; reason: RemotePairDenyReason; deviceName: string | null }
  | { kind: 'auth-fail'; reason: 'unknown-device' | 'bad-signature'; deviceId: string }
  | { kind: 'pin-bad'; deviceId: string; deviceName: string; left: number; lockedUntil: number | null }
  | { kind: 'auto-revoked'; deviceId: string; deviceName: string }
  | { kind: 'session-start'; session: RemoteSessionInfo }
  | { kind: 'session-end'; session: RemoteSessionInfo; reason: RemoteSessionEndReason }

/** Lỗi chủ ý của một thao tác — `code` được gửi nguyên cho điện thoại. Lỗi khác chỉ thành `failed`. */
export class RemoteOpError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'RemoteOpError'
  }
}

export interface RemoteGatewayDeps {
  now?: () => number
  /** `null` = vault đang khoá: không ký được lời chào. */
  identity(): Promise<RemoteIdentity | null>
  devices: RemoteDeviceStore
  /** Hỏi người ở máy. Phải trả `false` khi `signal` bị huỷ (điện thoại bỏ đi / hết giờ). */
  approvePairing(request: RemotePairApproval, signal: AbortSignal): Promise<boolean>
  hashPin(pin: string): Promise<string>
  verifyPin(pin: string, stored: string): Promise<boolean>
  handle(session: RemoteSessionInfo, op: string, args: unknown): Promise<unknown>
  desktopName(): string
  onEvent?(event: RemoteGatewayEvent): void
  /** Phiên mở/đóng, lời mời đổi — để main đẩy trạng thái mới cho renderer. */
  onChange?(): void
  /** Từ lúc mở kết nối tới lúc gửi xong tin mở đầu. */
  openingTimeoutMs?: number
  /** Thời gian cho người dùng gõ PIN. */
  pinTimeoutMs?: number
}

export interface RemoteTransport {
  send(text: string): void
  close(code: number, reason?: string): void
  /** Header `Origin` của trang — lưu vào thiết bị lúc ghép. */
  readonly origin: string
}

export interface RemoteConnectionHandle {
  onMessage(text: string): void
  /** Gọi khi tầng truyền đã đóng (bên kia đóng, mạng đứt…). */
  onClose(): void
}

const OPENING_TIMEOUT_MS = 20_000
const PIN_TIMEOUT_MS = 3 * 60_000

type Stage = 'hello' | 'opening' | 'pairing' | 'pin' | 'ready' | 'closed'

interface HelloState {
  desktopPub: string
  nonceS: string
  ephS: string
  ephPrivate: CryptoKey
}

async function isValidPublicKey(publicKey: string): Promise<boolean> {
  try {
    const raw = b64uDecode(publicKey)
    if (raw.length !== 65 || raw[0] !== 4) return false
    await globalThis.crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'])
    return true
  } catch {
    return false
  }
}

class Connection {
  stage: Stage = 'hello'
  session: RemoteSessionInfo | null = null
  private hello: HelloState | null = null
  private channel: SecureChannel | null = null
  private deviceId: string | null = null
  private readonly abort = new AbortController()
  private timer: ReturnType<typeof setTimeout> | null = null
  private queue: Promise<void>

  /** Getter chứ không so `stage` tại chỗ: sau mỗi `await` trạng thái có thể đã đổi, TS không biết điều đó. */
  get closed(): boolean {
    return this.stage === 'closed'
  }

  constructor(
    private readonly gw: RemoteGateway,
    private readonly transport: RemoteTransport
  ) {
    this.arm(gw.deps.openingTimeoutMs ?? OPENING_TIMEOUT_MS)
    this.queue = this.start().catch((error: unknown) => this.fail(error))
  }

  // ── Vào/ra ────────────────────────────────────────────────────────────────────────────────

  onMessage(text: string): void {
    // Xếp hàng: PIN mất ~100 ms để kiểm, khung sau không được chạy chen vào giữa
    this.queue = this.queue.then(() => this.handle(text)).catch((error: unknown) => this.fail(error))
  }

  onClose(): void {
    this.finish('disconnected')
  }

  /** Đóng phía mình. Đang có kênh mã hoá thì nói lý do (`bye`) trước khi đóng. */
  end(reason: RemoteByeReason, code: number): void {
    if (this.closed) return
    const channel = this.stage === 'pin' || this.stage === 'ready' ? this.channel : null
    this.finish(reason)
    if (!channel) {
      this.transport.close(code)
      return
    }
    channel
      .seal({ t: 'bye', reason } satisfies RemoteServerSealedMsg)
      .then((frame) => this.transport.send(frame))
      .catch(() => undefined)
      .finally(() => this.transport.close(code))
  }

  private fail(error: unknown): void {
    if (this.closed) return
    // RemoteProtocolError = điện thoại gửi bậy; lỗi khác = lỗi của mình. Cả hai đều đóng im lặng.
    if (!(error instanceof RemoteProtocolError)) this.gw.logInternal(error)
    this.finish('protocol')
    this.transport.close(REMOTE_CLOSE.protocol)
  }

  private protocolClose(): void {
    this.fail(new RemoteProtocolError('bad-frame'))
  }

  private finish(reason: RemoteSessionEndReason): void {
    if (this.closed) return
    this.stage = 'closed'
    this.abort.abort()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.gw.forget(this, reason)
  }

  private arm(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.stage !== 'ready' && !this.closed) this.end('idle', REMOTE_CLOSE.expired)
    }, ms)
    this.timer.unref?.()
  }

  private sendPlain(msg: RemoteServerPlainMsg): void {
    if (!this.closed) this.transport.send(JSON.stringify(msg))
  }

  private async sendSealed(msg: RemoteServerSealedMsg): Promise<void> {
    if (!this.channel || this.closed) return
    const frame = await this.channel.seal(msg)
    if (!this.closed) this.transport.send(frame)
  }

  // ── Các bước ──────────────────────────────────────────────────────────────────────────────

  private async start(): Promise<void> {
    const identity = await this.gw.deps.identity()
    if (this.closed) return
    if (!identity) {
      this.sendPlain({ t: 'locked' })
      this.finish('locked')
      this.transport.close(REMOTE_CLOSE.locked)
      return
    }
    const eph = await generateEphemeralKeyPair()
    const hello = { desktopPub: identity.publicKey, nonceS: randomToken(), ephS: await exportPublicKey(eph.publicKey) }
    const sig = await signBytes(identity.privateKey, helloTranscript(hello))
    if (this.closed) return
    this.hello = { ...hello, ephPrivate: eph.privateKey }
    this.stage = 'opening'
    this.sendPlain({ t: 'hello', v: REMOTE_PROTOCOL_VERSION, ...hello, sig })
  }

  private async handle(text: string): Promise<void> {
    switch (this.stage) {
      case 'opening': {
        const msg = parseClientOpening(text)
        if (!msg) return this.protocolClose()
        return msg.t === 'pair' ? this.handlePair(msg) : this.handleAuth(msg)
      }
      case 'pin':
      case 'ready': {
        if (!this.channel) return this.protocolClose()
        const msg = parseClientSealed(await this.channel.open(text))
        if (!msg) return this.protocolClose()
        if (this.stage === 'pin') return this.handlePin(msg)
        if (this.stage === 'ready') this.handleReady(msg)
        return
      }
      case 'closed':
        return
      default:
        // 'hello' không xảy ra (start() đứng đầu hàng); 'pairing' = điện thoại không được nói gì thêm
        return this.protocolClose()
    }
  }

  private deny(reason: RemotePairDenyReason, deviceName: string | null): void {
    this.gw.emit({ kind: 'pair-denied', reason, deviceName })
    this.sendPlain({ t: 'pair-denied', reason })
    this.finish('protocol')
    this.transport.close(REMOTE_CLOSE.denied)
  }

  private async handlePair(msg: RemotePairMsg): Promise<void> {
    const hello = this.hello
    if (!hello) return this.protocolClose()
    // Điện thoại phải tự chuẩn hoá tên trước khi băm — tên khác đi nghĩa là mac sẽ không khớp
    const name = normalizeDeviceName(msg.name)
    if (name !== msg.name) return this.protocolClose()

    const offer = this.gw.offerState()
    const check = checkPairOffer(offer, this.gw.now())
    if (check !== 'ok' || !offer) return this.deny(check === 'ok' ? 'none' : check, name)

    const data = pairTranscript({ desktopPub: hello.desktopPub, devicePub: msg.devicePub, nonceS: hello.nonceS, nonceP: msg.nonceP, name })
    if (!(await verifyPairMac(offer.secret, data, msg.mac))) {
      offer.fails++
      this.gw.changed()
      return this.deny('bad-mac', name)
    }
    if (!(await isValidPublicKey(msg.devicePub))) return this.deny('bad-key', name)
    // Kiểm LẠI sau các bước await: hai điện thoại cùng quét một QR thì chỉ một chiếc đi tiếp
    if (this.gw.offerState() !== offer || checkPairOffer(offer, this.gw.now()) !== 'ok') return this.deny('used', name)
    offer.used = true
    this.gw.changed()

    const sas = await pairSasCode(offer.secret, data)
    const fingerprint = await keyFingerprint(msg.devicePub)
    if (this.closed) return
    this.stage = 'pairing'
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.sendPlain({ t: 'pair-wait' })

    const approval: RemotePairApproval = {
      requestId: randomUUID(),
      deviceName: name,
      sas,
      fingerprint,
      expiresAt: Math.min(offer.expiresAt, this.gw.now() + PAIR_TTL_MS)
    }
    const verdict = await this.waitApproval(approval)
    if (this.stage !== 'pairing') return
    if (verdict !== 'approved') return this.deny(verdict, name)

    const record: RemoteDeviceRecord = {
      id: randomUUID(),
      name,
      publicKey: msg.devicePub,
      fingerprint,
      origin: this.transport.origin,
      pairedAt: this.gw.now(),
      lastSeenAt: null,
      pinHash: null,
      pinLock: { ...PIN_LOCK_INITIAL }
    }
    this.gw.deps.devices.put(record)
    this.gw.emit({ kind: 'paired', deviceId: record.id, deviceName: name })
    this.sendPlain({ t: 'pair-ok', deviceId: record.id })
    this.finish('logout')
    this.transport.close(REMOTE_CLOSE.paired)
  }

  /** Chờ người duyệt, có hạn. Hết hạn thì huỷ `signal` để main đóng hộp hỏi. */
  private async waitApproval(request: RemotePairApproval): Promise<'approved' | 'rejected' | 'timeout'> {
    const local = new AbortController()
    const onAbort = (): void => local.abort()
    this.abort.signal.addEventListener('abort', onAbort, { once: true })
    let timedOut = false
    const timer = setTimeout(
      () => {
        timedOut = true
        local.abort()
      },
      Math.max(0, request.expiresAt - this.gw.now())
    )
    timer.unref?.()
    try {
      const aborted = new Promise<false>((resolve) => local.signal.addEventListener('abort', () => resolve(false), { once: true }))
      const approved = await Promise.race([this.gw.deps.approvePairing(request, local.signal), aborted])
      if (approved === true && !local.signal.aborted) return 'approved'
      return timedOut ? 'timeout' : 'rejected'
    } catch {
      return 'rejected'
    } finally {
      clearTimeout(timer)
      this.abort.signal.removeEventListener('abort', onAbort)
      if (!local.signal.aborted) local.abort()
    }
  }

  private async handleAuth(msg: RemoteAuthMsg): Promise<void> {
    const hello = this.hello
    if (!hello) return this.protocolClose()
    const device = this.gw.deps.devices.get(msg.deviceId)
    const data = authTranscript({
      desktopPub: hello.desktopPub,
      nonceS: hello.nonceS,
      ephS: hello.ephS,
      deviceId: msg.deviceId,
      nonceP: msg.nonceP,
      ephP: msg.ephP
    })
    if (!device || !(await verifyBytes(device.publicKey, msg.sig, data))) {
      const reason = device ? 'bad-signature' : 'unknown-device'
      this.gw.emit({ kind: 'auth-fail', reason, deviceId: msg.deviceId })
      this.sendPlain({ t: 'auth-fail', reason })
      this.finish('protocol')
      this.transport.close(REMOTE_CLOSE.denied)
      return
    }
    const keys = await deriveSessionKeys(hello.ephPrivate, msg.ephP, hello.nonceS, msg.nonceP, 'desktop')
    if (this.closed) return
    this.channel = new SecureChannel(keys)
    this.deviceId = device.id
    this.stage = 'pin'
    this.arm(this.gw.deps.pinTimeoutMs ?? PIN_TIMEOUT_MS)
    await this.sendSealed({ t: 'need-pin', mode: device.pinHash ? 'enter' : 'set', device: device.name })
  }

  private async handlePin(msg: RemoteClientSealedMsg): Promise<void> {
    const devices = this.gw.deps.devices
    const current = this.deviceId ? devices.get(this.deviceId) : null
    if (!current) return this.end('revoked', REMOTE_CLOSE.revoked)

    if (msg.t === 'set-pin') {
      // Chỉ đặt được khi CHƯA có PIN — đổi PIN không đi đường này (cần biết PIN cũ)
      if (current.pinHash || !isValidRemotePin(msg.pin)) return this.protocolClose()
      const pinHash = await this.gw.deps.hashPin(msg.pin)
      const fresh = devices.get(current.id)
      if (!fresh || this.stage !== 'pin') return this.end('revoked', REMOTE_CLOSE.revoked)
      devices.put({ ...fresh, pinHash, pinLock: { ...PIN_LOCK_INITIAL } })
      return this.startSession(fresh)
    }
    if (msg.t !== 'pin' || !current.pinHash) return this.protocolClose()

    const now = this.gw.now()
    const allowed = pinAttemptAllowed(current.pinLock, now)
    if (!allowed.ok) {
      await this.sendSealed({ t: 'pin-bad', left: REMOTE_PIN_REVOKE_AT - current.pinLock.fails, retryAt: allowed.retryAt, revoked: false })
      return
    }
    const correct = isValidRemotePin(msg.pin) && (await this.gw.deps.verifyPin(msg.pin, current.pinHash))
    // Đọc lại sau await: thiết bị có thể vừa bị thu hồi, hoặc kết nối khác vừa ghi số lần sai
    const fresh = devices.get(current.id)
    if (!fresh || this.stage !== 'pin') return this.end('revoked', REMOTE_CLOSE.revoked)
    const result = applyPinAttempt(fresh.pinLock, correct, this.gw.now())
    if (result.revoke) {
      devices.remove(fresh.id)
      this.gw.emit({ kind: 'auto-revoked', deviceId: fresh.id, deviceName: fresh.name })
      this.gw.disconnectDevice(fresh.id, 'revoked', this)
      await this.sendSealed({ t: 'pin-bad', left: 0, retryAt: null, revoked: true })
      return this.end('revoked', REMOTE_CLOSE.revoked)
    }
    devices.put({ ...fresh, pinLock: result.state })
    if (!correct) {
      const left = REMOTE_PIN_REVOKE_AT - result.state.fails
      const lockedUntil = result.state.lockedUntil !== null && result.state.lockedUntil > this.gw.now() ? result.state.lockedUntil : null
      this.gw.emit({ kind: 'pin-bad', deviceId: fresh.id, deviceName: fresh.name, left, lockedUntil })
      await this.sendSealed({ t: 'pin-bad', left, retryAt: lockedUntil, revoked: false })
      return
    }
    return this.startSession(fresh)
  }

  private async startSession(device: RemoteDeviceRecord): Promise<void> {
    const now = this.gw.now()
    this.session = { id: randomUUID(), deviceId: device.id, deviceName: device.name, startedAt: now, lastActiveAt: now }
    const fresh = this.gw.deps.devices.get(device.id)
    if (fresh) this.gw.deps.devices.put({ ...fresh, lastSeenAt: now })
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.stage = 'ready'
    this.gw.emit({ kind: 'session-start', session: { ...this.session } })
    this.gw.changed()
    await this.sendSealed({ t: 'ready', idleMs: REMOTE_IDLE_MS, maxMs: REMOTE_MAX_SESSION_MS, desktop: this.gw.deps.desktopName() })
  }

  private handleReady(msg: RemoteClientSealedMsg): void {
    const session = this.session
    if (!session) return this.protocolClose()
    if (msg.t === 'bye') return this.end('logout', 1000)
    if (msg.t !== 'req') return this.protocolClose()
    session.lastActiveAt = this.gw.now()
    // KHÔNG chờ trong hàng: một thao tác lâu (chạy lệnh) không được chặn các khung sau (gõ phím)
    void this.runRequest(session, msg.id, msg.op, msg.args)
  }

  private async runRequest(session: RemoteSessionInfo, id: number, op: string, args: unknown): Promise<void> {
    let reply: RemoteServerSealedMsg
    try {
      const data = await this.gw.deps.handle({ ...session }, op, args)
      reply = { t: 'res', id, ok: true, data: data ?? null }
    } catch (error) {
      if (!(error instanceof RemoteOpError)) this.gw.logInternal(error)
      reply = { t: 'res', id, ok: false, error: error instanceof RemoteOpError ? error.code : 'failed' }
    }
    if (this.stage === 'ready') await this.sendSealed(reply).catch(() => undefined)
  }

  /** Đẩy một sự kiện xuống điện thoại (giai đoạn sau: output terminal, báo động…). */
  push(name: string, data: unknown): void {
    if (this.stage === 'ready') void this.sendSealed({ t: 'evt', name, data }).catch(() => undefined)
  }

  get currentDeviceId(): string | null {
    return this.deviceId
  }
}

/**
 * Quản lý lời mời ghép và mọi kết nối. Một instance cho mỗi lần bật tính năng.
 */
export class RemoteGateway {
  private offer: PairOfferState | null = null
  private readonly connections = new Set<Connection>()

  constructor(readonly deps: RemoteGatewayDeps) {}

  now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** Lời mời mới — huỷ lời mời cũ. `secret` chỉ trả ở đây, một lần. */
  createOffer(ttlMs = 120_000): { secret: string; expiresAt: number } {
    const secret = randomToken()
    const expiresAt = this.now() + ttlMs
    this.offer = { secret, expiresAt, used: false, fails: 0 }
    this.changed()
    return { secret, expiresAt }
  }

  cancelOffer(): void {
    if (!this.offer) return
    this.offer = null
    this.changed()
  }

  /** Hạn của lời mời còn dùng được; `null` = không có / đã dùng / hết hạn / bị dò. */
  offerExpiresAt(): number | null {
    return checkPairOffer(this.offer, this.now()) === 'ok' ? (this.offer?.expiresAt ?? null) : null
  }

  /** @internal */
  offerState(): PairOfferState | null {
    return this.offer
  }

  connect(transport: RemoteTransport): RemoteConnectionHandle {
    const connection = new Connection(this, transport)
    this.connections.add(connection)
    return { onMessage: (text) => connection.onMessage(text), onClose: () => connection.onClose() }
  }

  connectionCount(): number {
    return this.connections.size
  }

  sessions(): RemoteSessionInfo[] {
    const out: RemoteSessionInfo[] = []
    for (const c of this.connections) if (c.stage === 'ready' && c.session) out.push({ ...c.session })
    return out
  }

  /** Kiểm hạn phiên — main gọi theo nhịp (vài chục giây một lần là đủ). */
  tick(): void {
    const now = this.now()
    for (const c of [...this.connections]) {
      if (c.stage !== 'ready' || !c.session) continue
      const expired = remoteSessionExpiry(c.session, now)
      if (expired) c.end(expired, REMOTE_CLOSE.expired)
    }
  }

  /** Ngắt mọi kết nối của một thiết bị (thu hồi / người ở máy bấm Ngắt). */
  disconnectDevice(deviceId: string, reason: 'revoked' | 'kicked', except?: Connection): void {
    for (const c of [...this.connections]) {
      if (c !== except && c.currentDeviceId === deviceId) c.end(reason, reason === 'revoked' ? REMOTE_CLOSE.revoked : REMOTE_CLOSE.shutdown)
    }
  }

  closeAll(reason: RemoteByeReason): void {
    for (const c of [...this.connections]) c.end(reason, REMOTE_CLOSE.shutdown)
    this.offer = null
  }

  /** Gửi sự kiện tới mọi phiên đang mở (lọc theo thiết bị nếu cần). */
  broadcast(name: string, data: unknown, filter?: (session: RemoteSessionInfo) => boolean): void {
    for (const c of this.connections) {
      if (c.stage === 'ready' && c.session && (!filter || filter(c.session))) c.push(name, data)
    }
  }

  /** @internal */
  forget(connection: Connection, reason: RemoteSessionEndReason): void {
    if (!this.connections.delete(connection)) return
    if (connection.session) {
      this.emit({ kind: 'session-end', session: { ...connection.session }, reason })
      this.changed()
    }
  }

  /** @internal */
  emit(event: RemoteGatewayEvent): void {
    try {
      this.deps.onEvent?.(event)
    } catch {
      // ghi sổ hỏng không được làm hỏng giao thức
    }
  }

  /** @internal */
  changed(): void {
    try {
      this.deps.onChange?.()
    } catch {
      // như trên
    }
  }

  /** @internal Lỗi của chính mình (không phải điện thoại gửi bậy) — in ra để còn sửa. */
  logInternal(error: unknown): void {
    console.error('[remote] internal error:', error instanceof Error ? error.message : error)
  }
}
