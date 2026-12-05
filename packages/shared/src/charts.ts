/**
 * Tính toán THUẦN cho các màn hình dạng biểu đồ ở renderer (Disk Usage, Cron, Package Updates,
 * Key Rotation, Folder Sync, Services, Processes, Notifications). Đặt ở `shared` để renderer dùng được mà không kéo `@infra/core` vào bundle web,
 * và vẫn có test (vitest chỉ quét `packages/core`).
 */

import type { HostUpdatesDto, ProcessInfoDto, RotateResult, ServiceInfoDto } from './types'
import type { DiffEntry, DiffStatus } from './folderSync'
import { needsReboot } from './pkgSummary'

// ───────────────────────── Treemap ─────────────────────────

export interface TreemapRect {
  /** Chỉ số của phần tử trong mảng `values` đầu vào. */
  index: number
  x: number
  y: number
  w: number
  h: number
}

/** Tỉ lệ cạnh xấu nhất của một hàng nếu xếp dọc theo cạnh dài `side`. */
function worstRatio(row: readonly number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0)
  if (sum <= 0 || side <= 0) return Infinity
  const max = Math.max(...row)
  const min = Math.min(...row)
  const s2 = sum * sum
  const side2 = side * side
  return Math.max((side2 * max) / s2, s2 / (side2 * min))
}

/**
 * Treemap kiểu "squarified": chia hình chữ nhật `width × height` thành các ô có DIỆN TÍCH tỉ lệ
 * với `values`, cố giữ ô gần vuông (ô dẹt như sợi chỉ thì không đọc được, không bấm được).
 * Giá trị ≤ 0 hoặc không hữu hạn bị bỏ qua (không có ô). Kết quả xếp theo giá trị giảm dần.
 */
export function squarify(values: readonly number[], width: number, height: number): TreemapRect[] {
  const items = values
    .map((value, index) => ({ value, index }))
    .filter((item) => Number.isFinite(item.value) && item.value > 0)
    .sort((a, b) => b.value - a.value)
  const total = items.reduce((n, item) => n + item.value, 0)
  if (items.length === 0 || width <= 0 || height <= 0) return []

  // Đổi giá trị sang diện tích để mọi phép so tỉ lệ cạnh làm trên cùng đơn vị
  const scale = (width * height) / total
  const areas = items.map((item) => item.value * scale)
  const out: TreemapRect[] = []
  let x = 0
  let y = 0
  let w = width
  let h = height
  let start = 0

  while (start < areas.length) {
    const side = Math.min(w, h)
    let end = start + 1
    // Thêm ô vào hàng chừng nào tỉ lệ xấu nhất còn không tệ đi
    while (end < areas.length && worstRatio(areas.slice(start, end + 1), side) <= worstRatio(areas.slice(start, end), side)) {
      end += 1
    }
    const row = areas.slice(start, end)
    const rowArea = row.reduce((a, b) => a + b, 0)
    const last = end === areas.length
    if (w >= h) {
      // Hàng là một CỘT dọc ở mép trái. Hàng cuối ăn hết phần còn lại để không hở vì sai số.
      const colW = last ? w : rowArea / h
      let cy = y
      row.forEach((area, i) => {
        const cellH = i === row.length - 1 ? y + h - cy : area / colW
        out.push({ index: items[start + i]!.index, x, y: cy, w: colW, h: cellH })
        cy += cellH
      })
      x += colW
      w -= colW
    } else {
      const rowH = last ? h : rowArea / w
      let cx = x
      row.forEach((area, i) => {
        const cellW = i === row.length - 1 ? x + w - cx : area / rowH
        out.push({ index: items[start + i]!.index, x: cx, y, w: cellW, h: rowH })
        cx += cellW
      })
      y += rowH
      h -= rowH
    }
    start = end
  }
  return out
}

// ───────────────────────── Cron ─────────────────────────

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DOW_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

const CRON_SPECIALS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *'
}

