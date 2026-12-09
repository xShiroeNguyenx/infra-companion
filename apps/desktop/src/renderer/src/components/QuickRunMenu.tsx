import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  SNIPPET_CATEGORIES,
  quickRunList,
  snippetCategoryCounts,
  snippetIcon,
  type QuickRunMode,
  type SnippetCategory,
  type SnippetDto
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useSnippetFavoritesStore } from '../stores/favorites'
import { useSnippetRecentStore } from '../stores/snippetRecent'
import { useSettingsStore } from '../stores/settings'
import { useTabsStore } from '../stores/tabs'
import { goToSection } from '../features/navigator/nav'
import { goToWorkbenchPage } from '../features/workbench/workbench'
import { useT } from '../i18n'
import { MonGlyph } from './MonitorGlyphs'
import { RunSnippetModal } from './RunSnippetModal'
import { SnippetLibraryModal } from './SnippetLibraryModal'
import { PanelGlyph } from './workbench/PanelGlyph'
import { CATEGORY, ICON } from './snippetMeta'

const PIN_KEY = 'infra.quickRun.pinned'
/** Chiều cao tiêu đề nhóm dính trên đầu danh sách — cuộn tới dòng đang chọn phải chừa chỗ cho nó. */
const STICKY_PX = 40
/** Bảng không cao hơn mức này dù cửa sổ cao bao nhiêu; thấp hơn thì danh sách tự cuộn. */
const MAX_PANEL_PX = 760

/**
 * Nút ⚡ trên thanh tab + bảng **Lệnh nhanh**: tìm, lọc theo danh mục, gom nhóm, ▶ chạy / ☆ yêu
 * thích từng lệnh, chân bảng có Yêu thích · Gần đây · Quản lý lệnh. Chiều cao bảng đo theo chỗ
 * còn lại dưới nút, nên danh sách dài cuộn bên trong thay vì tràn khỏi cửa sổ.
 *
 * ▶ vẫn mở hộp Chạy snippet (chọn pane + điền biến) như cũ — không gõ thẳng vào terminal.
 * Ghim 📌 giữ bảng mở khi chạy lệnh hoặc bấm ra ngoài (nhớ trên máy này).
 */
