import type { PluginCheckReason, PluginCheckSignal } from '@infra/shared'
import { isCheckReason } from './checkSchedule'

/**
 * Khi nào một phép kiểm định kỳ của plugin phải báo (docs/plugin-checks.md, mục "Khi nào báo").
 *
 * Cùng nguyên tắc với `trackProblem` của sơ đồ hạ tầng: **một vấn đề là một đợt, báo một lần**. Danh
 * tính của đợt là `key` do plugin đặt; số trong tiêu đề đổi mỗi lượt không làm thành vấn đề mới.
 *
 * "Đã hết" chỉ nói khi vấn đề vắng ở ít nhất hai lượt liền VÀ đã yên đủ `CHECK_QUIET_MS`. Nói sớm hơn
 * thì một vấn đề chập chờn sẽ bị báo "đã hết" trong khi nó quay lại vài phút sau mà không ai được báo.
 * Lượt không kiểm được (lỗi, bỏ, hết giờ) không đụng vào đợt nào: không thấy khác với không nhìn.
 */

/** Vắng liên tục ít nhất chừng này mới coi là hết. */
export const CHECK_QUIET_MS = 60 * 60_000
/** Số lượt liền phải thấy `warn` trước khi báo. */
export const CHECK_WARN_STREAK = 2
/** Số lượt liền phải vắng trước khi được coi là hết. */
export const CHECK_MISS_STREAK = 2
/** Số lượt liền không kiểm được thì báo một lần. */
export const CHECK_FAIL_STREAK = 3

export interface CheckIncident {
  key: string
  level: 'danger' | 'warn'
  title: string
  detail: string | null
  since: number
  lastSeenAt: number
  /** Số lượt liền thấy. */
  seen: number
  /** Số lượt liền vắng. */
  missed: number
  quietSince: number | null
  /** Mức nặng nhất đã báo trong đợt này. */
  notified: 'danger' | 'warn' | null
}

export interface CheckState {
  /** Lượt có kết quả đầu tiên; null = chưa có mốc. */
  baselineAt: number | null
  lastOkAt: number | null
  incidents: CheckIncident[]
  /** Dấu hiệu `info` của lượt gần nhất, chỉ để hiện. */
  notes: PluginCheckSignal[]
  failStreak: number
  failNotified: boolean
  /** Lượt hỏng gần nhất, tới khi có lượt kiểm được. `message` do plugin viết. */
  lastFailure: { reason: PluginCheckReason; message: string | null; at: number } | null
}

export type CheckEvent =
  | { kind: 'baseline'; danger: number; warn: number }
  | { kind: 'new' | 'worse'; level: 'danger' | 'warn'; key: string; title: string; detail: string | null }
  | { kind: 'resolved'; level: 'danger' | 'warn'; key: string; title: string; since: number }
  | { kind: 'failing'; reason: PluginCheckReason; streak: number }
  | { kind: 'working' }

export function emptyCheckState(): CheckState {
  return { baselineAt: null, lastOkAt: null, incidents: [], notes: [], failStreak: 0, failNotified: false, lastFailure: null }
}

const heavier = (a: 'danger' | 'warn', b: 'danger' | 'warn' | null): boolean => b === null || (a === 'danger' && b === 'warn')

