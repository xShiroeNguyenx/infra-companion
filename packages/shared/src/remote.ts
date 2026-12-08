import type { McpHostAccess } from './mcp'
import type { McpApprovalReason } from './mcpReason'
import { PAIR_MAX_FAILS } from './remoteCrypto'

/**
 * Luật thuần của tính năng điều khiển từ điện thoại (docs/PLAN-PHONE-REMOTE.md §3–§5): lời mời
 * ghép, hạn phiên, khoá PIN, cổng lệnh. Không đụng mạng, không đụng vault, không đụng mật mã —
 * main process gọi các hàm này rồi tự làm phần có tác dụng phụ.
 */

/** Phiên hết hạn khi không thao tác chừng này… */
export const REMOTE_IDLE_MS = 15 * 60_000
/** …và không bao giờ sống quá chừng này, dù vẫn đang thao tác. */
export const REMOTE_MAX_SESSION_MS = 12 * 60 * 60_000
/** PIN: số chữ số tối thiểu. */
export const REMOTE_PIN_MIN = 6
export const REMOTE_PIN_MAX = 12
/** Sai PIN liên tiếp mỗi chừng này lần thì khoá thiết bị một lúc. */
export const REMOTE_PIN_LOCK_EVERY = 5
export const REMOTE_PIN_LOCK_MS = 15 * 60_000
/** Sai PIN liên tiếp tới mức này thì tự thu hồi thiết bị. */
export const REMOTE_PIN_REVOKE_AT = 10
export const REMOTE_DEVICE_NAME_MAX = 40

// ── Lời mời ghép ────────────────────────────────────────────────────────────────────────────

export interface PairOfferState {
  /** Bí mật trong QR — chỉ nằm trong bộ nhớ main, không lưu đĩa. */
  secret: string
  expiresAt: number
  used: boolean
  fails: number
}

export type PairOfferCheck = 'ok' | 'none' | 'expired' | 'used' | 'exhausted'

/** Lời mời còn nhận yêu cầu ghép không. Thứ tự kiểm: không có → đã dùng → sai quá nhiều → hết hạn. */
export function checkPairOffer(offer: PairOfferState | null, now: number): PairOfferCheck {
  if (!offer) return 'none'
  if (offer.used) return 'used'
  if (offer.fails >= PAIR_MAX_FAILS) return 'exhausted'
  if (now >= offer.expiresAt) return 'expired'
  return 'ok'
}

// ── Phiên ───────────────────────────────────────────────────────────────────────────────────

export interface RemoteSessionTimes {
  startedAt: number
  lastActiveAt: number
}

/** `null` = còn hạn. `max` ưu tiên hơn `idle` để thông báo nói đúng lý do. */
export function remoteSessionExpiry(s: RemoteSessionTimes, now: number): 'idle' | 'max' | null {
  if (now - s.startedAt >= REMOTE_MAX_SESSION_MS) return 'max'
  if (now - s.lastActiveAt >= REMOTE_IDLE_MS) return 'idle'
  return null
}

// ── PIN ─────────────────────────────────────────────────────────────────────────────────────

export function isValidRemotePin(pin: unknown): pin is string {
  return typeof pin === 'string' && pin.length >= REMOTE_PIN_MIN && pin.length <= REMOTE_PIN_MAX && /^\d+$/.test(pin)
}

export interface PinLockState {
  /** Số lần sai LIÊN TIẾP kể từ lần đúng gần nhất. */
  fails: number
  lockedUntil: number | null
}

export const PIN_LOCK_INITIAL: PinLockState = { fails: 0, lockedUntil: null }

/** Có được thử PIN lúc này không — đang khoá thì trả thời điểm mở. Kiểm TRƯỚC khi băm PIN. */
export function pinAttemptAllowed(state: PinLockState, now: number): { ok: true } | { ok: false; retryAt: number } {
  if (state.lockedUntil !== null && now < state.lockedUntil) return { ok: false, retryAt: state.lockedUntil }
  return { ok: true }
}

