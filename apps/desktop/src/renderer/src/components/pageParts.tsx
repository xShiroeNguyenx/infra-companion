import type { ReactNode } from 'react'
import { pagerItems } from '@infra/shared'
import { useT } from '../i18n'
import { MonGlyph } from './MonitorGlyphs'

/**
 * Mảnh giao diện dùng chung cho các trang lớn kiểu "cột trái lọc + danh sách + chia trang"
 * (Snippets, Hosts): dòng điều hướng có số đếm, nút ở đầu trang, dòng menu, thanh chia trang.
 * Một chỗ vẽ thì các trang không lệch nhau về kích cỡ và màu.
 */

export function NavRow({
  active,
  icon,
  tone,
  label,
  count,
  onClick
}: {
  readonly active: boolean
  readonly icon: ReactNode
  readonly tone?: string
  readonly label: string
  readonly count: number
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-[13px] transition-colors ${
        active ? 'border-accent/60 bg-accent-soft/40 text-content' : 'text-muted hover:bg-hover hover:text-content border-transparent'
      }`}
    >
      <span style={tone ? { color: tone } : undefined}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className={`text-[11px] tabular-nums ${count === 0 ? 'text-subtle/60' : 'text-subtle'}`}>{count}</span>
    </button>
  )
}

export function HeadButton({ icon, label, title, disabled, onClick }: { readonly icon: ReactNode; readonly label: string; readonly title: string; readonly disabled?: boolean; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="ui-tbtn border-edge text-content hover:bg-hover flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
    >
      {icon}
      {label}
    </button>
  )
}

export function MenuRow({ icon, tone, label, onClick }: { readonly icon?: ReactNode; readonly tone?: string; readonly label: string; readonly onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-muted hover:bg-hover hover:text-content flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs">
      <span className="w-4" style={tone ? { color: tone } : undefined}>
        {icon}
      </span>
      {label}
    </button>
  )
}

export function PagerButton({ label, active, disabled, onClick, children }: { readonly label: string; readonly active?: boolean; readonly disabled?: boolean; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-7 min-w-7 place-items-center rounded-md border px-1.5 tabular-nums disabled:opacity-40 ${
        active ? 'border-accent bg-accent text-white' : 'border-edge text-muted hover:bg-hover hover:text-content'
      }`}
    >
      {children}
    </button>
  )
}

/** Thanh chia trang: "Hiển thị a–b / n", nút trang (có … khi nhiều trang), chọn số dòng mỗi trang. */
export function PagerBar({
  showing,
  page,
  pages,
  onPage,
  perPage,
  perPageOptions,
  perPageLabel,
  onPerPage
}: {
  readonly showing: string
  readonly page: number
  readonly pages: number
  readonly onPage: (page: number) => void
  readonly perPage: number
  readonly perPageOptions: readonly number[]
  readonly perPageLabel: string
  readonly onPerPage: (n: number) => void
}) {
  const t = useT()
  return (
    <div className="border-edge flex flex-wrap items-center gap-3 border-t px-3 py-2.5 text-xs">
      <span className="text-muted tabular-nums">{showing}</span>
      <div className="mx-auto flex items-center gap-1">
        <PagerButton label={t('snipPage.prev')} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <span className="inline-flex" style={{ transform: 'rotate(180deg)' }}>
            <MonGlyph id="chevron" size={12} />
          </span>
        </PagerButton>
        {pagerItems(page, pages).map((n, i) =>
          n === null ? (
            <span key={`gap-${i}`} className="text-subtle w-6 text-center">
              …
            </span>
          ) : (
            <PagerButton key={n} label={String(n)} active={n === page} onClick={() => onPage(n)}>
              {n}
            </PagerButton>
          )
        )}
        <PagerButton label={t('snipPage.next')} disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <span className="inline-flex">
            <MonGlyph id="chevron" size={12} />
          </span>
        </PagerButton>
      </div>
      <label className="text-muted flex items-center gap-2">
        {perPageLabel}
        <select
          value={perPage}
          onChange={(e) => onPerPage(Number(e.target.value))}
          className="border-edge bg-input text-content rounded-md border px-2 py-1"
        >
          {perPageOptions.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
