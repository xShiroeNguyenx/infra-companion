import { useId } from 'react'
import type { MetricHistoryPointDto } from '@infra/shared'

/** Khoảng trống dài hơn mức này giữa hai bucket = monitor đã tắt → cắt đường, không nối láo qua. */
export const SPARK_GAP_MS = 30 * 60_000
export const SPARK_BUCKET_MS = 10 * 60_000

/**
 * Biểu đồ vùng Load cho thẻ lịch sử: trục X cố định 24h (để thẻ nào cũng đọc theo cùng một thước),
 * trục Y tự co theo đỉnh của chính máy đó (máy tải 5% vẫn thấy hình dáng — con số lớn ở góc thẻ mới
 * là giá trị thật). Đoạn trống (monitor tắt) để trống chứ không vẽ nối.
 */
export function AreaSpark({
  points,
  from,
  to,
  color,
  className = 'h-12 w-full'
}: {
  points: MetricHistoryPointDto[]
  from: number
  to: number
  color: string
  /** Cỡ của biểu đồ (SVG co giãn theo khung): thẻ lịch sử Dashboard cao 48px, thẻ chọn host chỉ là một nét nhỏ. */
  className?: string
}) {
  const gid = `spark${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const W = 300
  const H = 48
  const vals = points.filter((p): p is MetricHistoryPointDto & { loadPct: number } => p.loadPct !== null && p.ts >= from - SPARK_BUCKET_MS)
  if (vals.length === 0) return <div className={className} />
  const max = Math.max(10, ...vals.map((p) => p.loadPct)) * 1.15
  const x = (ts: number): number => Math.min(W, Math.max(0, ((ts - from) / (to - from)) * W))
  const y = (v: number): number => H - (v / max) * (H - 3) - 1

  const segments: (typeof vals)[] = []
  for (const p of vals) {
    const cur = segments[segments.length - 1]
    if (cur && p.ts - cur[cur.length - 1]!.ts <= SPARK_GAP_MS) cur.push(p)
    else segments.push([p])
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={`ui-dash-spark ${className}`} aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: color, stopOpacity: 0.42 }} />
          <stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <path d={`M0 ${H - 0.5}H${W}`} strokeWidth="1" vectorEffect="non-scaling-stroke" style={{ stroke: 'var(--c-edge)' }} />
      {segments.map((seg, i) => {
        // Một bucket lẻ loi: kéo ngang hết bề rộng bucket cho nhìn thấy được
        const pts = seg.length === 1 ? [seg[0]!, { ...seg[0]!, ts: seg[0]!.ts + SPARK_BUCKET_MS }] : seg
        const line = pts.map((p, j) => `${j === 0 ? 'M' : 'L'}${x(p.ts).toFixed(1)} ${y(p.loadPct).toFixed(1)}`).join(' ')
        const area = `${line} L${x(pts[pts.length - 1]!.ts).toFixed(1)} ${H} L${x(pts[0]!.ts).toFixed(1)} ${H} Z`
        return (
          <g key={i}>
            <path d={area} style={{ fill: `url(#${gid})` }} />
            <path d={line} fill="none" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ stroke: color }} />
          </g>
        )
      })}
    </svg>
  )
}
