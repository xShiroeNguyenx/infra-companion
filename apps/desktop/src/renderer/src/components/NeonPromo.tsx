import { useEffect, useRef, useState } from 'react'
import { artFeaturesBanner } from '../lib/toolArt'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { useSettingsStore, type ThemeMode } from '../stores/settings'

/**
 * Nút "Theme Neon mới" ở góc phải thanh tab — cho người đang dùng Tối/Sáng biết có theme mới và
 * đổi thử bằng một cú bấm, khỏi phải tự tìm vào Cài đặt → Chế độ màu.
 *
 * Vòng đời (lưu ở `infra.neonPromo`):
 * - `new`: nút nhấp nháy. Mở hộp xem trước một lần là thành `seen` — vẫn hiện nhưng đứng yên, vì
 *   thứ nhấp nháy mãi ở góc màn hình trong lúc làm việc là quấy rầy chứ không còn là báo tin.
 * - `tried`: đã bấm Dùng thử. Từ đó không hiện nữa, kể cả khi user quay về theme cũ — họ đã thấy
 *   và đã chọn, hiện lại là nài ép.
 * - `dismissed`: bấm "Không hiện lại".
 * Người đang dùng Neon sẵn thì không bao giờ thấy nút.
 *
 * Sau khi bấm Dùng thử, hộp vẫn mở và đổi sang "Giữ Neon / Quay lại …": cả app đã đổi màu ngay
 * phía sau hộp, user nhìn là quyết được, và đường quay lại nằm ngay đó chứ không phải đi tìm.
 * Theme cũ chỉ nhớ trong state của lần mở này — đóng hộp (bấm ra ngoài / Esc) là giữ Neon.
 */
const PROMO_KEY = 'infra.neonPromo'
type PromoState = 'new' | 'seen' | 'tried' | 'dismissed'

function readPromo(): PromoState {
  const v = localStorage.getItem(PROMO_KEY)
  return v === 'seen' || v === 'tried' || v === 'dismissed' ? v : 'new'
}

const THEME_LABEL: Record<ThemeMode, I18nKey> = {
  dark: 'settings.themeDark',
  light: 'settings.themeLight',
  neon: 'settings.themeNeon'
}

function Sparkle({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden className="shrink-0">
      <path d="M8 1.5l1.5 4.2 4.2 1.5-4.2 1.5L8 12.9 6.5 8.7 2.3 7.2l4.2-1.5L8 1.5z" fill="currentColor" />
      <path d="M13 11l.6 1.6 1.6.6-1.6.6L13 15.4l-.6-1.6-1.6-.6 1.6-.6L13 11z" fill="currentColor" opacity="0.7" />
    </svg>
  )
}

export function NeonPromo() {
  const t = useT()
  const theme = useSettingsStore((s) => s.theme)
  const setTheme = useSettingsStore((s) => s.setTheme)
  const [state, setState] = useState<PromoState>(readPromo)
  const [open, setOpen] = useState(false)
  /** Theme trước khi bấm Dùng thử — khác null nghĩa là hộp đang ở bước "Giữ / Quay lại". */
  const [prev, setPrev] = useState<ThemeMode | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  const save = (next: PromoState): void => {
    localStorage.setItem(PROMO_KEY, next)
    setState(next)
  }
  const close = (): void => {
    setOpen(false)
    setPrev(null)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const deciding = open && prev !== null
  if (!deciding && (theme === 'neon' || state === 'tried' || state === 'dismissed')) return null

  const toggle = (): void => {
    if (open) return close()
    setOpen(true)
    if (state === 'new') save('seen')
  }
  const tryNeon = (): void => {
    setPrev(theme)
    setTheme('neon')
    save('tried')
  }
  const revert = (): void => {
    if (prev) setTheme(prev)
    close()
  }

  return (
    <div className="relative flex shrink-0 items-center px-1.5" ref={ref}>
      <button
        type="button"
        className="ui-neon-promo relative flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold whitespace-nowrap"
        data-pulse={state === 'new' ? 'true' : undefined}
        title={t('neonPromo.tip')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <Sparkle />
        {t('neonPromo.pill')}
        {state === 'new' && (
          <span className="absolute -top-0.5 -right-0.5 flex size-2" aria-hidden>
            <span className="absolute inline-flex size-full rounded-full bg-[#22d3ee] opacity-75 motion-safe:animate-ping" />
            <span className="relative inline-flex size-2 rounded-full bg-[#22d3ee]" />
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('neonPromo.title')}
          className="ui-neon-promo-pop bg-elevated absolute top-8 right-1 z-50 w-80 overflow-hidden rounded-xl border shadow-2xl"
        >
          <div className="relative">
            <img src={artFeaturesBanner} alt="" draggable={false} className="block h-[90px] w-full object-cover" />
            <div className="from-elevated absolute inset-x-0 bottom-0 h-8 bg-linear-to-t to-transparent" />
            <span className="absolute top-2 left-2 rounded-full bg-[#22d3ee] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#062a33] uppercase">
              {t('neonPromo.badge')}
            </span>
          </div>
          <div className="space-y-2 px-3.5 pt-1 pb-3.5">
            <p className="ui-neon-promo-title text-base font-bold">{deciding ? t('neonPromo.triedTitle') : t('neonPromo.title')}</p>
            <p className="text-muted text-xs leading-relaxed">
              {deciding ? t('neonPromo.triedDesc', { theme: t(THEME_LABEL[prev]) }) : t('neonPromo.desc')}
            </p>
            <div className="flex items-center gap-2 pt-1">
              {deciding ? (
                <>
                  <button type="button" className="ui-neon-promo-cta rounded-lg px-3 py-1.5 text-xs font-semibold" onClick={close}>
                    {t('neonPromo.keep')}
                  </button>
                  <button
                    type="button"
                    className="border-edge-strong text-muted hover:bg-hover hover:text-content rounded-lg border px-3 py-1.5 text-xs"
                    onClick={revert}
                  >
                    {t('neonPromo.revert', { theme: t(THEME_LABEL[prev]) })}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="ui-neon-promo-cta rounded-lg px-3 py-1.5 text-xs font-semibold" onClick={tryNeon}>
                    {t('neonPromo.try')}
                  </button>
                  <button
                    type="button"
                    className="border-edge-strong text-muted hover:bg-hover hover:text-content rounded-lg border px-3 py-1.5 text-xs"
                    onClick={close}
                  >
                    {t('neonPromo.later')}
                  </button>
                  <button
                    type="button"
                    className="text-subtle hover:text-content ml-auto text-[11px] underline-offset-2 hover:underline"
                    onClick={() => {
                      save('dismissed')
                      close()
                    }}
                  >
                    {t('neonPromo.never')}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
