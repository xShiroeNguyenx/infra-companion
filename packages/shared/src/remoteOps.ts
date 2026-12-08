import type { RemoteCommandReason, RemoteHostAccess } from './remote'
import type { TunnelStatus } from './types'

/**
 * Thao tác điện thoại gọi được sau khi đăng nhập (giai đoạn 4 — docs/PLAN-PHONE-REMOTE.md §5).
 *
 * Tin tới main đã qua chữ ký + PIN, nhưng vẫn coi tham số là KHÔNG tin được: một trang bị thay mã
 * (giới hạn đã nêu ở §4) gửi được bất cứ thứ gì. Mọi parser ở đây kiểm chặt kiểu + độ dài và trả
 * `null` khi sai, để main không phải tự kiểm từng chỗ. Chỉ dùng thứ có ở cả Node lẫn trình duyệt.
 */

// ── Giới hạn ────────────────────────────────────────────────────────────────────────────────

export const REMOTE_TERM_MIN_COLS = 20
export const REMOTE_TERM_MAX_COLS = 300
export const REMOTE_TERM_MIN_ROWS = 5
export const REMOTE_TERM_MAX_ROWS = 200
/** Output gần nhất giữ lại cho mỗi phiên — phát lại khi điện thoại nối lại (tắt màn hình, rớt mạng). */
export const REMOTE_TERM_BACKLOG_CHARS = 200_000
/** Một lần gửi phím thô / dán. */
export const REMOTE_INPUT_MAX_CHARS = 4096
/** Một dòng ở ô lệnh. */
export const REMOTE_COMMAND_MAX_CHARS = 2000
/** Mỗi thiết bị mở tối đa chừng này phiên terminal cùng lúc. */
export const REMOTE_TERM_MAX_PER_DEVICE = 6

const ID = /^[A-Za-z0-9_-]{1,80}$/

// ── DTO trả về điện thoại ───────────────────────────────────────────────────────────────────

export interface RemoteHostMetrics {
  ts: number
  ok: boolean
  cpuPct: number | null
  memUsedPct: number | null
  diskUsedPct: number | null
  load1: number | null
  cpuCount: number | null
}

export interface RemoteHostItem {
  id: string
  label: string
  access: RemoteHostAccess
  production: boolean
  group: string | null
  /** Mở terminal được không (mức điều khiển VÀ host SSH). */
  canTerminal: boolean
  /** Số liệu giám sát gần nhất nếu host đang được theo dõi ở desktop. */
  metrics: RemoteHostMetrics | null
}

export type RemoteTermStatus = 'connecting' | 'connected' | 'reconnecting' | 'exited'

export interface RemoteTermInfo {
  sid: string
  hostId: string
  title: string
  status: RemoteTermStatus
  cols: number
  rows: number
  /** Đang ở chế độ phím thô (gõ thẳng, không phân loại). */
  raw: boolean
  startedAt: number
}

export interface RemoteTermAttachResult {
  info: RemoteTermInfo
  /** Output gần nhất — ghi vào xterm TRƯỚC các `term.data` tới sau. */
  backlog: string
}

export type RemoteTermCmdResult =
  | { result: 'sent' }
  /** Phải hỏi lại người dùng; gửi lại với `confirmed: true` (+ `typed` khi có `typePhrase`). */
  | { result: 'confirm'; reason: RemoteCommandReason | null; typePhrase: string | null }

export interface RemoteTunnelItem {
  id: string
  label: string
  type: string
  bindPort: number
  hostId: string
  hostLabel: string
  status: TunnelStatus
  detail: string | null
  canControl: boolean
}

export interface RemoteAlarmItem {
  id: number
  ts: number
  kind: string
  source: string
  severity: string
  hostId: string | null
  hostLabel: string | null
  title: string
  detail: string | null
}

/** Sự kiện main đẩy xuống điện thoại (`evt`). */
export type RemoteEventName = 'term.data' | 'term.status' | 'term.exit' | 'alarm' | 'tunnel'

// ── Kiểm tham số ────────────────────────────────────────────────────────────────────────────

function obj(args: unknown): Record<string, unknown> | null {
  return args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : null
}

function idOf(value: unknown): string | null {
  return typeof value === 'string' && ID.test(value) ? value : null
}

function intIn(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : null
}

/** Cỡ terminal: số nguyên, kẹp vào khoảng cho phép (điện thoại nhỏ/lớn bất thường vẫn chạy). */
export function parseTermSize(args: unknown): { cols: number; rows: number } | null {
  const o = obj(args)
  if (!o) return null
  const cols = intIn(o.cols, REMOTE_TERM_MIN_COLS, REMOTE_TERM_MAX_COLS)
  const rows = intIn(o.rows, REMOTE_TERM_MIN_ROWS, REMOTE_TERM_MAX_ROWS)
  return cols === null || rows === null ? null : { cols, rows }
}

export function parseHostArgs(args: unknown): { hostId: string } | null {
  const hostId = idOf(obj(args)?.hostId)
  return hostId ? { hostId } : null
}

