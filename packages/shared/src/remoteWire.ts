import { normalizeDeviceName } from './remote'
import {
  SecureChannel,
  authTranscript,
  deriveSessionKeys,
  exportPublicKey,
  generateEphemeralKeyPair,
  helloTranscript,
  keyFingerprint,
  pairMac,
  pairSasCode,
  pairTranscript,
  randomToken,
  signBytes,
  verifyBytes
} from './remoteCrypto'

/**
 * Định dạng tin nhắn giữa điện thoại và desktop (docs/PLAN-PHONE-REMOTE.md §3–§4), cùng các hàm
 * phía ĐIỆN THOẠI để dựng tin. Đặt ở shared để trang web điện thoại và test của server dùng
 * chung một bản: hai đầu tự viết hai bản thì lệch một trường là bắt tay hỏng không rõ vì sao.
 *
 * Trình tự trên một kết nối WebSocket:
 *   server → `hello` (ký bằng khoá desktop)          — hoặc `locked` nếu vault đang khoá
 *   client → `pair` (lần đầu, có mac từ QR)  hoặc  `auth` (đã ghép, ký bằng khoá thiết bị)
 *   ── pair:  server → `pair-wait` … người ở máy duyệt … → `pair-ok` / `pair-denied`, rồi đóng
 *   ── auth:  từ đây MỌI khung đều qua `SecureChannel`:
 *             server → `need-pin` → client `pin`/`set-pin` → server `ready` hoặc `pin-bad`
 *             rồi client `req` ↔ server `res`, server có thể gửi `evt`, ai cũng có thể gửi `bye`.
 */

export const REMOTE_PROTOCOL_VERSION = 1
export const REMOTE_WS_PATH = '/ws'
export const REMOTE_HEALTH_PATH = '/healthz'
/** Tin chưa mã hoá (trước khi bắt tay xong) không bao giờ cần dài hơn chừng này. */
export const REMOTE_MAX_PLAIN_CHARS = 4096

/** Mã đóng WebSocket (dải 4000–4999 dành cho ứng dụng). */
export const REMOTE_CLOSE = {
  /** Vault đang khoá: không ký được lời chào. Thử lại sau. */
  locked: 4001,
  /** Khung hỏng, sai thứ tự, giải mã không được: không trả lời gì thêm. */
  protocol: 4002,
  /** Ghép bị từ chối / thiết bị không nhận ra / chữ ký sai. */
  denied: 4003,
  /** Phiên hết hạn (không thao tác hoặc quá thời gian tối đa). */
  expired: 4008,
  /** Thiết bị vừa bị thu hồi. */
  revoked: 4009,
  /** Desktop tắt tính năng, khoá vault, hoặc người ở máy bấm Ngắt. */
  shutdown: 4010,
  /** Quá nhiều kết nối cùng lúc. */
  busy: 4013,
  /** Ghép xong — điện thoại nối lại bằng `auth`. */
  paired: 4100
} as const

// ── Server → client, chưa mã hoá ────────────────────────────────────────────────────────────

export interface RemoteHelloMsg {
  t: 'hello'
  v: number
  desktopPub: string
  nonceS: string
  ephS: string
  /** Ký `helloTranscript` bằng khoá desktop. */
  sig: string
}

export type RemotePairDenyReason = 'none' | 'expired' | 'used' | 'exhausted' | 'bad-mac' | 'bad-key' | 'rejected' | 'timeout'
export type RemoteAuthFailReason = 'unknown-device' | 'bad-signature'

export type RemoteServerPlainMsg =
  | RemoteHelloMsg
  | { t: 'locked' }
  | { t: 'pair-wait' }
  | { t: 'pair-ok'; deviceId: string }
  | { t: 'pair-denied'; reason: RemotePairDenyReason }
  | { t: 'auth-fail'; reason: RemoteAuthFailReason }

// ── Client → server, chưa mã hoá ────────────────────────────────────────────────────────────

export interface RemotePairMsg {
  t: 'pair'
  devicePub: string
  /** Tên đã qua `normalizeDeviceName` — cả hai bên băm đúng chuỗi này. */
  name: string
  nonceP: string
  mac: string
}

export interface RemoteAuthMsg {
  t: 'auth'
  deviceId: string
  nonceP: string
  ephP: string
  sig: string
}

