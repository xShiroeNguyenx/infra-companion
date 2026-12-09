import type { ReactNode } from 'react'

/**
 * Icon nét của hộp "Monitoring Dashboard" (chọn host + ngưỡng). Vẽ bằng `currentColor` nên theme nào
 * cũng tự ăn màu chữ, nơi gọi đặt màu nhấn bằng `style={{ color }}`. Lưới 24×24, nét 1.8.
 */
export type MonGlyphId =
  | 'pulse'
  | 'layers'
  | 'warn'
  | 'cpu'
  | 'ram'
  | 'disk'
  | 'bolt'
  | 'net'
  | 'webhook'
  | 'link'
  | 'save'
  | 'external'
  | 'grid'
  | 'list'
  | 'search'
  | 'info'
  | 'term'
  | 'folder'
  | 'check'
  | 'dash'
  | 'chevron'
  | 'up'
  | 'down'
  | 'send'
  | 'clock'
  | 'calendar'
  | 'lock'
  | 'copy'
  | 'spark'
  | 'server'
  | 'x'
  | 'play'
  | 'plus'
  | 'refresh'
  | 'download'
  | 'expand'
  | 'shrink'
  | 'trend'
  | 'user'
  | 'users'
  | 'logout'
  | 'agent'
  | 'globe'
  | 'pen'
  | 'trash'
  | 'shield'
  | 'book'
  | 'star'
  | 'gear'
  | 'image'
  | 'palette'
  | 'type'
  | 'mouse'

const dot = (cx: number, cy: number, r = 1.1): ReactNode => <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />

