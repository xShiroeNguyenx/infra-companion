import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DEFAULT_SORT,
  EMPTY_SELECTION,
  FILE_CATEGORIES,
  archiveFormatOf,
  browseEntries,
  categoryCounts,
  clickSelection,
  fileCategory,
  nextSort,
  pathLeaf,
  pruneSelection,
  type BrowserView,
  type FileCategory,
  type FileEntryDto,
  type SelectionState,
  type SortKey,
  type SortSpec
} from '@infra/shared'
import { formatSize, formatTime, joinPath, parentPath } from '../../lib/paths'
import { errorMessage, useToastsStore } from '../../stores/toasts'
import { useSftpBookmarks, useSftpBookmarksStore } from '../../stores/sftpBookmarks'
import { ConfirmModal } from '../../components/ui'
import { useT, type I18nKey } from '../../i18n'
import { CATEGORY_COLOR, EntryIcon, SftpGlyph, type SftpGlyphId } from './SftpGlyph'

/** Adapter trừu tượng hoá local FS vs SFTP để FilePane dùng chung. */
export interface PaneAdapter {
  initialPath(): Promise<string>
  list(path: string): Promise<FileEntryDto[]>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  delete(path: string, isDir: boolean): Promise<void>
  chmod?(path: string, mode: string): Promise<void>
  /** Mở file bằng editor local, auto-upload khi đổi (chỉ SFTP). */
  edit?(path: string): Promise<void>
  /** Nén một mục trong `dir` thành .tar.gz ngay trên server; trả tên file vừa tạo (chỉ SFTP). */
  compress?(dir: string, name: string): Promise<string>
  /** Giải một file nén trong `dir` vào thư mục mới; trả tên thư mục vừa tạo (chỉ SFTP). */
  extract?(dir: string, name: string): Promise<string>
}

type SelectionUpdate = SelectionState | ((prev: SelectionState) => SelectionState)

export interface PaneState {
  path: string
  /** Toàn bộ mục của thư mục, chưa lọc / chưa sắp — `FilePane` tự lọc theo cột trái. */
  entries: FileEntryDto[]
  selection: SelectionState
  setSelection: (next: SelectionUpdate) => void
  /** Các mục đang chọn (đã bỏ những tên không còn trong thư mục). */
  selectedEntries: FileEntryDto[]
  canBack: boolean
  canForward: boolean
  navigate: (to: string) => Promise<void>
  back: () => Promise<void>
  forward: () => Promise<void>
  refresh: () => Promise<void>
}

/** Lịch sử ←/→ giữ tối đa chừng này thư mục. */
const HISTORY_MAX = 50

export function usePane(adapter: PaneAdapter): PaneState {
  const [path, setPath] = useState('')
  const [entries, setEntries] = useState<FileEntryDto[]>([])
  const [selection, setSelection] = useState<SelectionState>(EMPTY_SELECTION)
  const [history, setHistory] = useState<{ list: string[]; index: number }>({ list: [], index: -1 })
  const pathRef = useRef('')

  /**
   * `push` = đi tới thư mục mới (cắt nhánh "tới" của lịch sử như trình duyệt web); `jump` = lùi /
   * tới trong lịch sử; `refresh` = nạp lại chỗ cũ, GIỮ vùng chọn (trừ mục đã biến mất).
   */
  const load = useCallback(
    async (to: string, mode: 'push' | 'jump' | 'refresh', jumpIndex = -1): Promise<void> => {
      try {
        const list = await adapter.list(to)
        const same = to === pathRef.current
        pathRef.current = to
        setPath(to)
        setEntries(list)
        if (same) setSelection((s) => pruneSelection(s, list.map((e) => e.name)))
        else setSelection(EMPTY_SELECTION)
        if (mode === 'push' && !same) {
          setHistory((h) => {
            const next = [...h.list.slice(0, h.index + 1), to].slice(-HISTORY_MAX)
            return { list: next, index: next.length - 1 }
          })
        } else if (mode === 'jump') {
          setHistory((h) => ({ ...h, index: jumpIndex }))
        }
      } catch (error) {
        useToastsStore.getState().push(errorMessage(error))
      }
    },
    [adapter]
  )

  const navigate = useCallback((to: string) => load(to, 'push'), [load])
  const refresh = useCallback(() => load(pathRef.current, 'refresh'), [load])
  const back = useCallback(
    () => (history.index > 0 ? load(history.list[history.index - 1], 'jump', history.index - 1) : Promise.resolve()),
    [history, load]
  )
  const forward = useCallback(
    () =>
      history.index < history.list.length - 1
        ? load(history.list[history.index + 1], 'jump', history.index + 1)
        : Promise.resolve(),
    [history, load]
  )

  useEffect(() => {
    void adapter.initialPath().then(navigate)
    // chỉ chạy 1 lần khi mount (adapter là hằng / memo theo phiên)
  }, [adapter, navigate])

  const selectedEntries = useMemo(() => {
    const set = new Set(selection.selected)
    return entries.filter((e) => set.has(e.name))
  }, [entries, selection.selected])

  return {
    path,
    entries,
    selection,
    setSelection,
    selectedEntries,
    canBack: history.index > 0,
    canForward: history.index < history.list.length - 1,
    navigate,
    back,
    forward,
    refresh
  }
}

