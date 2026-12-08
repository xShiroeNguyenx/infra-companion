import { useState, type ReactNode } from 'react'
import { TOOLS, TOOL_CATEGORIES, openTool, splitMenuLabel } from '../../lib/toolCatalog'
import { useDataStore } from '../../stores/data'
import { useTabsStore } from '../../stores/tabs'
import { useToastsStore } from '../../stores/toasts'
import { useUiStore, type WorkbenchPanel } from '../../stores/ui'
import { WORKBENCH_PANELS } from '../../features/workbench/workbench'
import { HistoryView } from '../../features/navigator/HistoryView'
import { Sidebar } from '../Sidebar'
import { WorkspacesBlock } from '../SidebarBlocks'
import { SnippetsPanel } from './SnippetsPanel'
import { TunnelsPanel } from './TunnelsPanel'
import { Button } from '../ui'
import { CategoryGlyph, Chevron, NavGlyph, SearchIcon } from '../icons'
import { useEventsStore } from '../../stores/events'
import { ACCENT_ACTIVE } from '../navStyle'
import { useT } from '../../i18n'

/**
 * Panel phụ của theme **Workbench** — cột cạnh activity bar, nội dung theo mục đang chọn.
 *
 *  · **Hosts** = chính `<Sidebar fluid />` của theme Infra (ô tìm, quick-connect, ★, nhóm gập, các
 *    khối, hàng nút đáy) — đây là phần đắt nhất và đã có sẵn, không viết lại;
 *  · **Tunnels / Snippets** = panel riêng (`TunnelsPanel` / `SnippetsPanel`): tìm, chip lọc, thẻ
 *    từng mục, menu ⋮; form tạo/sửa vẫn là của hộp tương ứng (mở thẳng vào form qua `formIntent`);
 *  · **Workspaces** = khối gọn của SidebarBlocks (không giới hạn 8 dòng)
 *    + nút *Quản lý…* mở modal đầy đủ để sửa/xoá — panel 260px không phải chỗ đặt form;
 *  · **Keys / Tools** = danh sách gọn viết ở đây; **History** = trang lịch sử có sẵn.
 *
 * **Kéo mép phải để đổi bề rộng** (200–520px, nhớ qua localStorage). Trong lúc kéo phủ một lớp
 * `fixed` lên toàn cửa sổ: không có nó thì xterm bên cạnh nuốt mousemove và thao tác kéo đứt
 * giữa chừng (cùng bẫy với kéo resize pane split).
 */
export function SidePanel() {
  const t = useT()
  const panel = useUiStore((s) => s.workbenchPanel)
  const width = useUiStore((s) => s.workbenchPanelWidth)
  const setWidth = useUiStore((s) => s.setWorkbenchPanelWidth)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  const [dragging, setDragging] = useState(false)
  const meta = WORKBENCH_PANELS.find((p) => p.id === panel)

  const startDrag = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    setDragging(true)
    const onMove = (ev: MouseEvent): void => setWidth(startW + ev.clientX - startX) // store tự kẹp min/max
    const onUp = (): void => {
      setDragging(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="border-edge relative flex shrink-0 flex-col border-r select-none" style={{ width }}>
      {panel === 'hosts' ? (
        <Sidebar fluid />
      ) : panel === 'tools' ? (
        // Công cụ: không có dòng tiêu đề như ảnh mẫu — dòng thương hiệu và ô đang sáng ở thanh icon
        // đã nói đang ở đâu; đóng panel bằng « ở dòng thương hiệu, bấm lại ô, hoặc Ctrl+Shift+H.
        <ToolsPanel />
      ) : panel === 'tunnels' ? (
        // Tunnels / Snippets có tiêu đề riêng (số đang chạy, mô tả, nút) nên không dùng dòng tiêu đề chung
        <TunnelsPanel />
      ) : panel === 'snippets' ? (
        <SnippetsPanel />
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-2 px-3 pt-2.5 pb-1">
            <span className="text-accent shrink-0">
              <NavGlyph id={panel} size={16} />
            </span>
            <span className="text-content min-w-0 flex-1 truncate text-[13px] font-semibold">{meta ? t(meta.titleKey) : ''}</span>
            <button
              className="text-subtle hover:bg-hover hover:text-content shrink-0 rounded-md px-1.5 py-0.5 text-base leading-none"
              title={`${t('sidebar.collapse')} (Ctrl+Shift+H)`}
              aria-label={t('sidebar.collapse')}
              onClick={toggleSidebar}
            >
              ×
            </button>
          </div>
          <PanelBody panel={panel} />
        </>
      )}

      {/* Tay kéo đổi bề rộng — đè lên mép phải 6px, sáng lên khi hover/kéo */}
      <div
        role="separator"
        aria-orientation="vertical"
        title={t('workbench.resize')}
        onMouseDown={startDrag}
        className={`hover:bg-accent/40 absolute inset-y-0 -right-[3px] z-10 w-1.5 cursor-col-resize ${
          dragging ? 'bg-accent/60' : ''
        }`}
      />
      {dragging && <div className="fixed inset-0 z-[60] cursor-col-resize" />}
    </div>
  )
}

function PanelBody({ panel }: { readonly panel: WorkbenchPanel }) {
  const setModal = useUiStore((s) => s.setModal)
  switch (panel) {
    case 'workspaces':
      return (
        <ListPanel onManage={() => setModal('workspaces')}>
          <WorkspacesBlock limit={Infinity} />
        </ListPanel>
      )
    case 'keys':
      return <KeysPanel />
    case 'history':
      return <HistoryView />
    case 'tools':
      return <ToolsPanel />
    default:
      return null
  }
}

/** Khối danh sách gọn + nút Quản lý… ở đáy (mở modal đầy đủ). */
function ListPanel({ children, onManage }: { readonly children: ReactNode; readonly onManage: () => void }) {
  const t = useT()
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">{children}</div>
      <PanelFooter>
        <Button className="w-full !py-1 !text-xs" onClick={onManage}>
          {t('dashboard.manage')}…
        </Button>
      </PanelFooter>
    </>
  )
}

