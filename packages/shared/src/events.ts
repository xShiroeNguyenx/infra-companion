import { MAP_LOST_FORGET_MS } from './infraMap'
import type { AppEventDto, AppEventKind, AppEventSeverity, AppEventSource } from './types'

/**
 * Trung tâm thông báo + đánh dấu sự kiện — phần thuần dùng ở renderer (gom theo ngày, đếm chưa
 * đọc, đổi sự kiện thành vạch trên biểu đồ). Kho lưu (`EventStore`, SQLite) nằm ở core; renderer
 * không import được core nên các phép tính hiển thị đặt ở đây.
 */

export const EVENT_SOURCES: readonly AppEventSource[] = ['monitor', 'replication', 'watcher', 'tunnel', 'http', 'map', 'check', 'terminal', 'user', 'app', 'remote']

/** Khoá ngày THEO GIỜ MÁY, dạng YYYY-MM-DD — để gom "hôm nay / hôm qua / ngày cụ thể". */
export function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Gom sự kiện theo ngày, GIỮ thứ tự đầu vào (danh sách đến từ store đã xếp mới → cũ). Một ngày
 * chỉ xuất hiện một lần dù sự kiện của nó nằm rải rác trong đầu vào.
 */
export function groupEventsByDay<T extends { ts: number }>(events: readonly T[]): Array<{ day: string; items: T[] }> {
  const byDay = new Map<string, T[]>()
  for (const ev of events) {
    const key = dayKey(ev.ts)
    const bucket = byDay.get(key)
    if (bucket) bucket.push(ev)
    else byDay.set(key, [ev])
  }
  return [...byDay.entries()].map(([day, items]) => ({ day, items }))
}

/** Số chưa đọc = sự kiện chưa ack, KHÔNG tính marker (marker là thứ user tự ghi, không cần "đọc"). */
export function countUnread(events: readonly Pick<AppEventDto, 'kind' | 'ackedAt'>[]): number {
  let n = 0
  for (const ev of events) if (ev.kind !== 'marker' && ev.ackedAt === null) n += 1
  return n
}

/** Mức nghiêm trọng mặc định theo loại — nơi ghi sự kiện có thể ghi đè (vd offline = critical). */
export function defaultSeverity(kind: AppEventKind): AppEventSeverity {
  return kind === 'alert' ? 'warning' : 'info'
}

/** Một vạch trên biểu đồ: marker của user (accent), alert (danger/warning), recover (success). */
export interface ChartMarker {
  ts: number
  label: string
  tone: 'accent' | 'warning' | 'danger' | 'success'
}

/** Đổi sự kiện thành vạch: `info` không vẽ (không phải mốc đáng nhìn), marker/alert/recover thì có. */
export function toChartMarkers(events: readonly AppEventDto[]): ChartMarker[] {
  const out: ChartMarker[] = []
  for (const ev of events) {
    if (ev.kind === 'marker') out.push({ ts: ev.ts, label: ev.title, tone: 'accent' })
    else if (ev.kind === 'alert') out.push({ ts: ev.ts, label: ev.title, tone: ev.severity === 'critical' ? 'danger' : 'warning' })
    else if (ev.kind === 'recover') out.push({ ts: ev.ts, label: ev.title, tone: 'success' })
  }
  return out
}

/** Vị trí X (0–100) của một mốc trên trục thời gian `from…to`; null nếu nằm ngoài khoảng. */
export function markerX(ts: number, from: number, to: number): number | null {
  if (to <= from || ts < from || ts > to) return null
  return ((ts - from) / (to - from)) * 100
}

// ---------------------------------------------------------------------------
// Trung tâm thông báo: mức độ hiển thị, tiêu đề gọn, gom nhóm, lọc, đếm theo ngày
// ---------------------------------------------------------------------------

/** Mức độ hiển thị — MỘT màu cho mỗi sự kiện, dùng chung cho nhãn, cột biểu đồ và vạch trên dải giờ. */
export type EventTone = 'critical' | 'warning' | 'recover' | 'marker' | 'info'
/** Thứ tự cho bộ lọc "Mức độ" và chú thích: nặng → nhẹ. */
export const EVENT_TONES: readonly EventTone[] = ['critical', 'warning', 'recover', 'marker', 'info']

export function eventTone(event: Pick<AppEventDto, 'kind' | 'severity'>): EventTone {
  if (event.kind === 'marker') return 'marker'
  if (event.kind === 'recover') return 'recover'
  return event.severity === 'critical' ? 'critical' : event.severity === 'warning' ? 'warning' : 'info'
}

/** Emoji / ký hiệu đầu câu (🔴 ⚠ ✅ …). KHÔNG dùng `\p{Emoji}`: nhóm đó gồm cả chữ số 0–9 và `#`. */
const LEAD_PICTO = /^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u
/** Tiền tố `[host]` mà các nguồn cảnh báo đặt đầu câu (`formatAlertText`, `mapEventToAppEvent`). */
const LEAD_HOST_TAG = /^\[[^\]\n]{1,80}\]\s*/