/** Nút chuyển file sang pane bên kia, đặt trên thanh công cụ của pane nguồn. */
export interface PaneTransfer {
  kind: 'upload' | 'download'
  disabled: boolean
  title: string
  onRun: () => void
}

type PromptMode = { kind: 'mkdir' } | { kind: 'rename'; entry: FileEntryDto } | { kind: 'chmod'; entry: FileEntryDto }

const VIEWS: Array<{ id: BrowserView; icon: SftpGlyphId; key: I18nKey }> = [
  { id: 'all', icon: 'all', key: 'sftp.viewAll' },
  { id: 'dirs', icon: 'folder', key: 'sftp.viewDirs' },
  { id: 'files', icon: 'file', key: 'sftp.viewFiles' },
  { id: 'recent', icon: 'recent', key: 'sftp.viewRecent' },
  { id: 'bookmarks', icon: 'star', key: 'sftp.viewBookmarks' }
]

/** Bề rộng pane (px) từ đó cột trái tự hiện / các cột phụ của bảng hiện. */
const WIDE_SIDEBAR = 680
const SHOW_MTIME = 430
const SHOW_TYPE = 600
/** Hẹp hơn mức này thì ô đường dẫn xuống hàng riêng (cùng hàng với 7 nút nó chỉ còn ~90px). */
const PATH_OWN_ROW = 540