/** Một trường cron → tập giá trị. null khi cú pháp không hiểu hoặc ra ngoài khoảng. */
function cronField(field: string, min: number, max: number, names?: readonly string[]): Set<number> | null {
  const out = new Set<number>()
  const value = (raw: string): number | null => {
    const named = names ? names.indexOf(raw.toLowerCase()) : -1
    if (named >= 0) return named + (names === MONTH_NAMES ? 1 : 0)
    return /^\d{1,2}$/.test(raw) ? Number(raw) : null
  }
  for (const part of field.split(',')) {
    const match = part.match(/^([^/]+)(?:\/(\d+))?$/)
    if (!match) return null
    const step = match[2] === undefined ? 1 : Number(match[2])
    if (step < 1) return null
    let from: number
    let to: number
    if (match[1] === '*') {
      from = min
      to = max
    } else {
      const range = match[1]!.split('-')
      if (range.length > 2) return null
      const a = value(range[0]!)
      const b = range.length === 2 ? value(range[1]!) : a
      if (a === null || b === null) return null
      from = a
      // `5/15` (không có khoảng) nghĩa là "từ 5, cách 15" tới hết
      to = range.length === 1 && match[2] !== undefined ? max : b
    }
    if (from < min || to > max || from > to) return null
    for (let v = from; v <= to; v += step) out.add(v)
  }
  return out
}

/**
 * Các PHÚT TRONG NGÀY (0–1439, tăng dần) mà một lịch cron chạy vào ngày đã cho.
 *
 * · Mảng rỗng = lịch hợp lệ nhưng không chạy ngày đó (job hằng tuần, hằng tháng…), và cả
 *   `@reboot` (không gắn với giờ nào).
 * · null = không hiểu biểu thức — UI phải nói là không vẽ được, đừng vẽ một dải trống trông như
 *   "không chạy".
 *
 * Theo đúng luật của cron: khi CẢ ngày-trong-tháng lẫn thứ đều bị giới hạn thì khớp MỘT trong hai
 * là chạy; thứ `7` cũng là Chủ nhật. `month` tính từ 1.
 */
export function cronRunMinutes(schedule: string, year: number, month: number, day: number): number[] | null {
  const trimmed = schedule.trim()
  if (trimmed.toLowerCase() === '@reboot') return []
  const parts = (CRON_SPECIALS[trimmed.toLowerCase()] ?? trimmed).split(/\s+/)
  if (parts.length !== 5) return null
  const [minF, hourF, domF, monF, dowF] = parts as [string, string, string, string, string]
  const minutes = cronField(minF, 0, 59)
  const hours = cronField(hourF, 0, 23)
  const doms = cronField(domF, 1, 31)
  const months = cronField(monF, 1, 12, MONTH_NAMES)
  const dows = cronField(dowF, 0, 7, DOW_NAMES)
  if (!minutes || !hours || !doms || !months || !dows) return null
  if (dows.has(7)) dows.add(0)

  if (!months.has(month)) return []
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  const domAny = domF.startsWith('*')
  const dowAny = dowF.startsWith('*')
  const dayMatches = domAny || dowAny ? doms.has(day) && dows.has(weekday) : doms.has(day) || dows.has(weekday)
  if (!dayMatches) return []

  const out: number[] = []
  for (const hour of [...hours].sort((a, b) => a - b)) {
    for (const minute of [...minutes].sort((a, b) => a - b)) out.push(hour * 60 + minute)
  }
  return out
}

/** Đếm số lần chạy rơi vào từng ô khi chia 24 giờ thành `slots` ô đều nhau. */
export function cronSlots(minutes: readonly number[], slots: number): number[] {
  const n = Math.max(1, Math.floor(slots))
  const out = new Array<number>(n).fill(0)
  for (const minute of minutes) {
    if (minute < 0 || minute >= 1440) continue
    out[Math.floor((minute / 1440) * n)]! += 1
  }
  return out
}

// ───────────────────────── Package updates ─────────────────────────

export type PatchTone = 'error' | 'security' | 'reboot' | 'pending' | 'clean'

/** Mức đáng lo của một máy sau khi quét bản vá — cái nặng nhất thắng. */
export function patchTone(row: Pick<HostUpdatesDto, 'updates' | 'error'>): PatchTone {
  if (row.error) return 'error'
  if (row.updates.some((u) => u.security)) return 'security'
  if (row.updates.length === 0) return 'clean'
  return needsReboot(row.updates) ? 'reboot' : 'pending'
}

// ───────────────────────── Key rotation ─────────────────────────

export type RotateStepState = 'ok' | 'fail' | 'skipped'

/**
 * Kết quả xoay key của một host → trạng thái BA bước (đẩy key mới · đăng nhập thử · gỡ key cũ).
 *
 * Main chỉ trả về kết quả CUỐI, không báo tiến độ từng bước, nên đây là suy ngược từ `stage`:
 * · `error` xảy ra trước khi xác minh → bước 1 hỏng, hai bước sau không chạy.
 * · `not-verified` → đã ghi key, đăng nhập thử hỏng, KHÔNG đụng key cũ.
 * · `installed` → hai bước đầu xong; bước gỡ bị bỏ qua nếu không chọn key cũ, còn nếu có chọn
 *   thì nghĩa là gỡ thất bại.
 */