function PanelFooter({ children }: { readonly children: ReactNode }) {
  return <div className="border-edge shrink-0 border-t p-2">{children}</div>
}

/** Danh sách SSH key gọn: tên + loại, nút copy public key hiện khi hover; sinh/import/xoá ở modal. */
function KeysPanel() {
  const t = useT()
  const keys = useDataStore((s) => s.keys)
  const setModal = useUiStore((s) => s.setModal)
  const push = useToastsStore((s) => s.push)
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {keys.length === 0 ? (
          <p className="text-subtle px-2 py-1 text-[10px] italic">{t('keys.none')}</p>
        ) : (
          keys.map((key) => (
            <div key={key.id} className="group hover:bg-hover flex items-center gap-2 rounded px-2 py-1">
              <span className="shrink-0 text-xs">🔑</span>
              <span className="min-w-0 flex-1">
                <span className="text-content block truncate text-[11px]">{key.label}</span>
                <span className="text-subtle block truncate font-mono text-[10px]">
                  {key.keyType}
                  {key.hasPassphrase ? ' · 🔒' : ''}
                </span>
              </span>
              <button
                className="text-subtle hover:bg-edge-strong hover:text-content shrink-0 rounded px-1 text-[10px] opacity-0 group-hover:opacity-100"
                title={t('keys.copyPub')}
                onClick={() => void navigator.clipboard.writeText(key.publicKey).then(() => push(t('keys.copiedPub'), 'info'))}
              >
                {t('keys.copyPub')}
              </button>
            </div>
          ))
        )}
      </div>
      <PanelFooter>
        <Button className="w-full !py-1 !text-xs" onClick={() => setModal('keys')}>
          {t('dashboard.manage')}…
        </Button>
      </PanelFooter>
    </>
  )
}

/**
 * Danh mục công cụ MỘT cột cho panel hẹp — cùng nguồn `TOOLS`/`TOOL_CATEGORIES` và cùng `openTool`
 * với menu `⋯`, lưới và tab Tất cả tính năng. Không dùng lại FeaturesTabView vì lưới của nó chia
 * cột theo bề rộng CỬA SỔ (breakpoint Tailwind), trong panel 260px sẽ ra 3 cột bé tí.
 */