/** Một lượt có kết quả. `signals` đã qua `parseCheckSignals` nên không trùng `key`. */
export function applyCheckReport(prev: CheckState, signals: readonly PluginCheckSignal[], now: number): { state: CheckState; events: CheckEvent[] } {
  const events: CheckEvent[] = []
  const first = prev.baselineAt === null
  // Vấn đề hạ xuống `info` là plugin nói "không còn đáng lo": tính như vắng
  const present = new Map(signals.filter((s) => s.level !== 'info').map((s) => [s.key, s]))
  const incidents: CheckIncident[] = []

  for (const old of prev.incidents) {
    const s = present.get(old.key)
    if (s) {
      present.delete(old.key)
      const next: CheckIncident = {
        ...old,
        level: s.level as 'danger' | 'warn',
        title: s.title,
        detail: s.detail,
        lastSeenAt: now,
        seen: old.seen + 1,
        missed: 0,
        quietSince: null
      }
      const ready = next.level === 'danger' || next.seen >= CHECK_WARN_STREAK
      if (ready && heavier(next.level, old.notified)) {
        events.push({ kind: old.notified === null ? 'new' : 'worse', level: next.level, key: next.key, title: next.title, detail: next.detail })
        next.notified = next.level
      }
      incidents.push(next)
      continue
    }
    const gone: CheckIncident = { ...old, seen: 0, missed: old.missed + 1, quietSince: old.quietSince ?? now }
    if (gone.missed < CHECK_MISS_STREAK || (gone.notified !== null && now - gone.quietSince! < CHECK_QUIET_MS)) {
      incidents.push(gone)
      continue
    }
    if (gone.notified !== null) events.push({ kind: 'resolved', level: gone.notified, key: gone.key, title: gone.title, since: gone.since })
  }

  let danger = 0
  let warn = 0
  for (const s of present.values()) {
    const level = s.level as 'danger' | 'warn'
    if (level === 'danger') danger += 1
    else warn += 1
    const tell = first || level === 'danger'
    incidents.push({ key: s.key, level, title: s.title, detail: s.detail, since: now, lastSeenAt: now, seen: 1, missed: 0, quietSince: null, notified: tell ? level : null })
    // Lượt đầu là mốc: những gì có sẵn gom thành một dòng, không bắn từng cái
    if (tell && !first) events.push({ kind: 'new', level, key: s.key, title: s.title, detail: s.detail })
  }
  if (first && danger + warn > 0) events.push({ kind: 'baseline', danger, warn })
  if (prev.failNotified) events.push({ kind: 'working' })

  return {
    state: {
      baselineAt: prev.baselineAt ?? now,
      lastOkAt: now,
      incidents,
      notes: signals.filter((s) => s.level === 'info').map((s) => ({ ...s })),
      failStreak: 0,
      failNotified: false,
      lastFailure: null
    },
    events
  }
}

/** Một lượt không kiểm được. Mọi vấn đề giữ nguyên. Lượt bị BỎ (vault khoá) thì không gọi hàm này. */
export function applyCheckFailure(prev: CheckState, reason: PluginCheckReason, now: number, message: string | null = null): { state: CheckState; events: CheckEvent[] } {
  const failStreak = prev.failStreak + 1
  const tell = !prev.failNotified && failStreak >= CHECK_FAIL_STREAK
  return {
    state: { ...prev, failStreak, failNotified: prev.failNotified || tell, lastFailure: { reason, message, at: now } },
    events: tell ? [{ kind: 'failing', reason, streak: failStreak }] : []
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function parseIncident(raw: unknown): CheckIncident | null {
  if (!isObject(raw) || typeof raw.key !== 'string' || typeof raw.title !== 'string') return null
  const since = num(raw.since)
  const lastSeenAt = num(raw.lastSeenAt)
  if ((raw.level !== 'danger' && raw.level !== 'warn') || since === null || lastSeenAt === null) return null
  return {
    key: raw.key,
    level: raw.level,
    title: raw.title,
    detail: typeof raw.detail === 'string' ? raw.detail : null,
    since,
    lastSeenAt,
    seen: num(raw.seen) ?? 0,
    missed: num(raw.missed) ?? 0,
    quietSince: num(raw.quietSince),
    notified: raw.notified === 'danger' || raw.notified === 'warn' ? raw.notified : null
  }
}

function parseFailure(raw: unknown): CheckState['lastFailure'] {
  if (!isObject(raw) || !isCheckReason(raw.reason)) return null
  return { reason: raw.reason, message: typeof raw.message === 'string' ? raw.message : null, at: num(raw.at) ?? 0 }
}

/** Đọc lại trạng thái đã lưu. Hỏng thì về trạng thái trống: lượt sau thành mốc mới, không bắn cả loạt. */
export function parseCheckState(raw: unknown): CheckState {
  if (!isObject(raw) || !Array.isArray(raw.incidents)) return emptyCheckState()
  return {
    baselineAt: num(raw.baselineAt),
    lastOkAt: num(raw.lastOkAt),
    incidents: raw.incidents.map(parseIncident).filter((i): i is CheckIncident => i !== null),
    notes: Array.isArray(raw.notes)
      ? raw.notes
          .filter((n): n is Record<string, unknown> => isObject(n) && typeof n.key === 'string' && typeof n.title === 'string')
          .map((n) => ({ key: n.key as string, level: 'info' as const, title: n.title as string, detail: typeof n.detail === 'string' ? n.detail : null }))
      : [],
    failStreak: num(raw.failStreak) ?? 0,
    failNotified: raw.failNotified === true,
    lastFailure: parseFailure(raw.lastFailure)
  }
}
