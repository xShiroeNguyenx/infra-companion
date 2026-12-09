import type { ReactNode } from 'react'

/**
 * Bộ icon SVG nhỏ (11–12px) dùng chung cho hàng host / header nhóm.
 *
 * Trước đây nằm hết trong `Sidebar.tsx`; tách ra vì trang **Hosts** của theme Navigator vẽ
 * lại cùng những hành động đó (ghim, ghi chú, split, SFTP, nhân bản, sửa) ở vùng chính — hai
 * nơi mà hai bộ icon lệch nhau là thứ người dùng nhìn ra ngay.
 */

export function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.3"
    >
      <path d="M8 1.7l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.9 4.2 13.5l.7-4.3-3.1-3 4.3-.6z" strokeLinejoin="round" />
    </svg>
  )
}

/** Tia sét "tự bật khi mở app" — SVG theo currentColor để trạng thái bật/tắt nhìn ra được (emoji ⚡ luôn cam). */
export function BoltIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.3"
    >
      <path d="M9.2 1.5 3.5 9.2h4l-.7 5.3 5.7-7.7h-4z" strokeLinejoin="round" />
    </svg>
  )
}

export function PencilIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor">
      <path d="M12.1 1.6a1.9 1.9 0 0 1 2.7 2.7l-8.3 8.3-3.7 1 1-3.7 8.3-8.3z" />
    </svg>
  )
}

export function FolderIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor">
      <path d="M1.5 2h4l1.5 2h7.5a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
    </svg>
  )
}

export function CopyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="5" y="5" width="9" height="9" rx="1.5" />
      <path d="M11 5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2" />
    </svg>
  )
}

export function NoteIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2.5" y="1.5" width="11" height="13" rx="1.5" />
      <path d="M5 5h6M5 8h6M5 11h4" strokeLinecap="round" />
    </svg>
  )
}

export function GridIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="1.5" y="2" width="13" height="12" rx="1" />
      <path d="M8 2v12M1.5 8h13" />
    </svg>
  )
}

export function SplitIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="1.5" y="2" width="13" height="12" rx="1" />
      <path d="M8 2v12" />
    </svg>
  )
}

export function TrashIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function GearIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <circle cx="8" cy="8" r="2.2" />
      <path
        d="M8 1.6v1.7M8 12.7v1.7M3.5 3.5l1.2 1.2M11.3 11.3l1.2 1.2M1.6 8h1.7M12.7 8h1.7M3.5 12.5l1.2-1.2M11.3 4.7l1.2-1.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Hai mũi tên chụm vào / xoè ra — nút gập-mở TẤT CẢ nhóm ở hàng ô tìm. */
export function ChevronsIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
      {collapsed ? (
        // Đang gập hết → mũi tên xoè RA (bấm là mở)
        <path d="M5 6.5L8 3.5l3 3M5 9.5l3 3 3-3" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        // Đang mở → mũi tên chụm VÀO (bấm là gập)
        <path d="M5 3.5l3 3 3-3M5 12.5l3-3 3 3" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  )
}

