import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { PanelGlyph, type PanelGlyphId } from './PanelGlyph'

/**
 * Menu nổi của các panel Workbench (⋯ ở tiêu đề, ⋮ trên từng dòng, bộ lọc).
 *
 * Neo `fixed` theo nút đã mở nó chứ không `absolute` trong dòng: danh sách nằm trong vùng cuộn
 * `overflow-y-auto`, menu absolute bị cắt ở mép vùng đó (dòng cuối không mở được menu). Đo xong
 * mới đặt chỗ — thiếu chỗ bên dưới thì lật lên trên nút.
 *
 * Đóng khi bấm ra ngoài, Esc, cuộn (bắt ở pha capture vì scroll không nổi bọt) và đổi cỡ cửa sổ.
 * Bấm lại CHÍNH nút đã mở thì nút tự lo việc đóng: mousedown trên nút không tính là "ra ngoài",
 * nếu không menu đóng ở mousedown rồi mở lại ngay ở click.
 */
export function PanelMenu({
  anchor,
  onClose,
  width = 224,
  children
}: {
  readonly anchor: HTMLElement
  readonly onClose: () => void
  readonly width?: number
  readonly children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const a = anchor.getBoundingClientRect()
    const h = box.offsetHeight
    const below = a.bottom + 4
    const top = below + h > window.innerHeight - 8 && a.top - 4 - h > 8 ? a.top - 4 - h : Math.min(below, Math.max(8, window.innerHeight - 8 - h))
    const left = Math.min(Math.max(8, a.right - width), window.innerWidth - width - 8)
    setPos({ top, left })
  }, [anchor, width])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node
      if (ref.current?.contains(target) || anchor.contains(target)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    const onScroll = (e: Event): void => {
      if (ref.current?.contains(e.target as Node)) return
      onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onClose)
    }
  }, [anchor, onClose])

  return (
    <div
      ref={ref}
      role="menu"
      className="ui-menu border-edge-strong bg-elevated fixed z-[120] max-h-[70vh] overflow-y-auto rounded-lg border p-1 text-xs shadow-xl"
      // Lần render đầu chưa biết cao bao nhiêu → ẩn để đo, rồi mới hiện đúng chỗ (không nháy)
      style={{ width, top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    >
      {children}
    </div>
  )
}

export function MenuItem({
  icon,
  label,
  hint,
  danger,
  checked,
  disabled,
  title,
  onClick
}: {
  readonly icon?: PanelGlyphId
  readonly label: ReactNode
  readonly hint?: string
  readonly danger?: boolean
  /** Có giá trị = mục bật/tắt: hiện dấu ✓ khi đang bật. */
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly title?: string
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left disabled:cursor-default disabled:opacity-40 ${
        danger ? 'text-danger hover:bg-danger/15' : 'text-content hover:bg-hover'
      }`}
    >
      <span className={danger ? '' : 'text-subtle'}>{icon ? <PanelGlyph id={icon} size={14} /> : <span className="block size-3.5" />}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="text-subtle shrink-0 text-[10px]">{hint}</span>}
      {checked !== undefined && <span className={checked ? 'text-accent' : 'opacity-0'}>{<PanelGlyph id="check" size={13} />}</span>}
    </button>
  )
}

export function MenuSep() {
  return <div className="border-edge mx-1 my-1 border-t" />
}

export function MenuHeading({ children }: { readonly children: ReactNode }) {
  return <div className="text-subtle px-2 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider uppercase">{children}</div>
}

/** Nút vuông viền của panel (+, ⋯, bộ lọc) — `pressed` sáng accent, `badge` chấm báo đang lọc. */
export function SquareButton({
  icon,
  title,
  pressed,
  badge,
  size = 'md',
  onClick
}: {
  readonly icon: PanelGlyphId
  readonly title: string
  readonly pressed?: boolean
  readonly badge?: boolean
  readonly size?: 'md' | 'lg'
  readonly onClick: (e: React.MouseEvent<HTMLElement>) => void
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      onClick={onClick}
      className={`ui-tbtn relative grid shrink-0 place-items-center rounded-lg border ${size === 'lg' ? 'size-[30px]' : 'size-7'} ${
        pressed ? 'border-accent/70 bg-accent/15 text-content' : 'border-edge text-muted hover:bg-hover hover:text-content'
      }`}
    >
      <PanelGlyph id={icon} size={15} />
      {badge && <span className="bg-accent absolute -top-0.5 -right-0.5 size-2 rounded-full" />}
    </button>
  )
}

/**
 * Hàng chip lọc MỘT dòng, cuộn ngang: panel hẹp mà để chip xuống dòng thì 8 chip chiếm 4 hàng,
 * đẩy danh sách xuống gần nửa panel. Lăn chuột dọc cũng cuộn ngang (không ai kéo thanh cuộn
 * ngang của một hàng nút); mép phải mờ đi khi còn chip khuất bên phải — thấy được là còn nữa.
 */
export function ChipRow({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = (): void => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    const onWheel = (e: WheelEvent): void => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return
      el.scrollLeft += e.deltaY
      e.preventDefault()
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    el.addEventListener('scroll', update)
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', update)
      el.removeEventListener('wheel', onWheel)
    }
  }, [])

  return (
    <div ref={ref} data-more={more || undefined} className="ui-chiprow flex shrink-0 gap-1.5 overflow-x-auto px-3 pt-2.5 pb-2">
      {children}
    </div>
  )
}
