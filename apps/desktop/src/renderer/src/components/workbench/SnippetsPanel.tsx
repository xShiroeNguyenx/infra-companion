import { useCallback, useMemo, useState, type ReactNode } from 'react'
import {
  SNIPPET_CATEGORIES,
  filterSnippets,
  groupSnippets,
  effectiveSnippetCategory,
  snippetCategoryCounts,
  snippetIcon,
  snippetVariables,
  type SnippetCategory,
  type SnippetDto,
  type SnippetFileResult,
  type SnippetFilter,
  type SnippetIcon
} from '@infra/shared'
import { useDataStore } from '../../stores/data'
import { pinnedFirst, useSnippetFavoritesStore } from '../../stores/favorites'
import { useToastsStore } from '../../stores/toasts'
import { useUiStore } from '../../stores/ui'
import { useTabsStore } from '../../stores/tabs'
import { useT } from '../../i18n'
import type { I18nKey } from '../../i18n/dict'
import { Button, ConfirmModal } from '../ui'
import { FilterPill } from '../surface'
import { RunSnippetModal } from '../RunSnippetModal'
import { PanelGlyph, type PanelGlyphId } from './PanelGlyph'
import { ChipRow, MenuItem, MenuSep, PanelMenu, SquareButton } from './PanelMenu'

export const CATEGORY: Record<SnippetCategory, { key: I18nKey; icon: PanelGlyphId; tone: string }> = {
  system: { key: 'snippet.cat.system', icon: 'system', tone: 'var(--tone-blue)' },
  service: { key: 'snippet.cat.service', icon: 'service', tone: 'var(--tone-violet)' },
  network: { key: 'snippet.cat.network', icon: 'network', tone: 'var(--tone-cyan)' },
  logs: { key: 'snippet.cat.logs', icon: 'file', tone: 'var(--tone-amber)' },
  container: { key: 'snippet.cat.container', icon: 'container', tone: 'var(--tone-blue)' },
  package: { key: 'snippet.cat.package', icon: 'package', tone: 'var(--tone-pink)' },
  other: { key: 'snippet.cat.other', icon: 'terminal', tone: 'var(--c-accent)' }
}
export const ICON: Record<SnippetIcon, { icon: PanelGlyphId; tone: string }> = {
  ...Object.fromEntries(SNIPPET_CATEGORIES.map((c) => [c, { icon: CATEGORY[c].icon, tone: CATEGORY[c].tone }])),
  db: { icon: 'db', tone: 'var(--tone-violet)' },
  web: { icon: 'web', tone: 'var(--tone-cyan)' }
} as Record<SnippetIcon, { icon: PanelGlyphId; tone: string }>

const COLLAPSED_KEY = 'infra.snippets.collapsedGroups'
const GROUPED_KEY = 'infra.snippets.grouped'

function readCollapsed(): SnippetCategory[] {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((c): c is SnippetCategory => SNIPPET_CATEGORIES.includes(c as SnippetCategory)) : []
  } catch {
    return []
  }
}

type MenuState = { kind: 'view' | 'row'; anchor: HTMLElement; id?: string }

/**
 * Panel **Snippets** của theme Workbench: tiêu đề + dòng mô tả, ô tìm + tuỳ chọn hiển thị, chip
 * theo nhóm, các nhóm gập được (nhớ trên máy này), mỗi snippet một thẻ có ★ / ▶ / chép / ⋯, và
 * hàng nút đáy Snippet mới · Nhập · Xuất.
 *
 * Nhóm (Hệ thống / Dịch vụ / Mạng…) là danh mục user chọn tay, chưa chọn thì suy ra từ lệnh (`effectiveSnippetCategory`).
 * ▶ mở hộp Chạy snippet (chọn pane đích + điền biến) — không ghi thẳng vào terminal,
 * vì chạy nhầm pane là tai nạn thật.
 */
