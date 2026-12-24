import { useEffect, useState } from 'react'
import type { RemoteStatusDto } from '@infra/shared'
import { useEventsStore } from '../stores/events'
import { useGdriveStore } from '../stores/gdrive'
import { GoogleAvatar } from './GoogleAvatar'
import { useSettingsStore } from '../stores/settings'
import { useTabsStore } from '../stores/tabs'
import { useUiStore } from '../stores/ui'
import { useVaultStore } from '../stores/vault'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { remoteControllingText } from '../lib/remoteView'

/**
 * "📱 <tên> đang điều khiển" + **Ngắt ngay** — chỉ hiện khi có điện thoại đang mở phiên. Nằm ở
 * thanh trạng thái vì đó là chỗ có mặt ở CẢ BA theme và mọi tab: người ngồi ở máy phải thấy ngay
 * là có ai đang điều khiển từ xa, không phải mở trang 📱 mới biết.
 */
function RemoteIndicator() {
  const t = useT()
  const [status, setStatus] = useState<RemoteStatusDto | null>(null)
  useEffect(() => {
    void window.infra.remote
      .status()
      .then(setStatus)
      .catch(() => setStatus(null))
    return window.infra.remote.onStatus(setStatus)
  }, [])
  const text = remoteControllingText(status, t)
  if (!text) return null
  return (
    <span className="text-warning flex items-center gap-1.5">
      <button className="hover:text-content max-w-64 truncate" title={t('remote.title')} onClick={() => useTabsStore.getState().openToolTab('remote')}>
        📱 {text}
      </button>
      <button
        className="border-warning hover:bg-warning/20 rounded border px-1.5 leading-4"
        title={t('remote.kickHint')}
        onClick={() => void window.infra.remote.kick()}
      >
        {t('remote.kickAll')}
      </button>
    </span>
  )
}

const STATUS_KEY: Record<string, I18nKey> = {
  connecting: 'status.connecting',
  reconnecting: 'status.reconnecting',
  connected: 'status.connected',
  exited: 'status.exited'
}

export function StatusBar() {
  const t = useT()
  const { tabs, activeId } = useTabsStore()
  const lock = useVaultStore((s) => s.lock)
  const setModal = useUiStore((s) => s.setModal)
  const gdrive = useGdriveStore((s) => s.status)
  const unread = useEventsStore((s) => s.unread)
  const layout = useSettingsStore((s) => s.layout)
  const bottomOpen = useUiStore((s) => s.workbenchBottomOpen)
  const toggleBottom = useUiStore((s) => s.toggleWorkbenchBottom)
  const tab = tabs.find((t) => t.id === activeId)
  const { electron, node } = window.infra.versions
  const appVersion = __APP_VERSION__

  useEffect(() => {
    // Nạp một lần lúc mount; về sau login/logout trong SyncModal tự cập nhật store này
    void useGdriveStore.getState().refresh()
  }, [])

  let info = t('status.noSession')
  if (tab?.kind === 'sftp') {
    info = tab.sftpTitle ?? 'SFTP'
  } else if (tab) {
    const pane = tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0]
    if (pane) {
      const statusText = STATUS_KEY[pane.status] ? t(STATUS_KEY[pane.status]!) : pane.status
      info = `${pane.subtitle ?? pane.title} — ${statusText}${pane.statusDetail ? ` (${pane.statusDetail})` : ''}`
      if (tab.broadcast && tab.panes.length > 1) info += ` · ${t('status.broadcast', { n: tab.panes.length })}`
    }
  }

  return (
    <div className="ui-statusbar border-edge bg-panel text-subtle flex h-6 shrink-0 items-center justify-between border-t px-3 text-[11px] select-none">
      <span className="truncate">{info}</span>
      <span className="flex items-center gap-3">
        <RemoteIndicator />
        {/* Theme Workbench: panel đáy KHÔNG có cách nào tự lộ ra — mặc định nó đóng, và chỗ bật duy
            nhất trước đây là một icon `⬒` ở đáy activity bar, tức người dùng phải đoán ra rằng có
            một panel tồn tại rồi mới đi tìm nút. Nút CÓ CHỮ ở đây là chỗ VS Code đặt đúng thứ này:
            hàng trạng thái là nơi mắt đã quét sẵn, và chữ "Panel" nói được cái mà một icon không
            nói được. Chỉ hiện ở theme này vì hai theme kia không có panel đáy. */}
        {layout === 'workbench' && (
          <button
            className={`hover:text-content ${bottomOpen ? 'text-content' : ''}`}
            title={t('workbench.bottomStatusHint')}
            aria-label={t('workbench.bottomStatusHint')}
            aria-pressed={bottomOpen}
            onClick={toggleBottom}
          >
            ⬒ {t('workbench.bottomStatus')}
          </button>
        )}
        {/* Chuông trung tâm thông báo đứng ĐẦU cụm phải (trước tài khoản Google) — số chưa đọc tô
            warning để liếc là thấy có gì đêm qua; email dài không được đẩy nó đi chỗ khác.
            Mở thành TAB: trung tâm thông báo là trang có biểu đồ + bảng, cần cả bề rộng cửa sổ */}
        <button
          className={`hover:text-content ${unread > 0 ? 'text-warning' : ''}`}
          title={t('events.title')}
          aria-label={t('events.title')}
          onClick={() => useTabsStore.getState().openToolTab('notifications')}
        >
          🔔{unread > 0 ? ` ${unread > 99 ? '99+' : unread}` : ''}
        </button>
        {/* Tài khoản Google đang kết nối (sync qua Drive) — bấm là vào thẳng hộp Sync.
            Email cắt bớt để hàng trạng thái không bị một địa chỉ dài chiếm hết chỗ. */}
        {gdrive?.connected && (
          <button
            className="hover:text-content flex max-w-64 min-w-0 items-center gap-1.5"
            title={t('status.gdrive', { email: gdrive.email ?? 'Google' })}
            onClick={() => setModal('sync')}
          >
            <GoogleAvatar status={gdrive} size={14} />
            <span className="truncate">{gdrive.email ?? 'Google'}</span>
          </button>
        )}
        <button className="hover:text-content" title={t('status.lockVault')} onClick={() => void lock()}>
          🔒 {t('status.lockVault')}
        </button>
        {/* Dòng version là nơi người ta bấm theo phản xạ khi muốn biết "bản nào / có bản mới chưa" */}
        <button className="hover:text-content" title={t('help.title')} onClick={() => setModal('help')}>
          Infra Companion {appVersion} · Electron {electron} · Node {node}
        </button>
      </span>
    </div>
  )
}
