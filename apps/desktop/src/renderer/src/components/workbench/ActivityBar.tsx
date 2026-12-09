import { useDataStore } from '../../stores/data'
import { useTabsStore } from '../../stores/tabs'
import { useUiStore, type NavSection, type WorkbenchPage } from '../../stores/ui'
import { NAV_ITEMS } from '../../features/navigator/nav'
import { goToWorkbenchPage } from '../../features/workbench/workbench'
import { useT, type I18nKey } from '../../i18n'
import { ACCENT_ACTIVE, ACCENT_SOFT } from '../navStyle'
import { NavGlyph } from '../icons'
import hubRobotUrl from '../../assets/office/hub-robot.webp?inline'

/**
 * Mục nào của thanh icon hiện TRANG nào ở vùng chính. Cột bên cạnh chỉ còn danh sách host (luôn ở
 * đó, thu gọn được); mọi mục khác hiện trang ở vùng chính **không tạo tab** — tab chỉ sinh ra khi
 * mở từ "Tất cả tính năng" hay lưới công cụ của Dashboard. Chỗ của SSH Keys và Lịch sử nhường cho
 * MCP và Điều khiển từ điện thoại (hai thứ hay mở hơn) — Keys / Lịch sử vẫn mở được qua palette
 * (Ctrl+K), Keys còn ở trang Công cụ.
 */
const PAGE_OF: Partial<Record<NavSection, { page: WorkbenchPage; glyph: string; titleKey?: I18nKey }>> = {
  dashboard: { page: 'dashboard', glyph: 'dashboard' },
  hosts: { page: 'hosts', glyph: 'hosts' },
  sftp: { page: 'sftp', glyph: 'sftp' },
  tunnels: { page: 'tunnels', glyph: 'tunnels' },
  snippets: { page: 'snippets', glyph: 'snippets' },
  keys: { page: 'mcp', glyph: 'mcp', titleKey: 'mcp.title' },
  workspaces: { page: 'workspaces', glyph: 'workspaces' },
  history: { page: 'remote', glyph: 'remote', titleKey: 'remote.title' },
  tools: { page: 'tools', glyph: 'tools' }
}

/**
 * Activity bar của theme **Workbench** — cột icon 56px sát mép trái, kiểu VS Code.
 *
 *  · mọi mục (🏠 Dashboard, Hosts, SFTP, Tunnels…) hiện trang ở vùng chính ({@link PAGE_OF}), không
 *    tạo tab; ô sáng khi trang đó đang hiện (không tab nào active);
 *  · cột danh sách host bên cạnh thu gọn bằng « ở dòng thương hiệu hoặc Ctrl+Shift+H; lúc thu gọn,
 *    đầu thanh có nút » để mở lại;
 *  · panel đáy / ⚙ / ❓ / linh vật Trợ lý AI ghim đáy.
 */
export function ActivityBar() {
  const t = useT()
  const collapsed = useUiStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  const setModal = useUiStore((s) => s.setModal)
  const bottomOpen = useUiStore((s) => s.workbenchBottomOpen)
  const toggleBottom = useUiStore((s) => s.toggleWorkbenchBottom)
  const activeId = useTabsStore((s) => s.activeId)
  const page = useUiStore((s) => s.workbenchPage)
  const tunnels = useDataStore((s) => s.tunnels)
  const tunnelStates = useDataStore((s) => s.tunnelStates)

  const runningTunnels = tunnels.some((r) => tunnelStates[r.id]?.status === 'active')

  return (
    <div className="border-edge flex w-14 shrink-0 flex-col items-center border-r py-2 select-none">
      {collapsed && (
        <button
          type="button"
          title={`${t('sidebar.expand')} (Ctrl+Shift+H)`}
          aria-label={t('sidebar.expand')}
          onClick={toggleSidebar}
          className="border-accent/50 text-accent hover:bg-accent-soft mb-1 flex h-7 w-10 items-center justify-center rounded-lg border border-dashed text-sm leading-none"
        >
          »
        </button>
      )}
      {NAV_ITEMS.map((item) => {
        const target = PAGE_OF[item.id]
        if (!target) return null
        return (
          <RailButton
            key={target.page}
            glyph={target.glyph}
            label={t(target.titleKey ?? item.titleKey)}
            active={activeId === null && page === target.page}
            flat
            dot={target.page === 'tunnels' && runningTunnels ? 'bg-success' : undefined}
            onClick={() => goToWorkbenchPage(target.page)}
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
