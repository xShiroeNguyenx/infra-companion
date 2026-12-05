import type { ReactNode } from 'react'

/**
 * Mảnh ghép dùng chung cho các màn hình dạng SƠ ĐỒ (MCP, Tunnels, Replication, Bulk): icon nút
 * và lớp đường nối. Quy ước hình học giống nhau ở mọi sơ đồ: khối chứa có chiều cao tính sẵn bằng
 * px, mọi toạ độ y là số học (không đo DOM), còn trục x của SVG co giãn theo bề rộng cột.
 *
 * Trạng thái đường nối đi bằng class (khai trong `styles/main.css`):
 *  - `link-flow`     nét đứt chạy theo chiều vẽ của path (đang có dữ liệu chảy)
 *  - `link-flow-rev` như trên nhưng chạy ngược (dữ liệu đi từ phải sang trái)
 *  - `link-idle`     nét đứt thưa, đứng yên (chưa nối / đang tắt)
 * Màu lấy từ `currentColor` nên chỉ cần thêm `text-success`, `text-danger`…
 */

export function ServerIcon({ live, size = 20 }: { live: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className="shrink-0" aria-hidden>
      <rect x="2" y="3" width="16" height="6" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2" y="11" width="16" height="6" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="5.2" cy="6" r="1.1" className={live ? 'text-success' : 'text-subtle'} fill="currentColor" />
      <circle cx="5.2" cy="14" r="1.1" className={live ? 'text-success' : 'text-subtle'} fill="currentColor" />
      <path d="M11 6h4M11 14h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.55" />
    </svg>
  )
}

/** Trụ database (master / replica). */
export function DatabaseIcon({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" className="shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <ellipse cx="14" cy="6.5" rx="9" ry="3.5" />
      <path d="M5 6.5v15c0 1.9 4 3.5 9 3.5s9-1.6 9-3.5v-15" />
      <path d="M5 11.5c0 1.9 4 3.5 9 3.5s9-1.6 9-3.5M5 16.5c0 1.9 4 3.5 9 3.5s9-1.6 9-3.5" opacity="0.55" />
    </svg>
  )
}

/** Máy tính nhỏ = "máy này". `lit` thì màn hình sáng màu accent. */
export function ComputerIcon({ lit, size = 56 }: { lit: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={(size * 44) / 56}
      viewBox="0 0 56 44"
      className="shrink-0 transition-[filter] duration-300"
      style={{ filter: lit ? 'drop-shadow(0 0 8px var(--c-accent))' : 'none' }}
      aria-hidden
    >
      <path d="M24 33 L22 40 H34 L32 33 Z" fill="var(--c-edge-strong)" />
      <rect x="16" y="39.5" width="24" height="3" rx="1.5" fill="var(--c-edge-strong)" />
      <rect x="2" y="1.5" width="52" height="32" rx="3.5" fill="var(--c-elevated)" stroke="var(--c-edge-strong)" strokeWidth="1.2" />
      <rect x="5.5" y="5" width="45" height="24" rx="1.5" fill={lit ? 'var(--c-accent)' : 'var(--c-app)'} opacity={lit ? 0.92 : 1} />
    </svg>
  )
}

export interface DiagramLink {
  key: string
  /** y (px) ở mép trái và mép phải của cột đường nối. */
  y1: number
  y2: number
  /** Màu + kiểu chạy, vd `text-success link-flow`. */
  className: string
  strokeWidth?: number
}

/**
 * Lớp đường nối cong giữa hai cột nút. Phủ kín phần tử cha (`relative`, cao đúng `height` px).
 * `preserveAspectRatio="none"` + `non-scaling-stroke`: trục x giãn theo bề rộng cột mà nét không
 * bị kéo dẹt, còn trục y khớp 1:1 với px nên đường nối chạm đúng tâm hàng.
 */
export function DiagramLinks({ height, links }: { height: number; links: DiagramLink[] }) {
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
      {links.map((link) => (
        <path
          key={link.key}
          d={`M0 ${link.y1} C 55 ${link.y1}, 45 ${link.y2}, 100 ${link.y2}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={link.strokeWidth ?? 1.5}
          vectorEffect="non-scaling-stroke"
          className={link.className}
        />
      ))}
    </svg>
  )
}

/** Tiêu đề cột của sơ đồ — đặt trong cột `relative`, nằm sát mép trên. */
export function DiagramCaption({ children }: { children: ReactNode }) {
  return <div className="text-subtle absolute inset-x-0 top-2 truncate text-center text-[10px] font-semibold tracking-wider uppercase">{children}</div>
}
