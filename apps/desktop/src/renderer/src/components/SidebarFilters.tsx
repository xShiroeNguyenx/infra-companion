import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { hostTagCounts, hostTagInfo, hostTagKey, type GroupDto, type HostDto } from '@infra/shared'
import { Chevron, StarIcon } from './icons'
import { useT } from '../i18n'

/**
 * Hàng lọc của sidebar: [Tất cả n] [★ Yêu thích] [Nhãn ▾] và ô sắp xếp. Chip "Tất cả" sáng khi KHÔNG
 * có bộ lọc nào và bấm vào là bỏ hết bộ lọc. Menu nhãn cho chọn nhiều, host phải mang TẤT CẢ nhãn đã
 * chọn (`hostHasAllTags`). Chỉ là phần hiển thị: trạng thái nằm ở Sidebar.
 */

export type SidebarSort = 'az' | 'za' | 'recent'
export const SIDEBAR_SORTS: readonly SidebarSort[] = ['az', 'za', 'recent']

const toneStyle = (tone: string): CSSProperties => ({ '--tone': tone }) as CSSProperties

export function SidebarFilterBar({
  hosts,
  groups,
  total,
  onlyFav,
  favCount,
  tags,
  sort,
  onClear,
  onToggleFav,
  onTags,
  onSort
}: {
  readonly hosts: readonly HostDto[]
  readonly groups: readonly GroupDto[]
  readonly total: number
  readonly onlyFav: boolean
  readonly favCount: number
  readonly tags: readonly string[]
  readonly sort: SidebarSort
  readonly onClear: () => void
  readonly onToggleFav: () => void
  readonly onTags: (next: string[]) => void
  readonly onSort: (s: SidebarSort) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const boxRef = useRef<HTMLDivElement>(null)
  // Đóng khi bấm ra ngoài hoặc Esc
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  const counts = useMemo(() => hostTagCounts(hosts, groups), [hosts, groups])
  const needle = q.trim().toLowerCase()
  const shown = needle ? counts.filter((c) => c.label.toLowerCase().includes(needle) || c.short.toLowerCase().includes(needle)) : counts
  const picked = new Set(tags.map(hostTagKey))
  const toggle = (id: string): void => {
    const key = hostTagKey(id)
    onTags(picked.has(key) ? tags.filter((x) => hostTagKey(x) !== key) : [...tags, id])
  }
  const noFilter = !onlyFav && tags.length === 0

  return (
    <div className="relative mt-2 space-y-1.5">
      <div className="flex flex-nowrap items-center gap-1">
        <button type="button" className="ui-chip" aria-pressed={noFilter} onClick={onClear}>
          {t('sidebar.f.all')} <b>{total}</b>
        </button>
        <button type="button" className="ui-chip" aria-pressed={onlyFav} onClick={onToggleFav} title={`${t('sidebar.favorites')} — ${t('sidebar.f.favTip')}`} aria-label={t('sidebar.favorites')}>
          <span className="text-warning">
            <StarIcon filled={onlyFav} />
          </span>
          {favCount > 0 && <b>{favCount}</b>}
        </button>
        {counts.length > 0 && (
          <div ref={boxRef}>
            <button type="button" className="ui-chip" aria-pressed={tags.length > 0} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {t('sidebar.f.tags')}
              {tags.length > 0 && <b>{tags.length}</b>}
              <Chevron open={open} />
            </button>
            {open && (
              <div role="dialog" aria-label={t('sidebar.f.tags')} className="ui-tagpop border-edge-strong bg-elevated absolute top-8 right-0 left-0 z-40 rounded-lg border p-1.5 shadow-xl">
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('sidebar.f.tagSearch')}
                  className="ui-field border-edge bg-input text-content placeholder-subtle focus:border-accent mb-1 w-full rounded border px-2 py-1 text-xs outline-none"
                />
                <ul className="max-h-56 overflow-y-auto">
                  {shown.map((c) => (
                    <li key={c.id}>
                      <label className="hover:bg-hover flex cursor-pointer items-center gap-2 rounded px-1.5 py-1">
                        <input type="checkbox" className="accent-[var(--c-accent)]" checked={picked.has(hostTagKey(c.id))} onChange={() => toggle(c.id)} />
                        <span className="ht-chip min-w-0 flex-1" style={toneStyle(hostTagInfo(c.id).tone)}>
                          <span className="truncate">{c.label}</span>
                        </span>
                        <span className="text-subtle text-[10px] tabular-nums">{c.count}</span>
                      </label>
                    </li>
                  ))}
                  {shown.length === 0 && <li className="text-subtle px-2 py-1.5 text-[11px] italic">{t('sidebar.f.noTag')}</li>}
                </ul>
                <div className="border-edge mt-1 flex items-center gap-2 border-t px-1 pt-1.5 text-[10px]">
                  <span className="text-subtle min-w-0 flex-1">{t('sidebar.f.tagsHint')}</span>
                  {tags.length > 0 && (
                    <button type="button" className="text-accent hover:underline" onClick={() => onTags([])}>
                      {t('sidebar.f.tagsClear')}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      <select
        value={sort}
        onChange={(e) => onSort(e.target.value as SidebarSort)}
        aria-label={t('sidebar.f.sort')}
        title={t('sidebar.f.sort')}
        className="ui-field border-edge bg-input text-content focus:border-accent w-full rounded-lg border px-2 py-1 text-xs outline-none"
      >
        {SIDEBAR_SORTS.map((s) => (
          <option key={s} value={s}>
            {t(`sidebar.f.sort.${s}`)}
          </option>
        ))}
      </select>
    </div>
  )
}