/**
 * Ghi nhận một lần thử. Đúng → về 0 (gõ nhầm rải rác vài tháng không cộng dồn thành thu hồi).
 * Sai thứ 5, 10… → khoá 15 phút; sai liên tiếp tới 10 → `revoke`.
 */
export function applyPinAttempt(state: PinLockState, correct: boolean, now: number): { state: PinLockState; revoke: boolean } {
  if (correct) return { state: { fails: 0, lockedUntil: null }, revoke: false }
  const fails = state.fails + 1
  if (fails >= REMOTE_PIN_REVOKE_AT) return { state: { fails, lockedUntil: null }, revoke: true }
  const lockedUntil = fails % REMOTE_PIN_LOCK_EVERY === 0 ? now + REMOTE_PIN_LOCK_MS : state.lockedUntil
  return { state: { fails, lockedUntil }, revoke: false }
}

// ── Thiết bị ────────────────────────────────────────────────────────────────────────────────

/**
 * Tên do điện thoại tự khai (hiện trong hộp duyệt và danh sách thiết bị): bỏ ký tự điều khiển và
 * ký tự đảo chiều chữ (RLO… dùng để giả tên), gộp khoảng trắng, cắt độ dài. Rỗng → `fallback`.
 */
export function normalizeDeviceName(raw: unknown, fallback = 'Phone'): string {
  if (typeof raw !== 'string') return fallback
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned ? [...cleaned].slice(0, REMOTE_DEVICE_NAME_MAX).join('') : fallback
}

/**
 * Vân tay khoá hiển thị theo nhóm 4 ký tự, cách bằng DẤU CÁCH (base64url có sẵn `-` nên không dùng
 * gạch nối làm dấu tách). Desktop và trang điện thoại phải hiện CÙNG một dạng: người dùng so hai
 * chuỗi bằng mắt, khác cách nhóm là khó thấy chỗ lệch.
 */
export function formatRemoteFingerprint(fingerprint: string): string {
  return fingerprint.replace(/(.{4})(?=.)/g, '$1 ')
}

/** Mã 6 số "482913" → "482 913" — hai nửa dễ so giữa hai màn hình. Chuỗi khác dạng giữ nguyên. */
export function formatRemoteSas(sas: string): string {
  return /^\d{6}$/.test(sas) ? `${sas.slice(0, 3)} ${sas.slice(3)}` : sas
}

// ── Quyền theo host + cổng lệnh ─────────────────────────────────────────────────────────────

/** Dùng lại thang quyền của MCP: hidden → data (chỉ xem) → ask → auto. */
export type RemoteHostAccess = McpHostAccess

/** Danh sách host điện thoại được thấy: bỏ `hidden`, giữ thứ tự đầu vào. Không có trường bí mật nào đi qua. */
export function remoteVisibleHosts<T extends { id: string; label: string }>(
  hosts: readonly T[],
  access: Readonly<Record<string, RemoteHostAccess>>,
  isProduction: (host: T) => boolean
): Array<{ id: string; label: string; access: RemoteHostAccess; production: boolean }> {
  const out: Array<{ id: string; label: string; access: RemoteHostAccess; production: boolean }> = []
  for (const host of hosts) {
    const level = access[host.id]
    if (!remoteCanSee(level)) continue
    out.push({ id: host.id, label: host.label, access: level as RemoteHostAccess, production: isProduction(host) })
  }
  return out
}

// ── Cấu hình + DTO cho giao diện desktop ────────────────────────────────────────────────────

/** `quick` = trycloudflare.com, địa chỉ đổi mỗi lần khởi động; `fixed` = tunnel của chính user (token). */
export type RemoteMode = 'quick' | 'fixed'

/** Cổng loopback mặc định — cố định để chế độ `fixed` trỏ public hostname vào được một lần là xong. */
export const REMOTE_DEFAULT_PORT = 47822

/** Cấu hình lưu NGOÀI vault (đọc được khi vault khoá, không chứa bí mật: token nằm trong vault). */
export interface RemoteStoredSettings {
  enabled: boolean
  mode: RemoteMode
  port: number
  /** Chế độ `fixed`: địa chỉ công khai đã trỏ trong Cloudflare, dạng `https://remote.example.com`. */
  fixedUrl: string
  /** `cloudflared` có sẵn trên máy; rỗng = app tự tải đúng bản đã ghim. */
  binaryPath: string
  hosts: Record<string, RemoteHostAccess>
}

