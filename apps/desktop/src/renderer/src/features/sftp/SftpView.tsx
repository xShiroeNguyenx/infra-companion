import { useMemo } from 'react'
import { joinPath } from '../../lib/paths'
import type { AppTab } from '../../stores/tabs'
import { FilePane, usePane } from './FilePane'
import {
  LOCAL_ADAPTER,
  TransferArrows,
  TransferList,
  remoteAdapter,
  requestTransfer,
  useTransferQueue
} from './sftpShared'
import { useT } from '../../i18n'

/**
 * Tab SFTP theo HOST (mở từ nút SFTP trên hàng host): dual-pane local ↔ remote + hàng đợi transfer.
 * Phiên đã được mở khi tạo tab (`tab.sftpSessionId`). Trang SFTP "chọn host sau" là `SftpHome`.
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

  const upload = (): void => {
    const entry = local.selected
    if (!entry) return
    void requestTransfer(
      () => window.infra.sftp.upload(sid, joinPath(local.path, entry.name), remote.path),
      messages,
      () => void remote.refresh()
    )
  }

  const download = (): void => {
    const entry = remote.selected
    if (!entry) return
    void requestTransfer(
      () => window.infra.sftp.download(sid, joinPath(remote.path, entry.name), local.path),
      messages,
      () => void local.refresh()
    )
  }

  return (
    <div className={`absolute inset-0 flex flex-col ${active ? '' : 'hidden'}`}>
      <div className="flex min-h-0 flex-1 gap-0 p-2">
        <FilePane title="Local" adapter={LOCAL_ADAPTER} pane={local} />
        <TransferArrows
          canUpload={!!local.selected}
          canDownload={!!remote.selected}
          onUpload={upload}
          onDownload={download}
        />
        <FilePane title="Remote" adapter={remoteAd} pane={remote} />
      </div>
      <TransferList sessionId={sid || null} queue={queue} />
    </div>
  )
}
