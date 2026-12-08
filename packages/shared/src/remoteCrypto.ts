/**
 * Mật mã của tính năng điều khiển từ điện thoại (docs/PLAN-PHONE-REMOTE.md §3–§4).
 *
 * CHỈ dùng WebCrypto (`globalThis.crypto.subtle`) — không `node:crypto`, không thư viện — để cùng
 * một mã chạy được ở main process (Node/Electron) và trong trang web trên điện thoại. Hai đầu mà
 * mỗi bên tự viết một bản thì lệch một byte trong transcript là bắt tay hỏng mà không ai biết vì sao.
 *
 * Định dạng: khoá công khai = điểm P-256 dạng "raw" (65 byte, không nén), chữ ký ECDSA = dạng
 * IEEE P1363 (r ‖ s, 64 byte) — đó là thứ WebCrypto trả ra ở cả trình duyệt lẫn Node.
 */

const subtle = (): SubtleCrypto => globalThis.crypto.subtle

/** Byte có bộ đệm là ArrayBuffer thật — kiểu WebCrypto nhận (TS 5.7+ tách khỏi ArrayBufferLike). */
export type Bytes = Uint8Array<ArrayBuffer>

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const

/** Thời hạn của một lời mời ghép (QR). Ngắn: QR nằm trên màn hình, ai đi ngang cũng chụp được. */
export const PAIR_TTL_MS = 120_000
/** Sai mac quá số lần này thì huỷ lời mời — chặn đoán mò trong 120 giây đó. */
export const PAIR_MAX_FAILS = 5
/** Khung tin lớn hơn mức này bị từ chối trước khi giải mã (chống làm đầy bộ nhớ). */
export const REMOTE_MAX_FRAME_CHARS = 2 * 1024 * 1024

export class RemoteProtocolError extends Error {
  constructor(
    readonly code: 'bad-frame' | 'replay' | 'decrypt' | 'too-large' | 'bad-key',
    message?: string
  ) {
    super(message ?? code)
    this.name = 'RemoteProtocolError'
  }
}

// ── Mã hoá byte ─────────────────────────────────────────────────────────────────────────────

export function utf8(text: string): Bytes {
  return new Uint8Array(new TextEncoder().encode(text))
}

