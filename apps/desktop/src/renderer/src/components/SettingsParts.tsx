import type { ReactNode } from 'react'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'

/** Khung thẻ dùng chung cho các mục Cài đặt đã làm lại (Giao diện, Ảnh nền, Terminal). */
export function SettingsCard({
  glyph,
  title,
  sub,
  extra,
  children,
  className = ''
}: {
  readonly glyph?: MonGlyphId
  readonly title: string
  readonly sub?: string
  readonly extra?: ReactNode
  readonly children?: ReactNode
  readonly className?: string
}) {
  return (
    <section className={`ui-card border-edge bg-elevated min-w-0 rounded-xl border p-4 ${className}`}>
      {/* Thẻ chỉ có tiêu đề + công tắc (không có thân) thì không chừa khoảng trống dưới header */}
      <header className={`flex items-start gap-2.5 ${children ? 'mb-3' : ''}`}>
        {glyph && (
          <span className="border-accent/40 bg-accent-soft/40 text-accent grid size-8 shrink-0 place-items-center rounded-lg border">
            <MonGlyph id={glyph} size={16} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-content text-sm font-semibold">{title}</h3>
          {sub && <p className="text-subtle mt-0.5 text-[11px] leading-relaxed">{sub}</p>}
        </div>
        {extra}
      </header>
      {children}
    </section>
  )
}

/** Lớp chung cho một ô lựa chọn: đang chọn thì viền + nền accent. */
export function choiceCls(active: boolean): string {
  return active ? 'border-accent bg-accent-soft/40 text-content' : 'border-edge text-muted hover:bg-hover hover:text-content'
}

/** Chấm tròn kiểu radio ở góc ô lựa chọn. */
export function RadioDot({ on }: { readonly on: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid size-4 shrink-0 place-items-center rounded-full border ${on ? 'border-accent bg-accent text-white' : 'border-edge-strong'}`}
    >
      {on && <MonGlyph id="check" size={10} />}
    </span>
  )
}

/** Công tắc bật/tắt (role=switch), cùng kiểu với công tắc ở các trang khác. */
export function Switch({
  checked,
  onChange,
  label,
  disabled = false
}: {
  readonly checked: boolean
  readonly onChange: (v: boolean) => void
  readonly label: string
  readonly disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`ui-switch relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-40 ${checked ? 'bg-accent' : 'bg-edge-strong'}`}
    >
      <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
  )
}

/** Thanh trượt có nhãn bên trái và giá trị hiện tại trong ô nhỏ bên phải. */
export function RangeRow({
  label,
  display,
  value,
  min,
  max,
  step,
  onChange
}: {
  readonly label: string
  readonly display: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  readonly onChange: (v: number) => void
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-muted text-xs font-medium">{label}</span>
        <span className="border-edge bg-input text-content rounded-md border px-2 py-0.5 font-mono text-[11px] tabular-nums">{display}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-accent w-full"
      />
      <span className="text-subtle flex justify-between text-[10px] tabular-nums">
        <span>{min}</span>
        <span>{max}</span>
      </span>
    </label>
  )
}
