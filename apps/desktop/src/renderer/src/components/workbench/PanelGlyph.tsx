import type { ReactNode } from 'react'

/**
 * Icon nét cho các panel của Workbench (Tunnels, Snippets): nét 1.8, đầu tròn, cùng ngôn ngữ với
 * `NavGlyph` của thanh icon bên cạnh. Một chỗ cho cả bộ để hai panel nhìn như một.
 */
export type PanelGlyphId =
  | 'db'
  | 'web'
  | 'socks'
  | 'remote'
  | 'forward'
  | 'plus'
  | 'more'
  | 'kebab'
  | 'filter'
  | 'search'
  | 'close'
  | 'check'
  | 'play'
  | 'stop'
  | 'playCircle'
  | 'pauseCircle'
  | 'star'
  | 'copy'
  | 'edit'
  | 'bolt'
  | 'trash'
  | 'tab'
  | 'window'
  | 'manage'
  | 'chevron'
  | 'terminal'
  | 'system'
  | 'service'
  | 'network'
  | 'file'
  | 'container'
  | 'package'
  | 'other'
  | 'import'
  | 'export'
  | 'all'

const PATHS: Record<PanelGlyphId, ReactNode> = {
  db: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="2.6" />
      <path d="M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6" />
    </>
  ),
  web: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.4 3.6 5.2 3.6 8.5s-1.1 6.1-3.6 8.5M12 3.5C9.5 5.9 8.4 8.7 8.4 12s1.1 6.1 3.6 8.5" />
    </>
  ),
  socks: (
    <>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="18" cy="18" r="2.2" />
      <path d="M8.2 6H15a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h6.8" />
    </>
  ),
  remote: (
    <>
      <rect x="4" y="3.5" width="16" height="6.5" rx="1.5" />
      <path d="M7.5 6.75h.01M12 13v7.5M8.5 17l3.5 3.5 3.5-3.5" />
    </>
  ),
  forward: <path d="M3.5 12h13M12.5 7.5 17 12l-4.5 4.5M20.5 5v14" />,
  plus: <path d="M12 5v14M5 12h14" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth="3" />,
  kebab: <path d="M12 6h.01M12 12h.01M12 18h.01" strokeWidth="3" />,
  filter: <path d="M4 5h16l-6.2 7.4V19l-3.6-1.8v-4.8z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.8" fill="currentColor" />,
  playCircle: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m10 8.8 5 3.2-5 3.2z" fill="currentColor" />
    </>
  ),
  pauseCircle: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M10 9v6M14 9v6" />
    </>
  ),
  star: <path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" />
      <path d="M15.5 8.5V5.5A1.5 1.5 0 0 0 14 4H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3" />
    </>
  ),
  edit: <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17zM14 8l3 3" />,
  bolt: <path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />,
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M10.2 11v5.5M13.8 11v5.5" />,
  tab: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M3.5 9.5h17M9 5v4.5" />
    </>
  ),
  window: (
    <>
      <rect x="3.5" y="8" width="12.5" height="12.5" rx="2" />
      <path d="M10.5 3.5h10v10M20.5 3.5l-8 8" />
    </>
  ),
  manage: <path d="M4 7h10M18 7h2M4 17h4M12 17h8M14 4.5v5M8 14.5v5" />,
  chevron: <path d="m6 15 6-6 6 6" />,
  terminal: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="m7 9.5 3 2.5-3 2.5M12.5 15h4.5" />
    </>
  ),
  system: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8.5 20h7M12 16v4" />
    </>
  ),
  service: <path d="m12 3.5 8.5 4.3-8.5 4.3-8.5-4.3zM3.5 12l8.5 4.3 8.5-4.3M3.5 16.2l8.5 4.3 8.5-4.3" />,
  network: (
    <>
      <circle cx="12" cy="5" r="2" />
      <circle cx="5" cy="19" r="2" />
      <circle cx="19" cy="19" r="2" />
      <path d="M12 7v5M12 12H5v5M12 12h7v5" />
    </>
  ),
  file: (
    <>
      <path d="M14 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8z" />
      <path d="M14 3.5V8h4.5M9 13h6M9 16.5h4" />
    </>
  ),
  container: (
    <>
      <path d="M3.5 11h17v5.5a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3z" />
      <path d="M6 11V8h3v3M9 11V8h3v3M12 11V8h3v3M9 8V5h3v3" />
    </>
  ),
  package: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
    </>
  ),
  other: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <path d="M16.75 13.5v6.5M13.5 16.75H20" />
    </>
  ),
  import: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3" />,
  export: <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3" />,
  all: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </>
  )
}

export function PanelGlyph({ id, size = 16, filled = false, className = '' }: { id: PanelGlyphId; size?: number; filled?: boolean; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${className}`}
    >
      {PATHS[id]}
    </svg>
  )
}