const ACCESS_LEVELS: readonly string[] = ['hidden', 'data', 'ask', 'auto']

/** Port người dùng thường mở được (không cần quyền admin). */
export function normalizeRemotePort(value: unknown): number {
  const port = typeof value === 'number' ? Math.trunc(value) : Number.NaN
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : REMOTE_DEFAULT_PORT
}

/**
 * Địa chỉ công khai cho chế độ `fixed`: chỉ `https://host[:port]`, không path/query/fragment, không
 * user:pass. Sai dạng → `null`. Bắt https vì key thiết bị và WebCrypto cần secure context.
 */
export function normalizeRemoteFixedUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
  if (url.pathname !== '/' && url.pathname !== '') return null
  return url.origin
}

/**
 * Đọc cấu hình từ đĩa một cách phòng thủ: hỏng / thiếu / lạ đều rơi về mặc định AN TOÀN — tắt,
 * không host nào thấy được. Host `hidden` không lưu (mặc định đã là ẩn).
 */
export function normalizeRemoteSettings(raw: unknown): RemoteStoredSettings {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const hosts: Record<string, RemoteHostAccess> = {}
  if (o.hosts && typeof o.hosts === 'object' && !Array.isArray(o.hosts)) {
    for (const [id, level] of Object.entries(o.hosts as Record<string, unknown>)) {
      if (id && typeof level === 'string' && ACCESS_LEVELS.includes(level) && level !== 'hidden') hosts[id] = level as RemoteHostAccess
    }
  }
  const mode: RemoteMode = o.mode === 'fixed' ? 'fixed' : 'quick'
  return {
    enabled: o.enabled === true,
    mode,
    port: normalizeRemotePort(o.port),
    fixedUrl: normalizeRemoteFixedUrl(o.fixedUrl) ?? '',
    binaryPath: typeof o.binaryPath === 'string' ? o.binaryPath.trim().slice(0, 1024) : '',
    hosts
  }
}

export interface RemoteSettingsDto extends Omit<RemoteStoredSettings, 'enabled'> {
  /** Đã lưu tunnel token (chế độ `fixed`) chưa — giá trị thật không bao giờ rời main. */
  hasToken: boolean
}

export interface RemoteSettingsInput extends Omit<RemoteStoredSettings, 'enabled'> {
  /** undefined = giữ nguyên, '' = xoá, chuỗi khác = đặt mới. */
  token?: string
}

export type RemotePhase = 'off' | 'waiting-vault' | 'downloading' | 'starting' | 'ready' | 'error'

/** Main chỉ trả MÃ; renderer dịch ra câu (i18n). `errorDetail` = dòng log cuối của cloudflared, nếu có. */
export type RemoteErrorCode =
  | 'port-busy'
  | 'unsupported-platform'
  | 'download'
  | 'checksum'
  | 'binary-missing'
  | 'spawn'
  | 'no-url'
  | 'health'
  | 'exited'
  /** Cloudflare đang giới hạn việc tạo quick tunnel (HTTP 429) — đợi vài phút rồi bật lại. */
  | 'rate-limited'
  | 'no-token'
  | 'no-fixed-url'
  | 'internal'

export interface RemoteSessionDto {
  deviceId: string
  deviceName: string
  startedAt: number
  lastActiveAt: number
}

export interface RemoteStatusDto {
  enabled: boolean
  phase: RemotePhase
  mode: RemoteMode
  /** Địa chỉ công khai khi `ready` (và khi đang kiểm tra sức khoẻ). */
  url: string | null
  error: RemoteErrorCode | null
  errorDetail: string | null
  /** Tiến độ tải cloudflared, 0–1, khi `downloading`. */
  progress: number | null
  sessions: RemoteSessionDto[]
  /** Lời mời ghép đang mở (chỉ hạn — bí mật chỉ trả một lần lúc tạo). */
  offerExpiresAt: number | null
  /** Vân tay khoá của desktop — điện thoại hiện cùng giá trị sau khi ghép. */
  fingerprint: string | null
}

