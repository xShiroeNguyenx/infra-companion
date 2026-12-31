import type { CSSProperties, ReactNode } from 'react'

/**
 * Bề mặt dùng chung — nền móng cho theme Neon.
 *
 * Component ở đây CHỈ gắn class `ui-*` + biến `--tone`; trông ra sao là việc của theme
 * (styles/main.css, khối "Bề mặt dùng chung"). Nhờ vậy Dark/Light giữ nguyên vẻ phẳng hiện có,
 * còn Neon có gradient + viền màu + quầng sáng — đổi theme không phải sửa component nào.
 *
 * Trước đây kiểu "viền + nền panel" được viết tay ở ~580 chỗ; chỗ nào chuyển sang các component
 * này thì tự theo theme, chỗ chưa chuyển vẫn chạy như cũ (chuyển dần, không phải một lèo).
 */

/** Màu nhấn có sẵn cho thẻ. `accent` = theo màu accent của theme / màu user chọn. */
export type Tone = 'accent' | 'violet' | 'cyan' | 'amber' | 'blue' | 'pink' | 'success' | 'warning' | 'danger'

const TONE_VAR: Record<Tone, string> = {
  accent: 'var(--c-accent)',
  violet: 'var(--tone-violet)',
  cyan: 'var(--tone-cyan)',
  amber: 'var(--tone-amber)',
  blue: 'var(--tone-blue)',
  pink: 'var(--tone-pink)',
  success: 'var(--c-success)',
  warning: 'var(--c-warning)',
  danger: 'var(--c-danger)'
}

/** `style` gắn biến `--tone` — React không nhận custom property trong kiểu CSSProperties nên ép kiểu. */
export function toneStyle(tone: Tone | undefined, extra?: CSSProperties): CSSProperties | undefined {
  if (!tone) return extra
  return { ...extra, ['--tone' as string]: TONE_VAR[tone] } as CSSProperties
}

/** Thẻ: khung + nền theo theme. Mọi bố cục bên trong do nơi dùng quyết định. */
export function Surface({
  tone,
  className = '',
  style,
  title,
  children,
  as: Tag = 'div'
}: {
  readonly tone?: Tone
  readonly className?: string
  readonly style?: CSSProperties
  readonly title?: string
  readonly children: ReactNode
  readonly as?: 'div' | 'section' | 'article' | 'aside' | 'li'
}) {
  return (
    <Tag className={`ui-card ${className}`} style={toneStyle(tone, style)} title={title}>
      {children}
    </Tag>
  )
}

/**
 * Vị trí của thẻ trong một hàng thẻ ghép khít kiểu "xéo" — chỉ theme Neon vẽ ra, Dark/Light vẫn là
 * hình chữ nhật: `start` thẳng trái – xéo phải, `middle` xéo hai bên, `end` xéo trái – thẳng phải.
 * Hàng chứa nó nằm trong một container query (`@container`): hẹp quá thì thẻ xếp dọc, không ghép
 * được nữa, nên CSS đổi sang vát hai góc.
 */
export type Slant = 'start' | 'middle' | 'end'

/** Thẻ có dòng tiêu đề: icon + tên + số đếm + hành động bên phải (vd "Xem tất cả →"). */
export function SectionCard({
  title,
  icon,
  count,
  action,
  tone,
  slant,
  className = '',
  bodyClassName = 'p-2.5',
  children
}: {
  readonly title: ReactNode
  readonly icon?: ReactNode
  readonly count?: number
  readonly action?: ReactNode
  readonly tone?: Tone
  readonly slant?: Slant
  readonly className?: string
  readonly bodyClassName?: string
  readonly children: ReactNode
}) {
  const card = (
    <Surface
      as="section"
      tone={slant ? undefined : tone}
      className={slant ? `ui-slant ui-slant-${slant} flex h-full min-w-0 flex-col` : `flex min-w-0 flex-col ${className}`}
    >
      <header className="ui-card-head flex items-center gap-2 px-3 py-1.5">
        {icon && (
          <span className="shrink-0 leading-none" style={tone ? { color: TONE_VAR[tone] } : undefined}>
            {icon}
          </span>
        )}
        <span className="text-content min-w-0 truncate text-xs font-medium">{title}</span>
        {count !== undefined && <span className="text-subtle text-[11px] tabular-nums">({count})</span>}
        {action && <span className="ml-auto shrink-0">{action}</span>}
      </header>
      <div className={`min-h-0 flex-1 ${bodyClassName}`}>{children}</div>
    </Surface>
  )
  if (!slant) return card
  // Quầng sáng đặt ở LỚP BỌC: clip-path cắt luôn box-shadow / drop-shadow của chính phần tử bị cắt
  return (
    <div className={`ui-slant-wrap min-w-0 ${className}`} style={toneStyle(tone)}>
      {card}
    </div>
  )
}

/** Nút lọc dạng viên thuốc có số đếm — kiểu "Tất cả (37)", "Qua MCP (2)". */
export function FilterPill({
  active,
  icon,
  count,
  onClick,
  title,
  children
}: {
  readonly active: boolean
  readonly icon?: ReactNode
  readonly count?: number
  readonly onClick: () => void
  readonly title?: string
  readonly children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={title}
      onClick={onClick}
      className="ui-pill flex shrink-0 items-center gap-1.5 px-3 py-1 text-xs whitespace-nowrap"
    >
      {icon && <span className="leading-none">{icon}</span>}
      <span>{children}</span>
      {count !== undefined && <span className="tabular-nums opacity-75">({count})</span>}
    </button>
  )
}

/** Nhãn trạng thái nhỏ (Idle / Đang chạy / Lỗi…) — màu theo `tone`. */
export function StatusPill({ tone, icon, title, children }: { readonly tone?: Tone; readonly icon?: ReactNode; readonly title?: string; readonly children: ReactNode }) {
  return (
    <span className="ui-status inline-flex shrink-0 items-center gap-1 px-2 text-[10px] leading-4 whitespace-nowrap" style={toneStyle(tone)} title={title}>
      {icon && <span className="leading-none">{icon}</span>}
      {children}
    </span>
  )
}