/**
 * Mũi tên gập/mở. Quay bằng CSS transform trên cùng một hình chứ không đổi ký tự (▸/▾): hai
 * ký tự khác nhau có bề rộng khác nhau nên tên group sẽ nhích ngang mỗi lần gập.
 */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="9"
      height="9"
      viewBox="0 0 16 16"
      fill="currentColor"
      className={`text-subtle shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
      aria-hidden="true"
    >
      <path d="M5 3l7 5-7 5z" />
    </svg>
  )
}

/** Kính lúp trong ô tìm của cột trái. */
export function SearchIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Máy chủ nhỏ đầu mỗi dòng host: hai khối xếp chồng, mỗi khối một đèn và một khe, tô theo màu nhóm (không có màu nhóm thì màu
 * chữ phụ). Tô bằng `style` chứ không bằng thuộc tính `fill=` vì giá trị là `color-mix(...)` và
 * biến theme — để chắc chắn được hiểu như CSS.
 */
export function HostGlyph({ color }: { color?: string | null }) {
  const c = color ?? 'var(--c-muted)'
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0">
      {[2.5, 10].map((y) => (
        <g key={y}>
          <rect x="1.5" y={y} width="15" height="5.5" rx="1.6" style={{ fill: `color-mix(in srgb, ${c} 24%, transparent)`, stroke: `color-mix(in srgb, ${c} 80%, transparent)` }} />
          <circle cx="4.6" cy={y + 2.75} r="1" style={{ fill: c }} />
          <path d={`M7.5 ${y + 2.75}h6`} strokeWidth="1.2" strokeLinecap="round" style={{ stroke: c }} />
        </g>
      ))}
    </svg>
  )
}

/** Thư mục tô màu nhóm ở header nhóm host. */
export function GroupFolderIcon({ color }: { color?: string | null }) {
  const c = color ?? 'var(--c-subtle)'
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
      <path d="M1.5 3.2a1 1 0 0 1 1-1h3.6l1.6 1.9h5.8a1 1 0 0 1 1 1v7.7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" style={{ fill: `color-mix(in srgb, ${c} 80%, transparent)` }} />
      <path d="M1.5 6h13" strokeWidth="1" style={{ stroke: `color-mix(in srgb, ${c} 55%, black)` }} />
    </svg>
  )
}

/** Logo app: khối lập phương nhìn nghiêng, nét theo màu accent (dòng thương hiệu đầu cột trái). */
export function AppLogo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
      <path d="M16 2.5 28 9.2v13.6L16 29.5 4 22.8V9.2z" strokeWidth="1.8" strokeLinejoin="round" style={{ stroke: 'var(--c-accent)', fill: 'color-mix(in srgb, var(--c-accent) 14%, transparent)' }} />
      <path d="M4 9.2 16 16l12-6.8M16 16v13.5" strokeWidth="1.6" strokeLinejoin="round" style={{ stroke: 'var(--c-accent)' }} />
      <path d="M10 12.6 16 16l6-3.4M16 16v6.8" strokeWidth="1.2" strokeLinejoin="round" style={{ stroke: 'color-mix(in srgb, var(--c-accent) 55%, white)' }} />
    </svg>
  )
}

/** Nét chung của icon thanh trái và icon nhóm công cụ: 20px, nét 1.7 theo currentColor. */
const LINE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/**
 * Icon NÉT cho thanh trái của theme Workbench — thay emoji: emoji mỗi cái một màu, một phong cách,
 * đứng thành cột thì loạn; icon nét cùng độ dày, đổi màu theo trạng thái (sáng/tắt) được.
 * `id` = mục của thanh (NavSection) hoặc các nút đáy (`bottom`, `settings`, `help`).
 */
export function NavGlyph({ id, size = 20 }: { id: string; size?: number }) {
  const body: Record<string, ReactNode> = {
    dashboard: <path d="M3.5 10.5 12 3.5l8.5 7M6 9v10.5h4.5v-6h3v6H18V9" />,
    hosts: (
      <>
        <rect x="3.5" y="4" width="17" height="6.5" rx="1.8" />
        <rect x="3.5" y="13.5" width="17" height="6.5" rx="1.8" />
        <path d="M7 7.25h.01M7 16.75h.01M11 7.25h6M11 16.75h6" />
      </>
    ),
    sftp: <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v9.3a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />,
    tunnels: (
      <>
        <circle cx="12" cy="12" r="2.2" />
        <circle cx="5" cy="5" r="1.8" />
        <circle cx="19" cy="5" r="1.8" />
        <circle cx="5" cy="19" r="1.8" />
        <circle cx="19" cy="19" r="1.8" />
        <path d="M6.4 6.4l4 4M17.6 6.4l-4 4M6.4 17.6l4-4M17.6 17.6l-4-4" />
      </>
    ),
    snippets: (
      <>
        <rect x="3" y="4.5" width="18" height="15" rx="2" />
        <path d="m7 10 3 2.5L7 15M12.5 15h4.5" />
      </>
    ),
    keys: (
      <>
        <circle cx="8" cy="15" r="4" />
        <path d="m11 12 8.5-8.5M16.5 6.5l2.5 2.5M14 9l2 2" />
      </>
    ),
    workspaces: (
      <>
        <rect x="3.5" y="4" width="17" height="16" rx="2" />
        <path d="M3.5 8.5h17M10 8.5V20" />
      </>
    ),
    history: (
      <>
        <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" />
        <path d="M4 4v4.5h4.5M12 7.5V12l3 2" />
      </>
    ),
    tools: (
      <>
        <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
        <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
        <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
        <path d="M16.75 13.5v6.5M13.5 16.75H20" />
      </>
    ),
    // Phích cắm: MCP = cổng để AI bên ngoài cắm vào app
    mcp: <path d="M9 3.5V8M15 3.5V8M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5v4" />,
    // Điện thoại: điều khiển app từ máy di động
    remote: (
      <>
        <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
        <path d="M10.5 18.5h3" />
      </>
    ),
    bottom: (
      <>
        <rect x="3.5" y="4" width="17" height="16" rx="2" />
        <path d="M3.5 14.5h17" />
      </>
    ),
    // ── Nét nhỏ cho khu "Quản lý máy chủ" ở đầu cột host ──
    plus: <path d="M12 5v14M5 12h14" />,
    chevronDown: <path d="m6 9 6 6 6-6" />,
    chevronUp: <path d="m6 15 6-6 6 6" />,
    import: <path d="M12 4v10M8 10l4 4 4-4M4.5 15.5V18A1.5 1.5 0 0 0 6 19.5h12a1.5 1.5 0 0 0 1.5-1.5v-2.5" />,
    export: <path d="M12 14V4M8 8l4-4 4 4M4.5 15.5V18A1.5 1.5 0 0 0 6 19.5h12a1.5 1.5 0 0 0 1.5-1.5v-2.5" />,
    scan: (
      <>
        <circle cx="12" cy="12" r="1.6" />
        <path d="M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
      </>
    ),
    sliders: (
      <>
        <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="10" cy="17" r="2" />
      </>
    ),
    monitor: (
      <>
        <rect x="3.5" y="4.5" width="17" height="11.5" rx="1.8" />
        <path d="M9 20h6M12 16v4" />
      </>
    ),
    windows: (
      <>
        <rect x="4" y="4" width="7" height="7" rx="1" />
        <rect x="13" y="4" width="7" height="7" rx="1" />
        <rect x="4" y="13" width="7" height="7" rx="1" />
        <rect x="13" y="13" width="7" height="7" rx="1" />
      </>
    ),
    bolt: <path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />,
    cloud: <path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.5a4.5 4.5 0 0 0 0 9z" />,
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2.8v2.4M12 18.8v2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M2.8 12h2.4M18.8 12h2.4M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" />
      </>
    ),
    help: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.7M12 16.8h.01" />
      </>
    )
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...LINE}>
      {body[id] ?? <circle cx="12" cy="12" r="7" />}
    </svg>
  )
}

/** Icon cạnh tên nhóm công cụ (panel Công cụ 16px, tiêu đề nhóm ở tab Tất cả tính năng lớn hơn). */
export function CategoryGlyph({ id, size = 16 }: { id: string; size?: number }) {
  const body: Record<string, ReactNode> = {
    session: (
      <>
        <rect x="3.5" y="6.5" width="17" height="13" rx="2" />
        <path d="M9 6.5V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v1.5M3.5 12h17" />
      </>
    ),
    fleet: (
      <>
        <rect x="3.5" y="4" width="17" height="4.5" rx="1.2" />
        <rect x="3.5" y="10" width="17" height="4.5" rx="1.2" />
        <rect x="3.5" y="16" width="17" height="4.5" rx="1.2" />
      </>
    ),
    diagnostics: <path d="M2.5 12h4l2.5-6 4 12 2.5-6h6" />,
    security: <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8 7.5 9.5 4.3-1.5 7.5-4.9 7.5-9.5V6z" />,
    data: (
      <>
        <ellipse cx="12" cy="6" rx="7.5" ry="2.8" />
        <path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" />
      </>
    ),
    app: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
      </>
    )
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" {...LINE} strokeWidth={1.9}>
      {body[id] ?? <circle cx="12" cy="12" r="6" />}
    </svg>
  )
}