export function SnippetsPanel() {
  const t = useT()
  const snippets = useDataStore((s) => s.snippets)
  const deleteSnippet = useDataStore((s) => s.deleteSnippet)
  const favIds = useSnippetFavoritesStore((s) => s.ids)
  const toggleFav = useSnippetFavoritesStore((s) => s.toggle)
  const push = useToastsStore((s) => s.push)

  const [filter, setFilter] = useState<SnippetFilter>('all')
  const [query, setQuery] = useState('')
  const [withVariables, setWithVariables] = useState(false)
  const [grouped, setGrouped] = useState(() => localStorage.getItem(GROUPED_KEY) !== '0')
  const [collapsed, setCollapsed] = useState<SnippetCategory[]>(readCollapsed)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [running, setRunning] = useState<SnippetDto | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<SnippetDto | null>(null)
  const [fileBusy, setFileBusy] = useState(false)

  const ordered = useMemo(() => pinnedFirst(snippets, favIds), [snippets, favIds])
  const counts = useMemo(() => snippetCategoryCounts(snippets), [snippets])
  const favCount = useMemo(() => snippets.filter((s) => favIds.includes(s.id)).length, [snippets, favIds])
  const visible = useMemo(() => filterSnippets(ordered, { filter, query, favIds, withVariables }), [ordered, filter, query, favIds, withVariables])
  const groups = useMemo(() => (grouped ? groupSnippets(visible) : null), [grouped, visible])
  const narrowed = filter !== 'all' || query.trim() !== '' || withVariables
  // Đang tìm thì mở hết nhóm: kết quả nằm trong nhóm đang gập là kết quả bị giấu
  const searching = query.trim() !== ''

  const closeMenu = useCallback(() => setMenu(null), [])
  const toggleMenu = (kind: MenuState['kind'], e: React.MouseEvent<HTMLElement>, id?: string): void => {
    const anchor = e.currentTarget
    setMenu((m) => (m && m.anchor === anchor ? null : { kind, anchor, id }))
  }
  const saveCollapsed = (next: SnippetCategory[]): void => {
    setCollapsed(next)
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next))
  }
  const toggleGroup = (c: SnippetCategory): void => saveCollapsed(collapsed.includes(c) ? collapsed.filter((x) => x !== c) : [...collapsed, c])
  const openForm = (intent: { kind: 'new' } | { kind: 'edit'; id: string }): void => {
    const ui = useUiStore.getState()
    ui.setFormIntent({ target: 'snippets', ...intent })
    useTabsStore.getState().openToolTab('snippets')
  }
  const copyScript = (snippet: SnippetDto): void => {
    void navigator.clipboard.writeText(snippet.script).then(
      () => push(t('snippet.copied'), 'info'),
      (error: unknown) => push(error instanceof Error ? error.message : String(error))
    )
  }
  const clearAll = (): void => {
    setFilter('all')
    setQuery('')
    setWithVariables(false)
  }

  /** Câu báo cho kết quả nhập/xuất — main chỉ trả mã lý do, câu chữ (i18n) viết ở đây. */
  const fileMessage = (res: SnippetFileResult, mode: 'import' | 'export'): [string, 'info' | 'error'] | null => {
    if (res.ok) {
      if (mode === 'export') return [t('snippet.exported', { n: res.count, path: res.path ?? '' }), 'info']
      const skipped = (res.duplicates ?? 0) + (res.invalid ?? 0)
      return [
        skipped > 0 ? t('snippet.importedSkipped', { n: res.count, d: res.duplicates ?? 0, i: res.invalid ?? 0 }) : t('snippet.imported', { n: res.count }),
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

  const menuSnippet = menu?.kind === 'row' ? snippets.find((s) => s.id === menu.id) : undefined
  const present = SNIPPET_CATEGORIES.filter((c) => counts[c] > 0)

  const renderRow = (snippet: SnippetDto): ReactNode => (
    <SnippetRow
      key={snippet.id}
      snippet={snippet}
      fav={favIds.includes(snippet.id)}
      menuOpen={menu?.kind === 'row' && menu.id === snippet.id}
      onToggleFav={() => toggleFav(snippet.id)}
      onRun={() => setRunning(snippet)}
      onCopy={() => copyScript(snippet)}
      onMenu={(e) => toggleMenu('row', e, snippet.id)}
    />
  )

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {/* Tiêu đề */}
      <div className="flex shrink-0 items-start gap-2.5 px-3 pt-3 pb-2.5">
        <span className="ui-sftp-logo border-accent/40 bg-accent/10 text-accent grid size-10 shrink-0 place-items-center rounded-xl border">
          <PanelGlyph id="terminal" size={20} />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="ui-mon-title text-content truncate text-[15px] leading-5 font-semibold">Snippets</h2>
          <p className="text-subtle truncate text-[11px]">{t('snippet.subtitle')}</p>
        </div>
        <button
          type="button"
          className="text-subtle hover:bg-hover hover:text-content grid size-7 shrink-0 place-items-center rounded-md"
          title={`${t('workbench.closePanel')} (Ctrl+Shift+H)`}
          aria-label={t('workbench.closePanel')}
          onClick={() => useUiStore.getState().toggleSidebar()}
        >
          <PanelGlyph id="close" size={15} />
        </button>
      </div>

      {snippets.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 pb-10 text-center">
          <span className="ui-sftp-logo border-accent/40 bg-accent/10 text-accent mb-1 grid size-12 place-items-center rounded-xl border">
            <PanelGlyph id="terminal" size={24} />
          </span>
          <p className="text-subtle text-[11px] leading-relaxed">{t('snippet.empty')}</p>
          <div className="mt-1 flex flex-wrap justify-center gap-1.5">
            <Button variant="primary" className="!text-xs" onClick={() => openForm({ kind: 'new' })}>
              {t('snippet.new')}
            </Button>
            <Button className="!text-xs" disabled={fileBusy} title={t('snippet.importTip')} onClick={() => void runFile('import')}>
              {t('snippet.import')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Ô tìm + tuỳ chọn hiển thị */}
          <div className="flex shrink-0 gap-1.5 px-3">
            <label className="ui-field border-edge bg-input focus-within:border-accent flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1.5">
              <PanelGlyph id="search" size={14} className="text-subtle" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuery('')
                }}
                placeholder={t('snippet.searchPh')}
                spellCheck={false}
                className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
              />
              {query && (
                <button type="button" className="text-subtle hover:text-content" title={t('tunnel.clearSearch')} aria-label={t('tunnel.clearSearch')} onClick={() => setQuery('')}>
                  <PanelGlyph id="close" size={12} />
                </button>
              )}
            </label>
            <SquareButton
              icon="filter"
              size="lg"
              title={t('snippet.viewOptions')}
              pressed={menu?.kind === 'view' || withVariables}
              badge={withVariables}
              onClick={(e) => toggleMenu('view', e)}
            />
          </div>

          {/* Chip: Tất cả · từng nhóm đang có · Yêu thích */}
          <ChipRow>
            <FilterPill active={filter === 'all'} icon={<PanelGlyph id="all" size={12} />} count={snippets.length} onClick={() => setFilter('all')}>
              {t('snippet.chipAll')}
            </FilterPill>
            {present.map((c) => (
              <FilterPill key={c} active={filter === c} icon={<PanelGlyph id={CATEGORY[c].icon} size={12} />} count={counts[c]} onClick={() => setFilter(filter === c ? 'all' : c)}>
                {t(CATEGORY[c].key)}
              </FilterPill>
            ))}
            <FilterPill
              active={filter === 'favorites'}
              icon={<PanelGlyph id="star" size={12} filled className="text-warning" />}
              count={favCount}
              onClick={() => setFilter(filter === 'favorites' ? 'all' : 'favorites')}
            >
              {t('snippet.chipFavorites')}
            </FilterPill>
          </ChipRow>

          {/* Danh sách */}
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 pb-2">
            {visible.length === 0 ? (
              <div className="text-subtle px-2 py-6 text-center text-[11px]">
                <p>{t('snippet.noMatch')}</p>
                {narrowed && (
                  <button type="button" className="text-accent mt-1 hover:underline" onClick={clearAll}>
                    {t('tunnel.clearFilters')}
                  </button>
                )}
              </div>
            ) : groups ? (
              groups.map((group) => {
                const meta = CATEGORY[group.category]
                const folded = !searching && collapsed.includes(group.category)
                return (
                  <section key={group.category} className="ui-snip-group border-edge bg-panel rounded-xl border">
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left"
                      aria-expanded={!folded}
                      title={t('snippet.toggleGroup')}
                      onClick={() => toggleGroup(group.category)}
                    >
                      <span style={{ color: meta.tone }}>
                        <PanelGlyph id={meta.icon} size={16} />
                      </span>
                      <span className="text-content min-w-0 truncate text-[13px] font-semibold">{t(meta.key)}</span>
                      <span className="text-subtle text-xs tabular-nums">({group.items.length})</span>
                      <span className="flex-1" />
                      <PanelGlyph id="chevron" size={14} className={`text-subtle transition-transform ${folded ? 'rotate-180' : ''}`} />
                    </button>
                    {!folded && <div className="space-y-1.5 px-1.5 pb-1.5 @[18rem]:px-2 @[18rem]:pb-2">{group.items.map(renderRow)}</div>}
                  </section>
                )
              })
            ) : (
              <div className="space-y-1.5">{visible.map(renderRow)}</div>
            )}
          </div>

          {/* Hàng nút đáy */}
          <div className="border-edge flex shrink-0 gap-1.5 border-t px-3 py-2.5">
            <Button variant="primary" className="ui-snip-new min-w-0 flex-1 !text-xs" onClick={() => openForm({ kind: 'new' })}>
              <span className="truncate">{t('snippet.new')}</span>
            </Button>
            <FooterButton icon="import" label={t('snippet.import')} title={t('snippet.importTip')} disabled={fileBusy} onClick={() => void runFile('import')} />
            <FooterButton icon="export" label={t('snippet.export')} title={t('snippet.exportTip')} disabled={fileBusy} onClick={() => void runFile('export')} />
          </div>
        </>
      )}

      {menu?.kind === 'view' && (
        <PanelMenu anchor={menu.anchor} onClose={closeMenu} width={236}>
          <MenuItem
            icon="all"
            label={t('snippet.groupByCategory')}
            checked={grouped}
            onClick={() => {
              localStorage.setItem(GROUPED_KEY, grouped ? '0' : '1')
              setGrouped(!grouped)
            }}
          />
          <MenuItem icon="filter" label={t('snippet.onlyWithVars')} checked={withVariables} onClick={() => setWithVariables(!withVariables)} />
          {grouped && (
            <>
              <MenuSep />
              <MenuItem
                icon="chevron"
                label={t('snippet.collapseAll')}
                onClick={() => {
                  closeMenu()
                  saveCollapsed([...SNIPPET_CATEGORIES])
                }}
              />
              <MenuItem
                icon="all"
                label={t('snippet.expandAll')}
                onClick={() => {
                  closeMenu()
                  saveCollapsed([])
                }}
              />
            </>
          )}
        </PanelMenu>
      )}

      {menu?.kind === 'row' && menuSnippet && (
        <PanelMenu anchor={menu.anchor} onClose={closeMenu} width={220}>
          <MenuItem
            icon="play"
            label={t('snippet.runEllipsis')}
            onClick={() => {
              closeMenu()
              setRunning(menuSnippet)
            }}
          />
          <MenuItem
            icon="copy"
            label={t('snippet.copyScript')}
            onClick={() => {
              closeMenu()
              copyScript(menuSnippet)
            }}
          />
          <MenuItem
            icon="edit"
            label={t('snippet.edit')}
            onClick={() => {
              closeMenu()
              openForm({ kind: 'edit', id: menuSnippet.id })
            }}
          />
          <MenuItem icon="star" label={t('snippet.chipFavorites')} checked={favIds.includes(menuSnippet.id)} onClick={() => toggleFav(menuSnippet.id)} />
          <MenuSep />
          <MenuItem
            icon="trash"
            danger
            label={`${t('common.delete')}…`}
            onClick={() => {
              closeMenu()
              setConfirmDelete(menuSnippet)
            }}
          />
        </PanelMenu>
      )}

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
    </div>
  )
}