export function FilePane({
  title,
  icon,
  adapter,
  pane,
  bookmarkPlace,
  transfer,
  className = 'flex-1'
}: {
  title: string
  icon: 'local' | 'remote'
  adapter: PaneAdapter
  pane: PaneState
  /** `local` hoặc `host:<id>` — mỗi nơi một danh sách thư mục đánh dấu. */
  bookmarkPlace: string
  transfer?: PaneTransfer
  /** Tỉ lệ chiếm chỗ trong hàng (mặc định chia đều). */
  className?: string
}) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1000)
  const [sidebar, setSidebar] = useState<'auto' | 'open' | 'closed'>('auto')
  const [view, setView] = useState<BrowserView>('all')
  const [categories, setCategories] = useState<FileCategory[]>([])
  const [sort, setSort] = useState<SortSpec>(DEFAULT_SORT)
  const sortBeforeRecent = useRef<SortSpec | null>(null)
  const [pathInput, setPathInput] = useState(pane.path)
  const [prompt, setPrompt] = useState<PromptMode | null>(null)
  const [promptValue, setPromptValue] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<FileEntryDto[] | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  /** Câu "Đang nén…/Đang giải nén…" khi một lệnh đang chạy trên server; null = rảnh. */
  const [archiveBusy, setArchiveBusy] = useState<string | null>(null)

  const bookmarks = useSftpBookmarks(bookmarkPlace)
  const toggleBookmark = useSftpBookmarksStore((s) => s.toggle)
  const bookmarked = !!pane.path && bookmarks.includes(pane.path)

  useEffect(() => setPathInput(pane.path), [pane.path])

  // Đo bề rộng THẬT của pane (hai pane cạnh nhau, panel Workbench…) thay vì đoán theo cửa sổ
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const sidebarShown = sidebar === 'open' || (sidebar === 'auto' && width >= WIDE_SIDEBAR)
  const showMtime = width >= SHOW_MTIME
  const showType = width >= SHOW_TYPE
  const pathOwnRow = width < PATH_OWN_ROW

  const visible = useMemo(
    () => browseEntries(pane.entries, { view, categories, sort, now: Date.now() }),
    [pane.entries, view, categories, sort]
  )
  const order = useMemo(() => visible.map((e) => e.name), [visible])
  const counts = useMemo(() => categoryCounts(pane.entries), [pane.entries])
  const selectedSet = useMemo(() => new Set(pane.selection.selected), [pane.selection.selected])
  const selected = pane.selectedEntries
  const single = selected.length === 1 ? selected[0] : null

  // Lọc lại → bỏ khỏi vùng chọn những dòng không còn hiện (đừng để nút Xoá đụng thứ đã khuất)
  const orderKey = order.join('\n')
  const { setSelection } = pane
  useEffect(() => {
    setSelection((s) => pruneSelection(s, orderKey ? orderKey.split('\n') : []))
  }, [orderKey, setSelection])

  const chooseView = (next: BrowserView): void => {
    if (next === view) return
    if (next === 'recent') {
      sortBeforeRecent.current = sort
      setSort({ key: 'mtime', dir: 'desc' })
    } else if (view === 'recent' && sortBeforeRecent.current) {
      setSort(sortBeforeRecent.current)
      sortBeforeRecent.current = null
    }
    setView(next)
  }

  const toggleCategory = (cat: FileCategory): void =>
    setCategories((list) => (list.includes(cat) ? list.filter((c) => c !== cat) : [...list, cat]))

  const runArchive = (kind: 'compress' | 'extract', entry: FileEntryDto): void => {
    const action = kind === 'compress' ? adapter.compress : adapter.extract
    if (!action || archiveBusy) return
    setArchiveBusy(t(kind === 'compress' ? 'sftp.compressing' : 'sftp.extracting', { name: entry.name }))
    void action(pane.path, entry.name)
      .then((created) => {
        push(t('sftp.archiveCreated', { name: created }))
        return pane.refresh()
      })
      .catch((error) => {
        push(errorMessage(error))
        // giải nén hỏng giữa chừng vẫn để lại thư mục dở — refresh để user thấy và tự dọn
        return pane.refresh()
      })
      .finally(() => setArchiveBusy(null))
  }

  /** Xoá lần lượt; mục lỗi báo riêng, mục khác vẫn xoá tiếp. */
  const doDelete = async (list: FileEntryDto[]): Promise<void> => {
    for (const entry of list) {
      try {
        await adapter.delete(joinPath(pane.path, entry.name), entry.kind === 'dir')
      } catch (error) {
        push(`${entry.name}: ${errorMessage(error)}`)
      }
    }
    await pane.refresh()
  }

  const submitPrompt = async (): Promise<void> => {
    if (!prompt || !promptValue.trim()) return setPrompt(null)
    const value = promptValue.trim()
    try {
      if (prompt.kind === 'mkdir') {
        await adapter.mkdir(joinPath(pane.path, value))
      } else if (prompt.kind === 'rename') {
        await adapter.rename(joinPath(pane.path, prompt.entry.name), joinPath(pane.path, value))
      } else if (prompt.kind === 'chmod' && adapter.chmod) {
        await adapter.chmod(joinPath(pane.path, prompt.entry.name), value)
      }
      setPrompt(null)
      setPromptValue('')
      await pane.refresh()
    } catch (error) {
      push(errorMessage(error))
    }
  }

  const openPrompt = (mode: PromptMode, value: string): void => {
    setPrompt(mode)
    setPromptValue(value)
  }

  const copyPaths = (): void => {
    const text = (selected.length ? selected.map((e) => joinPath(pane.path, e.name)) : [pane.path]).join('\n')
    void navigator.clipboard.writeText(text).then(
      () => push(t('sftp.pathCopied')),
      (error) => push(errorMessage(error))
    )
  }

  const onRowClick = (e: React.MouseEvent, name: string, toggle = false): void => {
    pane.setSelection((s) => clickSelection(s, order, name, { toggle: toggle || e.ctrlKey || e.metaKey, range: e.shiftKey }))
  }

  const open = (entry: FileEntryDto): void => {
    if (entry.kind === 'dir') void pane.navigate(joinPath(pane.path, entry.name))
  }

  const onListKey = (e: React.KeyboardEvent): void => {
    if (e.target !== e.currentTarget) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      pane.setSelection({ selected: order, anchor: order[0] ?? null })
    } else if (e.key === 'Escape') {
      pane.setSelection(EMPTY_SELECTION)
    } else if (e.key === 'Enter' && single) {
      open(single)
    } else if (e.key === 'Delete' && selected.length > 0) {
      setConfirmDelete(selected)
    } else if (e.key === 'Backspace') {
      e.preventDefault()
      void pane.navigate(parentPath(pane.path))
    }
  }

  const allChecked = order.length > 0 && order.every((n) => selectedSet.has(n))
  const someChecked = !allChecked && order.some((n) => selectedSet.has(n))

  const typeLabel = (entry: FileEntryDto): string =>
    entry.kind === 'dir' ? t('sftp.typeFolder') : entry.kind === 'symlink' ? t('sftp.typeLink') : t(`sftp.cat.${fileCategory(entry.name)}`)

  const sortHeader = (key: SortKey, label: string, className = ''): ReactNode => (
    <th className={`px-2 py-1.5 font-medium whitespace-nowrap ${className}`} aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => setSort((s) => nextSort(s, key))}
        className={`hover:text-content inline-flex items-center gap-0.5 ${sort.key === key ? 'text-content' : ''}`}
      >
        {label}
        <SftpGlyph id={sort.key === key && sort.dir === 'desc' ? 'sortDown' : 'sortUp'} size={12} className={sort.key === key ? '' : 'opacity-0'} />
      </button>
    </th>
  )

  return (
    <div ref={rootRef} className={`ui-panel ui-sftp-pane border-edge bg-panel flex min-w-0 flex-col overflow-hidden rounded-xl border ${className}`}>
      {/* Thanh công cụ */}
      <div className="border-edge flex flex-wrap items-center gap-1.5 border-b px-2.5 py-2">
        <span className="text-content flex shrink-0 items-center gap-1.5 pr-1 text-[11px] font-semibold tracking-wider uppercase">
          <span className="text-accent">
            <SftpGlyph id={icon} size={16} />
          </span>
          {title}
        </span>
        <label className={`ui-field border-edge bg-input focus-within:border-accent flex min-w-0 items-center ${pathOwnRow ? 'order-last basis-full' : 'flex-1'} gap-1.5 rounded-md border px-2 py-1`}>
          <span className="text-subtle">
            <SftpGlyph id="folder" size={14} />
          </span>
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void pane.navigate(pathInput.trim())
              if (e.key === 'Escape') setPathInput(pane.path)
            }}
            spellCheck={false}
            className="text-content min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none"
          />
          <button
            type="button"
            title={bookmarked ? t('sftp.unbookmark') : t('sftp.bookmark')}
            aria-pressed={bookmarked}
            disabled={!pane.path}
            onClick={() => toggleBookmark(bookmarkPlace, pane.path)}
            className={bookmarked ? 'text-warning' : 'text-subtle hover:text-content'}
          >
            <SftpGlyph id="star" size={14} filled={bookmarked} />
          </button>
        </label>
        <div className={`ui-tbtn border-edge flex shrink-0 overflow-hidden rounded-md border ${pathOwnRow ? 'ml-auto' : ''}`}>
          <ToolButton bare icon="back" title={t('sftp.back')} disabled={!pane.canBack} onClick={() => void pane.back()} />
          <ToolButton bare icon="forward" title={t('sftp.forward')} disabled={!pane.canForward} onClick={() => void pane.forward()} />
          <ToolButton bare icon="up" title={t('sftp.up')} onClick={() => void pane.navigate(parentPath(pane.path))} />
        </div>
        <ToolButton icon="refresh" title={t('sftp.refresh')} onClick={() => void pane.refresh()} />
        <ToolButton icon="newFolder" title={t('sftp.mkdir')} onClick={() => openPrompt({ kind: 'mkdir' }, '')} />
        {transfer && (
          <ToolButton icon={transfer.kind} title={transfer.title} disabled={transfer.disabled} onClick={transfer.onRun}>
            {width >= WIDE_SIDEBAR ? t(transfer.kind === 'upload' ? 'sftp.uploadShort' : 'sftp.downloadShort') : null}
          </ToolButton>
        )}
        <ToolButton
          icon="filter"
          title={sidebarShown ? t('sftp.hideFilters') : t('sftp.showFilters')}
          pressed={sidebarShown}
          onClick={() => setSidebar(sidebarShown ? 'closed' : 'open')}
          badge={categories.length > 0 || view !== 'all'}
        />
      </div>

      {prompt && (
        <div className="border-edge bg-elevated/60 flex items-center gap-1.5 border-b px-2.5 py-1.5">
          <span className="text-muted text-[11px]">
            {prompt.kind === 'mkdir' ? t('sftp.mkdirLabel') : prompt.kind === 'rename' ? t('sftp.renameLabel') : t('sftp.chmodLabel')}
          </span>
          <input
            autoFocus
            value={promptValue}
            onChange={(e) => setPromptValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitPrompt()
              if (e.key === 'Escape') setPrompt(null)
            }}
            className="ui-field border-edge-strong bg-input text-content focus:border-accent min-w-0 flex-1 rounded border px-2 py-0.5 text-[11px] outline-none"
          />
          <ToolButton icon="check" title={t('sftp.ok')} onClick={() => void submitPrompt()}>
            {t('sftp.ok')}
          </ToolButton>
          <ToolButton icon="close" title={t('common.cancel')} onClick={() => setPrompt(null)} />
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {sidebarShown && (
          <aside className="border-edge flex w-40 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-2">
            {VIEWS.map((v) => {
              const on = view === v.id
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-current={on ? 'page' : undefined}
                  onClick={() => chooseView(v.id)}
                  className={`ui-navrail-item flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs ${
                    on ? 'bg-accent-soft/40 text-content' : 'text-muted hover:bg-hover hover:text-content'
                  }`}
                >
                  <SftpGlyph id={v.icon} size={15} className={on ? 'text-accent' : ''} />
                  <span className="truncate">{t(v.key)}</span>
                  {v.id === 'bookmarks' && bookmarks.length > 0 && <span className="text-subtle ml-auto text-[10px] tabular-nums">{bookmarks.length}</span>}
                </button>
              )
            })}
            <div className="border-edge mx-1 my-2 border-t" />
            <div className="text-subtle flex items-center px-2 pb-1 text-[10px] font-semibold tracking-wider uppercase">
              {t('sftp.filters')}
              {categories.length > 0 && (
                <button type="button" onClick={() => setCategories([])} className="text-accent ml-auto font-normal tracking-normal normal-case hover:underline">
                  {t('sftp.clearFilters')}
                </button>
              )}
            </div>
            {FILE_CATEGORIES.map((cat) => (
              <label key={cat} className="hover:bg-hover flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs">
                <input type="checkbox" checked={categories.includes(cat)} onChange={() => toggleCategory(cat)} className="accent-accent size-3.5 cursor-pointer" />
                <span style={{ color: CATEGORY_COLOR[cat] }}>
                  <SftpGlyph id={cat} size={15} />
                </span>
                <span className="text-muted min-w-0 flex-1 truncate">{t(`sftp.cat.${cat}`)}</span>
                {counts[cat] > 0 && <span className="text-subtle text-[10px] tabular-nums">{counts[cat]}</span>}
              </label>
            ))}
          </aside>
        )}

        {view === 'bookmarks' ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {bookmarks.length === 0 ? (
              <p className="text-subtle px-2 py-6 text-center text-xs leading-relaxed">{t('sftp.bookmarksEmpty')}</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {bookmarks.map((p) => (
                  <div
                    key={p}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      chooseView('all')
                      void pane.navigate(p)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        chooseView('all')
                        void pane.navigate(p)
                      }
                    }}
                    className="ui-tile group border-edge bg-panel hover:bg-hover flex cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-1.5"
                  >
                    <EntryIcon entry={{ name: p, kind: 'dir', size: 0, mtimeMs: 0 }} size={18} />
                    <span className="min-w-0 flex-1">
                      <span className="text-content block truncate text-xs font-medium">{pathLeaf(p)}</span>
                      <span className="text-subtle block truncate font-mono text-[10px]">{p}</span>
                    </span>
                    <button
                      type="button"
                      title={t('sftp.unbookmark')}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleBookmark(bookmarkPlace, p)
                      }}
                      className="text-subtle hover:text-danger opacity-0 group-hover:opacity-100 focus:opacity-100"
                    >
                      <SftpGlyph id="close" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div ref={listRef} tabIndex={0} onKeyDown={onListKey} className="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="bg-panel text-subtle sticky top-0 z-10">
                <tr>
                  <th className="w-8 px-2 py-1.5">
                    <input
                      type="checkbox"
                      aria-label={t('sftp.selectAll')}
                      checked={allChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = someChecked
                      }}
                      onChange={() => pane.setSelection(allChecked ? EMPTY_SELECTION : { selected: order, anchor: order[0] ?? null })}
                      className="accent-accent size-3.5 cursor-pointer align-middle"
                    />
                  </th>
                  {sortHeader('name', t('sftp.colName'))}
                  {sortHeader('size', t('sftp.colSize'), 'w-24 text-right')}
                  {showMtime && sortHeader('mtime', t('sftp.colMtime'), 'w-32')}
                  {showType && sortHeader('type', t('sftp.colType'), 'w-24')}
                </tr>
              </thead>
              <tbody>
                {visible.map((entry) => {
                  const on = selectedSet.has(entry.name)
                  return (
                    <tr
                      key={entry.name}
                      aria-selected={on}
                      className={`cursor-pointer select-none ${on ? 'bg-accent-soft/40' : 'hover:bg-hover/50'}`}
                      onClick={(e) => onRowClick(e, entry.name)}
                      onDoubleClick={() => open(entry)}
                    >
                      <td className="px-2 py-1">
                        <input
                          type="checkbox"
                          aria-label={entry.name}
                          checked={on}
                          onClick={(e) => {
                            e.stopPropagation()
                            onRowClick(e, entry.name, true)
                          }}
                          onChange={() => undefined}
                          className="accent-accent size-3.5 cursor-pointer align-middle"
                        />
                      </td>
                      <td className="px-2 py-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <EntryIcon entry={entry} />
                          <span className="text-content truncate" title={entry.name}>
                            {entry.name}
                          </span>
                        </span>
                      </td>
                      <td className="text-subtle px-2 py-1 text-right tabular-nums">{entry.kind === 'dir' ? '—' : formatSize(entry.size)}</td>
                      {showMtime && <td className="text-subtle truncate px-2 py-1 tabular-nums">{formatTime(entry.mtimeMs)}</td>}
                      {showType && <td className="text-subtle truncate px-2 py-1">{typeLabel(entry)}</td>}
                    </tr>
                  )
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-subtle px-2 py-8 text-center">
                      {pane.entries.length === 0 ? (
                        t('sftp.empty')
                      ) : (
                        <>
                          {t('sftp.noMatch')}{' '}
                          <button
                            type="button"
                            className="text-accent hover:underline"
                            onClick={() => {
                              setCategories([])
                              chooseView('all')
                            }}
                          >
                            {t('sftp.clearFilters')}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Chân pane: đếm + thao tác với vùng chọn */}
      <div className="border-edge flex items-center gap-3 border-t px-3 py-1.5 text-[11px]">
        <span className="text-muted flex shrink-0 items-center gap-1.5">
          <EntryIcon entry={{ name: '', kind: 'dir', size: 0, mtimeMs: 0 }} size={14} />
          {visible.length === pane.entries.length || view === 'bookmarks'
            ? t('sftp.count', { n: pane.entries.length })
            : t('sftp.countFiltered', { n: visible.length, total: pane.entries.length })}
        </span>
        <span className="text-subtle shrink-0">{t('sftp.selectedCount', { n: selected.length })}</span>
        {archiveBusy && <span className="text-warning min-w-0 truncate">{archiveBusy}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ToolButton icon="rename" title={t('sftp.rename')} disabled={!single} onClick={() => single && openPrompt({ kind: 'rename', entry: single }, single.name)}>
            {width >= SHOW_MTIME ? t('sftp.rename') : null}
          </ToolButton>
          <ToolButton icon="delete" title={t('common.delete')} disabled={selected.length === 0} onClick={() => setConfirmDelete(selected)} danger>
            {width >= SHOW_MTIME ? t('common.delete') : null}
          </ToolButton>
          <div className="relative">
            <ToolButton icon="more" title={t('sftp.moreActions')} pressed={menuOpen} onClick={() => setMenuOpen((o) => !o)} />
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
                <div
                  className="ui-menu border-edge-strong bg-elevated absolute right-0 bottom-full z-30 mb-1 w-56 rounded-md border p-1 shadow-xl"
                  onClick={() => setMenuOpen(false)}
                >
                  <MenuItem icon="all" onClick={() => pane.setSelection({ selected: order, anchor: order[0] ?? null })} hint="Ctrl+A">
                    {t('sftp.selectAll')}
                  </MenuItem>
                  <MenuItem icon="close" disabled={selected.length === 0} onClick={() => pane.setSelection(EMPTY_SELECTION)} hint="Esc">
                    {t('sftp.clearSelection')}
                  </MenuItem>
                  <MenuItem icon="copy" onClick={copyPaths}>
                    {selected.length ? t('sftp.copyPaths', { n: selected.length }) : t('sftp.copyFolderPath')}
                  </MenuItem>
                  {(adapter.chmod || adapter.edit || adapter.compress || adapter.extract) && <div className="border-edge mx-1 my-1 border-t" />}
                  {adapter.edit && (
                    <MenuItem icon="edit" title={t('sftp.editTip')} disabled={!single || single.kind !== 'file'} onClick={() => single && void adapter.edit!(joinPath(pane.path, single.name)).catch((error) => push(errorMessage(error)))}>
                      {t('sftp.edit')}
                    </MenuItem>
                  )}
                  {adapter.chmod && (
                    <MenuItem icon="lock" title={t('sftp.chmodTip')} disabled={!single} onClick={() => single && openPrompt({ kind: 'chmod', entry: single }, single.mode ?? '644')}>
                      {t('sftp.chmodTip')}
                    </MenuItem>
                  )}
                  {adapter.compress && (
                    <MenuItem icon="archive" title={t('sftp.compressTip')} disabled={!single || archiveBusy !== null} onClick={() => single && runArchive('compress', single)}>
                      {t('sftp.compress')}
                    </MenuItem>
                  )}
                  {adapter.extract && (
                    <MenuItem
                      icon="unarchive"
                      title={t('sftp.extractTip')}
                      disabled={!single || single.kind === 'dir' || archiveFormatOf(single.name) === null || archiveBusy !== null}
                      onClick={() => single && runArchive('extract', single)}
                    >
                      {t('sftp.extract')}
                    </MenuItem>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {confirmDelete && confirmDelete.length > 0 && (
        <ConfirmModal
          title={
            confirmDelete.length > 1
              ? t('sftp.deleteMany', { n: confirmDelete.length })
              : confirmDelete[0].kind === 'dir'
                ? t('sftp.deleteDir')
                : t('sftp.deleteFile')
          }
          message={
            confirmDelete.length > 1
              ? t('sftp.deleteMsgMany', { n: confirmDelete.length })
              : confirmDelete[0].kind === 'dir'
                ? t('sftp.deleteMsgDir', { name: confirmDelete[0].name })
                : t('sftp.deleteMsgFile', { name: confirmDelete[0].name })
          }
          onConfirm={() => {
            // PHẢI confirm: phía Local là rm đệ quy không qua Recycle Bin — một misclick = mất cả thư mục
            const list = confirmDelete
            setConfirmDelete(null)
            void doDelete(list)
          }}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  )
}

function ToolButton({
  icon,
  title,
  onClick,
  disabled,
  pressed,
  badge,
  danger,
  bare,
  children
}: {
  icon: SftpGlyphId
  title: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  badge?: boolean
  danger?: boolean
  /** Nằm trong một nhóm đã có viền chung (← → ↑). */
  bare?: boolean
  children?: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`relative flex h-7 shrink-0 items-center justify-center gap-1.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-40 ${
        children ? 'px-2' : 'w-7'
      } ${bare ? 'hover:bg-hover' : 'ui-tbtn border-edge rounded-md border hover:bg-hover'} ${
        pressed ? 'bg-accent-soft/40 text-content' : danger ? 'text-muted hover:text-danger' : 'text-muted hover:text-content'
      }`}
    >
      <SftpGlyph id={icon} size={15} />
      {children}
      {badge && <span className="bg-accent absolute top-1 right-1 size-1.5 rounded-full" />}
    </button>
  )
}

function MenuItem({
  icon,
  onClick,
  disabled,
  title,
  hint,
  children
}: {
  icon: SftpGlyphId
  onClick: () => void
  disabled?: boolean
  title?: string
  hint?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="text-muted hover:bg-hover hover:text-content flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs disabled:cursor-not-allowed disabled:opacity-40"
    >
      <SftpGlyph id={icon} size={14} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="text-subtle text-[10px]">{hint}</span>}
    </button>
  )
}
