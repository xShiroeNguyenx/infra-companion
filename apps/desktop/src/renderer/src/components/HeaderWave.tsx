import { useId } from 'react'

/**
 * Dải sóng sáng chạy ngang phần đầu một khối (hộp Monitoring, đầu trang Dashboard) — chỉ theme Neon.
 * Nằm `absolute inset-0 -z-10` nên khối chứa phải `relative isolate` (cho sóng nằm sau chữ mà không
 * lọt ra sau nền của khối) và `overflow-hidden`. Hai đầu mờ dần để sóng không bị cắt cụt ở mép.
 */
export function HeaderWave({ className = '' }: { className?: string }) {
  const gid = `wave${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg
      viewBox="0 0 1000 80"
      preserveAspectRatio="none"
      className={`ui-neon-only ui-mon-wave pointer-events-none absolute inset-0 -z-10 h-full w-full ${className}`}
      aria-hidden
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" style={{ stopColor: 'var(--c-accent)', stopOpacity: 0 }} />
          <stop offset="0.35" style={{ stopColor: 'var(--c-accent)', stopOpacity: 0.9 }} />
          <stop offset="0.7" style={{ stopColor: 'var(--tone-pink)', stopOpacity: 0.8 }} />
          <stop offset="1" style={{ stopColor: 'var(--tone-pink)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <path d="M0 62 C 140 62, 230 30, 380 40 S 620 74, 760 46 S 920 22, 1000 34" fill="none" strokeWidth="2" style={{ stroke: `url(#${gid})` }} />
      <path
        d="M0 68 C 160 70, 260 44, 400 50 S 640 78, 780 56 S 930 36, 1000 44"
        fill="none"
        strokeWidth="1"
        style={{ stroke: `url(#${gid})`, opacity: 0.45 }}
      />
    </svg>
  )
}