// Độ dài base64url không đệm của từng loại byte: 65 byte → 87 ký tự, 64 → 86, 32 → 43.
const B64U = /^[A-Za-z0-9_-]+$/
const isB64u = (v: unknown, len: number): v is string => typeof v === 'string' && v.length === len && B64U.test(v)
const PUB_LEN = 87
const SIG_LEN = 86
const NONCE_LEN = 43
const MAC_LEN = 43
const DEVICE_ID = /^[A-Za-z0-9-]{8,64}$/

function parseObject(text: unknown, max: number): Record<string, unknown> | null {
  if (typeof text !== 'string' || text.length > max) return null
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Tin MỞ ĐẦU của điện thoại (ngay sau `hello`). Kiểm chặt từng trường — độ dài đúng từng byte,
 * chỉ ký tự base64url — để không có gì lạ đi tới WebCrypto. Sai bất cứ chỗ nào → `null`.
 */
export function parseClientOpening(text: unknown): RemotePairMsg | RemoteAuthMsg | null {
  const o = parseObject(text, REMOTE_MAX_PLAIN_CHARS)
  if (!o) return null
  if (o.t === 'pair') {
    if (!isB64u(o.devicePub, PUB_LEN) || !isB64u(o.nonceP, NONCE_LEN) || !isB64u(o.mac, MAC_LEN)) return null
    if (typeof o.name !== 'string' || o.name.length > 200) return null
    return { t: 'pair', devicePub: o.devicePub, name: o.name, nonceP: o.nonceP, mac: o.mac }
  }
  if (o.t === 'auth') {
    if (typeof o.deviceId !== 'string' || !DEVICE_ID.test(o.deviceId)) return null
    if (!isB64u(o.nonceP, NONCE_LEN) || !isB64u(o.ephP, PUB_LEN) || !isB64u(o.sig, SIG_LEN)) return null
    return { t: 'auth', deviceId: o.deviceId, nonceP: o.nonceP, ephP: o.ephP, sig: o.sig }
  }
  return null
}

/** Tin chưa mã hoá từ server — phía điện thoại dùng. */
export function parseServerPlain(text: unknown): RemoteServerPlainMsg | null {
  const o = parseObject(text, REMOTE_MAX_PLAIN_CHARS)
  if (!o) return null
  switch (o.t) {
    case 'hello':
      if (typeof o.v !== 'number' || !isB64u(o.desktopPub, PUB_LEN) || !isB64u(o.nonceS, NONCE_LEN)) return null
      if (!isB64u(o.ephS, PUB_LEN) || !isB64u(o.sig, SIG_LEN)) return null
      return { t: 'hello', v: o.v, desktopPub: o.desktopPub, nonceS: o.nonceS, ephS: o.ephS, sig: o.sig }
    case 'locked':
    case 'pair-wait':
      return { t: o.t }
    case 'pair-ok':
      return typeof o.deviceId === 'string' && DEVICE_ID.test(o.deviceId) ? { t: 'pair-ok', deviceId: o.deviceId } : null
    case 'pair-denied':
      return typeof o.reason === 'string' ? { t: 'pair-denied', reason: o.reason as RemotePairDenyReason } : null
    case 'auth-fail':
      return typeof o.reason === 'string' ? { t: 'auth-fail', reason: o.reason as RemoteAuthFailReason } : null
    default:
      return null
  }
}

// ── Sau bắt tay: mọi tin đều nằm trong SecureChannel ────────────────────────────────────────

export type RemoteByeReason = 'idle' | 'max' | 'locked' | 'revoked' | 'shutdown' | 'kicked' | 'logout'

export type RemoteClientSealedMsg =
  | { t: 'pin'; pin: string }
  | { t: 'set-pin'; pin: string }
  | { t: 'req'; id: number; op: string; args?: unknown }
  | { t: 'bye' }

export type RemoteServerSealedMsg =
  | { t: 'need-pin'; mode: 'enter' | 'set'; device: string }
  /** `left` = còn bao nhiêu lần sai trước khi thiết bị bị THU HỒI; `retryAt` = đang khoá tới lúc nào. */
  | { t: 'pin-bad'; left: number; retryAt: number | null; revoked: boolean }
  | { t: 'ready'; idleMs: number; maxMs: number; desktop: string }
  | { t: 'res'; id: number; ok: true; data: unknown }
  | { t: 'res'; id: number; ok: false; error: string }
  | { t: 'evt'; name: string; data: unknown }
  | { t: 'bye'; reason: RemoteByeReason }

const OP = /^[a-z][a-z0-9.-]{0,63}$/

/** Tin đã giải mã từ điện thoại — vẫn phải kiểm hình dạng: khoá đúng không có nghĩa là nội dung đúng. */
export function parseClientSealed(value: unknown): RemoteClientSealedMsg | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const o = value as Record<string, unknown>
  switch (o.t) {
    case 'pin':
    case 'set-pin':
      return typeof o.pin === 'string' && o.pin.length <= 64 ? { t: o.t, pin: o.pin } : null
    case 'req':
      if (!Number.isSafeInteger(o.id) || (o.id as number) < 0 || typeof o.op !== 'string' || !OP.test(o.op)) return null
      return { t: 'req', id: o.id as number, op: o.op, ...(o.args !== undefined ? { args: o.args } : {}) }
    case 'bye':
      return { t: 'bye' }
    default:
      return null
  }
}

