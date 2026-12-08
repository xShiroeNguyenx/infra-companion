import type { MetricHistoryPointDto } from './types'

/**
 * Popup "Lịch sử" của một host: chọn khoảng, chọn độ phân giải, chia trục cho biểu đồ.
 *
 * Hàm thuần dùng chung cho renderer (vẽ) và main (xuất CSV), test ở
 * `packages/core/src/guard/metricHistory.test.ts`.
 */

export type MetricHistoryField = 'loadPct' | 'cpuPct' | 'stealPct' | 'memPct' | 'diskPct' | 'conns'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** Thời gian giữ dữ liệu của `MetricsStore` — bucket phút 48 giờ, bucket 10 phút 30 ngày. */
export const METRIC_MINUTE_KEEP_MS = 48 * HOUR
export const METRIC_TEN_MIN_KEEP_MS = 30 * DAY

export type MetricHistoryPreset = '1h' | '6h' | '24h' | '7d'
export const METRIC_HISTORY_PRESETS: Readonly<Record<MetricHistoryPreset, number>> = {
  '1h': HOUR,
  '6h': 6 * HOUR,
  '24h': DAY,
  '7d': 7 * DAY
}

/** Khoảng tự chọn ngắn nhất: dưới mức này biểu đồ chỉ còn vài điểm. */
export const METRIC_HISTORY_MIN_SPAN_MS = 10 * MIN

/**
 * Bucket phút khi khoảng ngắn (≤ 6 giờ, tối đa 360 điểm) VÀ đầu khoảng còn nằm trong vùng giữ
 * dữ liệu phút; ngoài ra bucket 10 phút. Chừa 1 giờ trước mốc 48 giờ vì việc xoá dữ liệu cũ chạy
 * theo chu kỳ — hỏi sát mốc dễ được nửa khoảng trống.
 */
export function metricHistoryResolution(from: number, to: number, now: number): 1 | 10 {
  return to - from <= 6 * HOUR && from >= now - METRIC_MINUTE_KEEP_MS + HOUR ? 1 : 10
}

export type MetricHistoryRangeError = 'invalid' | 'order' | 'too-short' | 'future' | 'too-old'

/** Kiểm khoảng tự chọn. Cuối khoảng ở tương lai thì nơi gọi cắt về `now` trước khi hỏi. */
export function checkMetricHistoryRange(from: number, to: number, now: number): MetricHistoryRangeError | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'invalid'
  if (to <= from) return 'order'
  if (from >= now) return 'future'
  if (Math.min(to, now) - from < METRIC_HISTORY_MIN_SPAN_MS) return 'too-short'
  if (from < now - METRIC_TEN_MIN_KEEP_MS) return 'too-old'
  return null
}

/** Giá trị gần nhất (không null) của một chỉ số trong dãy điểm — số trên thẻ đầu popup. */
export function latestMetric(points: readonly MetricHistoryPointDto[], field: MetricHistoryField): number | null {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const value = points[i]![field]
    if (value !== null && Number.isFinite(value)) return value
  }
  return null
}

/** Giá trị lớn nhất (bỏ null) — để chia trục Y. */
export function maxMetric(points: readonly MetricHistoryPointDto[], field: MetricHistoryField): number {
  let max = 0
  for (const point of points) {
    const value = point[field]
    if (value !== null && Number.isFinite(value) && value > max) max = value
  }
  return max
}

const NICE_STEPS = [1, 2, 2.5, 5, 10]

/**
 * Trục Y "tròn": bước thuộc 1 / 2 / 2.5 / 5 × 10ⁿ, tối đa `maxTicks` khoảng, đỉnh ≥ max(dữ liệu,
 * `minTop`). `minTop` giữ cho dữ liệu gần 0 (CPU steal 0%) không phóng một gợn nhiễu lên kín khung.
 */
export function niceAxis(dataMax: number, minTop: number, maxTicks = 4): { top: number; step: number; ticks: number[] } {
  const target = Math.max(Number.isFinite(dataMax) ? dataMax : 0, minTop, 1e-9)
  const raw = target / maxTicks
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const nice = NICE_STEPS.find((s) => s * magnitude >= raw - 1e-12) ?? 10
  const step = nice * magnitude
  const count = Math.max(1, Math.ceil(target / step - 1e-9))
  const round = (v: number): number => Number(v.toPrecision(12))
  const ticks = Array.from({ length: count + 1 }, (_, i) => round(i * step))
  return { top: round(count * step), step: round(step), ticks }
}

const TIME_STEPS = [5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY]

/**
 * Mốc trục X, căn theo giờ ĐỊA PHƯƠNG (12:00, 12:30… hoặc nửa đêm) chứ không theo mốc UTC.
 * Chọn bước nhỏ nhất mà số mốc THẬT rơi trong khoảng không quá `maxTicks` (7 ngày → 7 mốc nửa đêm).
 * `tzOffsetMin` = `new Date().getTimezoneOffset()` (UTC − giờ địa phương, phút) — truyền vào để test
 * được mà không phụ thuộc múi giờ của máy chạy test.
 */
export function metricTimeTicks(from: number, to: number, tzOffsetMin: number, maxTicks = 7): { step: number; ticks: number[] } {
  const shift = -tzOffsetMin * MIN
  const firstOf = (step: number): number => Math.ceil((from + shift) / step) * step - shift
  const countOf = (step: number): number => {
    const first = firstOf(step)
    return first > to ? 0 : Math.floor((to - first) / step) + 1
  }
  const step = TIME_STEPS.find((s) => countOf(s) <= maxTicks) ?? TIME_STEPS[TIME_STEPS.length - 1]!
  const ticks: number[] = []
  for (let t = firstOf(step); t <= to; t += step) ticks.push(t)
  return { step, ticks }
}

/** Mốc này có rơi đúng nửa đêm địa phương không — trục nhiều ngày ghi ngày thay vì giờ ở mốc đó. */
export function isLocalMidnight(ts: number, tzOffsetMin: number): boolean {
  return (ts - tzOffsetMin * MIN) % DAY === 0
}
