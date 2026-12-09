import { useDataStore } from '../../stores/data'
import { useTabsStore } from '../../stores/tabs'
import { useUiStore } from '../../stores/ui'
import { NAV_ITEMS, goToSection } from '../../features/navigator/nav'
import { isWorkbenchPanel } from '../../features/workbench/workbench'
import { useT } from '../../i18n'
import { ACCENT_ACTIVE, ACCENT_SOFT } from '../navStyle'
import { NavGlyph } from '../icons'
import hubRobotUrl from '../../assets/office/hub-robot.webp?inline'

/**
 * Activity bar của theme **Workbench** — cột icon 56px sát mép trái, kiểu VS Code.
 *
 *  · mục PANEL (Hosts, Tunnels, Snippets, Workspaces, Tools): bấm → panel phụ
 *    hiện mục đó; bấm lại mục đang sáng → **đóng panel** (bar vẫn còn), y như VS Code;
 *  · 🏠 → về Dashboard (home); 📁 → mở trang SFTP dạng tab — hai thứ này là vùng làm việc nên
 *    đi vào vùng chính, không vào panel;
 *  · ⚙ / ❓ ghim đáy.
 *
 * "Đóng panel" dùng chung cờ `sidebarCollapsed` với theme Infra (Ctrl+Shift+H, lệnh palette
 * "Thu gọn danh sách host" đều áp được) — cùng một ý "giấu cột trái đi", chỉ khác là ở đây bar
 * icon vẫn ở lại.
 */
export function ActivityBar() {
  const t = useT()
  const collapsed = useUiStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  const panel = useUiStore((s) => s.workbenchPanel)
  const setPanel = useUiStore((s) => s.setWorkbenchPanel)
  const setModal = useUiStore((s) => s.setModal)
  const bottomOpen = useUiStore((s) => s.workbenchBottomOpen)
  const toggleBottom = useUiStore((s) => s.toggleWorkbenchBottom)
  const tabs = useTabsStore((s) => s.tabs)
  const activeId = useTabsStore((s) => s.activeId)
  const openToolTab = useTabsStore((s) => s.openToolTab)
  const tunnels = useDataStore((s) => s.tunnels)
  const tunnelStates = useDataStore((s) => s.tunnelStates)

  const activeTab = tabs.find((tab) => tab.id === activeId)
  const runningTunnels = tunnels.some((r) => tunnelStates[r.id]?.status === 'active')

  return (
    <div className="border-edge flex w-14 shrink-0 flex-col items-center border-r py-2 select-none">
      {NAV_ITEMS.map((item) => {
        const label = t(item.titleKey)
        if (item.id === 'dashboard') {
          return (
            <RailButton
              key={item.id}
              glyph={item.id}
              label={label}
              active={activeId === null}
              flat
              onClick={() => goToSection('dashboard')}
            />
          )
        }
        if (item.id === 'sftp') {
          return (
            <RailButton
              key={item.id}
              glyph={item.id}
              label={label}
              active={activeTab?.kind === 'files'}
              flat
              onClick={() => openToolTab('files')}
            />
          )
        }
        // Chỗ của SSH Keys và Lịch sử nhường cho MCP và Điều khiển từ điện thoại (hai thứ hay mở
        // hơn). Keys / Lịch sử vẫn mở được qua palette (Ctrl+K); Keys còn ở trang Công cụ.
        if (item.id === 'keys' || item.id === 'history') {
          const kind = item.id === 'keys' ? 'mcp' : 'remote'
          return (
            <RailButton
              key={kind}
              glyph={kind}
              label={t(kind === 'mcp' ? 'mcp.title' : 'remote.title')}
              active={activeTab?.kind === kind}
              flat
              onClick={() => openToolTab(kind)}
            />
          )
        }
        if (!isWorkbenchPanel(item.id)) return null
        const id = item.id
        const open = !collapsed && panel === id
        return (
          <RailButton
            key={id}
            glyph={item.id}
            label={label}
            active={open}
            dot={id === 'tunnels' && runningTunnels ? 'bg-success' : undefined}
            onClick={() => {
              if (open) {
                toggleSidebar() // bấm lại mục đang mở = đóng panel
                return
              }
              setPanel(id)
              if (collapsed) toggleSidebar()
            }}
          />
        )
      })}
      <div className="flex-1" />
      {/* Panel đáy (Monitoring / Log / Tunnels dưới terminal) — sáng khi đang mở, Ctrl+J cũng bật/tắt */}
      <RailButton glyph="bottom" label={t('workbench.bottomToggle')} active={bottomOpen} flat onClick={toggleBottom} />
      <RailButton glyph="settings" label={t('settings.title')} onClick={() => setModal('settings')} />
      <RailButton glyph="help" label={t('help.title')} onClick={() => setModal('help')} />
      {/* Linh vật = lối vào Trợ lý AI (cùng việc với Ctrl+I) — dùng lại ảnh robot của Văn phòng hạ tầng */}
      <button
        type="button"
        title={t('workbench.mascot')}
        aria-label={t('workbench.mascot')}
        onClick={() => {
          const ui = useUiStore.getState()
          if (ui.aiPanelOpen) ui.setAiPanelOpen(false)
          else setModal('ai')
        }}
        className="mt-1.5 rounded-xl p-0.5 transition-transform hover:scale-105"
      >
        <img src={hubRobotUrl} alt="" className="size-10 object-contain" draggable={false} />
      </button>
    </div>
  )
}

function RailButton({
  glyph,
  label,
  active = false,
  flat = false,
  dot,
  onClick
}: {
  /** Mục của thanh (NavSection) hoặc nút đáy — xem NavGlyph */
  readonly glyph: string
  readonly label: string
  readonly active?: boolean
  /** Mục "đi tới" (home / tab) — sáng nhẹ, KHÔNG có vạch accent, để không lẫn với panel đang mở. */
  readonly flat?: boolean
  readonly dot?: string
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      // Ô bo tròn kiểu "tile": panel đang mở = nền accent + quầng sáng; mục đi-tới đang sáng = nền
      // accent dịu, không quầng (vẫn phân biệt được hai loại như trước, chỉ đổi cách vẽ).
      className={`relative my-1 flex size-10 items-center justify-center rounded-xl border text-[17px] leading-none transition-colors ${
        active
          ? flat
            ? 'border-accent/45 text-content'
            : 'border-accent/70 text-content'
          : 'hover:border-edge hover:bg-hover hover:text-content border-transparent'
      }`}
      // Icon tắt mang chút màu accent (như ảnh mẫu) thay vì xám — cột icon nét toàn xám trông chết
      style={active ? (flat ? ACCENT_SOFT : ACCENT_ACTIVE) : { color: 'color-mix(in srgb, var(--c-accent) 55%, var(--c-muted))' }}
    >
      <NavGlyph id={glyph} />
      {/* Panel đang mở: vạch accent ở mép phải, nối ô với panel bên cạnh */}
      {active && !flat && <span aria-hidden className="bg-accent absolute top-1/2 -right-[9px] h-5 w-[3px] -translate-y-1/2 rounded-l" />}
      {dot && <span className={`absolute top-1.5 right-1.5 size-1.5 rounded-full ${dot}`} />}
    </button>
  )
}
