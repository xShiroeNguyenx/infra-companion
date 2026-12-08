import type { MetricHistoryPointDto } from '@infra/shared'

/**
 * Xuất lịch sử metrics của một host ra CSV (nút ⤓ trên popup Lịch sử).
 *
 * Cột `time` là giờ địa phương dạng `YYYY-MM-DD HH:mm` cho người đọc bằng Excel/Sheets; cột
 * `timestamp_ms` giữ mốc tuyệt đối cho máy đọc. Ô trống = bucket đó không có số đo.
 */

const pad = (n: number): string => String(n).padStart(2, '0')

/** Giờ địa phương theo `tzOffsetMin` (= `getTimezoneOffset()`), không phụ thuộc múi giờ của máy chạy. */
export function localStamp(ts: number, tzOffsetMin: number): string {
  const d = new Date(ts - tzOffsetMin * 60_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

function num(value: number | null, digits: number): string {
  if (value === null || !Number.isFinite(value)) return ''
  return String(Number(value.toFixed(digits)))
}

export function metricHistoryToCsv(points: readonly MetricHistoryPointDto[], tzOffsetMin: number): string {
  const header = 'time,timestamp_ms,load_pct_per_cpu,cpu_pct,steal_pct,mem_pct,disk_pct,tcp_conns,ok_ratio'
  const rows = points.map((p) =>
    [
      localStamp(p.ts, tzOffsetMin),
      String(p.ts),
      num(p.loadPct, 1),
      num(p.cpuPct, 1),
      num(p.stealPct, 2),
      num(p.memPct, 1),
      num(p.diskPct, 1),
      num(p.conns, 1),
      num(p.okRatio, 2)
    ].join(',')
  )
  return [header, ...rows].join('\n') + '\n'
}

/**
 * Tên file gợi ý: `metrics-<nhãn host>-<ngày>.csv`. Nhãn do người dùng đặt nên lọc về ký tự an toàn
 * cho tên file trên cả 3 hệ điều hành (dấu tiếng Việt, `/`, `:` … thành `-`).
 */
export function metricHistoryFileName(label: string, now: number, tzOffsetMin: number): string {
  const safe =
    label
      .replace(/[đĐ]/g, (c) => (c === 'đ' ? 'd' : 'D'))
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 60) || 'host'
  return `metrics-${safe}-${localStamp(now, tzOffsetMin).slice(0, 10)}.csv`
}
