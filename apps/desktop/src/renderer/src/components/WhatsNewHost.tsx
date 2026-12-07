import { useEffect, useState } from 'react'
import { shouldShowWhatsNew } from '@infra/shared'
import { Button, Modal } from './ui'
import { MiniMarkdown } from '../lib/miniMarkdown'
import { useT } from '../i18n'

/**
 * Hộp "Có gì mới" — tự hiện MỘT lần sau khi app được cập nhật lên version mới hơn.
 *
 * Nội dung là mục CHANGELOG của đúng version đang chạy, đã nhúng lúc build (`__RELEASE_NOTES__`,
 * cùng nguồn với tab Trợ giúp → Có gì mới) nên chạy offline và không bao giờ nói về một bản khác.
 *
 * Version đã thấy lưu ở localStorage. Chỉ ghi lại KHI người dùng đóng hộp: app bị tắt giữa chừng
 * (hoặc vault còn khoá) thì lần mở sau vẫn hiện, không ai bị lỡ. Không đi qua `ui.modal` — store
 * đó chỉ giữ một giá trị, mở công cụ khác sẽ làm hộp này biến mất trước khi kịp đọc.
 */

const LAST_SEEN_KEY = 'infra.whatsNew.lastSeenVersion'

/**
 * Đọc MỘT lần lúc nạp module, trước khi các store kịp ghi gì: bản cũ chưa có khoá `lastSeen`,
 * nên dấu hiệu duy nhất phân biệt "vừa cập nhật" với "vừa cài lần đầu" là localStorage đã có dữ
 * liệu từ trước hay chưa.
 */
const initial = ((): { lastSeen: string | null; hasPriorState: boolean } => {
  try {
    return { lastSeen: localStorage.getItem(LAST_SEEN_KEY), hasPriorState: localStorage.length > 0 }
  } catch {
    return { lastSeen: null, hasPriorState: false }
  }
})()

function remember(): void {
  try {
    localStorage.setItem(LAST_SEEN_KEY, __APP_VERSION__)
  } catch {
    // localStorage đầy / bị chặn: lần sau hộp hiện lại — phiền nhẹ, không mất gì
  }
}

export function WhatsNewHost({ locked }: { locked: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(() =>
    shouldShowWhatsNew({ current: __APP_VERSION__, lastSeen: initial.lastSeen, hasPriorState: initial.hasPriorState, hasNotes: Boolean(__RELEASE_NOTES__) })
  )

  // Không có gì để hiện (cài lần đầu, cùng version, bản build thiếu ghi chú) → ghi mốc ngay để
  // lần cập nhật SAU có cái mà so.
  useEffect(() => {
    if (!open) remember()
    // chỉ chạy lúc mount: `open` về false do người dùng đóng thì `close` đã tự ghi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Vault còn khoá thì màn khoá đang phủ cả app — chờ mở khoá rồi mới hiện
  if (!open || locked) return null

  const close = (): void => {
    remember()
    setOpen(false)
  }

  return (
    <Modal title={t('whatsNew.heading', { version: __APP_VERSION__ })} onClose={close} closeOnBackdrop={false}>
      <div className="w-[680px] max-w-full">
        <p className="text-muted mb-3 text-xs leading-relaxed">
          {initial.lastSeen ? t('whatsNew.updatedFrom', { from: initial.lastSeen, to: __APP_VERSION__ }) : t('whatsNew.updated', { to: __APP_VERSION__ })}
        </p>
        <div className="ui-well border-edge bg-input max-h-[58vh] overflow-y-auto rounded border px-4 py-3">
          <MiniMarkdown source={__RELEASE_NOTES__} />
        </div>
        <div className="mt-3 flex items-center gap-3">
          <span className="text-subtle min-w-0 flex-1 text-[11px] leading-relaxed">{t('whatsNew.again')}</span>
          <Button variant="primary" autoFocus onClick={close}>
            {t('whatsNew.ok')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