export function concatBytes(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** base64url không đệm — an toàn để đặt trong URL và fragment. */
export function b64uEncode(bytes: Uint8Array | ArrayBuffer): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ''
  for (let i = 0; i < view.length; i++) bin += String.fromCharCode(view[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Ném `RemoteProtocolError('bad-frame')` khi chuỗi không phải base64url hợp lệ. */
export function b64uDecode(text: string): Bytes {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
    throw new RemoteProtocolError('bad-frame', 'invalid base64url')
  }
  const pad = text.length % 4 === 0 ? '' : '='.repeat(4 - (text.length % 4))
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function randomBytes(length: number): Bytes {
  return globalThis.crypto.getRandomValues(new Uint8Array(length))
}

/** Nonce/secret ngẫu nhiên dạng chuỗi (mặc định 32 byte = 256 bit). */
export function randomToken(length = 32): string {
  return b64uEncode(randomBytes(length))
}

/**
 * Ghép các trường thành MỘT chuỗi byte không nhập nhằng: mỗi trường = độ dài 4 byte + nội dung.
 * Nối thẳng chuỗi thì ("ab","c") và ("a","bc") ra cùng byte — kẻ ở giữa có thể dời ranh giới.
 */
export function transcript(label: string, fields: string[]): Bytes {
  const parts: Uint8Array[] = []
  for (const value of [label, ...fields]) {
    const bytes = utf8(value)
    const len = new Uint8Array(4)
    new DataView(len.buffer).setUint32(0, bytes.length)
    parts.push(len, bytes)
  }
  return concatBytes(...parts)
}

// ── Khoá ký (danh tính desktop / thiết bị) ──────────────────────────────────────────────────

/**
 * Cặp khoá ký ECDSA P-256. Điện thoại tạo với `extractable = false` (private key không bao giờ ra
 * khỏi trình duyệt); desktop cần `true` vì phải xuất ra để cất mã hoá trong vault.
 */
export function generateSigningKeyPair(extractable: boolean): Promise<CryptoKeyPair> {
  return subtle().generateKey(ECDSA, extractable, ['sign', 'verify']) as Promise<CryptoKeyPair>
}

export async function exportPublicKey(key: CryptoKey): Promise<string> {
  return b64uEncode(await subtle().exportKey('raw', key))
}

export async function exportPrivateKey(key: CryptoKey): Promise<string> {
  return b64uEncode(await subtle().exportKey('pkcs8', key))
}

export function importSigningPrivateKey(pkcs8: string): Promise<CryptoKey> {
  return subtle().importKey('pkcs8', b64uDecode(pkcs8), ECDSA, false, ['sign'])
}

async function importVerifyKey(publicKey: string): Promise<CryptoKey> {
  const raw = b64uDecode(publicKey)
  // 65 byte bắt đầu bằng 0x04 = điểm không nén; dạng khác từ chối trước khi đưa vào WebCrypto
  if (raw.length !== 65 || raw[0] !== 4) throw new RemoteProtocolError('bad-key', 'invalid P-256 public key')
  try {
    return await subtle().importKey('raw', raw, ECDSA, true, ['verify'])
  } catch {
    throw new RemoteProtocolError('bad-key', 'invalid P-256 public key')
  }
}

export async function signBytes(privateKey: CryptoKey, data: Bytes): Promise<string> {
  return b64uEncode(await subtle().sign(ECDSA_SIGN, privateKey, data))
}

/** Không bao giờ ném vì dữ liệu xấu: chữ ký/khoá hỏng đều trả `false`. */
export async function verifyBytes(publicKey: string, signature: string, data: Bytes): Promise<boolean> {
  try {
    const key = await importVerifyKey(publicKey)
    const sig = b64uDecode(signature)
    if (sig.length !== 64) return false
    return await subtle().verify(ECDSA_SIGN, key, sig, data)
  } catch {
    return false
  }
}

/**
 * Vân tay của một khoá công khai: 12 byte đầu của SHA-256 (96 bit) dạng base64url. Đủ để phát
 * hiện khoá bị tráo trong QR; KHÔNG dùng làm bí mật.
 */
export async function keyFingerprint(publicKey: string): Promise<string> {
  const digest = new Uint8Array(await subtle().digest('SHA-256', b64uDecode(publicKey)))
  return b64uEncode(digest.subarray(0, 12))
}

// ── Ghép điện thoại ─────────────────────────────────────────────────────────────────────────

export interface PairFields {
  desktopPub: string
  devicePub: string
  nonceS: string
  nonceP: string
  /** Tên thiết bị đã qua `normalizeDeviceName` — nằm trong transcript để không bị tráo dọc đường. */
  name: string
}

export function pairTranscript(f: PairFields): Bytes {
  return transcript('infra-remote/pair/v1', [f.desktopPub, f.devicePub, f.nonceS, f.nonceP, f.name])
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return subtle().importKey('raw', b64uDecode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Chứng minh người gửi đã đọc được QR: HMAC-SHA256(pairSecret, transcript). */
export async function pairMac(secret: string, data: Bytes): Promise<string> {
  return b64uEncode(await subtle().sign('HMAC', await hmacKey(secret), data))
}

/** So sánh qua `subtle.verify` (hằng thời gian) — không so chuỗi bằng `===`. */
export async function verifyPairMac(secret: string, data: Bytes, mac: string): Promise<boolean> {
  try {
    return await subtle().verify('HMAC', await hmacKey(secret), b64uDecode(mac), data)
  } catch {
    return false
  }
}

/**
 * Mã 6 số hai bên cùng hiện để người ngồi ở máy so với điện thoại trong tay ("123 456").
 * Lấy từ cả transcript lẫn secret: ai tráo khoá/tên/nonce dọc đường thì hai mã lệch nhau.
 */
export async function pairSasCode(secret: string, data: Bytes): Promise<string> {
  const digest = await subtle().digest('SHA-256', concatBytes(utf8('infra-remote/sas/v1'), data, b64uDecode(secret)))
  const n = new DataView(digest).getUint32(0) % 1_000_000
  const s = n.toString().padStart(6, '0')
  return `${s.slice(0, 3)} ${s.slice(3)}`
}

// ── Bắt tay mỗi lần kết nối ─────────────────────────────────────────────────────────────────

export interface HelloFields {
  desktopPub: string
  nonceS: string
  ephS: string
}

export function helloTranscript(f: HelloFields): Bytes {
  return transcript('infra-remote/hello/v1', [f.desktopPub, f.nonceS, f.ephS])
}

export interface AuthFields extends HelloFields {
  deviceId: string
  nonceP: string
  ephP: string
}

export function authTranscript(f: AuthFields): Bytes {
  return transcript('infra-remote/auth/v1', [f.desktopPub, f.nonceS, f.ephS, f.deviceId, f.nonceP, f.ephP])
}

/** Cặp khoá ECDH tạm cho MỘT kết nối (forward secrecy: lộ khoá dài hạn sau này không giải được phiên cũ). */
export function generateEphemeralKeyPair(): Promise<CryptoKeyPair> {
  return subtle().generateKey(ECDH, false, ['deriveBits']) as Promise<CryptoKeyPair>
}

export interface SessionKeys {
  send: CryptoKey
  recv: CryptoKey
}

/**
 * Hai khoá AES-256-GCM, mỗi chiều một khoá — nên bộ đếm IV của hai chiều không bao giờ đụng nhau.
 * `role` quyết định chiều nào là gửi: desktop gửi bằng khoá `d2p`, điện thoại gửi bằng `p2d`.
 */
export async function deriveSessionKeys(
  ownEphemeral: CryptoKey,
  peerEphemeralPub: string,
  nonceS: string,
  nonceP: string,
  role: 'desktop' | 'device'
): Promise<SessionKeys> {
  const raw = b64uDecode(peerEphemeralPub)
  if (raw.length !== 65 || raw[0] !== 4) throw new RemoteProtocolError('bad-key', 'invalid ephemeral key')
  let peer: CryptoKey
  try {
    peer = await subtle().importKey('raw', raw, ECDH, true, [])
  } catch {
    throw new RemoteProtocolError('bad-key', 'invalid ephemeral key')
  }
  const shared = await subtle().deriveBits({ name: 'ECDH', public: peer }, ownEphemeral, 256)
  const ikm = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const salt = concatBytes(b64uDecode(nonceS), b64uDecode(nonceP))
  const derive = (info: string): Promise<CryptoKey> =>
    subtle().deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) },
      ikm,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
  const d2p = await derive('infra-remote/v1/desktop-to-device')
  const p2d = await derive('infra-remote/v1/device-to-desktop')
  return role === 'desktop' ? { send: d2p, recv: p2d } : { send: p2d, recv: d2p }
}

/** IV 12 byte = 4 byte 0 + số thứ tự 8 byte. Khoá riêng mỗi chiều nên không cần phân biệt chiều trong IV. */
function ivFor(seq: number): Bytes {
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setBigUint64(4, BigInt(seq))
  return iv
}

/**
 * Kênh mã hoá sau bắt tay. Mỗi khung `{"s":<seq>,"c":"<base64url>"}`; `seq` bắt đầu từ 1 và phải
 * tăng ĐÚNG 1 mỗi khung (WebSocket giữ thứ tự) — lùi, lặp hay nhảy cóc đều ném `replay`.
 *
 * `seal`/`open` tự xếp hàng: gọi song song vẫn ra khung theo đúng thứ tự gọi. Không có hàng đợi
 * thì hai `seal` chạy cùng lúc có thể xong ngược thứ tự → bên kia thấy seq 2 trước seq 1 và đóng kết nối.
 */
export class SecureChannel {
  private sendSeq = 0
  private recvSeq = 0
  private sendQueue: Promise<unknown> = Promise.resolve()
  private recvQueue: Promise<unknown> = Promise.resolve()

  constructor(private readonly keys: SessionKeys) {}

  seal(message: unknown): Promise<string> {
    const run = async (): Promise<string> => {
      const seq = ++this.sendSeq
      const iv = ivFor(seq)
      const ct = await subtle().encrypt(
        { name: 'AES-GCM', iv, additionalData: iv },
        this.keys.send,
        utf8(JSON.stringify(message))
      )
      return JSON.stringify({ s: seq, c: b64uEncode(ct) })
    }
    const next = this.sendQueue.then(run, run)
    this.sendQueue = next.catch(() => undefined)
    return next
  }

  open(frame: string): Promise<unknown> {
    const run = async (): Promise<unknown> => {
      if (typeof frame !== 'string') throw new RemoteProtocolError('bad-frame')
      if (frame.length > REMOTE_MAX_FRAME_CHARS) throw new RemoteProtocolError('too-large')
      let parsed: unknown
      try {
        parsed = JSON.parse(frame)
      } catch {
        throw new RemoteProtocolError('bad-frame')
      }
      const { s, c } = (parsed ?? {}) as { s?: unknown; c?: unknown }
      if (!Number.isSafeInteger(s) || typeof c !== 'string') throw new RemoteProtocolError('bad-frame')
      if (s !== this.recvSeq + 1) throw new RemoteProtocolError('replay', `expected ${this.recvSeq + 1}, got ${String(s)}`)
      const iv = ivFor(s as number)
      let pt: ArrayBuffer
      try {
        pt = await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: iv }, this.keys.recv, b64uDecode(c))
      } catch {
        throw new RemoteProtocolError('decrypt')
      }
      // Chỉ tiến bộ đếm khi khung giải được — khung giả không được "đốt" số thứ tự của khung thật
      this.recvSeq = s as number
      return JSON.parse(new TextDecoder().decode(pt))
    }
    const next = this.recvQueue.then(run, run)
    this.recvQueue = next.catch(() => undefined)
    return next
  }
}