const PATHS: Record<MonGlyphId, ReactNode> = {
  pulse: <path d="M2.5 12h4l2.2-5.5 4.3 11 2.6-7.5 1.6 2h4.3" />,
  layers: (
    <>
      <path d="M12 3.5 3 8l9 4.5L21 8z" />
      <path d="m3 12.2 9 4.5 9-4.5" />
      <path d="m3 16.4 9 4.5 9-4.5" />
    </>
  ),
  warn: (
    <>
      <path d="M12 3.5 2.5 20h19z" />
      <path d="M12 9.8v4.6" />
      {dot(12, 17.2)}
    </>
  ),
  cpu: (
    <>
      <rect x="6.5" y="6.5" width="11" height="11" rx="1.8" />
      <rect x="9.6" y="9.6" width="4.8" height="4.8" rx="0.8" />
      <path d="M10 3v3.5M14 3v3.5M10 17.5V21M14 17.5V21M3 10h3.5M3 14h3.5M17.5 10H21M17.5 14H21" />
    </>
  ),
  ram: (
    <>
      <rect x="2.5" y="6.5" width="19" height="9.5" rx="1.6" />
      <path d="M6 9.5v3.5M9.5 9.5v3.5M14.5 9.5v3.5M18 9.5v3.5" />
      <path d="M5 16v2.8M8.5 16v2.8M12 16v2.8M15.5 16v2.8M19 16v2.8" />
    </>
  ),
  disk: (
    <>
      <ellipse cx="12" cy="6" rx="7.5" ry="2.8" />
      <path d="M4.5 6v12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8V6" />
      <path d="M4.5 12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8" />
    </>
  ),
  bolt: <path d="M13.5 2.5 5 13.5h6.2L10.5 21.5 19 10.5h-6.2z" />,
  net: (
    <>
      <circle cx="12" cy="5" r="2.3" />
      <circle cx="5" cy="18.5" r="2.3" />
      <circle cx="19" cy="18.5" r="2.3" />
      <path d="M12 7.3v4.2M12 11.5 6.6 16.8M12 11.5l5.4 5.3" />
    </>
  ),
  webhook: (
    <>
      <path d="M9.2 7.6a3.2 3.2 0 1 1 4.6 2.9l2.9 5.3" />
      <path d="M5.4 12.6a3.2 3.2 0 1 0 4.2 4.6h6.2" />
      <path d="M18.6 16.6a3.2 3.2 0 1 0-1.9-5.8L13.6 5.3" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
    </>
  ),
  save: (
    <>
      <path d="M5 3.5h11l3.5 3.5v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z" />
      <path d="M7.5 3.5v4.5h7.5V3.5" />
      <rect x="7" y="13" width="10" height="7.5" rx="0.8" />
    </>
  ),
  external: (
    <>
      <path d="M14 3.5h6.5V10" />
      <path d="m20.5 3.5-9 9" />
      <path d="M18 14v5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
    </>
  ),
  list: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      {dot(4.5, 6, 1.3)}
      {dot(4.5, 12, 1.3)}
      {dot(4.5, 18, 1.3)}
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5" />
      {dot(12, 7.8)}
    </>
  ),
  term: (
    <>
      <rect x="2.5" y="4.5" width="19" height="15" rx="2" />
      <path d="m7 9.5 3 2.5-3 2.5M12.5 15H17" />
    </>
  ),
  folder: <path d="M3 7.5A2 2 0 0 1 5 5.5h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  dash: <path d="M6.5 12h11" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  up: <path d="m7 14.5 5-5 5 5" />,
  down: <path d="m7 9.5 5 5 5-5" />,
  send: (
    <>
      <path d="M21 3 10.5 13.5" />
      <path d="M21 3 14.5 21l-4-7.5L3 9.5z" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.2 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h2M11 14h2M14.5 14h2M7.5 17h2M11 17h2" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </>
  ),
  spark: (
    <>
      <path d="M12 2.5v4.2M12 17.3v4.2M2.5 12h4.2M17.3 12h4.2M5.3 5.3l3 3M15.7 15.7l3 3M18.7 5.3l-3 3M8.3 15.7l-3 3" />
      <circle cx="12" cy="12" r="2.2" />
    </>
  ),
  server: (
    <>
      <rect x="3.5" y="3.5" width="17" height="7" rx="1.8" />
      <rect x="3.5" y="13.5" width="17" height="7" rx="1.8" />
      {dot(7.5, 7)}
      {dot(7.5, 17)}
      <path d="M11 7h6M11 17h6" />
    </>
  ),
  x: <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />,
  play: <path d="M7.5 4.8v14.4L19 12z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4.2h-4.2" />
    </>
  ),
  download: <path d="M12 3.5v11M7 10l5 5 5-5M4.5 19.5h15" />,
  expand: <path d="M14.5 3.5h6v6M9.5 20.5h-6v-6M20.5 3.5 14 10M3.5 20.5 10 14" />,
  shrink: <path d="M20.5 9.5h-6v-6M3.5 14.5h6v6M14.5 9.5 21 3M9.5 14.5 3 21" />,
  trend: (
    <>
      <path d="M3 17.5 9 11.5l4 4 7.5-7.5" />
      <path d="M15 8h5.5v5.5" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.8" />
      <path d="M4.5 20.5c.8-3.8 3.9-6 7.5-6s6.7 2.2 7.5 6" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.3" />
      <path d="M2.8 19.5c.7-3.3 3.2-5.2 6.2-5.2s5.5 1.9 6.2 5.2" />
      <path d="M15.2 5.6a3.2 3.2 0 0 1 0 6" />
      <path d="M17.6 14.6c1.9.6 3.2 2.3 3.6 4.9" />
    </>
  ),
  logout: (
    <>
      <path d="M10 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h4" />
      <path d="M14.5 8 19 12l-4.5 4" />
      <path d="M19 12H9.5" />
    </>
  ),
  // Agent (Codex trong app): khung chat có dấu nhắc — KHÔNG dùng logo của OpenAI
  agent: (
    <>
      <rect x="3" y="4.5" width="18" height="13" rx="3" />
      <path d="m7.5 9.5 2.5 2-2.5 2" />
      <path d="M12.5 13.5h4" />
      <path d="M9 17.5 7.5 20.5 12 17.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.6 2.5 3.9 5.5 3.9 9s-1.3 6.5-3.9 9c-2.6-2.5-3.9-5.5-3.9-9S9.4 5.5 12 3z" />
    </>
  ),
  pen: (
    <>
      <path d="M15.5 4.5 19.5 8.5 8.5 19.5H4.5v-4z" />
      <path d="m13 7 4 4" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.5h5V7" />
      <path d="M6.5 7l1 12.5h9l1-12.5" />
      <path d="M10.5 11v5M13.5 11v5" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.3 7.5 9.5 4.4-1.2 7.5-4.9 7.5-9.5V6z" />
      <path d="m8.8 12 2.3 2.3 4.3-4.6" />
    </>
  ),
  book: (
    <>
      <path d="M4.5 5.5c2.6-1.2 5.1-1.2 7.5 0v14c-2.4-1.2-4.9-1.2-7.5 0z" />
      <path d="M19.5 5.5c-2.6-1.2-5.1-1.2-7.5 0v14c2.4-1.2 4.9-1.2 7.5 0z" />
    </>
  ),
  star: <path d="m12 3.8 2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" />
      <circle cx="12" cy="12" r="6.6" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="m3.8 16.5 4.7-4.7 4 4 2.5-2.5 5 5" />
      <circle cx="15.5" cy="9.5" r="1.5" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.3-1.6-1.3-2.8 0-1 .8-1.6 1.8-1.6h2.4a3.8 3.8 0 0 0 3.8-3.8C20.5 6.6 16.7 3.5 12 3.5z" />
      {dot(7.8, 11.2)}
      {dot(9.8, 7.6)}
      {dot(14.2, 7.6)}
    </>
  ),
  type: <path d="M5 7V5h14v2M12 5v14M9 19h6" />,
  mouse: (
    <>
      <rect x="6.5" y="3.5" width="11" height="17" rx="5.5" />
      <path d="M12 7v3.5" />
    </>
  )
}

export function MonGlyph({ id, size = 16, className = '' }: { readonly id: MonGlyphId; readonly size?: number; readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      aria-hidden
    >
      {PATHS[id]}
    </svg>
  )
}