function ToolsPanel() {
  const t = useT()
  const [query, setQuery] = useState('')
  // Mục đang sáng = công cụ đang hiện: tab của nó đang active, hoặc popup của nó đang mở
  const activeKind = useTabsStore((s) => s.tabs.find((tab) => tab.id === s.activeId)?.kind)
  const openModal = useUiStore((s) => s.modal)
  const unread = useEventsStore((s) => s.unread)
  // Nhóm đang gập — nhớ qua localStorage. Đang tìm thì mở hết: tìm ra mà giấu trong nhóm gập là vô dụng.
  const [folded, setFolded] = useState<string[]>(readFolded)
  const toggleFold = (id: string): void => {
    const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id]
    setFolded(next)
    localStorage.setItem(FOLDED_KEY, JSON.stringify(next))
  }
  const needle = query.trim().toLowerCase()
  const groups = TOOL_CATEGORIES.map((category) => ({
    category,
    tools: TOOLS.filter((tool) => tool.category === category.id)
      .map((tool) => ({ tool, ...splitMenuLabel(t(tool.menuKey)) }))
      .filter((entry) => !needle || entry.name.toLowerCase().includes(needle))
  })).filter((g) => g.tools.length > 0)

  return (
    <>
      <div className="shrink-0 px-2.5 pt-1.5 pb-2">
        <label className="border-edge bg-input/80 focus-within:border-accent text-subtle flex items-center gap-2 rounded-lg border px-2.5 py-1.5">
          <SearchIcon />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('features.search')}
            aria-label={t('features.search')}
            className="text-content placeholder-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {groups.length === 0 && <p className="text-subtle px-3 py-3 text-center text-[11px]">{t('features.noMatch')}</p>}
        {groups.map(({ category, tools }, i) => {
          const open = needle !== '' || !folded.includes(category.id)
          return (
          <div key={category.id} className="mx-3">
            {/* Vạch ngăn giữa các nhóm (không có ở nhóm đầu): sáng màu accent ở giữa, nhạt dần về hai
                đầu, có hạt sáng ở tâm — nhóm mở dài thì vẫn thấy rõ chỗ nhóm trước kết thúc */}
            {i > 0 && <GroupDivider />}
            <button
              type="button"
              aria-expanded={open}
              onClick={() => toggleFold(category.id)}
              disabled={needle !== ''}
              className="text-subtle hover:text-content flex w-full items-center gap-2 px-1 pt-2.5 pb-1 text-left text-[10.5px] font-semibold tracking-wider uppercase"
            >
              <span className="text-accent">
                <CategoryGlyph id={category.id} />
              </span>
              <span className="min-w-0 flex-1 truncate">{t(category.titleKey)}</span>
              {needle === '' && <Chevron open={open} />}
            </button>
            {open && tools.map(({ tool, icon, name }) => {
              const active = tool.tab ? activeKind === tool.tab : openModal === tool.modal
              return (
                <button
                  key={tool.id}
                  aria-current={active || undefined}
                  className={`my-px mr-[-0.25rem] ml-3 flex w-[calc(100%-0.5rem)] items-center gap-2.5 rounded-lg border px-2.5 py-[6px] text-left text-[12.5px] ${
                    active ? 'border-accent/70 text-content' : 'text-muted hover:bg-hover hover:text-content border-transparent'
                  }`}
                  style={active ? ACCENT_ACTIVE : undefined}
                  onClick={() => openTool(tool)}
                >
                  <span className="w-4 shrink-0 text-center text-sm leading-none">{icon}</span>
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {/* Thông báo: số sự kiện chưa đọc, cùng nguồn với chuông ở thanh tab */}
                  {tool.id === 'notifications' && unread > 0 && (
                    <span className="bg-danger shrink-0 rounded-full px-1.5 text-[10px] leading-4 font-semibold text-white tabular-nums">
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          )
        })}
      </div>
      <PanelFooter>
        <Button className="w-full !py-1 !text-xs" onClick={() => useTabsStore.getState().openToolTab('features')}>
          ⊞ {splitMenuLabel(t('menu.features')).name}
        </Button>
      </PanelFooter>
    </>
  )
}

const FOLDED_KEY = 'infra.workbench.toolsFolded'

function readFolded(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Vạch ngăn nhóm công cụ — gradient accent mờ hai đầu + quầng nhẹ + hạt sáng ở giữa. */
function GroupDivider() {
  return (
    <div aria-hidden className="relative mt-2 mb-0.5 flex h-2 items-center">
      <span
        className="h-px flex-1"
        style={{
          background: 'linear-gradient(90deg, transparent, color-mix(in srgb, var(--c-accent) 65%, transparent) 50%, transparent)',
          boxShadow: '0 0 6px color-mix(in srgb, var(--c-accent) 45%, transparent)'
        }}
      />
      <span
        className="absolute left-1/2 size-1 -translate-x-1/2 rotate-45"
        style={{ background: 'var(--c-accent)', boxShadow: '0 0 6px 1px color-mix(in srgb, var(--c-accent) 70%, transparent)' }}
      />
    </div>
  )
}
