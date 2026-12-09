import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  HOST_PROTOCOLS,
  agoParts,
  filterHostTable,
  hostInGroupFilter,
  hostProtocolCounts,
  hostStatus,
  snippetPage,
  sortHostTable,
  type GroupDto,
  type HostDto,
  type HostGroupFilter,
  type HostProtocol,
  type HostSort,
  type HostStatusFilter
} from '@infra/shared'
import { useDataStore } from '../../stores/data'
import { useFavoritesStore } from '../../stores/favorites'
import { useRdpStore } from '../../stores/rdp'
import { useSettingsStore } from '../../stores/settings'
import { useTabsStore } from '../../stores/tabs'
import { useToastsStore } from '../../stores/toasts'
import { useUiStore } from '../../stores/ui'
import { useWatcherStore } from '../../stores/watcher'
import { ConfirmModal } from '../../components/ui'
import { GroupEditorModal } from '../../components/GroupEditorModal'
import { GroupMenuButton } from '../../components/GroupMenuButton'
import { HostEditorModal } from '../../components/HostEditorModal'
import { NotesModal } from '../../components/NotesModal'
import { MonGlyph, type MonGlyphId } from '../../components/MonitorGlyphs'
import { NavGlyph } from '../../components/icons'
import { HeadButton, MenuRow, NavRow, PagerBar } from '../../components/pageParts'
import { useT } from '../../i18n'
import type { I18nKey } from '../../i18n/dict'

const VIEW_KEY = 'infra.hostsPage.view'
const SORT_KEY = 'infra.hostsPage.sort'
const PER_PAGE_KEY = 'infra.hostsPage.perPage'
const PER_PAGE_OPTIONS = [8, 12, 20, 50] as const
const SORTS: readonly { id: HostSort; key: I18nKey }[] = [
  { id: 'name-asc', key: 'hostsPage.sortNameAsc' },
  { id: 'name-desc', key: 'hostsPage.sortNameDesc' },
  { id: 'group', key: 'hostsPage.sortGroup' },
  { id: 'recent', key: 'hostsPage.sortRecent' }
]
const PROTOCOL: Record<HostProtocol, { label: string; glyph: MonGlyphId }> = {
  ssh: { label: 'SSH', glyph: 'term' },
  telnet: { label: 'Telnet', glyph: 'globe' },
  serial: { label: 'Serial', glyph: 'link' },
  vnc: { label: 'VNC', glyph: 'image' },
  rdp: { label: 'RDP', glyph: 'server' }
}
// Giống Sidebar / trang Hosts của Navigator: user@host hoặc user@host:port là đích kết nối nhanh
const QUICK_PATTERN = /^[^@\s]+@[^@\s]+$/
const QUICK_PORT_PATTERN = /^[^@\s]+@.+:\d+$/

type Editor =
  | { kind: 'host'; host: HostDto | null; duplicate?: boolean; groupId?: string | null }
  | { kind: 'group'; group: GroupDto | null }
  | { kind: 'notes'; host: HostDto }
  | null

type RowMenu = { host: HostDto; rect: DOMRect } | null

function readPerPage(): number {
  const n = Number(localStorage.getItem(PER_PAGE_KEY))
  return (PER_PAGE_OPTIONS as readonly number[]).includes(n) ? n : 12
}

function readSort(): HostSort {
  const v = localStorage.getItem(SORT_KEY)
  return SORTS.some((s) => s.id === v) ? (v as HostSort) : 'name-asc'
}

/**
 * Trang **Hosts** của theme Workbench (ô Hosts trên thanh icon): cột trái là các nhóm (Tất cả,
 * Yêu thích, từng nhóm, Chưa phân nhóm), bên phải là bảng host có chip giao thức, lọc trạng thái
 * online, sắp xếp, chọn nhiều và chia trang — hoặc chế độ *Thẻ nhóm* xem theo từng nhóm.
 *
 * Lọc / sắp xếp là hàm thuần ở `@infra/shared/hostTable` (có test). Trạng thái online lấy từ theo
 * dõi uptime (kiểm TCP mỗi 60s): đang tắt thì cột trạng thái ghi rõ là chưa theo dõi, không đoán.
 *
 * Giữ mounted (ẩn bằng `hidden`) khi đổi trang: bộ lọc đang chọn còn nguyên khi quay lại.
 */
