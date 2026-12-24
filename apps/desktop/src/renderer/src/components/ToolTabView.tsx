import type { ReactNode } from 'react'
import { AiModal } from './AiModal'
import { HelpModal } from './HelpModal'
import { ProcessesPage } from './ProcessesPage'
import { ReplicationPage } from './replication/ReplicationPage'
import { ServicesPage } from './ServicesPage'
import { TunnelsModal } from './TunnelsModal'
import { CronModal } from './CronModal'
import { KeyRotatePage } from './keyRotate/KeyRotatePage'
import { DiskAnalyzerPage } from './disk/DiskAnalyzerPage'
import { PackageUpdatesView } from './PackageUpdatesModal'
import { KnownHostsModal } from './KnownHostsModal'
import { NotificationsModal } from './NotificationsModal'
import { UrlMonitorPage } from './urlMonitor/UrlMonitorPage'
import { InventoryPage } from './InventoryPage'
import { WorkspacesPage } from './WorkspacesPage'
import { RunbooksModal } from './RunbooksModal'
import { JobsModal } from './JobsModal'
import { SecurityAuditModal } from './SecurityAuditModal'
import { FolderSyncModal } from './FolderSyncModal'
import { CodexPanel } from './CodexPanel'
import { McpPanel } from './McpPanel'
import { SetupView } from './setup/SetupView'
import { RemotePanel } from './RemotePanel'
import { DockerPage } from './DockerPage'
import { DbLocksPanel } from './DbLocksPanel'
import { InfraMapPanel } from './infraMap/InfraMapPanel'
import { OfficePanel } from './OfficePanel'
import { BulkRunPanel } from './BulkRunPanel'
import { SnippetsView } from './SnippetsView'
import { PluginCenter } from './plugins/PluginCenter'
import { AgentSkillsPage } from './skills/AgentSkillsPage'
import { LocalApiPanel } from './localApi/LocalApiPanel'
import { DailyReportPage } from './dailyReport/DailyReportPage'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import type { ToolTabKind } from '../stores/tabs'

/**
 * Bọc một công cụ vào TAB (thay vì popup) — dùng lại ĐÚNG component của popup ở chế độ
 * `embedded` nên không có bản thứ hai phải bảo trì song song, và state giữ nguyên vì cả hai
 * đọc chung store.
 *
 * Ẩn bằng `hidden` khi tab không active (khuôn của các tab view khác) — KHÔNG unmount, để phiên
 * chẩn đoán AI đang chạy hoặc bộ lọc tiến trình không mất khi user nhảy sang tab khác.
 */
const TOOLS: Partial<
  Record<ToolTabKind, { icon: string; titleKey: I18nKey; bare?: boolean; render: (active: boolean) => ReactNode }>
