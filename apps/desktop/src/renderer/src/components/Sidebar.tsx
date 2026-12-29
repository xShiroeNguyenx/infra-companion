import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import {
  filterHosts,
  groupHostSections,
  hostHasAllTags,
  isGroupCollapsed,
  unseenHistory,
  visibleSidebarBlocks,
  type GroupDto,
  type HostDto,
  type HostProtocol,
  type SidebarBlockId
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useTabsStore } from '../stores/tabs'
import { useToastsStore } from '../stores/toasts'
import { useRdpStore } from '../stores/rdp'
import { useWatcherStore } from '../stores/watcher'
import { useFavoritesStore } from '../stores/favorites'
import { useSidebarGroupsStore } from '../stores/sidebarGroups'
import { useWorkspacesStore } from '../stores/workspaces'
import { useUiStore, type AppModal } from '../stores/ui'
import { ToolsMenu } from './ToolsMenu'
import { SnippetsBlock, TunnelsBlock, WorkspacesBlock } from './SidebarBlocks'
import { SidebarLayoutPanel } from './SidebarLayoutPanel'
import { GroupMenuButton } from './GroupMenuButton'
import {
  Chevron,
  ChevronsIcon,
  CopyIcon,
  FolderIcon,
  GroupFolderIcon,
  HostGlyph,
  NavGlyph,
  NoteIcon,
  SearchIcon,
  PencilIcon,
  SplitIcon,
  StarIcon
} from './icons'
import { MenuRow } from './pageParts'
import { GroupEditorModal } from './GroupEditorModal'
import { HostEditorModal } from './HostEditorModal'
import { HostTagChips } from './HostTags'
import { SidebarFilterBar, SIDEBAR_SORTS, type SidebarSort } from './SidebarFilters'
import { NotesModal } from './NotesModal'
import { Button, ConfirmModal } from './ui'
import { useT, type I18nKey } from '../i18n'

const QUICK_PATTERN = /^[^@\s]+@[^@\s]+$/
const QUICK_PORT_PATTERN = /^[^@\s]+@.+:\d+$/

/** Khu nút "Thêm / Nhập / Xuất / Quét mạng" đầu cột đang gập (nhớ qua localStorage). */
const ACTIONS_KEY = 'infra.sidebar.actionsCollapsed'
const SORT_KEY = 'infra.sidebar.sort'

/** Menu ▾ cạnh "Thêm máy chủ": mở hộp thêm host với giao thức chọn sẵn. */
const ADD_TYPES: readonly { protocol: HostProtocol; labelKey: I18nKey; glyph: string }[] = [
  { protocol: 'ssh', labelKey: 'sidebar.addSsh', glyph: 'snippets' },
  { protocol: 'rdp', labelKey: 'sidebar.addRdp', glyph: 'windows' },
  { protocol: 'vnc', labelKey: 'sidebar.addVnc', glyph: 'monitor' },
  { protocol: 'telnet', labelKey: 'sidebar.addTelnet', glyph: 'snippets' },
  { protocol: 'serial', labelKey: 'sidebar.addSerial', glyph: 'mcp' }
]

/**
 * Đóng một menu nổi khi bấm ra ngoài hoặc Esc. Nhận NHIỀU vùng: nút mở và menu không phải lúc nào
 * cũng chung một cha (menu Nhập rộng bằng cả hàng nút, còn nút chỉ là một ô) — bấm vào nút mở
 * không được tính là "bấm ra ngoài", nếu không nút sẽ đóng rồi mở lại menu ngay.
 */
function useDismiss(refs: readonly RefObject<HTMLElement | null>[], open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (refs.some((r) => r.current?.contains(e.target as Node))) return
      close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  })
}

/**
 * Số dòng "Kết nối gần đây". Trước là 8, nhưng lúc đó mục này còn lặp lại cả host đã lưu;
 * giờ chỉ còn quick-connect chưa lưu nên 4 là đủ, và đáy sidebar trả chỗ lại cho host.
 */
const RECENT_LIMIT = 4

// Modal toàn cục (bulk/monitor/ai…) chuyển sang useUiStore — App là nơi mount duy nhất.
// Sidebar chỉ giữ editor host/group (cần props).
type OpenModal =
  | { kind: 'host'; host: HostDto | null; duplicate?: boolean; protocol?: HostProtocol }
  | { kind: 'group'; group: GroupDto | null }
  | { kind: 'notes'; host: HostDto }
  | null

/**
 * Cột trái: Quick Connect / tìm kiếm, hosts theo group, lịch sử, menu công cụ.
 * `fluid` = nhúng vào panel phụ của theme Workbench: lấy hết bề rộng cha (panel tự có viền/nền),
 * thay cho cột 240px cố định.
 */
