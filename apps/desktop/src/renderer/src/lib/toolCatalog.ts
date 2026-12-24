import type { I18nKey } from '../i18n/dict'
import { useSettingsStore } from '../stores/settings'
import { useTabsStore, type ToolTabKind } from '../stores/tabs'
import { useUiStore, type AppModal } from '../stores/ui'
import { goToSection } from '../features/navigator/nav'
import { INFRA_MAP_VISIBLE } from './features'

/**
 * Danh mục CÔNG CỤ dùng chung — nguồn duy nhất cho menu `⋯`, lưới trên Dashboard và tab
 * "Tất cả tính năng".
 *
 * Trước đây menu và lưới khai hai danh sách riêng, nên thêm một công cụ là phải nhớ sửa hai
 * chỗ (và đã lệch thật). Thêm tab thứ ba mà vẫn giữ kiểu cũ thì lệch ba chỗ.
 *
 * `common: true` = ở lại menu `⋯`. Menu là đường vào duy nhất khi đang ở tab terminal, nên nó
 * chỉ nên chứa thứ dùng hằng ngày; phần còn lại sống trong tab "Tất cả tính năng". Công cụ
 * MỚI mặc định KHÔNG common — menu dài ra là menu không ai đọc nữa.
 */
export type ToolCategory = 'session' | 'fleet' | 'diagnostics' | 'security' | 'data' | 'app'

interface ToolEntryBase {
  /** Khoá ổn định cho React + tìm kiếm. */
  id: string
  /** Nhãn menu dạng "<icon> <tên>" — icon khai MỘT chỗ, trong `dict.ts`. */
  menuKey: I18nKey
  /** Mô tả một dòng, chỉ hiện ở tab "Tất cả tính năng". */
  descKey: I18nKey
  category: ToolCategory
  /** Có mặt trong menu `⋯` hay không. */
  common: boolean
}

/**
 * Một công cụ mở HOẶC popup (`modal`) HOẶC tab (`tab`) — đúng một trong hai. Trước đây mọi công
 * cụ đều là modal; trang SFTP là công cụ đầu tiên sống trong tab ngay từ đầu (nó là một vùng làm
 * việc, không phải hộp thoại). Khoá đếm mức dùng = `modal` hoặc `tab` (cùng bảng với
 * `ui.setModal` / `tabs.openToolTab`).
 */
export type ToolEntry = ToolEntryBase &
  ({ modal: Exclude<AppModal, null>; tab?: undefined } | { modal?: undefined; tab: ToolTabKind })

/** Khoá đếm mức dùng / id ô lưới của một công cụ. */
export function toolKey(tool: ToolEntry): string {
  return tool.modal ?? tool.tab
}

/**
 * Mở một công cụ — nơi DUY NHẤT biết công cụ đó là popup hay tab. Ba nơi liệt kê công cụ (menu
 * `⋯`, lưới Dashboard, tab Tất cả tính năng) gọi hàm này thay vì tự `setModal`.
 *
 * Trang SFTP ở theme Navigator là một MỤC trên cột trái: mở thêm tab nữa là hai bản cùng một
 * phiên; nên ở theme đó chuyển sang mục thay vì mở tab.
 */
export function openTool(tool: ToolEntry): void {
  if (tool.tab) {
    if (tool.tab === 'files' && useSettingsStore.getState().layout === 'navigator') {
      goToSection('sftp')
      return
    }
    useTabsStore.getState().openToolTab(tool.tab)
    return
  }
  useUiStore.getState().setModal(tool.modal)
}

export const TOOL_CATEGORIES: ReadonlyArray<{ id: ToolCategory; titleKey: I18nKey }> = [
  { id: 'session', titleKey: 'features.catSession' },
  { id: 'fleet', titleKey: 'features.catFleet' },
  { id: 'diagnostics', titleKey: 'features.catDiagnostics' },
  { id: 'security', titleKey: 'features.catSecurity' },
  { id: 'data', titleKey: 'features.catData' },
  { id: 'app', titleKey: 'features.catApp' }
]

