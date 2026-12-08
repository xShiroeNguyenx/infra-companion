import { useMemo } from 'react'
import { joinPath } from '../../lib/paths'
import type { AppTab } from '../../stores/tabs'
import { FilePane, usePane } from './FilePane'
import { LOCAL_ADAPTER, TransferList, remoteAdapter, requestTransfers, useTransferQueue } from './sftpShared'
import { useT } from '../../i18n'

/**
 * Tab SFTP theo HOST (mở từ nút SFTP trên hàng host): dual-pane local ↔ remote + hàng đợi transfer.
 * Phiên đã được mở khi tạo tab (`tab.sftpSessionId`). Trang SFTP "chọn host sau" là `SftpHome`.
 * Nút chuyển file nằm trên thanh công cụ của pane NGUỒN: Local có "Tải lên", Remote có "Tải về".
 */
export function SftpView({ tab, active }: { tab: AppTab; active: boolean }) {
  const t = useT()
  const sid = tab.sftpSessionId ?? ''
  const remoteAd = useMemo(() => remoteAdapter(sid, tab.sftpHome ?? '/'), [sid, tab.sftpHome])

  const local = usePane(LOCAL_ADAPTER)
  const remote = usePane(remoteAd)

  // Transfer xong → refresh pane ĐÍCH (download về local, upload lên remote)
  const queue = useTransferQueue(sid || null, (kind) => void (kind === 'download' ? local.refresh() : remote.refresh()))
  const messages = { duplicate: t('sftp.qDuplicate'), empty: t('sftp.qNothing') }

  const upload = (): void =>
    void requestTransfers(
      local.selectedEntries.map((e) => ({ label: e.name, run: () => window.infra.sftp.upload(sid, joinPath(local.path, e.name), remote.path) })),
      messages,
      () => void remote.refresh()
    )

  const download = (): void =>
    void requestTransfers(
      remote.selectedEntries.map((e) => ({ label: e.name, run: () => window.infra.sftp.download(sid, joinPath(remote.path, e.name), local.path) })),
      messages,
      () => void local.refresh()
    )

  return (
    <div className={`absolute inset-0 flex flex-col ${active ? '' : 'hidden'}`}>
      <div className="flex min-h-0 flex-1 gap-3 p-3">
        <FilePane
          title="Local"
          icon="local"
          adapter={LOCAL_ADAPTER}
          pane={local}
          bookmarkPlace="local"
          transfer={{ kind: 'upload', disabled: local.selectedEntries.length === 0, title: t('sftp.uploadTip'), onRun: upload }}
        />
        <FilePane
          title="Remote"
          icon="remote"
          adapter={remoteAd}
          pane={remote}
          bookmarkPlace={`host:${tab.sftpHostId ?? sid}`}
          transfer={{ kind: 'download', disabled: remote.selectedEntries.length === 0, title: t('sftp.downloadTip'), onRun: download }}
        />
      </div>
      <TransferList sessionId={sid || null} queue={queue} />
    </div>
  )
}
