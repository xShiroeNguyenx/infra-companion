import { CompareView } from './CompareView'
import { useTabsStore } from '../stores/tabs'
import { Modal } from './ui'
import { HeaderWave } from './HeaderWave'
import { MonGlyph } from './MonitorGlyphs'
import { useT } from '../i18n'

/** Phần đầu dùng chung cho popup và tab: icon + tiêu đề + mô tả. */
export function CompareHeading() {
  const t = useT()
  return (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="layers" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('compare.heading')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('compare.subtitle')}</div>
      </div>
    </div>
  )
}

/**
 * F49 — So sánh file config trên NHIỀU host SSH (popup). Nội dung nằm trong CompareView (dùng
 * chung với tab). Nút "Mở ở tab" chuyển sang xem toàn màn hình như tab server.
 */
export function CompareModal({ onClose }: { onClose: () => void }) {
  const t = useT()
  const openCompareTab = useTabsStore((s) => s.openCompareTab)
  return (
    <Modal
      title={t('compare.heading')}
      onClose={onClose}
      closeOnBackdrop={false}
      width="w-[min(1280px,95vw)]"
      header={
        <>
          <CompareHeading />
          <HeaderWave className="!left-auto !w-1/2 right-0" />
        </>
      }
      headerExtra={
        <button
          type="button"
          className="ui-tbtn border-edge-strong text-muted hover:bg-hover inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs"
          onClick={() => {
            openCompareTab()
            onClose()
          }}
        >
          <MonGlyph id="external" size={13} />
          {t('compare.openInTab')}
        </button>
      }
    >
      <div className="flex h-[76vh] w-full flex-col py-1">
        <CompareView onCancel={onClose} />
      </div>
    </Modal>
  )
}