/**
 * Tiêu đề để hiện trong bảng: bỏ emoji đầu câu (đã có nhãn mức độ) và tiền tố `[host]` (đã có cột
 * Host), rồi viết hoa chữ đầu nếu từ đầu tiên là chữ thường thuần ("không kết nối…" → "Không kết
 * nối…"). Từ đầu có số / dấu chấm / gạch (tên host, lệnh, `nginx-1`) thì giữ nguyên: viết hoa tên
 * máy là sai thông tin. Câu chỉ toàn emoji + host thì trả nguyên văn, không bao giờ trả chuỗi rỗng.
 */
export function eventDisplayTitle(title: string): string {
  let s = title.replace(LEAD_PICTO, '').replace(LEAD_HOST_TAG, '').replace(LEAD_PICTO, '').trim()
  if (!s) return title.trim()
  if (/^\p{Ll}\p{L}*(?:\s|$)/u.test(s)) s = s.charAt(0).toLocaleUpperCase() + s.slice(1)
  return s
}

/**
 * Khoá gom nhóm: cùng nguồn, cùng loại, cùng mức độ và cùng câu khi bỏ host cùng những SỐ ĐẾM đứng
 * riêng thành một từ ("26 kết nối CLOSE-WAIT tới db:3306" ≡ "34 kết nối CLOSE-WAIT tới db:3306").
 * Số dính vào chữ hay dấu (cổng `:80`, IP `10.20.30.40`, host `app-07`) vẫn giữ: khác cổng, khác máy
 * là chuyện khác nhau. Sự kiện cùng khoá ở NHIỀU host gộp thành một dòng "3 host".
 */
export function eventGroupKey(event: Pick<AppEventDto, 'source' | 'kind' | 'severity' | 'title'>): string {
  const signature = eventDisplayTitle(event.title)
    .toLocaleLowerCase()
    .replace(/(^|\s)\d+(?=\s|$)/g, '$1#')
  return `${event.source}|${event.kind}|${event.severity}|${signature}`
}

export interface EventGroup<T extends AppEventDto = AppEventDto> {
  key: string
  /** Lần mới nhất — tiêu đề, thời gian "lần cuối" và mức độ của cả nhóm lấy từ đây. */
  latest: T
  /** Mọi lần trong nhóm, giữ thứ tự đầu vào (mới → cũ). */
  items: T[]
  /** Host liên quan, không trùng, theo thứ tự xuất hiện (host báo gần nhất đứng đầu). */
  hostIds: string[]
  /** Số lần chưa đọc trong nhóm (không tính marker). */
  unread: number
}

/**
 * Gom các sự kiện giống nhau (cùng `eventGroupKey`). Đầu vào phải xếp mới → cũ như store trả về;
 * nhóm xếp theo lần mới nhất của nó, nên thứ tự nhóm khớp với thứ tự danh sách phẳng.
 */
export function groupSimilarEvents<T extends AppEventDto>(events: readonly T[]): Array<EventGroup<T>> {
  const groups = new Map<string, EventGroup<T>>()
  for (const ev of events) {
    const key = eventGroupKey(ev)
    let group = groups.get(key)
    if (!group) {
      group = { key, latest: ev, items: [], hostIds: [], unread: 0 }
      groups.set(key, group)
    }
    group.items.push(ev)
    if (ev.hostId && !group.hostIds.includes(ev.hostId)) group.hostIds.push(ev.hostId)
    if (ev.kind !== 'marker' && ev.ackedAt === null) group.unread += 1
  }
  return [...groups.values()]
}

/** Bỏ dấu tiếng Việt + chữ thường, để gõ "ket noi" vẫn tìm ra "kết nối". */
export function foldSearchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
}

export interface EventFilter {
  /** Tìm trong tiêu đề, chi tiết và nhãn host; bỏ dấu, không phân biệt hoa thường. Rỗng = không lọc. */
  text?: string
  /** null / không có = mọi mức độ. */
  tones?: ReadonlySet<EventTone> | null
  /** null / không có = mọi nguồn. */
  sources?: ReadonlySet<AppEventSource> | null
  /** Phạm vi host (một host hoặc cả nhóm). null = cả fleet; sự kiện không gắn host bị loại khi có phạm vi. */
  hostIds?: ReadonlySet<string> | null
  unreadOnly?: boolean
}

export function filterEvents<T extends AppEventDto>(
  events: readonly T[],
  filter: EventFilter,
  hostLabelOf: (hostId: string) => string | undefined = () => undefined
): T[] {
  const words = foldSearchText(filter.text ?? '')
    .split(/\s+/)
    .filter(Boolean)
  return events.filter((ev) => {
    if (filter.unreadOnly && (ev.kind === 'marker' || ev.ackedAt !== null)) return false
    if (filter.sources && !filter.sources.has(ev.source)) return false
    if (filter.tones && !filter.tones.has(eventTone(ev))) return false
    if (filter.hostIds && (!ev.hostId || !filter.hostIds.has(ev.hostId))) return false
    if (words.length > 0) {
      const hay = foldSearchText(`${ev.title}\n${ev.detail ?? ''}\n${ev.hostId ? (hostLabelOf(ev.hostId) ?? '') : ''}`)
      // Mọi từ đều phải có (AND): "app-05 446" thu hẹp, không nới rộng
      if (!words.every((w) => hay.includes(w))) return false
    }
    return true
  })
}

