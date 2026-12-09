import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  SNIPPET_CATEGORIES,
  SNIPPET_DESCRIPTION_MAX,
  effectiveSnippetCategory,
  filterSnippets,
  isSnippetCategory,
  normalizeSnippetTags,
  pagerItems,
  snippetCategory,
  snippetCategoryCounts,
  snippetIcon,
  snippetPage,
  snippetTagCounts,
  snippetVariables,
  sortSnippets,
  type SnippetCategory,
  type SnippetDto,
  type SnippetFileResult,
  type SnippetFilter,
  type SnippetSort
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useSnippetFavoritesStore } from '../stores/favorites'
import { useToastsStore } from '../stores/toasts'
import { useUiStore } from '../stores/ui'
import { useT } from '../i18n'
import { ConfirmModal } from './ui'
import { MonGlyph } from './MonitorGlyphs'
import { PanelGlyph } from './workbench/PanelGlyph'
import { CATEGORY, ICON } from './workbench/SnippetsPanel'
import { RunSnippetModal } from './RunSnippetModal'

/**
 * Trang **Snippets** toàn màn hình (thay hộp popup cũ): cột trái danh mục + thẻ, giữa là danh sách
 * (tìm, lọc, sắp, chọn nhiều, chia trang, dạng dòng hoặc lưới), phải là chi tiết để sửa ngay tại
 * chỗ. Mở như một TAB công cụ, nên dùng được cạnh terminal.
 *
 * Danh mục: user chọn tay thì lưu vào vault; để "Tự động" thì suy ra từ lệnh như trước.
 * ▶ luôn đi qua hộp Chạy snippet (chọn pane + điền biến), không ghi thẳng vào terminal.
 */

const VIEW_KEY = 'infra.snippetsPage.view'
const SORT_KEY = 'infra.snippetsPage.sort'
const PER_PAGE_KEY = 'infra.snippetsPage.perPage'
const PER_PAGE_OPTIONS = [8, 12, 20, 50] as const

interface Draft {
  id: string | null
  label: string
  script: string
  /** null = tự động theo lệnh. */
  category: SnippetCategory | null
  tags: string[]
  description: string
}

const EMPTY_DRAFT: Draft = { id: null, label: '', script: '', category: null, tags: [], description: '' }

function draftOf(s: SnippetDto): Draft {
  return {
    id: s.id,
    label: s.label,
    script: s.script,
    category: isSnippetCategory(s.category) ? s.category : null,
    tags: s.tags ?? [],
    description: s.description ?? ''
  }
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.label === b.label &&
    a.script === b.script &&
    a.category === b.category &&
    a.description === b.description &&
    a.tags.join('\u0000') === b.tags.join('\u0000')
  )
}

function readPerPage(): number {
  const n = Number(localStorage.getItem(PER_PAGE_KEY))
  return (PER_PAGE_OPTIONS as readonly number[]).includes(n) ? n : 8
}

