import { useEffect, useState, type ReactNode } from 'react'
import { resolveNavigatorSection } from '@infra/shared'
import { FeaturesTabView } from '../../components/FeaturesTabView'
import { KeysModal } from '../../components/KeysModal'
import { McpPanel } from '../../components/McpPanel'
import { RemotePanel } from '../../components/RemotePanel'
import { SnippetsView } from '../../components/SnippetsView'
import { TunnelsModal } from '../../components/TunnelsModal'
import { WorkspacesModal } from '../../components/WorkspacesModal'
import { useSettingsStore } from '../../stores/settings'
import { useUiStore } from '../../stores/ui'
import { DashboardView } from '../dashboard/DashboardView'
import { HostsPage } from '../hosts/HostsPage'
import { SftpHome } from '../sftp/SftpHome'
import { HistoryView } from './HistoryView'
import { HostsView } from './HostsView'
import { useT } from '../../i18n'

/**
 * Vùng "home" của app — thứ hiện khi KHÔNG tab nào active (`activeId === null`).
 *
 *  · theme **Infra** → Dashboard;
 *  · theme **Workbench** → trang chọn trên thanh icon (`workbenchPage`, mặc định Dashboard) — các
 *    trang đó hiện ở đây chứ không mở thành tab;
 *  · theme **Navigator** → mục đang chọn trên NavRail (Dashboard chỉ là một mục, mặc định tắt;
 *    home là Hosts).
 *
 * Đặt quyết định này ở một chỗ để App.tsx không phải biết theme nào đang bật.
 */
export function HomeView({ active }: { active: boolean }) {
  const layout = useSettingsStore((s) => s.layout)
  if (layout === 'navigator') return <NavigatorHome active={active} />
  if (layout === 'workbench') return <WorkbenchHome active={active} />
  return <DashboardView active={active} />
}

/**
 * Vùng chính của theme Navigator: vẽ mục đang chọn.
 *
 * Dashboard, Hosts và SFTP luôn mounted (ẩn bằng `hidden`) — Dashboard có effect nạp lịch sử
 * monitoring theo cờ `active`, Hosts giữ nhóm đang xem, SFTP giữ pane local đã duyệt tới đâu và
 * phiên đang nối. Các mục còn lại mount theo mục đang chọn và chỉ ẩn khi một tab terminal đang
 * active: chuyển sang tab rồi quay lại vẫn thấy form đang điền dở, đổi mục thì bắt đầu lại —
 * đúng kỳ vọng của một menu.
 *
 * `navSection` đi qua `resolveNavigatorSection` (giá trị lạ → Hosts). Mục user đã TẮT trên menu
 * vẫn vẽ được — palette và "mở SFTP" từ danh mục công cụ vẫn tới được nó; chỉ lúc MỞ APP mới
 * loại mục đã tắt (xem `readNavSection` ở stores/ui.ts).
 *
 * Tunnels / Snippets / Keys / Workspaces dùng lại ĐÚNG component của popup ở chế độ `embedded`
 * (cùng cách ToolTabView làm) nên không có bản UI thứ hai phải bảo trì. Ở bề rộng vùng chính
 * chúng tự xếp danh sách thành 2 cột (container query trong từng component).
 */
function NavigatorHome({ active }: { active: boolean }) {
  const t = useT()
  const section = resolveNavigatorSection(useUiStore((s) => s.navSection))
  return (
    <>
      <DashboardView active={active && section === 'dashboard'} />
      <HostsView active={active && section === 'hosts'} />
      {/* SFTP luôn mounted như Hosts: pane local đã duyệt tới đâu và phiên đang nối giữ nguyên khi đổi mục */}
      <SftpHome active={active && section === 'sftp'} />
      {section === 'tunnels' && (
        <Section hidden={!active} icon="🔀" title={t('tunnel.title')}>
          <TunnelsModal embedded />
        </Section>
      )}
      {section === 'snippets' && (
        <Section hidden={!active} icon="📝" title={t('nav.snippets')}>
          <SnippetsView />
        </Section>
      )}
      {section === 'keys' && (
        <Section hidden={!active} icon="🔑" title={t('nav.keys')}>
          <KeysModal embedded />
        </Section>
      )}
      {section === 'workspaces' && (
        <Section hidden={!active} icon="🪟" title={t('ws.title')}>
          <WorkspacesModal embedded />
        </Section>
      )}
      {section === 'history' && (
        <Section hidden={!active} icon="🕒" title={t('history.title')}>
          <HistoryView />
        </Section>
      )}
      {section === 'tools' && <FeaturesTabView active={active} />}
    </>
  )
}

/**
 * Vùng chính của theme Workbench khi không tab nào active: trang chọn trên thanh icon.
 *
 * Dashboard luôn mounted (như Navigator). Hosts và SFTP mount từ lần đầu được mở rồi giữ luôn — bộ
 * lọc host đang chọn, pane local đã duyệt tới đâu và phiên SFTP đang nối không mất khi đổi trang. Các trang còn lại mount theo trang
 * đang chọn: chuyển sang một tab rồi quay lại vẫn còn nguyên, đổi trang thì bắt đầu lại.
 */
function WorkbenchHome({ active }: { active: boolean }) {
  const t = useT()
  const page = useUiStore((s) => s.workbenchPage)
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set([page]))
  useEffect(() => {
    setSeen((prev) => (prev.has(page) ? prev : new Set([...prev, page])))
  }, [page])
  const kept = (p: 'hosts' | 'sftp'): boolean => page === p || seen.has(p)
  return (
    <>
      <DashboardView active={active && page === 'dashboard'} />
      {kept('hosts') && <HostsPage active={active && page === 'hosts'} />}
      {kept('sftp') && <SftpHome active={active && page === 'sftp'} />}
      {page === 'tunnels' && (
        <Section hidden={!active} icon="🔀" title={t('tunnel.title')}>
          <TunnelsModal embedded />
        </Section>
      )}
      {page === 'snippets' && (
        <Section hidden={!active} icon="📝" title={t('nav.snippets')}>
          <SnippetsView />
        </Section>
      )}
      {page === 'mcp' && (
        <Section hidden={!active} icon="🔌" title={t('mcp.title')}>
          <McpPanel />
        </Section>
      )}
      {page === 'workspaces' && (
        <Section hidden={!active} icon="🪟" title={t('ws.title')}>
          <WorkspacesModal embedded />
        </Section>
      )}
      {page === 'remote' && (
        <Section hidden={!active} icon="📱" title={t('remote.title')}>
          <RemotePanel />
        </Section>
      )}
      {page === 'tools' && <FeaturesTabView active={active} />}
    </>
  )
}

/** Khung một mục: header (icon + tên) + thân chiếm hết chỗ còn lại — cùng khuôn với ToolTabView. */
function Section({
  icon,
  title,
  hidden,
  children
}: {
  readonly icon: string
  readonly title: string
  readonly hidden: boolean
  readonly children: ReactNode
}) {
  return (
    <div className={`absolute inset-0 flex flex-col ${hidden ? 'hidden' : ''}`}>
      <div className="border-edge bg-panel flex shrink-0 items-center gap-2 border-b px-4 py-2">
        <span className="text-content text-sm font-medium">
          {icon} {title}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  )
}