export function parseIdArgs(args: unknown): { id: string } | null {
  const id = idOf(obj(args)?.id)
  return id ? { id } : null
}

export function parseSidArgs(args: unknown): { sid: string } | null {
  const sid = idOf(obj(args)?.sid)
  return sid ? { sid } : null
}

export function parseTermOpenArgs(args: unknown): { hostId: string; cols: number; rows: number } | null {
  const host = parseHostArgs(args)
  const size = parseTermSize(args)
  return host && size ? { ...host, ...size } : null
}

export function parseTermSizedArgs(args: unknown): { sid: string; cols: number; rows: number } | null {
  const sid = parseSidArgs(args)
  const size = parseTermSize(args)
  return sid && size ? { ...sid, ...size } : null
}

export function parseTermCmdArgs(args: unknown): { sid: string; command: string; confirmed: boolean; typed: string } | null {
  const o = obj(args)
  const sid = parseSidArgs(args)
  if (!o || !sid || typeof o.command !== 'string' || o.command.length > REMOTE_COMMAND_MAX_CHARS) return null
  if (o.confirmed !== undefined && typeof o.confirmed !== 'boolean') return null
  if (o.typed !== undefined && (typeof o.typed !== 'string' || o.typed.length > 200)) return null
  return { ...sid, command: o.command, confirmed: o.confirmed === true, typed: typeof o.typed === 'string' ? o.typed : '' }
}

export function parseTermInputArgs(args: unknown): { sid: string; data: string } | null {
  const o = obj(args)
  const sid = parseSidArgs(args)
  if (!o || !sid || typeof o.data !== 'string' || o.data.length === 0 || o.data.length > REMOTE_INPUT_MAX_CHARS) return null
  return { ...sid, data: o.data }
}

export function parseTermRawArgs(args: unknown): { sid: string; on: boolean } | null {
  const o = obj(args)
  const sid = parseSidArgs(args)
  return o && sid && typeof o.on === 'boolean' ? { ...sid, on: o.on } : null
}

// ── Phím đặc biệt ───────────────────────────────────────────────────────────────────────────

/** Phím trên thanh phím của điện thoại — bàn phím ảo không gõ được mấy phím này. */
export const REMOTE_TERM_KEYS = {
  'ctrl-c': '\x03',
  'ctrl-d': '\x04',
  'ctrl-z': '\x1a',
  'ctrl-l': '\x0c',
  esc: '\x1b',
  tab: '\t',
  enter: '\r',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  home: '\x1b[H',
  end: '\x1b[F',
  pgup: '\x1b[5~',
  pgdn: '\x1b[6~'
} as const

export type RemoteTermKey = keyof typeof REMOTE_TERM_KEYS

export function parseTermKeyArgs(args: unknown): { sid: string; key: RemoteTermKey } | null {
  const o = obj(args)
  const sid = parseSidArgs(args)
  if (!o || !sid || typeof o.key !== 'string' || !Object.prototype.hasOwnProperty.call(REMOTE_TERM_KEYS, o.key)) return null
  return { ...sid, key: o.key as RemoteTermKey }
}

/**
 * Ngoài chế độ phím thô chỉ cho Ctrl+C (dừng lệnh đang chạy). Các phím còn lại đều chạy được thứ
 * không qua phân loại: ↑ rồi Enter gọi lại một lệnh cũ, Tab hoàn tất thành lệnh khác.
 */
export function remoteKeyAllowed(key: RemoteTermKey, raw: boolean): boolean {
  return raw || key === 'ctrl-c'
}

// ── Ô lệnh ──────────────────────────────────────────────────────────────────────────────────

export type RemoteCommandCheck = { ok: true; command: string } | { ok: false; reason: 'empty' | 'too-long' | 'control' }

/**
 * Một dòng lệnh từ ô lệnh. Cấm ký tự điều khiển (kể cả xuống dòng): `ls\nrm -rf /` mà lọt qua thì
 * shell chạy hai lệnh trong khi bộ phân loại chỉ đọc một.
 */
export function checkRemoteCommand(text: string): RemoteCommandCheck {
  const command = text.trim()
  if (!command) return { ok: false, reason: 'empty' }
  if (command.length > REMOTE_COMMAND_MAX_CHARS) return { ok: false, reason: 'too-long' }
  // Mã ký tự thay vì regex: U+2028/2029 viết thẳng trong regex là ký tự xuống dòng của JS
  if (hasControlChar(command)) return { ok: false, reason: 'control' }
  return { ok: true, command }
}

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true
  }
  return false
}

/**
 * Phím gửi vào terminal cho một lệnh đã duyệt: Ctrl+E (về cuối dòng) + Ctrl+U (xoá từ con trỏ về
 * đầu dòng) rồi mới tới lệnh + Enter. Không xoá dòng thì phần ai đó đã gõ dở (ở desktop, hoặc bằng
 * phím thô) sẽ dính vào TRƯỚC lệnh vừa được phân loại — `rm -rf /tmp/x; ` + `ls` chạy cả hai.
 */
export function remoteCommandKeystrokes(command: string): string {
  return `\x05\x15${command}\r`
}