export function SnippetsView() {
  const t = useT()
  const snippets = useDataStore((s) => s.snippets)
  const saveSnippet = useDataStore((s) => s.saveSnippet)
  const deleteSnippet = useDataStore((s) => s.deleteSnippet)
  const favIds = useSnippetFavoritesStore((s) => s.ids)
  const toggleFav = useSnippetFavoritesStore((s) => s.toggle)
  const push = useToastsStore((s) => s.push)
  const intent = useUiStore((s) => s.formIntent)

  const [filter, setFilter] = useState<SnippetFilter>('all')
  const [tag, setTag] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SnippetSort>(() => (localStorage.getItem(SORT_KEY) === 'za' ? 'za' : 'az'))
  const [view, setView] = useState<'list' | 'grid'>(() => (localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'))
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(readPerPage)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())

  const [current, setCurrent] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [base, setBase] = useState<Draft>(EMPTY_DRAFT)
  const [busy, setBusy] = useState(false)
  const [fileBusy, setFileBusy] = useState(false)

  const [running, setRunning] = useState<{ label: string; script: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<SnippetDto | null>(null)
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [pending, setPending] = useState<(() => void) | null>(null)
  const [moveOpen, setMoveOpen] = useState(false)

  const dirty = current !== null && !sameDraft(draft, base)
  const counts = useMemo(() => snippetCategoryCounts(snippets), [snippets])
  const tags = useMemo(() => snippetTagCounts(snippets), [snippets])
  const favCount = useMemo(() => snippets.filter((s) => favIds.includes(s.id)).length, [snippets, favIds])
  const filtered = useMemo(
    () => sortSnippets(filterSnippets(snippets, { filter, query, favIds, tag }), sort),
    [snippets, filter, query, favIds, tag, sort]
  )
  const pg = snippetPage(filtered.length, page, perPage)
  const rows = filtered.slice(pg.start, pg.end)
  const selectedList = snippets.filter((s) => selected.has(s.id))
  const pageAllSelected = rows.length > 0 && rows.every((s) => selected.has(s.id))

  // Có thay đổi chưa lưu thì hỏi trước khi bỏ (chọn snippet khác, tạo mới…)
  const guard = (action: () => void): void => {
    if (dirty) setPending(() => action)
    else action()
  }
  const open = (s: SnippetDto): void => {
    const d = draftOf(s)
    setCurrent(s.id)
    setDraft(d)
    setBase(d)
  }
  const openNew = (): void => {
    setCurrent('new')
    setDraft(EMPTY_DRAFT)
    setBase(EMPTY_DRAFT)
  }

  // Panel Workbench / menu nhờ mở thẳng form tạo hoặc sửa: đọc rồi xoá ngay
  useEffect(() => {
    if (intent?.target !== 'snippets') return
    useUiStore.getState().setFormIntent(null)
    if (intent.kind === 'new') return guard(openNew)
    const s = useDataStore.getState().snippets.find((x) => x.id === intent.id)
    if (s) {
      guard(() => open(s))
      setFilter('all')
      setTag(null)
      setQuery('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ phản ứng khi có lời nhờ mới
  }, [intent])

  // Mở trang lần đầu (hoặc snippet đang xem vừa bị xoá): tự chọn dòng đầu cho cột chi tiết khỏi trống
  useEffect(() => {
    if (current === 'new') return
    if (current !== null && snippets.some((s) => s.id === current)) return
    const first = filtered[0]
    if (first) open(first)
    else if (current !== null) {
      setCurrent(null)
      setDraft(EMPTY_DRAFT)
      setBase(EMPTY_DRAFT)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theo danh sách, không theo bộ lọc
  }, [snippets])

  // Bỏ chọn những snippet không còn nữa
  useEffect(() => {
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => snippets.some((s) => s.id === id)))
      return next.size === prev.size ? prev : next
    })
  }, [snippets])

  const changeFilter = (next: SnippetFilter): void => {
    setFilter(next)
    setPage(1)
  }
  const changeTag = (next: string | null): void => {
    setTag(next)
    setPage(1)
  }
  const toggleSelect = (id: string): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const togglePage = (): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      for (const s of rows) {
        if (pageAllSelected) next.delete(s.id)
        else next.add(s.id)
      }
      return next
    })

  const copyScript = (s: SnippetDto): void => {
    void navigator.clipboard.writeText(s.script).then(
      () => push(t('snippet.copied'), 'info'),
      (error: unknown) => push(error instanceof Error ? error.message : String(error))
    )
  }

  const save = async (): Promise<void> => {
    const label = draft.label.trim()
    if (!label || !draft.script.trim() || busy) return
    setBusy(true)
    const before = new Set(useDataStore.getState().snippets.map((s) => s.id))
    const ok = await saveSnippet({
      id: draft.id ?? undefined,
      label,
      script: draft.script,
      category: draft.category,
      tags: normalizeSnippetTags(draft.tags),
      description: draft.description.trim()
    })
    setBusy(false)
    if (!ok) return
    const after = useDataStore.getState().snippets
    const saved = draft.id ? after.find((s) => s.id === draft.id) : after.find((s) => !before.has(s.id))
    if (saved) open(saved)
    push(t('snipPage.saved'), 'info')
  }

  const bulkRun = (): void => {
    if (selectedList.length === 0) return
    // Theo thứ tự đang hiện trên danh sách, nối thành một script: biến trùng tên chỉ hỏi một lần
    const ordered = filtered.filter((s) => selected.has(s.id))
    const list = ordered.length === selectedList.length ? ordered : selectedList
    setRunning({
      label: list.length === 1 ? list[0]!.label : t('snipPage.bulkRunLabel', { n: list.length }),
      script: list.map((s) => s.script.replace(/\n+$/, '')).join('\n')
    })
  }

  const bulkMove = async (category: SnippetCategory | null): Promise<void> => {
    setMoveOpen(false)
    const list = selectedList
    if (list.length === 0) return
    try {
      for (const s of list) {
        await window.infra.data.saveSnippet({ id: s.id, label: s.label, script: s.script, category })
      }
      useDataStore.setState({ snippets: await window.infra.data.listSnippets() })
      const name = category ? t(CATEGORY[category].key) : t('snipPage.moveAuto')
      push(t('snipPage.moved', { n: list.length, cat: name }), 'info')
      if (current && list.some((s) => s.id === current) && !dirty) {
        const fresh = useDataStore.getState().snippets.find((s) => s.id === current)
        if (fresh) open(fresh)
      }
    } catch (error) {
      push(error instanceof Error ? error.message : String(error))
    }
  }

  const bulkDelete = async (): Promise<void> => {
    setConfirmBulkDelete(false)
    for (const s of selectedList) await deleteSnippet(s.id)
    setSelected(new Set())
  }

  /** Câu báo cho kết quả nhập/xuất — main chỉ trả mã lý do, câu chữ (i18n) viết ở đây. */
  const fileMessage = (res: SnippetFileResult, mode: 'import' | 'export'): [string, 'info' | 'error'] | null => {
    if (res.ok) {
      if (mode === 'export') return [t('snippet.exported', { n: res.count, path: res.path ?? '' }), 'info']
      const skipped = (res.duplicates ?? 0) + (res.invalid ?? 0)
      return [
        skipped > 0
          ? t('snippet.importedSkipped', { n: res.count, d: res.duplicates ?? 0, i: res.invalid ?? 0 })
          : t('snippet.imported', { n: res.count }),
        'info'
      ]
    }
    switch (res.reason) {
      case 'canceled':
        return null
      case 'locked':
        return [t('snippet.fileLocked'), 'error']
      case 'empty':
        return [t('snippet.fileEmpty'), 'error']
      case 'json':
        return [t('snippet.fileNotJson'), 'error']
      case 'kind':
        return [t('snippet.fileWrongKind'), 'error']
      default:
        return [t('snippet.fileIo', { msg: res.message ?? '' }), 'error']
    }
  }
  const runFile = async (mode: 'import' | 'export'): Promise<void> => {
    setFileBusy(true)
    try {
      const res = mode === 'import' ? await window.infra.data.importSnippets() : await window.infra.data.exportSnippets()
      if (mode === 'import' && res.ok && res.count > 0) useDataStore.setState({ snippets: await window.infra.data.listSnippets() })
      const msg = fileMessage(res, mode)
      if (msg) push(msg[0], msg[1])
    } catch (error) {
      push(error instanceof Error ? error.message : String(error))
    } finally {
      setFileBusy(false)
    }
  }

  const catName = (c: SnippetCategory): string => t(CATEGORY[c].key)

  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
      {/* Tiêu đề + nút cấp trang */}
      <div className="flex flex-wrap items-center gap-4">
        <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
          <PanelGlyph id="terminal" size={26} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="ui-mon-title text-content truncate text-lg leading-tight font-bold">Snippets</h1>
          <p className="text-muted mt-0.5 truncate text-xs">{t('snipPage.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <HeadButton icon={<PanelGlyph id="import" size={15} />} label={t('snippet.import')} title={t('snippet.importTip')} disabled={fileBusy} onClick={() => void runFile('import')} />
          <HeadButton icon={<PanelGlyph id="export" size={15} />} label={t('snippet.export')} title={t('snippet.exportTip')} disabled={fileBusy} onClick={() => void runFile('export')} />
          <button
            type="button"
            onClick={() => guard(openNew)}
            className="bg-accent hover:bg-accent/90 flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium text-white shadow-sm"
          >
            <MonGlyph id="plus" size={15} />
            {t('snipPage.new')}
          </button>
        </div>
      </div>

      <div className="grid flex-1 gap-4 @7xl:min-h-0 @4xl:grid-cols-[200px_minmax(0,1fr)] @7xl:grid-cols-[220px_minmax(0,1fr)_380px]">
        {/* ── Cột trái: danh mục + thẻ ─────────────────────────────────────────── */}
        <aside className="ui-card border-edge bg-elevated flex min-h-0 flex-col gap-1 rounded-xl border p-3">
          <h2 className="text-content mb-1 flex items-center gap-2 px-1 text-sm font-semibold">
            <MonGlyph id="layers" size={15} />
            {t('snipPage.categories')}
          </h2>
          <NavRow active={filter === 'all'} icon={<MonGlyph id="layers" size={15} />} label={t('snippet.chipAll')} count={snippets.length} onClick={() => changeFilter('all')} />
          <NavRow active={filter === 'favorites'} icon={<MonGlyph id="star" size={15} />} label={t('snippet.chipFavorites')} count={favCount} onClick={() => changeFilter('favorites')} />
          {SNIPPET_CATEGORIES.map((c) => (
            <NavRow
              key={c}
              active={filter === c}
              icon={<PanelGlyph id={CATEGORY[c].icon} size={15} />}
              tone={CATEGORY[c].tone}
              label={catName(c)}
              count={counts[c]}
              onClick={() => changeFilter(c)}
            />
          ))}
          <div className="border-edge mt-2 border-t pt-3">
            <h2 className="text-content mb-2 flex items-center gap-2 px-1 text-sm font-semibold">
              <span aria-hidden className="text-accent">#</span>
              {t('snipPage.tagsTitle')}
            </h2>
            {tags.length === 0 ? (
              <p className="text-subtle px-1 text-[11px] leading-relaxed">{t('snipPage.noTags')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {tags.map(({ tag: name, count }) => {
                  const on = tag?.toLowerCase() === name.toLowerCase()
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={on}
                      title={t('snipPage.tagFilter', { tag: name })}
                      onClick={() => changeTag(on ? null : name)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                        on ? 'border-accent bg-accent-soft/50 text-content' : 'border-edge text-muted hover:bg-hover hover:text-content'
                      }`}
                    >
                      {name}
                      <span className="text-subtle ml-1 tabular-nums">{count}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </aside>

        {/* ── Cột giữa: danh sách ──────────────────────────────────────────────── */}
        <section className="ui-card border-edge bg-elevated flex min-h-0 min-w-0 flex-col rounded-xl border">
          <div className="flex flex-wrap items-center gap-2 p-3 pb-2">
            <label className="border-edge bg-input focus-within:border-accent flex min-w-48 flex-1 items-center gap-2 rounded-lg border px-2.5">
              <MonGlyph id="search" size={14} />
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setPage(1)
                }}
                placeholder={t('snippet.searchPh')}
                className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none"
              />
              {query && (
                <button type="button" aria-label={t('snipPage.clearSearch')} onClick={() => setQuery('')} className="text-subtle hover:text-content">
                  <MonGlyph id="x" size={12} />
                </button>
              )}
            </label>
            <select
              value={filter}
              onChange={(e) => changeFilter(e.target.value as SnippetFilter)}
              aria-label={t('snipPage.categories')}
              className="border-edge bg-input text-content rounded-lg border px-2.5 py-1.5 text-xs"
            >
              <option value="all">{t('snipPage.allCategories')}</option>
              <option value="favorites">{t('snippet.chipFavorites')}</option>
              {SNIPPET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {catName(c)}
                </option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => {
                const next = e.target.value === 'za' ? 'za' : 'az'
                setSort(next)
                localStorage.setItem(SORT_KEY, next)
              }}
              aria-label={t('snipPage.sort')}
              className="border-edge bg-input text-content rounded-lg border px-2.5 py-1.5 text-xs"
            >
              <option value="az">A → Z</option>
              <option value="za">Z → A</option>
            </select>
            <div className="border-edge flex rounded-lg border p-0.5">
              {(['list', 'grid'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  title={t(v === 'list' ? 'snipPage.viewList' : 'snipPage.viewGrid')}
                  onClick={() => {
                    setView(v)
                    localStorage.setItem(VIEW_KEY, v)
                  }}
                  className={`grid size-7 place-items-center rounded-md ${view === v ? 'bg-accent text-white' : 'text-muted hover:text-content'}`}
                >
                  <MonGlyph id={v} size={14} />
                </button>
              ))}
            </div>
          </div>

          {/* Thanh chọn nhiều */}
          <div className="border-edge flex flex-wrap items-center gap-2 border-b px-3 pb-2">
            <label className="text-muted flex cursor-pointer items-center gap-2 text-xs select-none">
              <input type="checkbox" className="accent-accent size-3.5" checked={pageAllSelected} disabled={rows.length === 0} onChange={togglePage} aria-label={t('snipPage.selectPage')} />
              {t('snipPage.selected', { n: selected.size })}
            </label>
            {selected.size > 0 && (
              <button type="button" className="text-subtle hover:text-content text-[11px] underline" onClick={() => setSelected(new Set())}>
                {t('snipPage.clearSelection')}
              </button>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              <BulkButton icon={<MonGlyph id="play" size={12} />} label={t('snipPage.bulkRun')} disabled={selected.size === 0} onClick={bulkRun} />
              <div className="relative">
                <BulkButton icon={<MonGlyph id="folder" size={12} />} label={t('snipPage.bulkMove')} disabled={selected.size === 0} onClick={() => setMoveOpen((o) => !o)} />
                {moveOpen && selected.size > 0 && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setMoveOpen(false)} />
                    <div className="border-edge bg-elevated absolute right-0 z-40 mt-1 w-52 rounded-lg border p-1 shadow-xl">
                      <MenuRow label={t('snipPage.moveAuto')} onClick={() => void bulkMove(null)} />
                      {SNIPPET_CATEGORIES.map((c) => (
                        <MenuRow key={c} icon={<PanelGlyph id={CATEGORY[c].icon} size={13} />} tone={CATEGORY[c].tone} label={catName(c)} onClick={() => void bulkMove(c)} />
                      ))}
                    </div>
                  </>
                )}
              </div>
              <BulkButton icon={<MonGlyph id="trash" size={12} />} label={t('snipPage.bulkDelete')} danger disabled={selected.size === 0} onClick={() => setConfirmBulkDelete(true)} />
            </div>
          </div>

          {/* Danh sách */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {snippets.length === 0 ? (
              <div className="text-subtle flex flex-col items-center gap-3 py-12 text-center text-sm">
                <p className="max-w-sm">{t('snippet.empty')}</p>
                <button type="button" onClick={() => guard(openNew)} className="bg-accent rounded-lg px-3 py-1.5 text-xs font-medium text-white">
                  {t('snipPage.new')}
                </button>
              </div>
            ) : rows.length === 0 ? (
              <p className="text-subtle py-12 text-center text-sm">{t('snippet.noMatch')}</p>
            ) : view === 'list' ? (
              <div className="flex flex-col gap-1.5">
                {rows.map((s) => (
                  <SnippetRow
                    key={s.id}
                    snippet={s}
                    active={current === s.id}
                    checked={selected.has(s.id)}
                    onCheck={() => toggleSelect(s.id)}
                    onOpen={() => guard(() => open(s))}
                    onRun={() => setRunning(s)}
                    onCopy={() => copyScript(s)}
                    onDelete={() => setConfirmDelete(s)}
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 @3xl:grid-cols-2 @7xl:grid-cols-2 @[110rem]:grid-cols-3">
                {rows.map((s) => (
                  <SnippetCard
                    key={s.id}
                    snippet={s}
                    active={current === s.id}
                    checked={selected.has(s.id)}
                    onCheck={() => toggleSelect(s.id)}
                    onOpen={() => guard(() => open(s))}
                    onRun={() => setRunning(s)}
                    onCopy={() => copyScript(s)}
                    onDelete={() => setConfirmDelete(s)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Chia trang */}
          {filtered.length > 0 && (
            <div className="border-edge flex flex-wrap items-center gap-3 border-t px-3 py-2.5 text-xs">
              <span className="text-muted tabular-nums">{t('snipPage.showing', { a: pg.start + 1, b: pg.end, n: filtered.length })}</span>
              <div className="mx-auto flex items-center gap-1">
                <PagerButton label={t('snipPage.prev')} disabled={pg.page <= 1} onClick={() => setPage(pg.page - 1)}>
                  <span className="inline-flex" style={{ transform: 'rotate(180deg)' }}>
                    <MonGlyph id="chevron" size={12} />
                  </span>
                </PagerButton>
                {pagerItems(pg.page, pg.pages).map((n, i) =>
                  n === null ? (
                    <span key={`gap-${i}`} className="text-subtle w-6 text-center">
                      …
                    </span>
                  ) : (
                    <PagerButton key={n} label={String(n)} active={n === pg.page} onClick={() => setPage(n)}>
                      {n}
                    </PagerButton>
                  )
                )}
                <PagerButton label={t('snipPage.next')} disabled={pg.page >= pg.pages} onClick={() => setPage(pg.page + 1)}>
                  <span className="inline-flex">
                    <MonGlyph id="chevron" size={12} />
                  </span>
                </PagerButton>
              </div>
              <label className="text-muted flex items-center gap-2">
                {t('snipPage.rows')}
                <select
                  value={perPage}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    setPerPage(n)
                    setPage(1)
                    localStorage.setItem(PER_PAGE_KEY, String(n))
                  }}
                  className="border-edge bg-input text-content rounded-md border px-2 py-1"
                >
                  {PER_PAGE_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </section>

        {/* ── Cột phải: chi tiết ───────────────────────────────────────────────── */}
        <DetailPanel
          current={current}
          draft={draft}
          dirty={dirty}
          busy={busy}
          favorite={current !== null && current !== 'new' && favIds.includes(current)}
          onToggleFav={() => current && current !== 'new' && toggleFav(current)}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          onReset={() => setDraft(base)}
          onSave={() => void save()}
          onTryRun={() => setRunning({ label: draft.label.trim() || t('snipPage.newTitle'), script: draft.script })}
          onNew={() => guard(openNew)}
        />
      </div>

      {running && <RunSnippetModal snippet={running} onClose={() => setRunning(null)} />}
      {confirmDelete && (
        <ConfirmModal
          title={t('snippet.deleteTitle')}
          message={t('snippet.deleteMsg', { label: confirmDelete.label })}
          onConfirm={() => {
            void deleteSnippet(confirmDelete.id)
            setConfirmDelete(null)
          }}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
      {confirmBulkDelete && (
        <ConfirmModal
          title={t('snipPage.bulkDeleteTitle', { n: selectedList.length })}
          message={t('snipPage.bulkDeleteMsg', { n: selectedList.length })}
          onConfirm={() => void bulkDelete()}
          onCancel={() => setConfirmBulkDelete(false)}
        />
      )}
      {pending && (
        <ConfirmModal
          title={t('snipPage.discardTitle')}
          message={t('snipPage.discardMsg', { label: draft.label.trim() || t('snipPage.newTitle') })}
          confirmLabel={t('snipPage.discard')}
          onConfirm={() => {
            const action = pending
            setPending(null)
            action()
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  )
}

// ── Cột chi tiết ──────────────────────────────────────────────────────────────────────────────

function DetailPanel({
  current,
  draft,
  dirty,
  busy,
  favorite,
  onToggleFav,
  onChange,
  onReset,
  onSave,
  onTryRun,
  onNew
}: {
  readonly current: string | 'new' | null
  readonly draft: Draft
  readonly dirty: boolean
  readonly busy: boolean
  readonly favorite: boolean
  readonly onToggleFav: () => void
  readonly onChange: (patch: Partial<Draft>) => void
  readonly onReset: () => void
  readonly onSave: () => void
  readonly onTryRun: () => void
  readonly onNew: () => void
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const gutterRef = useRef<HTMLDivElement>(null)
  const auto = snippetCategory(draft.script)
  const vars = snippetVariables(draft.script)
  const lines = Math.max(1, draft.script.split('\n').length)
  const canSave = draft.label.trim() !== '' && draft.script.trim() !== '' && (dirty || current === 'new') && !busy

  const shell = (children: ReactNode): ReactNode => (
    <section className="ui-card border-edge bg-elevated flex min-h-0 min-w-0 flex-col rounded-xl border @4xl:col-span-2 @7xl:col-span-1">
      {children}
    </section>
  )

  if (current === null) {
    return shell(
      <div className="text-subtle flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <PanelGlyph id="terminal" size={28} />
        <p className="max-w-60">{t('snipPage.emptyDetail')}</p>
        <button type="button" onClick={onNew} className="bg-accent rounded-lg px-3 py-1.5 text-xs font-medium text-white">
          {t('snipPage.new')}
        </button>
      </div>
    )
  }

  return shell(
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        if (canSave) onSave()
      }}
      onKeyDown={(e) => {
        // Ctrl+S lưu khi đang gõ trong cột chi tiết
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          if (canSave) onSave()
        }
      }}
    >
      <header className="border-edge flex items-center gap-2.5 border-b px-4 py-3">
        <span className="border-accent/40 bg-accent-soft/40 text-accent grid size-8 shrink-0 place-items-center rounded-lg border">
          <PanelGlyph id="terminal" size={16} />
        </span>
        <h2 className="text-content min-w-0 flex-1 truncate text-sm font-semibold">
          {current === 'new' ? t('snipPage.newTitle') : t('snipPage.detail')}
          {dirty && <span className="text-warning ml-2 text-[11px] font-normal">● {t('snipPage.unsaved')}</span>}
        </h2>
        {current !== 'new' && (
          <button
            type="button"
            aria-pressed={favorite}
            title={t(favorite ? 'snipPage.unfav' : 'snipPage.fav')}
            onClick={onToggleFav}
            className={`grid size-7 place-items-center rounded-md ${favorite ? 'text-warning' : 'text-subtle hover:text-content'}`}
          >
            <PanelGlyph id="star" size={15} filled={favorite} />
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        <FieldBlock label={t('snipPage.name')} required>
          <input
            value={draft.label}
            maxLength={200}
            onChange={(e) => onChange({ label: e.target.value })}
            placeholder={t('snippet.namePh')}
            autoFocus={current === 'new'}
            className="border-edge bg-input text-content focus:border-accent w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
          />
        </FieldBlock>

        <FieldBlock
          label={t('snipPage.script')}
          required
          extra={
            <button
              type="button"
              title={t(expanded ? 'snipPage.collapse' : 'snipPage.expand')}
              onClick={() => setExpanded((x) => !x)}
              className="text-subtle hover:text-content"
            >
              <MonGlyph id={expanded ? 'shrink' : 'expand'} size={13} />
            </button>
          }
        >
          <div className={`border-edge bg-input focus-within:border-accent flex overflow-hidden rounded-lg border ${expanded ? 'h-72' : 'h-32'}`}>
            <div
              ref={gutterRef}
              aria-hidden
              className="text-subtle bg-app/40 border-edge shrink-0 overflow-hidden border-r py-2 pr-2 pl-2.5 text-right font-mono text-[12px] leading-5 select-none"
            >
              {Array.from({ length: lines }, (_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <textarea
              value={draft.script}
              spellCheck={false}
              onChange={(e) => onChange({ script: e.target.value })}
              onScroll={(e) => {
                if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop
              }}
              placeholder={'sudo systemctl restart {{service}}'}
              className="text-content placeholder:text-subtle min-w-0 flex-1 resize-none bg-transparent px-2.5 py-2 font-mono text-[12px] leading-5 whitespace-pre outline-none"
            />
          </div>
          <p className="text-subtle mt-1 text-[11px]">
            {vars.length > 0 ? t('snipPage.vars', { vars: vars.map((v) => `{{${v}}}`).join(', ') }) : t('snipPage.scriptHint')}
          </p>
        </FieldBlock>

        <FieldBlock label={t('snipPage.category')}>
          <select
            value={draft.category ?? ''}
            onChange={(e) => onChange({ category: isSnippetCategory(e.target.value) ? e.target.value : null })}
            className="border-edge bg-input text-content focus:border-accent w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
          >
            <option value="">{t('snipPage.autoCategory', { cat: t(CATEGORY[auto].key) })}</option>
            {SNIPPET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(CATEGORY[c].key)}
              </option>
            ))}
          </select>
        </FieldBlock>

        <FieldBlock label={t('snipPage.tags')}>
          <TagInput tags={draft.tags} onChange={(tags) => onChange({ tags })} />
        </FieldBlock>

        <FieldBlock label={t('snipPage.description')}>
          <textarea
            value={draft.description}
            maxLength={SNIPPET_DESCRIPTION_MAX}
            rows={3}
            onChange={(e) => onChange({ description: e.target.value })}
            placeholder={t('snipPage.descPh')}
            className="border-edge bg-input text-content placeholder:text-subtle focus:border-accent w-full resize-y rounded-lg border px-3 py-1.5 text-sm outline-none"
          />
        </FieldBlock>
      </div>

      <footer className="border-edge flex items-center gap-2 border-t px-4 py-3">
        <button
          type="button"
          onClick={onTryRun}
          disabled={!draft.script.trim()}
          className="border-accent/60 text-content hover:bg-accent-soft/40 flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40"
        >
          <MonGlyph id="play" size={12} />
          {t('snipPage.tryRun')}
        </button>
        <button
          type="button"
          onClick={onReset}
          disabled={!dirty}
          className="border-edge text-muted hover:bg-hover hover:text-content flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40"
        >
          <MonGlyph id="refresh" size={12} />
          {t('snipPage.reset')}
        </button>
        <button
          type="submit"
          disabled={!canSave}
          className="bg-accent hover:bg-accent/90 ml-auto flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-40"
        >
          <MonGlyph id="check" size={12} />
          {busy ? t('common.saving') : current === 'new' ? t('snipPage.create') : t('snipPage.save')}
        </button>
      </footer>
    </form>
  )
}

function FieldBlock({ label, required, extra, children }: { readonly label: string; readonly required?: boolean; readonly extra?: ReactNode; readonly children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-muted text-xs font-medium">
          {label}
          {required && <span className="text-danger ml-0.5">*</span>}
        </span>
        {extra}
      </div>
      {children}
    </div>
  )
}

/** Ô nhập thẻ: Enter / dấu phẩy thêm thẻ, Backspace khi ô trống bỏ thẻ cuối, rời ô thì thêm chữ đang gõ. */
function TagInput({ tags, onChange }: { readonly tags: readonly string[]; readonly onChange: (tags: string[]) => void }) {
  const t = useT()
  const [text, setText] = useState('')
  const commit = (): void => {
    const parts = text.split(',')
    if (!text.trim()) return setText('')
    onChange(normalizeSnippetTags([...tags, ...parts]))
    setText('')
  }
  return (
    <div className="border-edge bg-input focus-within:border-accent flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1.5">
      {tags.map((tag) => (
        <span key={tag} className="border-accent/40 bg-accent-soft/40 text-content flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]">
          {tag}
          <button type="button" aria-label={t('snipPage.removeTag', { tag })} onClick={() => onChange(tags.filter((x) => x !== tag))} className="text-subtle hover:text-content">
            <MonGlyph id="x" size={10} />
          </button>
        </span>
      ))}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Backspace' && !text && tags.length > 0) {
            onChange(tags.slice(0, -1))
          }
        }}
        placeholder={t('snipPage.addTag')}
        className="text-content placeholder:text-subtle min-w-24 flex-1 bg-transparent py-0.5 text-xs outline-none"
      />
    </div>
  )
}

// ── Mảnh nhỏ ─────────────────────────────────────────────────────────────────────────────────

interface ItemProps {
  readonly snippet: SnippetDto
  readonly active: boolean
  readonly checked: boolean
  readonly onCheck: () => void
  readonly onOpen: () => void
  readonly onRun: () => void
  readonly onCopy: () => void
  readonly onDelete: () => void
}

function CategoryPill({ snippet }: { readonly snippet: SnippetDto }) {
  const t = useT()
  const c = effectiveSnippetCategory(snippet)
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]"
      style={{ color: CATEGORY[c].tone, borderColor: `color-mix(in srgb, ${CATEGORY[c].tone} 40%, transparent)`, background: `color-mix(in srgb, ${CATEGORY[c].tone} 12%, transparent)` }}
    >
      <PanelGlyph id={CATEGORY[c].icon} size={11} />
      {t(CATEGORY[c].key)}
    </span>
  )
}

function IconTile({ snippet, size = 'size-9' }: { readonly snippet: SnippetDto; readonly size?: string }) {
  const icon = ICON[snippetIcon(snippet.script, snippet.category)]
  return (
    <span
      className={`grid ${size} shrink-0 place-items-center rounded-lg border`}
      style={{ color: icon.tone, borderColor: `color-mix(in srgb, ${icon.tone} 35%, transparent)`, background: `color-mix(in srgb, ${icon.tone} 12%, transparent)` }}
    >
      <PanelGlyph id={icon.icon} size={17} />
    </span>
  )
}

function RowActions({ snippet, onRun, onOpen, onCopy, onDelete }: Pick<ItemProps, 'snippet' | 'onRun' | 'onOpen' | 'onCopy' | 'onDelete'>) {
  const t = useT()
  const vars = snippetVariables(snippet.script)
  return (
    <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <IconButton title={vars.length ? t('snippet.runAsks', { vars: vars.join(', ') }) : t('snippet.runTip')} onClick={onRun}>
        <MonGlyph id="play" size={13} />
      </IconButton>
      <IconButton title={t('snippet.edit')} onClick={onOpen}>
        <MonGlyph id="pen" size={13} />
      </IconButton>
      <IconButton title={t('snippet.copyScript')} onClick={onCopy}>
        <MonGlyph id="copy" size={13} />
      </IconButton>
      <IconButton title={t('common.delete')} danger onClick={onDelete}>
        <MonGlyph id="trash" size={13} />
      </IconButton>
    </div>
  )
}

function SnippetRow(p: ItemProps) {
  const t = useT()
  const s = p.snippet
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={p.onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) p.onOpen()
      }}
      className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 transition-colors ${
        p.active ? 'border-accent bg-accent-soft/30' : 'hover:bg-hover border-transparent'
      }`}
    >
      <input
        type="checkbox"
        className="accent-accent size-3.5 shrink-0"
        checked={p.checked}
        onClick={(e) => e.stopPropagation()}
        onChange={p.onCheck}
        aria-label={t('snipPage.selectRow', { label: s.label })}
      />
      <IconTile snippet={s} />
      <div className="min-w-0 flex-1">
        <div className="text-content truncate text-sm font-medium">{s.label}</div>
        <div className="text-subtle truncate font-mono text-[11px]">{s.script.split('\n')[0]}</div>
      </div>
      <div className="hidden min-w-0 shrink items-center gap-1 @5xl:flex">
        {(s.tags ?? []).slice(0, 2).map((tag) => (
          <span key={tag} className="border-edge text-subtle truncate rounded-full border px-1.5 py-0.5 text-[10px]">
            #{tag}
          </span>
        ))}
      </div>
      <CategoryPill snippet={s} />
      <RowActions snippet={s} onRun={p.onRun} onOpen={p.onOpen} onCopy={p.onCopy} onDelete={p.onDelete} />
    </div>
  )
}

function SnippetCard(p: ItemProps) {
  const t = useT()
  const s = p.snippet
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={p.onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) p.onOpen()
      }}
      className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-3 transition-colors ${
        p.active ? 'border-accent bg-accent-soft/30' : 'border-edge hover:bg-hover'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <IconTile snippet={s} />
        <div className="min-w-0 flex-1">
          <div className="text-content truncate text-sm font-medium">{s.label}</div>
          <CategoryPill snippet={s} />
        </div>
        <input
          type="checkbox"
          className="accent-accent mt-1 size-3.5 shrink-0"
          checked={p.checked}
          onClick={(e) => e.stopPropagation()}
          onChange={p.onCheck}
          aria-label={t('snipPage.selectRow', { label: s.label })}
        />
      </div>
      <pre className="bg-app/50 border-edge text-muted line-clamp-2 rounded-md border px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap">{s.script}</pre>
      {s.description && <p className="text-subtle line-clamp-2 text-[11px]">{s.description}</p>}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap gap-1">
          {(s.tags ?? []).slice(0, 3).map((tag) => (
            <span key={tag} className="border-edge text-subtle rounded-full border px-1.5 py-0.5 text-[10px]">
              #{tag}
            </span>
          ))}
        </div>
        <RowActions snippet={s} onRun={p.onRun} onOpen={p.onOpen} onCopy={p.onCopy} onDelete={p.onDelete} />
      </div>
    </div>
  )
}

function NavRow({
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

function HeadButton({ icon, label, title, disabled, onClick }: { readonly icon: ReactNode; readonly label: string; readonly title: string; readonly disabled?: boolean; readonly onClick: () => void }) {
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

function BulkButton({ icon, label, disabled, danger, onClick }: { readonly icon: ReactNode; readonly label: string; readonly disabled?: boolean; readonly danger?: boolean; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`border-edge flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs disabled:opacity-40 ${
        danger ? 'text-danger hover:bg-danger/10' : 'text-muted hover:bg-hover hover:text-content'
      }`}
    >
      {icon}
      {label}
    </button>
  )
}

function MenuRow({ icon, tone, label, onClick }: { readonly icon?: ReactNode; readonly tone?: string; readonly label: string; readonly onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-muted hover:bg-hover hover:text-content flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs">
      <span className="w-4" style={tone ? { color: tone } : undefined}>
        {icon}
      </span>
      {label}
    </button>
  )
}

function IconButton({ title, danger, onClick, children }: { readonly title: string; readonly danger?: boolean; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`border-edge grid size-7 place-items-center rounded-md border ${
        danger ? 'text-danger hover:bg-danger/10' : 'text-muted hover:bg-hover hover:text-content'
      }`}
    >
      {children}
    </button>
  )
}

function PagerButton({ label, active, disabled, onClick, children }: { readonly label: string; readonly active?: boolean; readonly disabled?: boolean; readonly onClick: () => void; readonly children: ReactNode }) {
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