export function rotateSteps(stage: RotateResult['stage'], removesOld: boolean): [RotateStepState, RotateStepState, RotateStepState] {
  if (stage === 'rotated') return ['ok', 'ok', 'ok']
  if (stage === 'installed') return ['ok', 'ok', removesOld ? 'fail' : 'skipped']
  if (stage === 'not-verified') return ['ok', 'fail', 'skipped']
  return ['fail', 'skipped', 'skipped']
}

// ───────────────────────── Folder sync ─────────────────────────

export interface FolderBreakdownRow {
  /** Thư mục cấp đầu (tính từ gốc của cặp); `''` = file nằm ngay ở gốc. */
  folder: string
  total: number
  /** Số file KHÔNG ở trạng thái `same`. */
  changed: number
  counts: Record<DiffStatus, number>
}

const emptyDiffCounts = (): Record<DiffStatus, number> => ({
  same: 0,
  'local-newer': 0,
  'remote-newer': 0,
  'local-only': 0,
  'remote-only': 0,
  conflict: 0
})

/**
 * Gom kết quả so lệch theo thư mục cấp đầu: trả lời "chỗ lệch nằm ở ĐÂU" mà bảng phẳng từng file
 * không trả lời được. Xếp thư mục nhiều lệch nhất lên trước, hoà thì theo tên.
 */
export function folderBreakdown(entries: ReadonlyArray<Pick<DiffEntry, 'path' | 'status'>>): FolderBreakdownRow[] {
  const byFolder = new Map<string, FolderBreakdownRow>()
  for (const entry of entries) {
    const clean = entry.path.replace(/\\/g, '/').replace(/^\/+/, '')
    const slash = clean.indexOf('/')
    const folder = slash < 0 ? '' : clean.slice(0, slash)
    let row = byFolder.get(folder)
    if (!row) {
      row = { folder, total: 0, changed: 0, counts: emptyDiffCounts() }
      byFolder.set(folder, row)
    }
    row.total += 1
    row.counts[entry.status] += 1
    if (entry.status !== 'same') row.changed += 1
  }
  return [...byFolder.values()].sort((a, b) => b.changed - a.changed || a.folder.localeCompare(b.folder))
}

// ───────────────────────── Services ─────────────────────────

/**
 * `running` = đang chạy thật. `active` = systemd coi là ổn nhưng không có tiến trình (one-shot đã
 * xong, đang chờ…). `failed` = hỏng. `stopped` = mọi thứ còn lại (inactive/dead, đang bật/tắt dở).
 */
export type ServiceTone = 'running' | 'active' | 'failed' | 'stopped'

export function serviceTone(service: Pick<ServiceInfoDto, 'active' | 'sub'>): ServiceTone {
  if (service.active === 'failed' || service.sub === 'failed') return 'failed'
  if (service.active === 'active') return service.sub === 'running' ? 'running' : 'active'
  return 'stopped'
}

// ───────────────────────── Processes ─────────────────────────

export interface UserLoad {
  user: string
  count: number
  cpuPct: number
  memPct: number
}

/** Cộng CPU / RAM của các tiến trình theo user, xếp theo `by` giảm dần. */
export function loadByUser(processes: ReadonlyArray<Pick<ProcessInfoDto, 'user' | 'cpuPct' | 'memPct'>>, by: 'cpu' | 'mem'): UserLoad[] {
  const byUser = new Map<string, UserLoad>()
  for (const proc of processes) {
    let row = byUser.get(proc.user)
    if (!row) {
      row = { user: proc.user, count: 0, cpuPct: 0, memPct: 0 }
      byUser.set(proc.user, row)
    }
    row.count += 1
    row.cpuPct += Number.isFinite(proc.cpuPct) ? proc.cpuPct : 0
    row.memPct += Number.isFinite(proc.memPct) ? proc.memPct : 0
  }
  const value = (row: UserLoad): number => (by === 'cpu' ? row.cpuPct : row.memPct)
  return [...byUser.values()].sort((a, b) => value(b) - value(a) || a.user.localeCompare(b.user))
}

// ───────────────────────── Đếm chung ─────────────────────────

/** Đếm phần tử theo khoá (bỏ khoá null/rỗng), nhiều nhất trước, hoà thì theo khoá. */
export function tally<T>(items: readonly T[], keyOf: (item: T) => string | null | undefined): Array<{ key: string; count: number }> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const key = keyOf(item)
    if (!key) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}
