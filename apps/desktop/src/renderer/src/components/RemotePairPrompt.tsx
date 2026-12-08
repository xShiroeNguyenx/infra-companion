import { useEffect, useState } from 'react'
import { formatRemoteFingerprint, formatRemoteSas, type RemotePairRequestDto } from '@infra/shared'
import { Button, Modal } from './ui'
import { useT } from '../i18n'
import { secondsLeft } from '../lib/remoteView'

/**
 * Hộp duyệt ghép điện thoại. Đây là chốt chặn chính khi QR bị nhìn trộm: người chụp được mã có thể
 * ghép trước chủ máy, và chỉ việc so mã 6 số giữa hai màn hình mới lộ ra chuyện đó.
 *
 * Như hộp duyệt lệnh MCP: Esc / ✕ / nút mặc định (autoFocus) đều là TỪ CHỐI, bấm ra ngoài không
 * đóng hộp. Enter quen tay không được phép ghép một thiết bị lạ. Hết hạn thì main tự từ chối và báo
 * về, PromptsHost gỡ hộp này đi.
 */
export function RemotePairPrompt({ request, onDecide }: { request: RemotePairRequestDto; onDecide: (approve: boolean) => void }) {
  const t = useT()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <Modal title={t('remote.approveTitle')} onClose={() => onDecide(false)} closeOnBackdrop={false}>
      <div className="w-[460px] max-w-full">
        <p className="text-muted mb-3 text-xs leading-relaxed">{t('remote.approveDesc', { name: request.deviceName })}</p>
        <div className="ui-well border-edge-strong bg-input mb-3 rounded border px-3 py-3 text-center">
          <div className="text-subtle text-[11px] tracking-wide uppercase">{t('remote.approveSas')}</div>
          <div className="text-content mt-1 font-mono text-4xl font-semibold tracking-[0.18em] tabular-nums">{formatRemoteSas(request.sas)}</div>
        </div>
        <div className="text-subtle mb-3 text-[11px]">
          {t('remote.approveFp')}: <span className="text-content font-mono tracking-wider">{formatRemoteFingerprint(request.fingerprint)}</span>
        </div>
        <p className="text-warning mb-3 text-xs leading-relaxed">{t('remote.approveWarn')}</p>
        <div className="flex items-center gap-2">
          <span className="text-subtle min-w-0 flex-1 text-[11px] tabular-nums">{t('remote.approveExpires', { s: secondsLeft(request.expiresAt, now) })}</span>
          <Button autoFocus onClick={() => onDecide(false)}>
            {t('remote.approveDeny')}
          </Button>
          <Button variant="primary" onClick={() => onDecide(true)}>
            {t('remote.approveAllow')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