/** Một lần "mất kết nối" của sơ đồ hạ tầng giờ ra sao. */
export type LossOutcome = { state: 'recovered'; at: number } | { state: 'open' } | { state: 'unknown' }

/** Câu do `mapEventToAppEvent` (core) viết; test ở `mapEvents.test.ts` giữ hai bên khớp nhau. */
const LOST_TITLE = /^mất kết nối tới (.+)$/i
const RECONNECTED_TITLE = /^đã kết nối lại tới (.+)$/i

/**
 * Ghép mỗi cảnh báo "mất kết nối" với lần "đã kết nối lại" kế tiếp của cùng host, cùng đầu kia.
 * Trả theo id cảnh báo; sự kiện khác không có mặt trong kết quả.
 *
 * `unknown` là khi KHÔNG được kết luận là còn hỏng: quá `MAP_LOST_FORGET_MS` thì sơ đồ thôi theo dõi nên
 * không bao giờ có sự kiện nối lại; hoặc sau đó lại có một lần mất nữa mà thiếu lần nối lại ở giữa.
 *
 * Phải truyền danh sách CHƯA lọc theo mức độ / ô tìm: lọc mất sự kiện nối lại thì mọi thứ thành chưa khôi phục.
 */
export function lossOutcomes(events: readonly AppEventDto[], now: number): Map<number, LossOutcome> {
  const out = new Map<number, LossOutcome>()
  /** Sự kiện kế tiếp (mới hơn) của từng cặp host + đầu kia: lúc nối lại, hoặc 'lost'. */
  const next = new Map<string, number | 'lost'>()
  const newestFirst = events.filter((ev) => ev.source === 'map').sort((a, b) => b.ts - a.ts || b.id - a.id)
  for (const ev of newestFirst) {
    const title = eventDisplayTitle(ev.title)
    const lost = ev.kind === 'alert' ? LOST_TITLE.exec(title) : null
    const back = ev.kind === 'recover' ? RECONNECTED_TITLE.exec(title) : null
    const peer = lost?.[1] ?? back?.[1]
    if (!peer) continue
    const key = `${ev.hostId ?? ''}|${peer}`
    if (back) {
      next.set(key, ev.ts)
      continue
    }
    const after = next.get(key)
    if (typeof after === 'number') out.set(ev.id, { state: 'recovered', at: after })
    else out.set(ev.id, { state: after === 'lost' || now - ev.ts > MAP_LOST_FORGET_MS ? 'unknown' : 'open' })
    next.set(key, 'lost')
  }
  return out
}

/** Trạng thái chung của một dòng (một lần hoặc cả nhóm): còn cái nào chưa khôi phục thì nói cái đó trước. */
export function summarizeLoss(items: readonly Pick<AppEventDto, 'id'>[], outcomes: ReadonlyMap<number, LossOutcome>): (LossOutcome & { open: number }) | null {
  let open = 0
  let unknown = false
  let at: number | null = null
  for (const item of items) {
    const o = outcomes.get(item.id)
    if (!o) continue
    if (o.state === 'open') open += 1
    else if (o.state === 'unknown') unknown = true
    else at = Math.max(at ?? 0, o.at)
  }
  if (open > 0) return { state: 'open', open }
  if (unknown) return { state: 'unknown', open }
  return at === null ? null : { state: 'recovered', at, open }
}

export interface DayToneCount {
  /** `dayKey` của ngày. */
  key: string
  /** 12:00 trưa ngày đó (giờ máy) — để định dạng nhãn ngày mà không lệch vì giờ mùa hè. */
  noon: number
  counts: Record<EventTone, number>
  total: number
}

const emptyCounts = (): Record<EventTone, number> => ({ critical: 0, warning: 0, recover: 0, marker: 0, info: 0 })

/**
 * Đếm sự kiện theo mức độ cho `days` ngày gần nhất tính tới `now`, cũ → mới (trái → phải).
 * Ngày không có gì vẫn có mặt với số 0, để biểu đồ giữ đúng khoảng cách giữa các ngày.
 */
export function dailyToneCounts(events: readonly AppEventDto[], days: number, now: number): DayToneCount[] {
  const byDay = new Map<string, Record<EventTone, number>>()
  for (const ev of events) {
    const key = dayKey(ev.ts)
    let row = byDay.get(key)
    if (!row) {
      row = emptyCounts()
      byDay.set(key, row)
    }
    row[eventTone(ev)] += 1
  }
  const n = Math.max(1, Math.floor(days))
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(now)
    date.setHours(12, 0, 0, 0)
    date.setDate(date.getDate() - (n - 1 - i))
    const key = dayKey(date.getTime())
    const counts = byDay.get(key) ?? emptyCounts()
    return { key, noon: date.getTime(), counts, total: EVENT_TONES.reduce((sum, tone) => sum + counts[tone], 0) }
  })
}