export interface RemoteDeviceDto {
  id: string
  name: string
  fingerprint: string
  /** Origin trang web lúc ghép (chế độ quick: đổi địa chỉ là phải ghép lại). */
  origin: string
  pairedAt: number
  lastSeenAt: number | null
  pinSet: boolean
  lockedUntil: number | null
  online: boolean
}

/** Trả cho renderer để vẽ QR. Bí mật nằm trong `link` — chỉ sống 120 giây, dùng một lần. */
export interface RemoteOfferDto {
  link: string
  expiresAt: number
  fingerprint: string
}

/** Điện thoại xin ghép — renderer hiện hộp "mã trên điện thoại có phải 123 456?". */
export interface RemotePairRequestDto {
  requestId: string
  deviceName: string
  sas: string
  fingerprint: string
  expiresAt: number
}

/**
 * Main → renderer: phiên terminal do điện thoại mở. Gửi `opened` NGAY khi phiên được tạo (trước mọi
 * `TERM_STATUS`/`TERM_DATA` của nó) để renderer kịp dựng tab 📱 và đăng ký nhận output.
 */
export type RemoteTerminalEventDto =
  | {
      type: 'opened'
      sessionId: string
      hostId: string
      title: string
      subtitle: string
      deviceName: string
      cols: number
      rows: number
    }
  | { type: 'resized'; sessionId: string; cols: number; rows: number }

export function remoteCanSee(access: RemoteHostAccess | undefined): boolean {
  return access === 'data' || access === 'ask' || access === 'auto'
}

export function remoteCanControl(access: RemoteHostAccess | undefined): boolean {
  return access === 'ask' || access === 'auto'
}

/**
 * Lý do phải xác nhận một lệnh gõ trên điện thoại. Dạng mã (lệnh chỉ-đọc nhưng chưa tự chạy được)
 * thì điện thoại dịch bằng `formatMcpReason`; dạng chuỗi là câu của bộ lọc lệnh ghi
 * (`isReadOnlyCommand`) — hiện vẫn chỉ có tiếng Việt.
 */
export type RemoteCommandReason = string | McpApprovalReason

/** Kết quả phân loại lệnh — cùng hình với `McpCommandVerdict` của core (shared không import được core). */
export interface RemoteCommandVerdict {
  level: 'auto' | 'approval' | 'blocked'
  reason?: RemoteCommandReason
}

export type RemoteCommandGate =
  | { run: 'now' }
  | { run: 'confirm'; reason?: RemoteCommandReason; /** Có giá trị → phải gõ lại đúng chuỗi này (host production). */ typePhrase?: string }
  | { run: 'denied'; reason: 'no-access' | 'view-only' }

/**
 * Lệnh từ ô lệnh trên điện thoại được chạy thế nào.
 *
 * Khác MCP ở một chỗ có chủ ý: với MCP, `blocked` nghĩa là AI không được làm. Ở đây người gõ là
 * chính chủ máy — `systemctl restart nginx` là việc bình thường của họ — nên `blocked` KHÔNG cấm
 * mà thành "phải xác nhận", kèm lý do. Chỉ chạy thẳng khi lệnh chỉ-đọc VÀ host được đặt mức `auto`.
 */
export function remoteCommandGate(input: {
  access: RemoteHostAccess | undefined
  verdict: RemoteCommandVerdict
  production: boolean
  hostLabel: string
}): RemoteCommandGate {
  if (!remoteCanSee(input.access)) return { run: 'denied', reason: 'no-access' }
  if (!remoteCanControl(input.access)) return { run: 'denied', reason: 'view-only' }
  if (input.verdict.level === 'auto' && input.access === 'auto') return { run: 'now' }
  return {
    run: 'confirm',
    ...(input.verdict.reason ? { reason: input.verdict.reason } : {}),
    ...(input.production ? { typePhrase: input.hostLabel } : {})
  }
}