// ── Link trong QR ───────────────────────────────────────────────────────────────────────────

/**
 * `<url>/#pair=<secret>&fp=<vân tay>`. Bí mật nằm SAU dấu `#` vì trình duyệt không gửi fragment
 * lên server — nên nó không nằm trong log của Cloudflare hay của bất kỳ proxy nào.
 */
export function buildPairLink(baseUrl: string, secret: string, fingerprint: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/#pair=${secret}&fp=${fingerprint}`
}

/** Đọc fragment (`location.hash`, có hoặc không có `#`). Sai dạng → `null`. */
export function parsePairFragment(hash: string): { secret: string; fingerprint: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const secret = params.get('pair')
  const fingerprint = params.get('fp')
  if (!isB64u(secret, NONCE_LEN) || !fingerprint || !/^[A-Za-z0-9_-]{16}$/.test(fingerprint)) return null
  return { secret, fingerprint }
}

// ── Phía điện thoại ─────────────────────────────────────────────────────────────────────────

/**
 * Kiểm lời chào của desktop. Lúc ghép: khoá phải khớp vân tay in trong QR. Lúc đăng nhập: khoá
 * phải ĐÚNG khoá đã ghim khi ghép — khoá khác mà chữ ký vẫn đúng tức là một desktop khác đang
 * đứng giữa.
 */
export async function verifyHello(hello: RemoteHelloMsg, expect: { fingerprint: string } | { desktopPub: string }): Promise<boolean> {
  if (hello.v !== REMOTE_PROTOCOL_VERSION) return false
  if ('desktopPub' in expect) {
    if (hello.desktopPub !== expect.desktopPub) return false
  } else if ((await keyFingerprint(hello.desktopPub)) !== expect.fingerprint) {
    return false
  }
  return verifyBytes(hello.desktopPub, hello.sig, helloTranscript(hello))
}

/** Dựng tin `pair` + mã 6 số điện thoại phải hiện cho người dùng so với màn hình desktop. */
export async function buildPairMessage(
  hello: RemoteHelloMsg,
  secret: string,
  devicePublicKey: CryptoKey,
  rawName: string
): Promise<{ msg: RemotePairMsg; sas: string }> {
  const devicePub = await exportPublicKey(devicePublicKey)
  const name = normalizeDeviceName(rawName)
  const nonceP = randomToken()
  const data = pairTranscript({ desktopPub: hello.desktopPub, devicePub, nonceS: hello.nonceS, nonceP, name })
  return {
    msg: { t: 'pair', devicePub, name, nonceP, mac: await pairMac(secret, data) },
    sas: await pairSasCode(secret, data)
  }
}

/** Dựng tin `auth` và kênh mã hoá phía điện thoại (khung đầu tiên sẽ đến là `need-pin`). */
export async function buildAuthMessage(
  hello: RemoteHelloMsg,
  deviceId: string,
  devicePrivateKey: CryptoKey
): Promise<{ msg: RemoteAuthMsg; channel: SecureChannel }> {
  const eph = await generateEphemeralKeyPair()
  const ephP = await exportPublicKey(eph.publicKey)
  const nonceP = randomToken()
  const sig = await signBytes(
    devicePrivateKey,
    authTranscript({ desktopPub: hello.desktopPub, nonceS: hello.nonceS, ephS: hello.ephS, deviceId, nonceP, ephP })
  )
  const keys = await deriveSessionKeys(eph.privateKey, hello.ephS, hello.nonceS, nonceP, 'device')
  return { msg: { t: 'auth', deviceId, nonceP, ephP, sig }, channel: new SecureChannel(keys) }
}