> = {
  tunnels: { icon: '🔀', titleKey: 'tunnel.title', render: () => <TunnelsModal embedded /> },
  processes: { icon: '📃', titleKey: 'procs.title', render: (active) => <ProcessesPage active={active} /> },
  services: { icon: '🧰', titleKey: 'svc.title', render: (active) => <ServicesPage active={active} /> },
  ai: { icon: '✨', titleKey: 'ai.title', render: () => <AiModal embedded /> },
  replication: { icon: '🔁', titleKey: 'repl.title', render: (active) => <ReplicationPage active={active} /> },
  help: { icon: '❓', titleKey: 'help.title', render: () => <HelpModal embedded /> },
  cron: { icon: '⏰', titleKey: 'cron.title', render: () => <CronModal embedded /> },
  'key-rotate': { icon: '♻️', titleKey: 'rotate.title', render: () => <KeyRotatePage /> },
  // Trang có đầu trang riêng (icon + tiêu đề + phụ đề) → không vẽ thanh tiêu đề chung
  'disk-usage': { icon: '💾', titleKey: 'disk.title', bare: true, render: () => <DiskAnalyzerPage /> },
  'pkg-updates': { icon: '📦', titleKey: 'pkg.title', render: () => <PackageUpdatesView /> },
  'known-hosts': { icon: '🔏', titleKey: 'knownHosts.title', render: () => <KnownHostsModal embedded /> },
  notifications: { icon: '🔔', titleKey: 'events.title', render: () => <NotificationsModal embedded /> },
  'http-checks': { icon: '🌐', titleKey: 'http.title', render: (active) => <UrlMonitorPage active={active} /> },
  inventory: { icon: '📇', titleKey: 'inv.title', render: (active) => <InventoryPage active={active} /> },
  workspaces: { icon: '🪟', titleKey: 'ws.title', render: (active) => <WorkspacesPage active={active} /> },
  runbooks: { icon: '📖', titleKey: 'runbooks.title', render: () => <RunbooksModal embedded /> },
  jobs: { icon: '🗓️', titleKey: 'jobs.title', render: () => <JobsModal embedded /> },
  security: { icon: '🛡️', titleKey: 'sec.title', render: () => <SecurityAuditModal embedded /> },
  'folder-sync': { icon: '🧲', titleKey: 'folderSync.title', render: () => <FolderSyncModal embedded /> },
  snippets: { icon: '📝', titleKey: 'nav.snippets', render: () => <SnippetsView /> },
  mcp: { icon: '🔌', titleKey: 'mcp.title', render: () => <McpPanel /> },
  // Cần biết tab có đang hiện không: "giám sát 100%" — rời tab là lệnh kế tiếp đứng chờ
  setup: { icon: '🛠️', titleKey: 'setup.title', render: (active) => <SetupView active={active} /> },
  remote: { icon: '📱', titleKey: 'remote.title', render: () => <RemotePanel /> },
  docker: { icon: '🐳', titleKey: 'docker.title', render: (active) => <DockerPage active={active} /> },
  'db-locks': { icon: '🚦', titleKey: 'dbl.title', render: () => <DbLocksPanel /> },
  // Cần biết tab có đang hiện không: ẩn thì ngừng tính trạng thái + ngừng tự quét (docs/infra-map.md mục 5)
  'infra-map': { icon: '🗺️', titleKey: 'imap.title', render: (active) => <InfraMapPanel active={active} /> },
  office: { icon: '🏢', titleKey: 'office.title', render: () => <OfficePanel /> },
  bulk: { icon: '⚡', titleKey: 'bulk.title', render: () => <BulkRunPanel /> },
  codex: { icon: '🤖', titleKey: 'codex.title', render: () => <CodexPanel embedded /> },
  plugins: { icon: '🛍️', titleKey: 'pv2.center.title', render: () => <PluginCenter /> },
  // Trang có đầu trang riêng (nút "Skill mới") → không vẽ thanh tiêu đề chung
  skills: { icon: '🧠', titleKey: 'skills.title', bare: true, render: () => <AgentSkillsPage /> },
  // Trang có đầu trang riêng (bật / tắt + trạng thái) → không vẽ thanh tiêu đề chung
  api: { icon: '🔗', titleKey: 'lapi.title', bare: true, render: () => <LocalApiPanel /> },
  // Trang có đầu trang riêng (giờ tự tạo + Tạo ngay) → không vẽ thanh tiêu đề chung
  'daily-report': { icon: '📅', titleKey: 'drep.title', bare: true, render: () => <DailyReportPage /> }
}

export function ToolTabView({ kind, active }: { kind: ToolTabKind; active: boolean }) {
  const t = useT()
  const tool = TOOLS[kind]
  if (!tool) return null
  return (
    <div className={`bg-app absolute inset-0 flex flex-col ${active ? '' : 'hidden'}`}>
      {!tool.bare && (
        <div className="border-edge bg-panel flex shrink-0 items-center gap-2 border-b px-4 py-2">
          <span className="text-content text-sm font-medium">
            {tool.icon} {t(tool.titleKey)}
          </span>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col">{tool.render(active)}</div>
    </div>
  )
}