export function Sidebar({ fluid = false }: { readonly fluid?: boolean } = {}) {
  const t = useT()
  const { hosts, groups, history, refreshAll, deleteGroup } = useDataStore()
  const { openSsh, openQuick, openSshGroup } = useTabsStore()
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  // (Local dev đã rời menu — vào tab "Tất cả tính năng"; nơi đó tự đọc cờ enabled của nó.)
  const favIds = useFavoritesStore((s) => s.ids)
  const collapsedIds = useSidebarGroupsStore((s) => s.collapsedIds)
  const toggleGroup = useSidebarGroupsStore((s) => s.toggle)
  const setAllCollapsed = useSidebarGroupsStore((s) => s.setAll)
  const blockOrder = useSidebarGroupsStore((s) => s.blockOrder)
  const blockEnabled = useSidebarGroupsStore((s) => s.blockEnabled)
  const blockCollapsed = useSidebarGroupsStore((s) => s.blockCollapsed)
  const toggleBlockCollapsed = useSidebarGroupsStore((s) => s.toggleBlockCollapsed)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [query, setQuery] = useState('')
  // Bộ lọc nhanh dưới ô tìm: chỉ ghim, nhãn (host phải có TẤT CẢ), và cách sắp xếp (nhớ qua localStorage)
  const [onlyFav, setOnlyFav] = useState(false)
  const [tagSel, setTagSel] = useState<string[]>([])
  const [sort, setSort] = useState<SidebarSort>(() => {
    const v = localStorage.getItem(SORT_KEY)
    return SIDEBAR_SORTS.includes(v as SidebarSort) ? (v as SidebarSort) : 'az'
  })
  const [modal, setModal] = useState<OpenModal>(null)
  const [deletingGroup, setDeletingGroup] = useState<GroupDto | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  /** Group đang mở menu `⋯` — chỉ MỘT cái mở tại một thời điểm (id, hoặc `__ungrouped__`). */
  const [groupMenuId, setGroupMenuId] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [actionsCollapsed, setActionsCollapsed] = useState(() => localStorage.getItem(ACTIONS_KEY) === '1')
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const addRef = useRef<HTMLDivElement>(null)
  const importBtnRef = useRef<HTMLButtonElement>(null)
  const importMenuRef = useRef<HTMLDivElement>(null)
  const quickBtnRef = useRef<HTMLButtonElement>(null)
  const quickBoxRef = useRef<HTMLDivElement>(null)
  useDismiss([addRef], addMenuOpen, () => setAddMenuOpen(false))
  useDismiss([importBtnRef, importMenuRef], importOpen, () => setImportOpen(false))
  useDismiss([quickBtnRef, quickBoxRef], quickOpen, () => setQuickOpen(false))

  const toggleActions = (): void => {
    setActionsCollapsed((v) => {
      localStorage.setItem(ACTIONS_KEY, v ? '0' : '1')
      return !v
    })
  }

  useEffect(() => {
    if (!menuOpen) return
    const onClickOutside = (event: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('mousedown', onClickOutside)
    return () => window.removeEventListener('mousedown', onClickOutside)
  }, [menuOpen])

  const isQuick = QUICK_PATTERN.test(query.trim()) || QUICK_PORT_PATTERN.test(query.trim())

  const filtersOn = onlyFav || tagSel.length > 0
  const filtered = useMemo(() => {
    let list = filterHosts(hosts, query)
    if (onlyFav) list = list.filter((h) => favIds.includes(h.id))
    if (tagSel.length > 0) list = list.filter((h) => hostHasAllTags(h, groups, tagSel))
    // Sắp xếp CHỈ trong từng nhóm (thứ tự nhóm do user đặt, không đổi)
    const byName = (a: HostDto, b: HostDto): number => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' })
    return [...list].sort(
      sort === 'za' ? (a, b) => byName(b, a) : sort === 'recent' ? (a, b) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0) || byName(a, b) : byName
    )
  }, [hosts, groups, query, onlyFav, tagSel, sort, favIds])

  // Khi KHÔNG tìm kiếm: hiện cả group RỖNG (để đổi tên/xoá được — trước đây group không host
  // bị ẩn hoàn toàn nên kẹt luôn). Khi đang tìm kiếm thì chỉ hiện group có host khớp cho gọn.
  // Cùng hàm thuần với trang Hosts của theme Navigator — hai chỗ không lệch nhau.
  const sections = useMemo(
    () => groupHostSections(groups, filtered, !query.trim() && !filtersOn),
    [filtered, groups, query, filtersOn]
  )

  // Host đã ghim (tôn trọng cả ô tìm kiếm); hiện ở mục "Yêu thích" đầu danh sách.
  const favHosts = useMemo(() => filtered.filter((h) => favIds.includes(h.id)), [filtered, favIds])

  /**
   * Đang tìm kiếm thì MỌI mục mở hết, bỏ qua trạng thái gập: tìm ra một host rồi lại giấu nó
   * trong một group đang gập là biến ô tìm thành vô dụng đúng lúc cần nó nhất.
   */
  const searching = query.trim() !== '' || filtersOn
  const groupsWithHosts = useMemo(() => groups.filter((g) => hosts.some((h) => h.groupId === g.id)), [groups, hosts])
  const allCollapsed = groupsWithHosts.length > 0 && groupsWithHosts.every((g) => collapsedIds.includes(g.id))

  /**
   * "Kết nối gần đây" chỉ hiện những gì KHÔNG có ở danh sách trên — thực tế mục này lặp lại
   * gần hết danh sách host (mở một host đã lưu là một dòng history trỏ về chính nó), nên tám
   * dòng cuối chỉ nhắc lại tám dòng ở trên và đẩy danh sách thật ra khỏi màn hình. Giá trị
   * thật của nó là quick-connect chưa lưu thành host.
   */
  const recent = useMemo(
    () => unseenHistory(history, filtered.map((h) => h.id), RECENT_LIMIT),
    [history, filtered]
  )

  // Đang lọc "chỉ ghim" thì cả danh sách ĐÃ là máy ghim: khối "Yêu thích" chỉ lặp lại y nguyên
  const blocks = useMemo(
    () => visibleSidebarBlocks(blockOrder, blockEnabled).filter((b) => !(onlyFav && b === 'favorites')),
    [blockOrder, blockEnabled, onlyFav]
  )
  // Số trên chip ★ = máy ghim KHỚP các bộ lọc khác (ô tìm + nhãn); đếm cả kho thì chip ghi 2 mà danh sách chỉ ra 1
  const favMatching = useMemo(() => {
    let list = filterHosts(hosts, query).filter((h) => favIds.includes(h.id))
    if (tagSel.length > 0) list = list.filter((h) => hostHasAllTags(h, groups, tagSel))
    return list.length
  }, [hosts, groups, query, tagSel, favIds])

  const snippets = useDataStore((s) => s.snippets)
  const tunnels = useDataStore((s) => s.tunnels)
  const workspaces = useWorkspacesStore((s) => s.workspaces)

  /**
   * Số hiện cạnh tên khối khi khối đang GẬP — gập rồi thì con số là thứ duy nhất còn nói được
   * "trong đây có gì". `groups` không có số vì nó không phải một khối gập chung.
   */
  const blockCounts: Partial<Record<SidebarBlockId, number>> = {
    favorites: favHosts.length,
    tunnels: tunnels.length,
    snippets: snippets.length,
    workspaces: workspaces.length,
    recent: recent.length
  }

  const openHostEditor = (host: HostDto, duplicate = false): void => setModal({ kind: 'host', host, duplicate })
  const openNotes = (host: HostDto): void => setModal({ kind: 'notes', host })

  const connectQuick = (): void => {
    if (!isQuick) return
    void openQuick(query.trim())
    setQuery('')
  }

  const runImport = async (): Promise<void> => {
    // ToolsMenu tự đóng trước khi chạy action — không cần setMenuOpen ở đây nữa.
    const result = await window.infra.importer.sshConfig()
    if (!result) return
    await refreshAll()
    const push = useToastsStore.getState().push
    push(`Đã import ${result.hostsImported} hosts, ${result.keysImported} keys vào group "${result.groupName}"`, 'info')
    for (const warning of result.warnings.slice(0, 3)) push(warning)
  }

  // Thu gọn: chỉ còn thanh hẹp với nút mở lại — vùng làm việc chiếm phần còn lại.
  if (sidebarCollapsed) {
    return (
      <div className="border-edge bg-panel flex w-8 shrink-0 flex-col items-center border-r py-1.5 select-none">
        <button
          className="text-muted hover:bg-hover hover:text-content rounded px-1.5 py-1 text-sm leading-none"
          title={`${t('sidebar.expand')} (Ctrl+Shift+H)`}
          aria-label={t('sidebar.expand')}
          onClick={toggleSidebar}
        >
          »
        </button>
        <div className="flex-1" />
        {/* Thu gọn là mất luôn hàng nút đáy sidebar (⋯, ⓘ) — Cài đặt phải còn một đường
            vào nhìn thấy được, neo ở góc dưới đúng vị trí quen của nó lúc chưa thu gọn. */}
        <button
          className="text-muted hover:bg-hover hover:text-content rounded px-1.5 py-1 text-sm leading-none"
          title={t('settings.title')}
          aria-label={t('settings.title')}
          onClick={() => openAppModal('settings')}
        >
          ⚙
        </button>
      </div>
    )
  }

  return (
    <div
      // Nhân vật thỉnh thoảng ló lên chào ở cột này (useVrmPeek) — nhúng trong SidePanel thì trùng khung, vô hại
      data-vrm-peek
      className={
        fluid
          ? // `min-h-0 flex-1` là phần BẮT BUỘC, không phải trang trí: nhúng vào panel Workbench thì
            // cha là một flex-col, mà mặc định `min-height:auto` của flex item cho con cao bằng nội
            // dung → khu danh sách bên dưới (`flex-1 overflow-y-auto`) không có trần nào để cuộn,
            // nên fleet nhiều host thì các host cuối TRÀN ra khỏi panel và không cách nào tới được.
            // Nhánh không-fluid không cần vì nó là con trực tiếp của `flex min-h-0 flex-1` ở App.
            '@container flex h-full min-h-0 w-full min-w-0 flex-1 flex-col select-none'
          : 'ui-sidebar @container border-edge bg-panel flex w-60 shrink-0 flex-col border-r select-none'
      }
    >
      <div className="shrink-0 px-2.5 pt-2.5 pb-2">
        {/* ── Khu "Quản lý máy chủ": tiêu đề + nút Thêm ở ĐẦU cột cho dễ thấy (trước nằm lẫn ở
            hàng nút đáy), rồi Nhập / Xuất / Quét mạng. Gập được bằng ^ khi chỉ cần danh sách. */}
        <div className="flex items-center gap-2 px-0.5">
          <span className="text-accent shrink-0">
            <NavGlyph id="hosts" size={18} />
          </span>
          <span className="text-content min-w-0 flex-1 truncate text-[13px] font-semibold">{t('sidebar.manageTitle')}</span>
          <button
            className="text-subtle hover:bg-hover hover:text-content shrink-0 rounded-md p-1 leading-none"
            title={actionsCollapsed ? t('sidebar.manageShow') : t('sidebar.manageHide')}
            aria-label={actionsCollapsed ? t('sidebar.manageShow') : t('sidebar.manageHide')}
            aria-expanded={!actionsCollapsed}
            onClick={toggleActions}
          >
            <NavGlyph id={actionsCollapsed ? 'chevronDown' : 'chevronUp'} size={14} />
          </button>
          {/* Trong panel Workbench thì « nằm ở dòng thương hiệu phía trên — không lặp lại ở đây */}
          {!fluid && (
            <button
              className="text-subtle hover:bg-hover hover:text-content shrink-0 rounded px-1 py-1 text-sm leading-none"
              title={`${t('sidebar.collapse')} (Ctrl+Shift+H)`}
              aria-label={t('sidebar.collapse')}
              onClick={toggleSidebar}
            >
              «
            </button>
          )}
        </div>

        {!actionsCollapsed && (
          <div className="mt-2.5 space-y-2">
            {/* Nút tách đôi: phần lớn = thêm host SSH (việc hay làm nhất), ▾ = chọn loại khác / nhóm */}
            <div ref={addRef} className="relative flex">
              <button
                className="bg-accent hover:bg-accent-hover flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-l-lg py-2 text-xs font-semibold text-white"
                style={{ boxShadow: '0 0 14px color-mix(in srgb, var(--c-accent) 40%, transparent)' }}
                onClick={() => setModal({ kind: 'host', host: null })}
              >
                <NavGlyph id="plus" size={14} />
                <span className="truncate">{t('sidebar.addHostBig')}</span>
              </button>
              <button
                className={`bg-accent hover:bg-accent-hover shrink-0 rounded-r-lg border-l border-white/25 px-2.5 text-white ${
                  addMenuOpen ? 'bg-accent-hover' : ''
                }`}
                title={t('sidebar.addMore')}
                aria-label={t('sidebar.addMore')}
                aria-haspopup="menu"
                aria-expanded={addMenuOpen}
                onClick={() => setAddMenuOpen((v) => !v)}
              >
                <NavGlyph id="chevronDown" size={14} />
              </button>
              {addMenuOpen && (
                <div role="menu" className="border-edge bg-panel absolute inset-x-0 top-full z-40 mt-1 rounded-lg border p-1 shadow-xl">
                  {ADD_TYPES.map((a) => (
                    <MenuRow
                      key={a.protocol}
                      icon={<NavGlyph id={a.glyph} size={15} />}
                      label={t(a.labelKey)}
                      onClick={() => {
                        setAddMenuOpen(false)
                        setModal({ kind: 'host', host: null, protocol: a.protocol })
                      }}
                    />
                  ))}
                  <div className="border-edge my-1 border-t" />
                  <MenuRow
                    icon={<GroupFolderIcon />}
                    label={t('sidebar.addGroup')}
                    onClick={() => {
                      setAddMenuOpen(false)
                      setModal({ kind: 'group', group: null })
                    }}
                  />
                </div>
              )}
            </div>

            <div className="relative grid grid-cols-3 gap-1.5">
              <SideAction
                ref={importBtnRef}
                glyph="import"
                label={t('sidebar.import')}
                title={t('sidebar.importTip')}
                active={importOpen}
                onClick={() => setImportOpen((v) => !v)}
              />
              <SideAction glyph="export" label={t('sidebar.export')} title={t('features.dExport')} onClick={() => openAppModal('export-hosts')} />
              <SideAction glyph="scan" label={t('sidebar.scan')} title={t('sidebar.scanTip')} onClick={() => useUiStore.getState().openNetTool('scan')} />
              {/* Menu Nhập rộng bằng cả hàng (ô nút chỉ 1/3 — tên nguồn dài sẽ bị cắt) */}
              {importOpen && (
                <div ref={importMenuRef} role="menu" className="border-edge bg-panel absolute inset-x-0 top-full z-40 mt-1 rounded-lg border p-1 shadow-xl">
                  <MenuRow
                    icon={<NavGlyph id="snippets" size={15} />}
                    label={t('sidebar.importSshConfig')}
                    onClick={() => {
                      setImportOpen(false)
                      void runImport()
                    }}
                  />
                  <MenuRow
                    icon={<NavGlyph id="windows" size={15} />}
                    label={t('sidebar.importClients')}
                    onClick={() => {
                      setImportOpen(false)
                      openAppModal('client-import')
                    }}
                  />
                  <MenuRow
                    icon={<NavGlyph id="cloud" size={15} />}
                    label={t('sidebar.importCloud')}
                    onClick={() => {
                      setImportOpen(false)
                      openAppModal('do-import')
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Ô tìm: icon tuỳ chọn danh sách nằm TRONG ô (tách bằng vạch), như các điều khiển của
            riêng danh sách — gập/mở tất cả nhóm và bố cục cột. */}
        <div className="ui-field border-edge bg-input/80 focus-within:border-accent mt-2.5 flex items-center rounded-lg border">
          <label className="text-subtle flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-1 pl-2.5">
            <SearchIcon />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (isQuick) connectQuick()
                  else if (filtered.length === 1) void openSsh(filtered[0]!.id)
                }
              }}
              placeholder={t('sidebar.searchPlaceholder')}
              className="text-content placeholder-subtle w-full min-w-0 flex-1 bg-transparent text-xs outline-none"
            />
          </label>
          {/* Gập/mở TẤT CẢ nhóm. Chỉ hiện khi thật sự có nhiều nhóm (dưới 3 thì gập tay nhanh hơn
              đi tìm nút), và ẩn khi đang tìm kiếm vì lúc đó mọi nhóm mở hết bất chấp trạng thái
              gập → nút sẽ không có tác dụng thấy được. */}
          {!searching && groupsWithHosts.length >= 3 && (
            <button
              className="text-subtle hover:bg-hover hover:text-content shrink-0 rounded px-1 py-1 leading-none"
              title={allCollapsed ? t('sidebar.expandAll') : t('sidebar.collapseAll')}
              aria-label={allCollapsed ? t('sidebar.expandAll') : t('sidebar.collapseAll')}
              onClick={() => setAllCollapsed(groupsWithHosts.map((g) => g.id), !allCollapsed)}
            >
              <ChevronsIcon collapsed={allCollapsed} />
            </button>
          )}
          <span className="bg-edge mx-0.5 h-4 w-px shrink-0" />
          {/* Cấu hình BỐ CỤC cột (khối nào hiện, thứ tự ra sao) */}
          <button
            className={`hover:bg-hover mr-1 shrink-0 rounded px-1 py-1 leading-none ${
              layoutOpen ? 'text-accent' : 'text-subtle hover:text-content'
            }`}
            title={t('sidebar.layoutTitle')}
            aria-label={t('sidebar.layoutTitle')}
            aria-expanded={layoutOpen}
            onClick={() => setLayoutOpen((v) => !v)}
          >
            <NavGlyph id="sliders" size={15} />
          </button>
        </div>
        {layoutOpen && <SidebarLayoutPanel onClose={() => setLayoutOpen(false)} />}
        <SidebarFilterBar
          hosts={hosts}
          groups={groups}
          total={hosts.length}
          onlyFav={onlyFav}
          favCount={favMatching}
          tags={tagSel}
          sort={sort}
          onClear={() => {
            setOnlyFav(false)
            setTagSel([])
          }}
          onToggleFav={() => setOnlyFav((v) => !v)}
          onTags={setTagSel}
          onSort={(s) => {
            setSort(s)
            localStorage.setItem(SORT_KEY, s)
          }}
        />
        {isQuick && (
          <button
            className="border-accent/40 bg-accent-soft/40 text-accent-fg hover:bg-accent-soft/60 mt-1.5 flex w-full items-center gap-1.5 rounded border px-2.5 py-1.5 text-left text-xs"
            onClick={connectQuick}
          >
            <span className="text-accent">→</span> {t('sidebar.connectTo', { target: query.trim() })}
          </button>
        )}
      </div>

      {/* Lề ngang để thật nhỏ ở mọi lớp (cột, thẻ nhóm, dòng host): cột hẹp, chỗ dành cho tên máy và địa chỉ */}
      <div className="ui-side-scroll min-h-0 flex-1 overflow-y-auto px-0.5 pb-2">
        {/* Bố cục theo KHỐI: thứ tự và bật/tắt do user đặt (hộp ⚙ ở hàng ô tìm). Mặc định đúng
            bằng bố cục cũ — Yêu thích → nhóm host → Gần đây — nên ai không đụng gì thì không
            thấy khác gì. Khối "nhóm host" là khối đặc biệt duy nhất: nó tự chứa nhiều section
            (mỗi group một cái) nên không bọc trong một header gập chung. */}
        {blocks.map((blockId) => {
          if (blockId === 'groups') return <div key="groups">{renderGroups()}</div>
          const collapsed = blockCollapsed.includes(blockId)
          return (
            <SidebarBlock
              key={blockId}
              id={blockId}
              collapsed={collapsed}
              onToggle={() => toggleBlockCollapsed(blockId)}
              count={blockCounts[blockId]}
            >
              {blockId === 'favorites' &&
                (favHosts.length === 0 ? (
                  <p className="text-subtle px-2 py-1 text-[10px] italic">{t('sidebar.blockNoFavorites')}</p>
                ) : (
                  favHosts.map((host) => (
                    <HostRow
                      key={`fav-${host.id}`}
                      host={host}
                      color={groups.find((g) => g.id === host.groupId)?.color ?? null}
                      onEdit={openHostEditor}
                      onNotes={openNotes}
                    />
                  ))
                ))}
              {blockId === 'tunnels' && <TunnelsBlock />}
              {blockId === 'snippets' && <SnippetsBlock />}
              {blockId === 'workspaces' && <WorkspacesBlock />}
              {blockId === 'recent' && renderRecent()}
            </SidebarBlock>
          )
        })}

        {blocks.length === 0 && (
          <p className="text-subtle px-2 py-6 text-center text-[11px] leading-relaxed">
            {t('sidebar.blockAllOff')}
          </p>
        )}
      </div>

      <div className="border-edge relative flex shrink-0 gap-1.5 border-t p-2" ref={menuRef}>
        {/* "Thêm host" đã lên đầu cột; chỗ này nhường cho Kết nối nhanh — trước chỉ có cách gõ
            user@host vào ô tìm, một lối không ai đoán ra nếu không đọc hướng dẫn. */}
        <button
          ref={quickBtnRef}
          className={`ui-btn border-edge-strong hover:bg-hover flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded border px-2 py-1 text-xs font-medium ${
            quickOpen ? 'border-accent text-content' : 'text-muted'
          }`}
          aria-expanded={quickOpen}
          onClick={() => setQuickOpen((v) => !v)}
        >
          <span className="text-warning shrink-0">
            <NavGlyph id="bolt" size={13} />
          </span>
          <span className="truncate">{t('sidebar.quickConnect')}</span>
        </button>
        <button
          className="ui-btn border-edge-strong text-muted hover:bg-hover flex min-w-0 shrink-0 items-center justify-center gap-1.5 rounded border px-2 py-1 text-xs font-medium @min-[290px]:flex-1"
          onClick={() => openAppModal('keys')}
          title={t('sidebar.keys')}
        >
          <NavGlyph id="keys" size={13} />
          <span className="hidden truncate @min-[290px]:inline">{t('sidebar.keys')}</span>
        </button>
        {/* Trợ giúp có nút riêng chứ không chỉ nằm trong ⋯: nó là thứ người ta tìm khi đang bí,
            lúc đó bắt mở thêm một menu để tìm là sai. Theme Workbench đã có ? trên thanh icon. */}
        {!fluid && (
          <Button className="!px-2 !py-1 !text-xs" onClick={() => openAppModal('help')} title={t('help.title')}>
            ⓘ
          </Button>
        )}
        {quickOpen && (
          <QuickConnectBox
            boxRef={quickBoxRef}
            recent={recent.map((r) => ({ id: r.id, target: r.target, hostId: r.hostId ?? null }))}
            onConnect={(target, hostId) => {
              setQuickOpen(false)
              if (hostId) void openSsh(hostId)
              else void openQuick(target)
            }}
          />
        )}
        <Button className="!px-2 !py-1 !text-xs" onClick={() => setMenuOpen((v) => !v)} title={t('sidebar.moreTools')}>
          ⋯
        </Button>
        {/* Menu chia nhóm + có ô tìm — xem ToolsMenu. Nó neo theo HÀNG NÚT này (`relative` ở
            div cha, không phải quanh riêng nút `⋯`): neo quanh nút thì menu rộng 240px sẽ thò
            ra ngoài mép trái cửa sổ, vì nút nằm sát mép phải một cột cũng chỉ rộng 240px.
            Local dev KHÔNG ở menu: nó là "khu vực sản phẩm khác" (môi trường dev local, không
            phải SSH) → sống ở tab "Tất cả tính năng" và lưới công cụ Dashboard. */}
        <ToolsMenu
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          actions={[
            { id: 'create-group', labelKey: 'menu.createGroup', run: () => setModal({ kind: 'group', group: null }) },
            { id: 'import-ssh-config', labelKey: 'menu.import', run: () => void runImport() },
            {
              id: 'import-clients',
              labelKey: 'menu.clientImport',
              // Nhãn rút gọn không còn tên client nào, mà đó lại là từ người ta gõ khi tìm
              keywords: 'PuTTY MobaXterm WinSCP Termius',
              run: () => useUiStore.getState().setModal('client-import')
            }
          ]}
        />
      </div>

      {modal?.kind === 'host' && (
        <HostEditorModal
          host={modal.host}
          duplicate={modal.duplicate}
          defaultProtocol={modal.protocol}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === 'group' && <GroupEditorModal group={modal.group} onClose={() => setModal(null)} />}
      {modal?.kind === 'notes' && (
        <NotesModal
          host={modal.host}
          onEdit={() => setModal({ kind: 'host', host: modal.host })}
          onClose={() => setModal(null)}
        />
      )}
      {deletingGroup && (
        <ConfirmModal
          title={t('group.delete')}
          message={
            <>
              {t('group.deleteMsg', { name: deletingGroup.name })}
              {hosts.some((h) => h.groupId === deletingGroup.id) && (
                <span className="text-warning mt-2 block text-xs">{t('group.deleteHostsNote')}</span>
              )}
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
    </div>
  )

  function renderGroups(): ReactNode {
    return (
      <>
        {sections.map((section) => {
          // Đang tìm kiếm thì mở hết, bất kể trạng thái gập đã lưu
          const collapsed = !searching && isGroupCollapsed(collapsedIds, section.group?.id ?? null)
          const canCollapse = section.group !== null && !searching
          return (
          <div
            key={section.group?.id ?? '__ungrouped__'}
            className="ui-grp"
            style={section.group?.color ? ({ '--grp': section.group.color } as CSSProperties) : undefined}
          >
            {/* ⚠️ Header là <div> chứ KHÔNG phải <button>: nó đã chứa 3 nút con (mở nhóm/sửa/xoá)
                và <button> lồng <button> là HTML không hợp lệ — trình duyệt tự gỡ lồng, mất nút
                con. Phần bấm-để-gập là nút riêng chiếm khoảng tên. */}
            <div className="ui-grp-head group/header flex items-center gap-1">
              {canCollapse ? (
                <button
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  onClick={() => toggleGroup(section.group!.id)}
                  title={collapsed ? t('sidebar.expandSection') : t('sidebar.collapseSection')}
                  aria-expanded={!collapsed}
                >
                  <Chevron open={!collapsed} />
                  {/* Thư mục tô màu nhận diện group (đặt trong group editor) */}
                  <GroupFolderIcon color={section.group?.color} />
                  <span className="ui-grp-name min-w-0 flex-1 truncate">
                    {section.group?.name}
                  </span>
                  {section.group?.production && <span className="ui-grp-env">PROD</span>}
                  <CountBadge n={section.hosts.length} />
                </button>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  {/* Chỗ của mũi tên gập — mục "Khác" không gập được nhưng vẫn thẳng cột với nhóm */}
                  <span className="w-[9px] shrink-0" />
                  <GroupFolderIcon color={section.group?.color} />
                  <span className="ui-grp-name min-w-0 flex-1 truncate">
                    {section.group?.name ?? (groups.length > 0 ? t('sidebar.other') : t('sidebar.global'))}
                  </span>
                  <CountBadge n={section.hosts.length} />
                </div>
              )}
              {/* Ba việc của group (mở cả nhóm / sửa / xoá) gom vào MỘT dấu `⋯`: ba icon hiện
                  lúc hover vừa chen với số host vừa bắt phải nhắm đúng một ô 11px, và cái nút
                  xoá thì nằm ngay cạnh hai nút vô hại. */}
              {(section.group !== null || section.hosts.length > 1) && (
                <GroupMenuButton
                  open={groupMenuId === (section.group?.id ?? '__ungrouped__')}
                  onToggle={() =>
                    setGroupMenuId((cur) => {
                      const id = section.group?.id ?? '__ungrouped__'
                      return cur === id ? null : id
                    })
                  }
                  onOpenAll={
                    section.hosts.length > 1 ? () => void openSshGroup(section.hosts.map((h) => h.id)) : undefined
                  }
                  hostCount={section.hosts.length}
                  onEdit={section.group ? () => setModal({ kind: 'group', group: section.group }) : undefined}
                  onDelete={section.group ? () => setDeletingGroup(section.group) : undefined}
                  alwaysVisible
                />
              )}
            </div>
            {collapsed ? null : section.group && section.hosts.length === 0 ? (
              <p className="text-subtle px-3 py-2 text-[10px] italic">{t('sidebar.groupEmpty')}</p>
            ) : (
              <div className="ui-grp-body">
                {section.hosts.map((host) => (
                  <HostRow
                    key={host.id}
                    host={host}
                    color={section.group?.color ?? null}
                    onEdit={openHostEditor}
                    onNotes={openNotes}
                  />
                ))}
              </div>
            )}
          </div>
          )
        })}

        {hosts.length === 0 && (
          <p className="text-subtle px-2 py-6 text-center text-[11px] leading-relaxed">
            {t('sidebar.empty')}
          </p>
        )}
        {hosts.length > 0 && filtered.length === 0 && filtersOn && (
          <div className="text-subtle px-2 py-6 text-center text-[11px] leading-relaxed">
            {t('sidebar.f.noMatch')}
            <button
              type="button"
              className="text-accent mt-1 block w-full hover:underline"
              onClick={() => {
                setOnlyFav(false)
                setTagSel([])
              }}
            >
              {t('sidebar.f.reset')}
            </button>
          </div>
        )}
      </>
    )
  }

  /** Khối "Gần đây" — chỉ target chưa lưu thành host (xem `unseenHistory`). */
  function renderRecent(): ReactNode {
    if (recent.length === 0) return <p className="text-subtle px-2 py-1 text-[10px] italic">{t('sidebar.blockNoRecent')}</p>
    return (
      <>
        {recent.map((entry) => (
          <button
            key={entry.id}
            className="text-muted hover:bg-hover hover:text-content block w-full truncate rounded px-2 py-1 text-left text-[11px]"
            onClick={() => {
              if (entry.hostId) void openSsh(entry.hostId)
              else void openQuick(entry.target.replace(/:22$/, ''))
            }}
          >
            {entry.target}
          </button>
        ))}
      </>
    )
  }
}

/**
 * Nhãn + màu của từng khối. Khối "Yêu thích" giữ nguyên bộ màu vàng có viền đã quen; các khối
 * khác dùng header phẳng giống group để không có bốn hộp màu chồng nhau trong một cột 240px.
 */
const BLOCK_META: Record<
  SidebarBlockId,
  { titleKey: I18nKey; icon: string; tinted?: boolean }
> = {
  favorites: { titleKey: 'sidebar.favorites', icon: '★', tinted: true },
  groups: { titleKey: 'sidebar.blockGroups', icon: '🗂' },
  tunnels: { titleKey: 'sidebar.blockTunnels', icon: '🔀' },
  snippets: { titleKey: 'sidebar.blockSnippets', icon: '📝' },
  workspaces: { titleKey: 'sidebar.blockWorkspaces', icon: '🗂' },
  recent: { titleKey: 'sidebar.recentUnsaved', icon: '🕒' }
}

/** Vỏ chung của một khối sidebar: header bấm-để-gập + nội dung. */
function SidebarBlock({
  id,
  collapsed,
  onToggle,
  count,
  children
}: {
  readonly id: SidebarBlockId
  readonly collapsed: boolean
  readonly onToggle: () => void
  /** Số hiện cạnh tên khi GẬP — gập rồi thì nó là thứ duy nhất còn nói "trong đây có gì". */
  readonly count?: number
  readonly children: ReactNode
}) {
  const t = useT()
  const meta = BLOCK_META[id]
  return (
    <div className="mb-2">
      <button
        className={`ui-side-head flex w-full items-center gap-1.5 rounded-md px-1 py-1.5 text-left ${
          meta.tinted ? 'hover:bg-warning/10' : 'hover:bg-hover'
        }`}
        onClick={onToggle}
        title={collapsed ? t('sidebar.expandSection') : t('sidebar.collapseSection')}
        aria-expanded={!collapsed}
      >
        <Chevron open={!collapsed} />
        {meta.tinted && (
          <span className="text-warning shrink-0">
            <StarIcon filled />
          </span>
        )}
        <span
          className={`min-w-0 flex-1 truncate text-[11.5px] font-semibold tracking-wide uppercase ${
            meta.tinted ? 'text-warning' : 'text-content'
          }`}
        >
          {meta.tinted ? t(meta.titleKey) : `${meta.icon} ${t(meta.titleKey)}`}
        </span>
        {count !== undefined && <CountBadge n={count} tone={meta.tinted ? 'warning' : undefined} />}
      </button>
      {!collapsed && <TreeGuide color={meta.tinted ? 'var(--c-warning)' : null}>{children}</TreeGuide>}
    </div>
  )
}

/**
 * Vạch dọc nối các dòng con với header của chúng (kiểu cây thư mục), cho các KHỐI không có thẻ bao
 * (Yêu thích, Tunnels…). Thẻ nhóm host không dùng: vạch màu bên trái thẻ (`.ui-grp-body`) đã nói
 * "những máy này thuộc nhóm kia" mà không tốn thêm một nấc thụt vào.
 */
function TreeGuide({ color, children }: { readonly color: string | null; readonly children: ReactNode }) {
  return (
    <div
      className="ml-1 border-l pl-0.5"
      style={{ borderColor: color ? `color-mix(in srgb, ${color} 80%, transparent)` : 'var(--c-edge)' }}
    >
      {children}
    </div>
  )
}

function openAppModal(kind: AppModal): void {
  useUiStore.getState().setModal(kind)
}

/** Số mục trong ô viền nhỏ cạnh tên nhóm/khối — luôn hiện, gập hay mở đều đọc được "bao nhiêu". */
function CountBadge({ n, tone }: { readonly n: number; readonly tone?: 'warning' }) {
  return (
    <span
      className={`shrink-0 rounded-md border px-1.5 text-[10px] leading-4 font-medium tabular-nums ${
        tone === 'warning' ? 'border-warning/40 bg-warning/10 text-warning' : 'border-edge bg-input/80 text-muted'
      }`}
    >
      {n}
    </span>
  )
}

/** Một ô của hàng Nhập / Xuất / Quét mạng: icon nét + nhãn, viền mảnh. */
function SideAction({
  ref,
  glyph,
  label,
  title,
  active = false,
  onClick
}: {
  readonly ref?: RefObject<HTMLButtonElement | null>
  readonly glyph: string
  readonly label: string
  readonly title: string
  readonly active?: boolean
  readonly onClick: () => void
}) {
  return (
    <button
      ref={ref}
      type="button"
      title={title}
      aria-expanded={active || undefined}
      onClick={onClick}
      className={`hover:bg-hover hover:text-content flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg border px-0.5 py-1.5 text-[10.5px] font-medium @min-[320px]:flex-row @min-[320px]:gap-1.5 @min-[320px]:px-1.5 @min-[320px]:text-[11px] ${
        active ? 'border-accent text-content bg-accent/10' : 'border-edge-strong text-muted'
      }`}
    >
      <span className="shrink-0">
        <NavGlyph id={glyph} size={14} />
      </span>
      <span className="max-w-full truncate">{label}</span>
    </button>
  )
}

/**
 * Hộp "Kết nối nhanh" mở lên trên hàng nút đáy: gõ user@host[:port] rồi Enter, hoặc bấm lại một
 * đích quick-connect gần đây (chỉ những đích CHƯA lưu thành host — host đã lưu thì có sẵn ở danh
 * sách). Không lưu gì: muốn giữ lại thì dùng "Thêm máy chủ".
 */
function QuickConnectBox({
  boxRef,
  recent,
  onConnect
}: {
  readonly boxRef: RefObject<HTMLDivElement | null>
  readonly recent: readonly { id: string; target: string; hostId: string | null }[]
  readonly onConnect: (target: string, hostId: string | null) => void
}) {
  const t = useT()
  const [value, setValue] = useState('')
  const [tried, setTried] = useState(false)
  const target = value.trim()
  const valid = QUICK_PATTERN.test(target) || QUICK_PORT_PATTERN.test(target)
  const submit = (): void => {
    setTried(true)
    if (valid) onConnect(target, null)
  }
  return (
    <div
      ref={boxRef}
      className="border-edge bg-panel absolute inset-x-2 bottom-full z-40 mb-1.5 rounded-lg border p-2.5 shadow-xl"
    >
      <div className="text-content mb-0.5 flex items-center gap-1.5 text-xs font-semibold">
        <span className="text-warning">
          <NavGlyph id="bolt" size={13} />
        </span>
        {t('sidebar.quickConnect')}
      </div>
      <p className="text-subtle mb-2 text-[10.5px] leading-snug">{t('sidebar.quickConnectHint')}</p>
      <div className="flex gap-1.5">
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
          placeholder={t('sidebar.quickConnectPh')}
          spellCheck={false}
          className="ui-field border-edge bg-input/80 focus:border-accent text-content placeholder-subtle min-w-0 flex-1 rounded-md border px-2 py-1.5 font-mono text-[11px] outline-none"
        />
        <button
          type="button"
          disabled={!target}
          onClick={submit}
          className="bg-accent hover:bg-accent-hover shrink-0 rounded-md px-2.5 text-[11px] font-semibold text-white disabled:opacity-40"
        >
          {t('sidebar.quickConnectGo')}
        </button>
      </div>
      {tried && target !== '' && !valid && <p className="text-warning mt-1.5 text-[10.5px]">{t('sidebar.quickConnectInvalid')}</p>}
      {recent.length > 0 && (
        <div className="border-edge mt-2 border-t pt-1.5">
          <div className="text-subtle px-1 pb-1 text-[10px] font-semibold tracking-wide uppercase">{t('sidebar.recentUnsaved')}</div>
          {recent.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onConnect(r.target.replace(/:22$/, ''), r.hostId)}
              className="text-muted hover:bg-hover hover:text-content block w-full truncate rounded px-1.5 py-1 text-left font-mono text-[11px]"
            >
              {r.target}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Một dòng host trong sidebar (dùng chung cho mục Yêu thích lẫn các group). */
function HostRow({
  host,
  color,
  onEdit,
  onNotes
}: {
  host: HostDto
  /** Màu nhận diện group (viền trái) — null = không tô. */
  color?: string | null
  onEdit: (host: HostDto, duplicate?: boolean) => void
  onNotes: (host: HostDto) => void
}) {
  const t = useT()
  const openSsh = useTabsStore((s) => s.openSsh)
  const splitSsh = useTabsStore((s) => s.splitSsh)
  const openSftp = useTabsStore((s) => s.openSftp)
  const openVnc = useTabsStore((s) => s.openVnc)
  const openRdp = useRdpStore((s) => s.open)
  const favorite = useFavoritesStore((s) => s.ids.includes(host.id))
  const toggleFav = useFavoritesStore((s) => s.toggle)
  // F39: trạng thái watcher nền (chấm xanh/đỏ) — undefined khi watcher tắt/chưa check
  const watch = useWatcherStore((s) => s.statuses[host.id])
  const isRemoteDesktop = host.protocol === 'vnc' || host.protocol === 'rdp'
  const openHost = (): void => {
    if (host.protocol === 'vnc') void openVnc(host.id)
    else if (host.protocol === 'rdp') void openRdp(host.id)
    else void openSsh(host.id)
  }
  const dotClass =
    watch === undefined
      ? 'bg-subtle group-hover:bg-success'
      : watch.ok
        ? 'bg-success'
        : 'bg-danger'
  return (
    <div
      className="ui-side-row group hover:bg-hover flex cursor-pointer items-center gap-1.5 rounded-md py-1.5 pr-0.5 pl-1"
      onClick={openHost}
      title={`${host.username ?? '(group)'}@${host.hostname}:${host.port}${host.jumpChain?.length ? ` (qua ${host.jumpChain.length} jump)` : ''}${
        watch ? `\n${watch.ok ? `✓ ${t('watcher.up', { ms: watch.latencyMs ?? 0 })}` : `✗ ${t('watcher.down')}`}` : ''
      }`}
    >
      {/* Ô máy chủ màu nhóm; chấm trạng thái watcher (xanh/đỏ) gắn ở góc dưới phải của nó */}
      <span className="relative shrink-0">
        <HostGlyph color={color} />
        <span className={`ring-panel absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2 ${dotClass}`} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-content flex items-center gap-1 text-xs font-medium">
          <span className="truncate">{host.label}</span>
          {/* Host được ghim: sao vàng hiện thường trực, NGAY SAU TÊN. Để ở cuối dòng thì nó đẩy nhãn
              vào trong, lệch khỏi cột nhãn của các host không ghim */}
          {favorite && (
            <button
              className="text-warning hover:bg-edge-strong shrink-0 rounded p-0.5"
              title={t('sidebar.unfavorite')}
              onClick={(e) => {
                e.stopPropagation()
                toggleFav(host.id)
              }}
            >
              <StarIcon filled />
            </button>
          )}
          {host.jumpChain?.length ? <span className="text-warning/80 shrink-0 text-[9px]">⛓{host.jumpChain.length}</span> : null}
          {/* Rê chuột thì các nút hành động chiếm chỗ: nhường cho tên host */}
          <HostTagChips host={host} inherited={false} short max={1} className="ml-auto group-hover:hidden" />
        </div>
        <div className="text-subtle truncate text-[10px]">
          {host.username ? `${host.username}@` : ''}
          {host.hostname}
        </div>
      </div>
      {/* Nhóm nút hành động: ẩn HẲN khi không hover (hidden) → tên host có đủ chỗ hiện full;
          chỉ hiện (flex) khi hover. Ghi chú cũng nằm trong đây → chỉ lộ khi hover. */}
      <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
        {!favorite && (
          <button
            className="text-subtle hover:bg-edge-strong hover:text-warning rounded p-1"
            title={t('sidebar.favorite')}
            onClick={(e) => {
              e.stopPropagation()
              toggleFav(host.id)
            }}
          >
            <StarIcon filled={false} />
          </button>
        )}
        {host.notes && (
          <button
            className="text-muted hover:bg-edge-strong hover:text-content rounded p-1"
            title={t('sidebar.viewNotes')}
            onClick={(e) => {
              e.stopPropagation()
              onNotes(host)
            }}
          >
            <NoteIcon />
          </button>
        )}
        {isRemoteDesktop ? (
          <button
            className="text-subtle hover:bg-edge-strong hover:text-content rounded p-1 text-xs"
            title={host.protocol === 'vnc' ? t('sidebar.openVnc') : t('sidebar.openRdp')}
            onClick={(e) => {
              e.stopPropagation()
              openHost()
            }}
          >
            🖥️
          </button>
        ) : (
          <>
            <button
              className="text-subtle hover:bg-edge-strong hover:text-warning rounded p-1"
              title={t('sidebar.splitHost')}
              onClick={(e) => {
                e.stopPropagation()
                void splitSsh(host.id)
              }}
            >
              <SplitIcon />
            </button>
            <button
              className="text-subtle hover:bg-edge-strong hover:text-content rounded p-1"
              title={t('sidebar.openSftp')}
              onClick={(e) => {
                e.stopPropagation()
                void openSftp(host.id)
              }}
            >
              <FolderIcon />
            </button>
          </>
        )}
        <button
          className="text-subtle hover:bg-edge-strong hover:text-content rounded p-1"
          title={t('sidebar.duplicateHost')}
          onClick={(e) => {
            e.stopPropagation()
            onEdit(host, true)
          }}
        >
          <CopyIcon />
        </button>
        <button
          className="text-subtle hover:bg-edge-strong hover:text-content rounded p-1"
          title={t('sidebar.editHost')}
          onClick={(e) => {
            e.stopPropagation()
            onEdit(host)
          }}
        >
          <PencilIcon />
        </button>
      </div>
    </div>
  )
}