function SnippetRow({
  snippet,
  fav,
  menuOpen,
  onToggleFav,
  onRun,
  onCopy,
  onMenu
}: {
  readonly snippet: SnippetDto
  readonly fav: boolean
  readonly menuOpen: boolean
  readonly onToggleFav: () => void
  readonly onRun: () => void
  readonly onCopy: () => void
  readonly onMenu: (e: React.MouseEvent<HTMLElement>) => void
}) {
  const t = useT()
  const icon = ICON[snippetIcon(snippet.script, snippet.category)]
  const vars = snippetVariables(snippet.script)
  const firstLine = snippet.script.split('\n').find((l) => l.trim()) ?? ''
  const lines = snippet.script.split('\n').filter((l) => l.trim()).length
  const runTitle = vars.length > 0 ? t('snippet.runAsks', { vars: vars.join(', ') }) : t('snippet.runTip')
  return (
    // Panel kéo hẹp được tới 200px: dưới 18rem bỏ nút ☆ (★ thành dấu nhỏ ở góc ô icon), dưới 16rem
    // bỏ luôn ô icon (★ chuyển lên trước tên) — tên snippet mới là thứ phải đọc được.
    <div className="ui-row ui-snip-row group border-edge bg-input/40 flex items-center gap-1.5 rounded-lg border px-1.5 py-1.5 @[18rem]:gap-2 @[18rem]:px-2" data-fav={fav || undefined}>
      <span
        className="relative hidden size-8 shrink-0 place-items-center rounded-lg @[16rem]:grid"
        style={{ color: icon.tone, background: `color-mix(in srgb, ${icon.tone} 15%, transparent)` }}
        title={t(CATEGORY[effectiveSnippetCategory(snippet)].key)}
      >
        <PanelGlyph id={icon.icon} size={16} />
        {fav && (
          <span className="text-warning absolute -top-1 -right-1 @[18rem]:hidden" aria-hidden>
            <PanelGlyph id="star" size={10} filled />
          </span>
        )}
      </span>
      <button type="button" className="min-w-0 flex-1 text-left" title={snippet.script} onDoubleClick={onRun}>
        <span className="text-content flex min-w-0 items-center gap-1 text-[12.5px] font-semibold">
          {fav && (
            <span className="text-warning shrink-0 @[16rem]:hidden" aria-hidden>
              <PanelGlyph id="star" size={10} filled />
            </span>
          )}
          <span className="truncate">{snippet.label}</span>
        </span>
        <span className="text-subtle flex min-w-0 items-center gap-1 font-mono text-[10.5px]">
          <span className="truncate">{firstLine}</span>
          {lines > 1 && <span className="shrink-0 opacity-70">+{lines - 1}</span>}
          {vars.length > 0 && <span className="text-accent shrink-0">{`{${vars.length}}`}</span>}
        </span>
      </button>
      <button
        type="button"
        // Panel hẹp thì nhường chỗ cho tên; vẫn ghim/bỏ ghim được ở menu ⋯
        className={`hover:bg-hover hidden size-6 shrink-0 place-items-center rounded-md @[18rem]:grid ${fav ? 'text-warning' : 'text-subtle hover:text-content'}`}
        title={fav ? t('sidebar.unfavorite') : t('sidebar.favorite')}
        aria-label={fav ? t('sidebar.unfavorite') : t('sidebar.favorite')}
        aria-pressed={fav}
        onClick={onToggleFav}
      >
        <PanelGlyph id="star" size={14} filled={fav} />
      </button>
      <button
        type="button"
        className="ui-snip-run border-accent/60 bg-accent/15 text-accent hover:bg-accent/30 grid size-7 shrink-0 place-items-center rounded-md border"
        title={runTitle}
        aria-label={runTitle}
        onClick={onRun}
      >
        <PanelGlyph id="play" size={13} />
      </button>
      <button
        type="button"
        className="text-subtle hover:bg-hover hover:text-content hidden size-6 shrink-0 place-items-center rounded-md @[20rem]:grid"
        title={t('snippet.copyScript')}
        aria-label={t('snippet.copyScript')}
        onClick={onCopy}
      >
        <PanelGlyph id="copy" size={14} />
      </button>
      <button
        type="button"
        className={`hover:bg-hover hover:text-content grid size-6 shrink-0 place-items-center rounded-md ${menuOpen ? 'bg-hover text-content' : 'text-subtle'}`}
        title={t('snippet.rowActions')}
        aria-label={t('snippet.rowActions')}
        aria-expanded={menuOpen}
        onClick={onMenu}
      >
        <PanelGlyph id="more" size={15} />
      </button>
    </div>
  )
}

function FooterButton({
  icon,
  label,
  title,
  disabled,
  onClick
}: {
  readonly icon: PanelGlyphId
  readonly label: string
  readonly title: string
  readonly disabled?: boolean
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-xs disabled:opacity-50"
    >
      <PanelGlyph id={icon} size={14} />
      <span className="hidden @[19rem]:inline">{label}</span>
    </button>
  )
}