export function HostsPage({ active }: { active: boolean }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const deleteGroup = useDataStore((s) => s.deleteGroup)
  const deleteHost = useDataStore((s) => s.deleteHost)
  const refreshAll = useDataStore((s) => s.refreshAll)
  const openSsh = useTabsStore((s) => s.openSsh)
  const openSshGroup = useTabsStore((s) => s.openSshGroup)
  const openQuick = useTabsStore((s) => s.openQuick)
  const openVnc = useTabsStore((s) => s.openVnc)
  const openRdp = useRdpStore((s) => s.open)
  const favIds = useFavoritesStore((s) => s.ids)
  const watcherEnabled = useWatcherStore((s) => s.enabled)
  const setWatcherEnabled = useWatcherStore((s) => s.setEnabled)
  const statuses = useWatcherStore((s) => s.statuses)
  const setModal = useUiStore((s) => s.setModal)
  const push = useToastsStore((s) => s.push)

  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<HostGroupFilter>('all')
  const [protocol, setProtocol] = useState<'all' | HostProtocol>('all')
  const [status, setStatus] = useState<HostStatusFilter>('all')
  const [sort, setSort] = useState<HostSort>(readSort)
  const [view, setView] = useState<'list' | 'groups'>(() => (localStorage.getItem(VIEW_KEY) === 'groups' ? 'groups' : 'list'))
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(readPerPage)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [editor, setEditor] = useState<Editor>(null)
  const [deletingGroup, setDeletingGroup] = useState<GroupDto | null>(null)
  const [deletingHost, setDeletingHost] = useState<HostDto | null>(null)
  const [groupMenu, setGroupMenu] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [rowMenu, setRowMenu] = useState<RowMenu>(null)
  const [refreshing, setRefreshing] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const groupIds = useMemo(() => groups.map((g) => g.id), [groups])
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  const groupName = (id: string | null): string | undefined => (id ? groupById.get(id)?.name : undefined)
  const opts = { group, protocol, status, query, favIds, groupIds, statuses }
  // Đếm cho chip giao thức: theo mọi bộ lọc khác, trừ chính giao thức
  const forChips = useMemo(() => filterHostTable(hosts, { ...opts, protocol: 'all' }), [hosts, group, status, query, favIds, groupIds, statuses]) // eslint-disable-line react-hooks/exhaustive-deps
  const protoCounts = useMemo(() => hostProtocolCounts(forChips), [forChips])
  const filtered = useMemo(
    () => sortHostTable(filterHostTable(hosts, opts), sort, groupName),
    [hosts, group, protocol, status, query, favIds, groupIds, statuses, sort, groupById] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const pg = snippetPage(filtered.length, page, perPage)
  const rows = filtered.slice(pg.start, pg.end)
  const countIn = (g: HostGroupFilter): number => hosts.filter((h) => hostInGroupFilter(h, g, favIds, groupIds)).length
  const ungroupedCount = countIn('ungrouped')
  const filtersOn = query.trim() !== '' || protocol !== 'all' || status !== 'all' || group !== 'all'
  const isQuick = QUICK_PATTERN.test(query.trim()) || QUICK_PORT_PATTERN.test(query.trim())

  // Bộ lọc đổi → về trang 1
  useEffect(() => setPage(1), [query, group, protocol, status, sort, perPage])
  // Host bị xoá (ở đây hoặc qua sync) → bỏ khỏi tập đang chọn; nhóm đang lọc bị xoá → về Tất cả
  useEffect(() => {
    setSelected((prev) => {
      const alive = new Set(hosts.map((h) => h.id))
      const next = new Set([...prev].filter((id) => alive.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [hosts])
  useEffect(() => {
    if (group !== 'all' && group !== 'favorites' && group !== 'ungrouped' && !groupById.has(group)) setGroup('all')
  }, [group, groupById])

  // Ctrl+K nhảy vào ô tìm — chỉ khi trang đang hiện (cùng cách trang Tất cả tính năng làm)
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])

  const connect = (host: HostDto): void => {
    if (host.protocol === 'vnc') void openVnc(host.id)
    else if (host.protocol === 'rdp') void openRdp(host.id)
    else void openSsh(host.id)
  }

  const connectQuick = (): void => {
    if (!isQuick) return
    void openQuick(query.trim())
    setQuery('')
  }

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    try {
      await refreshAll()
    } finally {
      setRefreshing(false)
    }
  }

  const runImport = async (): Promise<void> => {
    const result = await window.infra.importer.sshConfig()
    if (!result) return
    await refreshAll()
    push(t('hostsPage.imported', { hosts: result.hostsImported, keys: result.keysImported, group: result.groupName }), 'info')
    for (const warning of result.warnings.slice(0, 3)) push(warning)
  }

  const clearFilters = (): void => {
    setQuery('')
    setGroup('all')
    setProtocol('all')
    setStatus('all')
  }

  const pageIds = rows.map((h) => h.id)
  const pageAllSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id))
  const togglePage = (): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of pageIds) {
        if (pageAllSelected) next.delete(id)
        else next.add(id)
      }
      return next
    })
  const toggleOne = (id: string): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  // "Mở cạnh nhau" chỉ ghép được phiên terminal (SSH / Telnet / Serial) vào một tab chia pane
  const selectedTerminal = hosts.filter((h) => selected.has(h.id) && h.protocol !== 'vnc' && h.protocol !== 'rdp')

  const ago = (ts: number | null): string => {
    const parts = agoParts(ts, Date.now())
    if (!parts) return t('hostsPage.never')
    return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-parts.value, parts.unit)
  }

  const groupRow = (g: GroupDto): ReactNode => {
    const members = hosts.filter((h) => h.groupId === g.id)
    const terminals = members.filter((h) => h.protocol !== 'vnc' && h.protocol !== 'rdp')
    return (
      <div key={g.id} className="group/header relative flex items-center">
        <div className="flex min-w-0 flex-1 flex-col">
          <NavRow
            active={group === g.id}
            icon={<FolderGlyph color={g.color} />}
            label={g.name}
            count={members.length}
            onClick={() => setGroup(group === g.id ? 'all' : g.id)}
          />
        </div>
        <div className="absolute top-1/2 right-8 -translate-y-1/2">
          <GroupMenuButton
            open={groupMenu === g.id}
            onToggle={() => setGroupMenu((cur) => (cur === g.id ? null : g.id))}
            onOpenAll={terminals.length > 1 ? () => void openSshGroup(terminals.map((h) => h.id)) : undefined}
            hostCount={members.length}
            onEdit={() => setEditor({ kind: 'group', group: g })}
            onDelete={() => setDeletingGroup(g)}
          />
        </div>
      </div>
    )
  }

  return (
    <div className={`@container absolute inset-0 flex min-h-0 flex-col gap-4 overflow-y-auto p-5 ${active ? '' : 'hidden'}`}>
      {/* ── Đầu trang ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-4">
        <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
          <NavGlyph id="hosts" size={26} />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('hosts.title')}</h1>
            <span className="border-edge text-muted rounded-full border px-2 py-0.5 text-[11px] tabular-nums">{t('hostsPage.count', { n: hosts.length })}</span>
          </div>
          <p className="text-muted mt-0.5 truncate text-xs">{t('hostsPage.subtitle')}</p>
        </div>
        <div className="relative ml-auto min-w-56 flex-1 @5xl:max-w-md">
          <label className="border-edge bg-input focus-within:border-accent flex items-center gap-2 rounded-lg border px-2.5">
            <MonGlyph id="search" size={14} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) setQuery('')
                if (e.key !== 'Enter') return
                if (isQuick) connectQuick()
                else if (filtered.length === 1) connect(filtered[0]!)
              }}
              placeholder={t('hostsPage.searchPh')}
              aria-label={t('hostsPage.searchPh')}
              className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
            />
            {query ? (
              <button type="button" aria-label={t('snipPage.clearSearch')} onClick={() => setQuery('')} className="text-subtle hover:text-content">
                <MonGlyph id="x" size={12} />
              </button>
            ) : (
              <kbd className="border-edge text-subtle rounded border px-1.5 text-[10px]">Ctrl + K</kbd>
            )}
          </label>
          {isQuick && (
            <button
              type="button"
              className="border-accent/40 bg-elevated text-accent-fg hover:bg-accent-soft/60 absolute top-full right-0 left-0 z-20 mt-1 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs shadow-lg"
              onClick={connectQuick}
            >
              <span className="text-accent">→</span>
              <span className="truncate">{t('sidebar.connectTo', { target: query.trim() })}</span>
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditor({ kind: 'host', host: null, groupId: groupIds.includes(group) ? group : null })}
            className="bg-accent hover:bg-accent/90 flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium text-white shadow-sm"
          >
            <MonGlyph id="plus" size={15} />
            {t('hostsPage.addHost')}
          </button>
          <HeadButton icon={<MonGlyph id="plus" size={15} />} label={t('hostsPage.addGroup')} title={t('hostsPage.addGroup')} onClick={() => setEditor({ kind: 'group', group: null })} />
          <div className="relative">
            <button
              type="button"
              title={t('hostsPage.more')}
              aria-label={t('hostsPage.more')}
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              className="ui-tbtn border-edge text-content hover:bg-hover grid size-9 place-items-center rounded-lg border text-lg leading-none"
            >
              ⋮
            </button>
            {moreOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setMoreOpen(false)} />
                <div className="ui-menu border-edge-strong bg-elevated absolute top-full right-0 z-40 mt-1 w-60 rounded-lg border p-1 shadow-xl">
                  {(
                    [
                      ['menu.import', () => void runImport()],
                      ['menu.doImport', () => setModal('do-import')],
                      ['menu.clientImport', () => setModal('client-import')],
                      ['menu.export', () => setModal('export-hosts')]
                    ] as const
                  ).map(([key, run]) => (
                    <MenuRow
                      key={key}
                      label={t(key)}
                      onClick={() => {
                        setMoreOpen(false)
                        run()
                      }}
                    />
                  ))}
                  <div className="border-edge my-1 border-t" />
                  <MenuRow
                    icon={watcherEnabled ? <MonGlyph id="check" size={12} /> : undefined}
                    label={t('menu.watcher')}
                    onClick={() => {
                      setMoreOpen(false)
                      setWatcherEnabled(!watcherEnabled)
                    }}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="grid flex-1 gap-4 @3xl:min-h-0 @3xl:grid-cols-[200px_minmax(0,1fr)] @6xl:grid-cols-[240px_minmax(0,1fr)]">
        {/* ── Cột trái: nhóm ───────────────────────────────────────────────────── */}
        <aside className="ui-card border-edge bg-elevated flex min-h-0 flex-col gap-1 rounded-xl border p-3">
          <div className="mb-1 flex items-center gap-2 px-1">
            <h2 className="text-content flex-1 text-sm font-semibold">{t('hostsPage.groupsTitle')}</h2>
            <button
              type="button"
              title={t('hostsPage.addGroup')}
              aria-label={t('hostsPage.addGroup')}
              onClick={() => setEditor({ kind: 'group', group: null })}
              className="border-edge text-muted hover:bg-hover hover:text-content grid size-7 place-items-center rounded-md border"
            >
              <MonGlyph id="plus" size={13} />
            </button>
          </div>
          <div className="flex min-h-0 flex-col gap-1 overflow-y-auto">
            <NavRow active={group === 'all'} icon={<MonGlyph id="layers" size={15} />} label={t('hostsPage.all')} count={hosts.length} onClick={() => setGroup('all')} />
            <NavRow active={group === 'favorites'} icon={<MonGlyph id="star" size={15} />} tone="var(--c-warning)" label={t('sidebar.favorites')} count={countIn('favorites')} onClick={() => setGroup(group === 'favorites' ? 'all' : 'favorites')} />
            {groups.length > 0 && <div className="border-edge my-1 border-t" />}
            {groups.map(groupRow)}
            {ungroupedCount > 0 && (
              <NavRow
                active={group === 'ungrouped'}
                icon={<FolderGlyph color={null} />}
                label={t('hosts.ungrouped')}
                count={ungroupedCount}
                onClick={() => setGroup(group === 'ungrouped' ? 'all' : 'ungrouped')}
              />
            )}
          </div>
        </aside>

        {/* ── Bên phải: bộ lọc + bảng / thẻ nhóm ──────────────────────────────── */}
        <section className="ui-card border-edge bg-elevated flex min-h-0 min-w-0 flex-col rounded-xl border">
          <div className="flex flex-wrap items-center gap-2 p-3 pb-2">
            <div className="border-edge flex rounded-lg border p-0.5">
              {(['list', 'groups'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => {
                    setView(v)
                    localStorage.setItem(VIEW_KEY, v)
                  }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs ${view === v ? 'bg-accent text-white' : 'text-muted hover:text-content'}`}
                >
                  <MonGlyph id={v === 'list' ? 'list' : 'grid'} size={13} />
                  {t(v === 'list' ? 'hostsPage.viewList' : 'hostsPage.viewGroups')}
                </button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-2">
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as HostStatusFilter)}
                aria-label={t('hostsPage.statusAll')}
                className="border-edge bg-input text-content rounded-lg border px-2.5 py-1.5 text-xs"
              >
                <option value="all">{t('hostsPage.statusAll')}</option>
                <option value="online">{t('hostsPage.statusOnline')}</option>
                <option value="offline">{t('hostsPage.statusOffline')}</option>
                <option value="unknown">{t('hostsPage.statusUnknown')}</option>
              </select>
              <select
                value={sort}
                onChange={(e) => {
                  const next = e.target.value as HostSort
                  setSort(next)
                  localStorage.setItem(SORT_KEY, next)
                }}
                aria-label={t('hostsPage.sortLabel')}
                className="border-edge bg-input text-content rounded-lg border px-2.5 py-1.5 text-xs"
              >
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {t('hostsPage.sortLabel')}: {t(s.key)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                title={t('hostsPage.refresh')}
                aria-label={t('hostsPage.refresh')}
                disabled={refreshing}
                onClick={() => void refresh()}
                className="border-edge text-muted hover:bg-hover hover:text-content grid size-8 place-items-center rounded-lg border disabled:opacity-50"
              >
                <span className={refreshing ? 'animate-spin' : ''}>
                  <MonGlyph id="refresh" size={14} />
                </span>
              </button>
            </div>
          </div>

          {/* Chip giao thức */}
          <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2">
            <ProtoChip on={protocol === 'all'} label={t('hostsPage.protoAll', { n: forChips.length })} onClick={() => setProtocol('all')} />
            {HOST_PROTOCOLS.filter((p) => protoCounts[p] > 0 || protocol === p).map((p) => (
              <ProtoChip
                key={p}
                on={protocol === p}
                glyph={PROTOCOL[p].glyph}
                label={`${PROTOCOL[p].label} (${protoCounts[p]})`}
                onClick={() => setProtocol(protocol === p ? 'all' : p)}
              />
            ))}
            {!watcherEnabled && (
              <span className="text-subtle ml-auto flex items-center gap-2 text-[11px]">
                {t('hostsPage.watcherOff')}
                <button type="button" onClick={() => setWatcherEnabled(true)} className="text-accent hover:underline">
                  {t('hostsPage.watcherTurnOn')}
                </button>
              </span>
            )}
          </div>

          {selected.size > 0 && (
            <div className="border-edge bg-accent-soft/20 flex flex-wrap items-center gap-2 border-y px-3 py-1.5 text-xs">
              <span className="text-content tabular-nums">{t('hostsPage.selected', { n: selected.size })}</span>
              <button type="button" className="text-subtle hover:text-content text-[11px] underline" onClick={() => setSelected(new Set())}>
                {t('snipPage.clearSelection')}
              </button>
              <button
                type="button"
                disabled={selectedTerminal.length === 0}
                onClick={() => void openSshGroup(selectedTerminal.map((h) => h.id))}
                title={t('hostsPage.openSelectedTip')}
                className="border-edge text-content hover:bg-hover ml-auto flex items-center gap-1.5 rounded-md border px-2.5 py-1 disabled:opacity-40"
              >
                <MonGlyph id="play" size={12} />
                {t('hostsPage.openSelected', { n: selectedTerminal.length })}
              </button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-auto">
            {hosts.length === 0 ? (
              <div className="text-subtle flex flex-col items-center gap-3 px-6 py-14 text-center text-sm">
                <span className="text-accent">
                  <NavGlyph id="hosts" size={30} />
                </span>
                <p className="text-content font-medium">{t('sidebar.empty')}</p>
                <p className="max-w-sm text-xs">{t('hosts.emptyHint')}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={() => setEditor({ kind: 'host', host: null })} className="bg-accent rounded-lg px-3 py-1.5 text-xs font-medium text-white">
                    {t('hostsPage.addHost')}
                  </button>
                  <button type="button" onClick={() => void runImport()} className="border-edge text-content hover:bg-hover rounded-lg border px-3 py-1.5 text-xs">
                    {t('menu.import')}
                  </button>
                </div>
              </div>
            ) : filtered.length === 0 ? (
              <div className="text-subtle flex flex-col items-center gap-3 py-14 text-center text-sm">
                <p>{t('hostsPage.noMatch')}</p>
                {filtersOn && (
                  <button type="button" onClick={clearFilters} className="border-edge text-content hover:bg-hover rounded-lg border px-3 py-1.5 text-xs">
                    {t('hostsPage.clearFilters')}
                  </button>
                )}
              </div>
            ) : view === 'groups' ? (
              <GroupCards
                groups={groups}
                hosts={filtered}
                showEmpty={!filtersOn}
                onlyGroup={group}
                watcherOn={watcherEnabled}
                statuses={statuses}
                onConnect={connect}
                onOpenAll={(list) => void openSshGroup(list.map((h) => h.id))}
                onShowInList={(g) => {
                  setGroup(g)
                  setView('list')
                  localStorage.setItem(VIEW_KEY, 'list')
                }}
              />
            ) : (
              <table className="w-full min-w-[560px] border-separate border-spacing-0 text-left text-xs">
                <thead className="bg-elevated sticky top-0 z-10">
                  <tr className="text-muted [&>th]:border-edge [&>th]:border-b [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                    <th className="w-9">
                      <input type="checkbox" className="accent-accent size-3.5" checked={pageAllSelected} onChange={togglePage} aria-label={t('snipPage.selectPage')} />
                    </th>
                    <th>{t('hostsPage.colName')}</th>
                    <th className="hidden @4xl:table-cell">{t('hostsPage.colGroup')}</th>
                    <th>{t('hostsPage.colProtocol')}</th>
                    <th className="hidden @5xl:table-cell">{t('hostsPage.colUser')}</th>
                    <th className="hidden @6xl:table-cell">{t('hostsPage.colLast')}</th>
                    <th>{t('hostsPage.colStatus')}</th>
                    <th className="text-right">{t('hostsPage.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((h) => (
                    <HostRow
                      key={h.id}
                      host={h}
                      group={h.groupId ? (groupById.get(h.groupId) ?? null) : null}
                      favorite={favIds.includes(h.id)}
                      checked={selected.has(h.id)}
                      watcherOn={watcherEnabled}
                      check={statuses[h.id]}
                      ago={ago(h.lastConnectedAt)}
                      onCheck={() => toggleOne(h.id)}
                      onConnect={() => connect(h)}
                      onMenu={(rect) => setRowMenu({ host: h, rect })}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {view === 'list' && filtered.length > 0 && (
            <PagerBar
              showing={t('hostsPage.showing', { a: pg.start + 1, b: pg.end, n: filtered.length })}
              page={pg.page}
              pages={pg.pages}
              onPage={setPage}
              perPage={perPage}
              perPageOptions={PER_PAGE_OPTIONS}
              perPageLabel={t('snipPage.rows')}
              onPerPage={(n) => {
                setPerPage(n)
                localStorage.setItem(PER_PAGE_KEY, String(n))
              }}
            />
          )}
        </section>
      </div>

      {rowMenu && (
        <HostMenu
          host={rowMenu.host}
          rect={rowMenu.rect}
          favorite={favIds.includes(rowMenu.host.id)}
          onClose={() => setRowMenu(null)}
          onEdit={(duplicate) => setEditor({ kind: 'host', host: rowMenu.host, duplicate })}
          onNotes={() => setEditor({ kind: 'notes', host: rowMenu.host })}
          onDelete={() => setDeletingHost(rowMenu.host)}
        />
      )}
      {editor?.kind === 'host' && (
        <HostEditorModal host={editor.host} duplicate={editor.duplicate} defaultGroupId={editor.groupId ?? null} onClose={() => setEditor(null)} />
      )}
      {editor?.kind === 'group' && <GroupEditorModal group={editor.group} onClose={() => setEditor(null)} />}
      {editor?.kind === 'notes' && (
        <NotesModal host={editor.host} onEdit={() => setEditor({ kind: 'host', host: editor.host })} onClose={() => setEditor(null)} />
      )}
      {deletingGroup && (
        <ConfirmModal
          title={t('group.delete')}
          message={
            <>
              {t('group.deleteMsg', { name: deletingGroup.name })}
              {hosts.some((h) => h.groupId === deletingGroup.id) && <span className="text-warning mt-2 block text-xs">{t('group.deleteHostsNote')}</span>}
            </>
          }
          onConfirm={() => {
            const g = deletingGroup
            setDeletingGroup(null)
            void deleteGroup(g.id)
          }}
          onCancel={() => setDeletingGroup(null)}
        />
      )}
      {deletingHost && (
        <ConfirmModal
          title={t('host.deleteHost')}
          message={t('host.deleteConfirm', { label: deletingHost.label })}
          onConfirm={() => {
            const h = deletingHost
            setDeletingHost(null)
            void deleteHost(h.id)
          }}
          onCancel={() => setDeletingHost(null)}
        />
      )}
    </div>
  )
}

/** Thư mục tô màu nhóm (nhóm không màu / chưa phân nhóm thì theo màu chữ). */
function FolderGlyph({ color }: { readonly color: string | null }) {
  return (
    <span style={color ? { color } : undefined}>
      <MonGlyph id="folder" size={15} />
    </span>
  )
}

function ProtoChip({ on, glyph, label, onClick }: { readonly on: boolean; readonly glyph?: MonGlyphId; readonly label: string; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs tabular-nums ${
        on ? 'border-accent bg-accent-soft text-content' : 'border-edge text-muted hover:bg-hover hover:text-content'
      }`}
    >
      {glyph && <MonGlyph id={glyph} size={12} />}
      {label}
    </button>
  )
}

function StatusCell({ watcherOn, check }: { readonly watcherOn: boolean; readonly check: { ok: boolean; latencyMs: number | null } | undefined }) {
  const t = useT()
  if (!watcherOn) return <span className="text-subtle" title={t('hostsPage.watcherOff')}>—</span>
  const s = hostStatus(check)
  const tone = s === 'online' ? 'bg-success' : s === 'offline' ? 'bg-danger' : 'bg-edge-strong'
  const label = t(s === 'online' ? 'hostsPage.statusOnline' : s === 'offline' ? 'hostsPage.statusOffline' : 'hostsPage.statusChecking')
  const title = check ? (check.ok ? t('watcher.up', { ms: check.latencyMs ?? 0 }) : t('watcher.down')) : undefined
  return (
    <span className={`flex items-center gap-1.5 ${s === 'online' ? 'text-success' : s === 'offline' ? 'text-danger' : 'text-subtle'}`} title={title}>
      <span className={`size-2 shrink-0 rounded-full ${tone}`} />
      {label}
    </span>
  )
}

function HostRow({
  host,
  group,
  favorite,
  checked,
  watcherOn,
  check,
  ago,
  onCheck,
  onConnect,
  onMenu
}: {
  readonly host: HostDto
  readonly group: GroupDto | null
  readonly favorite: boolean
  readonly checked: boolean
  readonly watcherOn: boolean
  readonly check: { ok: boolean; latencyMs: number | null } | undefined
  readonly ago: string
  readonly onCheck: () => void
  readonly onConnect: () => void
  readonly onMenu: (rect: DOMRect) => void
}) {
  const t = useT()
  const proto = PROTOCOL[host.protocol]
  const target = `${host.username ? `${host.username}@` : ''}${host.hostname}${host.port !== 22 ? `:${host.port}` : ''}`
  return (
    <tr className={`group [&>td]:border-edge/60 [&>td]:border-b [&>td]:px-3 [&>td]:py-2 ${checked ? 'bg-accent-soft/20' : 'hover:bg-hover/60'}`} onDoubleClick={onConnect}>
      <td>
        <input type="checkbox" className="accent-accent size-3.5" checked={checked} onChange={onCheck} aria-label={host.label} />
      </td>
      <td className="max-w-0 min-w-44">
        <div className="flex items-center gap-2.5">
          <span
            className="border-edge bg-input grid size-8 shrink-0 place-items-center rounded-lg border"
            style={{ color: group?.color ?? 'var(--c-accent)' }}
          >
            <MonGlyph id="server" size={16} />
          </span>
          <div className="min-w-0">
            <div className="text-content flex items-center gap-1.5 text-[13px] font-medium">
              <span className="truncate">{host.label}</span>
              {favorite && <span className="text-warning shrink-0 text-[11px]">★</span>}
              {host.jumpChain?.length ? (
                <span className="text-warning/80 shrink-0 text-[10px]" title={t('hostsPage.viaJump', { n: host.jumpChain.length })}>
                  ⛓{host.jumpChain.length}
                </span>
              ) : null}
            </div>
            <div className="text-subtle truncate font-mono text-[11px]" title={target}>
              {target}
            </div>
          </div>
        </div>
      </td>
      <td className="hidden max-w-44 @4xl:table-cell">
        {group ? (
          <span className="border-edge text-content inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px]">
            <FolderGlyph color={group.color} />
            <span className="truncate">{group.name}</span>
          </span>
        ) : (
          <span className="text-subtle">{t('hosts.ungrouped')}</span>
        )}
      </td>
      <td>
        <span className="border-edge text-muted inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px]">
          <MonGlyph id={proto.glyph} size={11} />
          {proto.label}
        </span>
      </td>
      <td className="text-muted hidden @5xl:table-cell">{host.username ?? '—'}</td>
      <td className="text-subtle hidden whitespace-nowrap @6xl:table-cell">{ago}</td>
      <td className="whitespace-nowrap">
        <StatusCell watcherOn={watcherOn} check={check} />
      </td>
      <td>
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={onConnect}
            className="border-accent/50 text-content hover:bg-accent-soft flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs whitespace-nowrap"
          >
            <MonGlyph id="play" size={11} />
            {t('hostsPage.connect')}
          </button>
          <button
            type="button"
            title={t('hostsPage.rowMore', { label: host.label })}
            aria-label={t('hostsPage.rowMore', { label: host.label })}
            onClick={(e) => onMenu(e.currentTarget.getBoundingClientRect())}
            className="text-muted hover:bg-hover hover:text-content grid size-7 place-items-center rounded-md text-base leading-none"
          >
            ⋯
          </button>
        </div>
      </td>
    </tr>
  )
}

/**
 * Menu ⋯ của một hàng — vẽ `fixed` theo vị trí nút, không nằm trong khung cuộn của bảng (nằm trong
 * thì hàng cuối bị cắt mất menu). Gần đáy cửa sổ thì mở ngược lên trên.
 */
function HostMenu({
  host,
  rect,
  favorite,
  onClose,
  onEdit,
  onNotes,
  onDelete
}: {
  readonly host: HostDto
  readonly rect: DOMRect
  readonly favorite: boolean
  readonly onClose: () => void
  readonly onEdit: (duplicate: boolean) => void
  readonly onNotes: () => void
  readonly onDelete: () => void
}) {
  const t = useT()
  const splitSsh = useTabsStore((s) => s.splitSsh)
  const openSftp = useTabsStore((s) => s.openSftp)
  const toggleFav = useFavoritesStore((s) => s.toggle)
  const terminal = host.protocol !== 'vnc' && host.protocol !== 'rdp'
  const up = rect.bottom + 280 > window.innerHeight
  const style = up
    ? { bottom: window.innerHeight - rect.top + 4, right: window.innerWidth - rect.right }
    : { top: rect.bottom + 4, right: window.innerWidth - rect.right }
  const item = (label: string, run: () => void, danger = false): ReactNode => (
    <button
      type="button"
      onClick={() => {
        onClose()
        run()
      }}
      className={`flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-xs ${danger ? 'text-danger hover:bg-danger/10' : 'text-muted hover:bg-hover hover:text-content'}`}
    >
      {label}
    </button>
  )
  return (
    <>
      <div className="fixed inset-0 z-[70]" onClick={onClose} onContextMenu={onClose} />
      <div className="ui-menu border-edge-strong bg-elevated fixed z-[71] w-56 rounded-lg border p-1 shadow-xl" style={style}>
        {terminal && item(t('hostsPage.menuSplit'), () => void splitSsh(host.id))}
        {host.protocol === 'ssh' && item(t('sidebar.openSftp'), () => void openSftp(host.id))}
        {host.notes && item(t('sidebar.viewNotes'), onNotes)}
        {item(favorite ? t('sidebar.unfavorite') : t('sidebar.favorite'), () => toggleFav(host.id))}
        <div className="border-edge my-1 border-t" />
        {item(t('sidebar.editHost'), () => onEdit(false))}
        {item(t('hostsPage.menuDuplicate'), () => onEdit(true))}
        <div className="border-edge my-1 border-t" />
        {item(t('host.deleteHost'), onDelete, true)}
      </div>
    </>
  )
}

/** Chế độ *Thẻ nhóm*: mỗi nhóm một thẻ — số host, số đang online, host bấm là kết nối. */
function GroupCards({
  groups,
  hosts,
  showEmpty,
  onlyGroup,
  watcherOn,
  statuses,
  onConnect,
  onOpenAll,
  onShowInList
}: {
  readonly groups: readonly GroupDto[]
  readonly hosts: readonly HostDto[]
  readonly showEmpty: boolean
  readonly onlyGroup: HostGroupFilter
  readonly watcherOn: boolean
  readonly statuses: Readonly<Record<string, { ok: boolean } | undefined>>
  readonly onConnect: (host: HostDto) => void
  readonly onOpenAll: (hosts: HostDto[]) => void
  readonly onShowInList: (group: HostGroupFilter) => void
}) {
  const t = useT()
  const known = new Set(groups.map((g) => g.id))
  const cards: { id: HostGroupFilter; name: string; color: string | null; members: HostDto[] }[] = [
    ...groups.map((g) => ({ id: g.id as HostGroupFilter, name: g.name, color: g.color, members: hosts.filter((h) => h.groupId === g.id) })),
    { id: 'ungrouped', name: t('hosts.ungrouped'), color: null, members: hosts.filter((h) => h.groupId === null || !known.has(h.groupId)) }
  ].filter((c) => (onlyGroup === 'all' || onlyGroup === 'favorites' || c.id === onlyGroup) && (c.members.length > 0 || (showEmpty && c.id !== 'ungrouped')))

  return (
    <div className="grid grid-cols-1 gap-3 p-3 @3xl:grid-cols-2 @7xl:grid-cols-3">
      {cards.map((c) => {
        const online = c.members.filter((h) => statuses[h.id]?.ok).length
        const terminals = c.members.filter((h) => h.protocol !== 'vnc' && h.protocol !== 'rdp')
        return (
          <div key={c.id} className="ui-tile border-edge bg-panel flex flex-col gap-2.5 rounded-xl border p-3" style={c.color ? { boxShadow: `inset 3px 0 0 ${c.color}` } : undefined}>
            <div className="flex items-center gap-2">
              <FolderGlyph color={c.color} />
              <span className="text-content min-w-0 flex-1 truncate text-sm font-semibold">{c.name}</span>
              <span className="text-subtle text-[11px] tabular-nums">{t('hostsPage.count', { n: c.members.length })}</span>
            </div>
            {watcherOn && c.members.length > 0 && (
              <div className="text-muted flex items-center gap-1.5 text-[11px]">
                <span className={`size-2 rounded-full ${online === c.members.length ? 'bg-success' : online === 0 ? 'bg-danger' : 'bg-warning'}`} />
                {t('hostsPage.onlineOf', { a: online, b: c.members.length })}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {c.members.slice(0, 8).map((h) => (
                <button
                  key={h.id}
                  type="button"
                  title={`${h.username ? `${h.username}@` : ''}${h.hostname}`}
                  onClick={() => onConnect(h)}
                  className="border-edge text-muted hover:border-accent hover:text-content flex max-w-40 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]"
                >
                  {watcherOn && <span className={`size-1.5 shrink-0 rounded-full ${statuses[h.id] ? (statuses[h.id]!.ok ? 'bg-success' : 'bg-danger') : 'bg-edge-strong'}`} />}
                  <span className="truncate">{h.label}</span>
                </button>
              ))}
              {c.members.length > 8 && <span className="text-subtle self-center text-[11px]">{t('hostsPage.moreHosts', { n: c.members.length - 8 })}</span>}
              {c.members.length === 0 && <span className="text-subtle text-[11px]">{t('hostsPage.emptyGroup')}</span>}
            </div>
            <div className="mt-auto flex items-center gap-2 pt-1">
              <button type="button" onClick={() => onShowInList(c.id)} className="border-edge text-muted hover:bg-hover hover:text-content rounded-md border px-2.5 py-1 text-xs">
                {t('hostsPage.viewInList')}
              </button>
              {terminals.length > 1 && (
                <button type="button" onClick={() => onOpenAll(terminals)} className="border-accent/50 text-content hover:bg-accent-soft ml-auto flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs">
                  <MonGlyph id="play" size={11} />
                  {t('hostsPage.openGroup', { n: terminals.length })}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