export const TOOLS: readonly ToolEntry[] = [
  // --- Phiên làm việc: dùng hằng ngày, giữ trong menu ---
  { id: 'workspaces', menuKey: 'menu.workspaces', descKey: 'features.dWorkspaces', category: 'session', tab: 'workspaces', common: true },
  { id: 'snippets', menuKey: 'menu.snippets', descKey: 'features.dSnippets', category: 'session', tab: 'snippets', common: true },
  // Cùng nhóm "dùng hằng ngày khi đang ở terminal" với Snippets/Tunnels/SFTP, nên `common: true`
  // để ở lại menu ⋯ — menu là đường vào duy nhất khi đang trong tab terminal.
  {
    id: 'cmd-history',
    menuKey: 'menu.cmdHistory',
    descKey: 'features.dCmdHistory',
    category: 'session',
    modal: 'cmd-history',
    common: true
  },
  { id: 'tunnels', menuKey: 'menu.tunnels', descKey: 'features.dTunnels', category: 'session', modal: 'tunnels', common: true },
  // Trang SFTP: mở TAB (theme Infra) hoặc chuyển mục 📁 SFTP (theme Navigator) — xem openTool
  { id: 'sftp', menuKey: 'menu.sftp', descKey: 'features.dSftp', category: 'session', tab: 'files', common: true },
  // Bảng so lệch rộng (4 cột × cả cây file) → mở dạng TAB như kiểm kê
  { id: 'folder-sync', menuKey: 'menu.folderSync', descKey: 'features.dFolderSync', category: 'session', tab: 'folder-sync', common: false },
  { id: 'recordings', menuKey: 'menu.recordings', descKey: 'features.dRecordings', category: 'session', modal: 'recordings', common: false },

  // --- Cả fleet ---
  { id: 'bulk', menuKey: 'menu.bulk', descKey: 'features.dBulk', category: 'fleet', tab: 'bulk', common: true },
  { id: 'monitor', menuKey: 'menu.monitor', descKey: 'features.dMonitor', category: 'fleet', modal: 'monitor', common: true },
  { id: 'notifications', menuKey: 'menu.notifications', descKey: 'features.dNotifications', category: 'fleet', modal: 'notifications', common: false },
  { id: 'http-checks', menuKey: 'menu.httpChecks', descKey: 'features.dHttpChecks', category: 'fleet', tab: 'http-checks', common: false },
  // Bảng kiểm kê rộng → mở dạng TAB ngay từ đầu (như SFTP), không phải popup
  { id: 'inventory', menuKey: 'menu.inventory', descKey: 'features.dInventory', category: 'fleet', tab: 'inventory', common: false },
  // Canvas kéo/zoom cả fleet + panel chi tiết → TAB ngay từ đầu. Còn ẩn ở bản phát hành (lib/features.ts).
  ...(INFRA_MAP_VISIBLE
    ? [{ id: 'infra-map', menuKey: 'menu.infraMap', descKey: 'features.dInfraMap', category: 'fleet', tab: 'infra-map', common: false } satisfies ToolEntry]
    : []),
  { id: 'pkg-updates', menuKey: 'menu.pkgUpdates', descKey: 'features.dPkgUpdates', category: 'security', tab: 'pkg-updates', common: false },
  { id: 'key-rotate', menuKey: 'menu.keyRotate', descKey: 'features.dKeyRotate', category: 'security', tab: 'key-rotate', common: false },
  { id: 'jobs', menuKey: 'menu.jobs', descKey: 'features.dJobs', category: 'fleet', modal: 'jobs', common: false },
  { id: 'mcp', menuKey: 'menu.mcp', descKey: 'features.dMcp', category: 'app', tab: 'mcp', common: false },
  // Token + hàng chờ đề xuất host + tài liệu → TAB ngay từ đầu, như MCP server
  { id: 'local-api', menuKey: 'menu.localApi', descKey: 'features.dLocalApi', category: 'app', tab: 'api', common: false },
  // Lịch sử theo tháng + báo cáo đang chọn → TAB
  { id: 'daily-report', menuKey: 'menu.dailyReport', descKey: 'features.dDailyReport', category: 'app', tab: 'daily-report', common: false },
  { id: 'setup', menuKey: 'menu.setup', descKey: 'features.dSetup', category: 'app', tab: 'setup', common: false },
  { id: 'remote', menuKey: 'menu.remote', descKey: 'features.dRemote', category: 'app', tab: 'remote', common: false },
  // Bảng container rộng + lưới cả fleet → TAB ngay từ đầu, không có bản popup
  // Mặt bằng phòng/bàn của cả fleet — cần bề ngang của tab
  { id: 'office', menuKey: 'menu.office', descKey: 'features.dOffice', category: 'fleet', tab: 'office', common: false },
  { id: 'docker', menuKey: 'menu.docker', descKey: 'features.dDocker', category: 'diagnostics', tab: 'docker', common: false },

  // --- Chẩn đoán ---
  // Sổ tay vận hành ở LẠI menu `⋯`: đây là thứ người ta cần đúng lúc đang ở tab terminal
  { id: 'runbooks', menuKey: 'menu.runbooks', descKey: 'features.dRunbooks', category: 'diagnostics', modal: 'runbooks', common: true },
  { id: 'processes', menuKey: 'menu.processes', descKey: 'features.dProcesses', category: 'diagnostics', tab: 'processes', common: false },
  // Phòng service vẽ trên ảnh nền rộng + cột phải → chỉ mở TAB, không còn bản popup
  { id: 'services', menuKey: 'menu.services', descKey: 'features.dServices', category: 'diagnostics', tab: 'services', common: false },
  // Trang phân tích ổ đĩa có treemap + cột thư mục rộng → chỉ mở TAB, không còn bản popup
  { id: 'disk-usage', menuKey: 'menu.diskUsage', descKey: 'features.dDiskUsage', category: 'diagnostics', tab: 'disk-usage', common: false },
  { id: 'cron', menuKey: 'menu.cron', descKey: 'features.dCron', category: 'diagnostics', modal: 'cron', common: false },
  { id: 'replication', menuKey: 'menu.replication', descKey: 'features.dReplication', category: 'diagnostics', tab: 'replication', common: false },
  // Chuỗi chặn + bảng kết nối rộng → TAB ngay từ đầu
  { id: 'db-locks', menuKey: 'menu.dbLocks', descKey: 'features.dDbLocks', category: 'diagnostics', tab: 'db-locks', common: false },
  { id: 'compare', menuKey: 'menu.compare', descKey: 'features.dCompare', category: 'diagnostics', modal: 'compare', common: false },
  { id: 'net', menuKey: 'menu.net', descKey: 'features.dNet', category: 'diagnostics', modal: 'net', common: false },
  { id: 'hostmap', menuKey: 'menu.hostmap', descKey: 'features.dHostmap', category: 'session', modal: 'hostmap', common: false },

  // --- Bí mật & an ninh ---
  { id: 'keys', menuKey: 'menu.keys', descKey: 'features.dKeys', category: 'security', modal: 'keys', common: false },
  { id: 'known-hosts', menuKey: 'menu.knownHosts', descKey: 'features.dKnownHosts', category: 'security', modal: 'known-hosts', common: false },
  { id: 'security', menuKey: 'menu.security', descKey: 'features.dSecurity', category: 'security', modal: 'security', common: false },

  // --- Dữ liệu vào/ra ---
  { id: 'sync', menuKey: 'menu.sync', descKey: 'features.dSync', category: 'data', modal: 'sync', common: true },
  { id: 'export-hosts', menuKey: 'menu.export', descKey: 'features.dExport', category: 'data', modal: 'export-hosts', common: false },
  { id: 'do-import', menuKey: 'menu.doImport', descKey: 'features.dDoImport', category: 'data', modal: 'do-import', common: false },
  { id: 'client-import', menuKey: 'menu.clientImport', descKey: 'features.dClientImport', category: 'data', modal: 'client-import', common: false },

  // --- Ứng dụng ---
  { id: 'ai', menuKey: 'menu.ai', descKey: 'features.dAi', category: 'app', modal: 'ai', common: false },
  // Duyệt đề xuất (khác biệt) + quản lý skill → TAB ngay từ đầu
  { id: 'skills', menuKey: 'menu.skills', descKey: 'features.dSkills', category: 'app', tab: 'skills', common: false },
  /**
   * MỘT mục duy nhất, mở ở **cột dock bên phải** (`modal:` vì `setModal` chuyển hướng sang cờ
   * dock, cùng khuôn `'ai'`).
   *
   * Trước đó có hai mục (cột / tab) — user chỉ ra ngay là rối: menu bày hai lựa chọn cho cùng
   * một công cụ, mà lúc mở lên thì chưa ai biết mình cần cột hay tab. Nay mặc định là cột như
   * Trợ lý AI, và nút **⛶** trên header chuyển sang tab khi câu trả lời/diff dài — quyết định
   * đó thuộc lúc ĐANG đọc, không phải lúc chọn trong menu.
   *
   * Tab vẫn tồn tại (`ToolTabKind` có `'codex'`, mở được từ palette và từ nút ⛶), chỉ không
   * chiếm một dòng menu nữa.
   */
  { id: 'codex', menuKey: 'menu.codex', descKey: 'features.dCodex', category: 'app', modal: 'codex-dock', common: false },
  // Plugin Center là TAB (lưới thẻ + nhật ký + hộp cho phép cần bề ngang), thay popup cũ
  { id: 'plugins', menuKey: 'menu.plugins', descKey: 'features.dPlugins', category: 'app', tab: 'plugins', common: false },
  // F70 — nhân vật VRM: panel nổi, `setModal('vrm')` chuyển sang cờ `vrmPanelOpen`
  { id: 'vrm', menuKey: 'menu.vrm', descKey: 'features.dVrm', category: 'app', modal: 'vrm', common: false },
  // `common: false` cho Cài đặt / Trợ giúp KHÔNG có nghĩa là ẩn chúng khỏi menu: hai mục này
  // được vẽ tay ở CUỐI menu (sau separator) theo lệ chung của mọi app. Đặt `true` ở đây là ra
  // hai lần trong cùng một menu — đã dính đúng vậy.
  { id: 'settings', menuKey: 'menu.settings', descKey: 'features.dSettings', category: 'app', modal: 'settings', common: false },
  { id: 'help', menuKey: 'menu.help', descKey: 'features.dHelp', category: 'app', modal: 'help', common: false }
]

/**
 * Tách nhãn dạng "<icon> <tên>". Icon luôn là cụm đầu tiên trước dấu cách.
 * Giữ ở đây để cả ba nơi dùng chung một cách tách, không ai tự chế bản riêng.
 */
export function splitMenuLabel(label: string): { icon: string; name: string } {
  const at = label.indexOf(' ')
  if (at <= 0) return { icon: label, name: label }
  return { icon: label.slice(0, at), name: label.slice(at + 1).trim() }
}