export function QuickRunMenu() {
  const t = useT()
  const snippets = useDataStore((s) => s.snippets)
  const favIds = useSnippetFavoritesStore((s) => s.ids)
  const toggleFav = useSnippetFavoritesStore((s) => s.toggle)
  const recentIds = useSnippetRecentStore((s) => s.ids)
  const openToolTab = useTabsStore((s) => s.openToolTab)

  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(() => localStorage.getItem(PIN_KEY) === '1')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<SnippetCategory | 'all'>('all')
  const [mode, setMode] = useState<QuickRunMode>('all')
  const [active, setActive] = useState(0)
  const [maxH, setMaxH] = useState<number | null>(null)
  const [running, setRunning] = useState<SnippetDto | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)

  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const counts = useMemo(() => snippetCategoryCounts(snippets), [snippets])
  const favCount = useMemo(() => snippets.filter((s) => favIds.includes(s.id)).length, [snippets, favIds])
  const { flat, groups } = useMemo(
    () => quickRunList(snippets, { category, query, mode, favIds, recentIds }),
    [snippets, category, query, mode, favIds, recentIds]
  )
  const index = useMemo(() => new Map(flat.map((s, i) => [s.id, i])), [flat])

  // Đổi bộ lọc → về dòng đầu và cuộn lên đầu.
  useEffect(() => {
    setActive(0)
    listRef.current?.scrollTo({ top: 0 })
  }, [category, query, mode])

  // Bấm ra ngoài thì đóng — trừ khi đang ghim, hoặc đang mở hộp con (hộp đó nằm ngoài bảng).
  useEffect(() => {
    if (!open || pinned || running || libraryOpen) return
    const onDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open, pinned, running, libraryOpen])

  // Đo chỗ còn lại từ mép trên của bảng tới đáy cửa sổ.
  useLayoutEffect(() => {
    if (!open) return
    const measure = (): void => {
      const top = panelRef.current?.getBoundingClientRect().top ?? 0
      setMaxH(Math.min(MAX_PANEL_PX, Math.max(220, window.innerHeight - top - 12)))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const togglePin = (): void => {
    const next = !pinned
    setPinned(next)
    localStorage.setItem(PIN_KEY, next ? '1' : '0')
  }

  const run = (s: SnippetDto): void => {
    if (!pinned) setOpen(false)
    setRunning(s)
  }

  /** Tới trang Snippets theo kiểu của từng bố cục: Workbench / Navigator hiện tại chỗ, Infra mở tab. */
  const manage = (): void => {
    setOpen(false)
    const layout = useSettingsStore.getState().layout
    if (layout === 'workbench') goToWorkbenchPage('snippets')
    else if (layout === 'navigator') goToSection('snippets')
    else openToolTab('snippets')
  }

  /** Cuộn tay trong khung danh sách — `scrollIntoView` có thể kéo cả cửa sổ theo. */
  const reveal = (i: number): void => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(`[data-qr-idx="${i}"]`)
    if (!list || !row) return
    const top = row.offsetTop - (groups ? STICKY_PX : 0)
    const bottom = row.offsetTop + row.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
  }

  const onKey = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      return
    }
    if (flat.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = (active + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length
      setActive(next)
      reveal(next)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const s = flat[Math.min(active, flat.length - 1)]
      if (s) run(s)
    }
  }

  const row = (s: SnippetDto): ReactNode => {
    const i = index.get(s.id) ?? 0
    const fav = favIds.includes(s.id)
    const glyph = ICON[snippetIcon(s.script, s.category)]
    return (
      <div
        key={s.id}
        role="option"
        aria-selected={i === active}
        data-qr-idx={i}
        onMouseMove={() => i !== active && setActive(i)}
        onClick={() => run(s)}
        className={`group flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 ${
          i === active ? 'bg-hover ring-accent/40 ring-1' : ''
        }`}
      >
        <span
          className="border-edge bg-input grid size-8 shrink-0 place-items-center rounded-lg border"
          style={{ color: glyph.tone }}
        >
          <PanelGlyph id={glyph.icon} size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="text-content block truncate text-[13px] font-medium">{s.label}</span>
          {s.description?.trim() ? (
            <span className="text-subtle block truncate text-[11px]" title={s.script}>
              {s.description.trim().split('\n')[0]}
            </span>
          ) : (
            <span className="text-subtle block truncate font-mono text-[11px]" title={s.script}>
              {s.script.split('\n')[0]}
            </span>
          )}
        </span>
        <button
          type="button"
          title={t('quickRun.run')}
          aria-label={`${t('quickRun.run')}: ${s.label}`}
          onClick={(e) => {
            e.stopPropagation()
            run(s)
          }}
          className="border-edge text-muted hover:border-accent hover:text-accent grid size-7 shrink-0 place-items-center rounded-md border"
        >
          <PanelGlyph id="play" size={13} />
        </button>
        <button
          type="button"
          title={fav ? t('sidebar.unfavorite') : t('sidebar.favorite')}
          aria-label={fav ? t('sidebar.unfavorite') : t('sidebar.favorite')}
          aria-pressed={fav}
          onClick={(e) => {
            e.stopPropagation()
            toggleFav(s.id)
          }}
          className={`grid size-7 shrink-0 place-items-center rounded-md ${fav ? 'text-warning' : 'text-subtle hover:text-content'}`}
        >
          <PanelGlyph id="star" size={14} filled={fav} />
        </button>
      </div>
    )
  }

  const empty = (text: string, cta?: ReactNode): ReactNode => (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="text-subtle">
        <PanelGlyph id="bolt" size={22} />
      </span>
      <p className="text-muted max-w-80 text-xs leading-relaxed">{text}</p>
      {cta}
    </div>
  )

  let body: ReactNode
  if (snippets.length === 0) {
    body = empty(
      t('quickRun.empty'),
      <button
        type="button"
        onClick={() => setLibraryOpen(true)}
        className="bg-accent hover:bg-accent/90 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
      >
        <MonGlyph id="book" size={13} />
        {t('snipLib.emptyCta')}
      </button>
    )
  } else if (flat.length === 0) {
    body = empty(
      query.trim() || category !== 'all' ? t('quickRun.noMatch') : mode === 'favorites' ? t('quickRun.favEmpty') : t('quickRun.recentEmpty')
    )
  } else if (groups) {
    body = groups.map((g) => (
      <section key={g.category} className="pb-1">
        <h3 className="bg-elevated sticky top-0 z-10 pt-1 pb-1">
          <span className="bg-hover/70 text-content flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-semibold">
            <span style={{ color: CATEGORY[g.category].tone }}>
              <PanelGlyph id={CATEGORY[g.category].icon} size={15} />
            </span>
            <span className="flex-1">{t(CATEGORY[g.category].key)}</span>
            <span className="text-subtle text-[11px] font-normal tabular-nums">{g.items.length}</span>
          </span>
        </h3>
        {g.items.map(row)}
      </section>
    ))
  } else {
    body = (
      <section>
        <h3 className="text-subtle flex items-center gap-1.5 px-2 pt-1 pb-1.5 text-[11px] font-medium tracking-wide uppercase">
          <MonGlyph id="clock" size={12} />
          {t('quickRun.recentTitle')}
        </h3>
        {flat.map(row)}
      </section>
    )
  }

  const chip = (id: SnippetCategory | 'all', label: string, icon: ReactNode, count: number): ReactNode => (
    <button
      key={id}
      type="button"
      aria-pressed={category === id}
      onClick={() => setCategory(id)}
      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
        category === id ? 'border-accent bg-accent-soft text-content' : 'border-edge text-muted hover:bg-hover hover:text-content'
      }`}
    >
      {icon}
      {label}
      <span className="text-subtle text-[10px] tabular-nums">{count}</span>
    </button>
  )

  const footBtn = (on: boolean, onClick: () => void, icon: ReactNode, label: string): ReactNode => (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
        on ? 'border-accent bg-accent-soft text-content' : 'border-edge text-muted hover:bg-hover hover:text-content'
      }`}
    >
      {icon}
      {label}
    </button>
  )

  return (
    <div className="relative flex items-center" ref={rootRef}>
      <button
        type="button"
        className={`flex h-7 items-center px-2 ${open ? 'bg-hover text-warning' : 'text-warning/80 hover:bg-hover hover:text-warning'}`}
        title={t('tabs.runSnippet')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <PanelGlyph id="bolt" size={15} />
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t('quickRun.title')}
          onKeyDown={onKey}
          style={maxH ? { maxHeight: maxH } : undefined}
          className="ui-menu border-edge-strong bg-elevated absolute top-9 right-0 z-50 flex w-[min(540px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border shadow-2xl"
        >
          <header className="flex items-center gap-3 px-4 pt-3.5 pb-3">
            <span className="border-accent/40 bg-accent-soft/40 text-accent grid size-10 shrink-0 place-items-center rounded-xl border">
              <PanelGlyph id="bolt" size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-content truncate text-base leading-tight font-bold">{t('quickRun.title')}</div>
              <div className="text-muted mt-0.5 truncate text-xs">{t('quickRun.sub')}</div>
            </div>
            <button
              type="button"
              onClick={togglePin}
              aria-pressed={pinned}
              title={pinned ? t('quickRun.unpin') : t('quickRun.pin')}
              aria-label={pinned ? t('quickRun.unpin') : t('quickRun.pin')}
              className={`grid size-7 place-items-center rounded-md ${pinned ? 'bg-accent-soft text-accent' : 'text-subtle hover:bg-hover hover:text-content'}`}
            >
              <PinGlyph filled={pinned} />
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              title={t('common.close')}
              aria-label={t('common.close')}
              className="text-subtle hover:bg-hover hover:text-content grid size-7 place-items-center rounded-md"
            >
              <MonGlyph id="x" size={14} />
            </button>
          </header>

          <div className="px-4">
            <label className="border-edge bg-input focus-within:border-accent flex items-center gap-2 rounded-lg border px-2.5">
              <MonGlyph id="search" size={14} />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('quickRun.search')}
                title={t('quickRun.keys')}
                aria-controls="quick-run-list"
                className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    inputRef.current?.focus()
                  }}
                  title={t('snipPage.clearSearch')}
                  aria-label={t('snipPage.clearSearch')}
                  className="text-subtle hover:text-content"
                >
                  <MonGlyph id="x" size={12} />
                </button>
              )}
            </label>
          </div>

          {snippets.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-4 pt-2.5">
              {chip('all', t('quickRun.all'), <PanelGlyph id="all" size={13} />, snippets.length)}
              {SNIPPET_CATEGORIES.filter((c) => counts[c] > 0 || category === c).map((c) =>
                chip(
                  c,
                  t(CATEGORY[c].key),
                  <span style={{ color: CATEGORY[c].tone }}>
                    <PanelGlyph id={CATEGORY[c].icon} size={13} />
                  </span>,
                  counts[c]
                )
              )}
            </div>
          )}

          <div
            ref={listRef}
            id="quick-run-list"
            role="listbox"
            aria-label={t('quickRun.title')}
            className="relative mt-2 min-h-0 flex-1 overflow-y-auto px-3 pb-2"
          >
            {body}
          </div>

          <footer className="border-edge flex flex-wrap items-center gap-2 border-t px-3 py-2.5">
            {footBtn(
              mode === 'favorites',
              () => setMode(mode === 'favorites' ? 'all' : 'favorites'),
              <PanelGlyph id="star" size={13} filled={mode === 'favorites'} />,
              t('quickRun.favorites', { n: favCount })
            )}
            {footBtn(
              mode === 'recent',
              () => setMode(mode === 'recent' ? 'all' : 'recent'),
              <MonGlyph id="clock" size={13} />,
              t('quickRun.recent')
            )}
            <span className="flex-1" />
            <button
              type="button"
              onClick={manage}
              className="border-edge text-muted hover:bg-hover hover:text-content flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs"
            >
              <MonGlyph id="gear" size={13} />
              {t('quickRun.manage')}
            </button>
          </footer>
        </div>
      )}

      {running && <RunSnippetModal snippet={running} onClose={() => setRunning(null)} />}
      {libraryOpen && <SnippetLibraryModal onClose={() => setLibraryOpen(false)} />}
    </div>
  )
}

/** Đinh ghim — chưa có trong bộ glyph chung, chỉ dùng ở đây. */
function PinGlyph({ filled }: { readonly filled: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      <path d="M9 3h6l-1 6 4 4H6l4-4-1-6z" />
      <path d="M12 13v8" />
    </svg>
  )
}
