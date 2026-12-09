import { useEffect, useState } from 'react'
import type { LoginItemDto } from '@infra/shared'
import { useT } from '../i18n'
import { useToastsStore } from '../stores/toasts'
import { useTrayStore } from '../stores/tray'
import { SettingsCard, Switch } from './SettingsParts'

/** Cài đặt → Ứng dụng: khởi động cùng hệ thống + đóng cửa sổ thì thu vào khay. */
export function SettingsApp() {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const closeToTray = useTrayStore((s) => s.closeToTray)
  const setCloseToTray = useTrayStore((s) => s.setCloseToTray)
  // null = đang hỏi main; trạng thái luôn lấy từ hệ điều hành, không lưu ở renderer
  const [login, setLogin] = useState<LoginItemDto | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    // Preload cũ (pnpm dev mới nạp lại renderer, chưa khởi động lại main) chưa có hàm này —
    // coi như không hỗ trợ thay vì ném lỗi làm sập cả màn Cài đặt
    const get = window.infra.app.getLoginItem as (() => Promise<LoginItemDto>) | undefined
    ;(typeof get === 'function' ? get() : Promise.reject(new Error('no preload')))
      .then((s) => alive && setLogin(s))
      .catch(() => alive && setLogin({ supported: false, reason: 'platform', openAtLogin: false }))
    return () => {
      alive = false
    }
  }, [])

  const toggleLogin = async (on: boolean): Promise<void> => {
    setBusy(true)
    try {
      const next = await window.infra.app.setLoginItem(on)
      setLogin(next)
      // Hệ điều hành có thể lặng lẽ bỏ qua (chính sách máy, quyền) — báo rõ thay vì để công tắc nói dối
      if (next.openAtLogin !== on) push(t('settings.loginItemFailed'))
    } catch {
      push(t('settings.loginItemFailed'))
    } finally {
      setBusy(false)
    }
  }

  const loginNote = login && !login.supported ? (login.reason === 'dev' ? t('settings.loginItemDev') : t('settings.loginItemUnsupported')) : null

  return (
    <div className="@container grid gap-4 @3xl:grid-cols-2">
      <SettingsCard
        glyph="play"
        title={t('settings.loginItem')}
        extra={
          <Switch
            checked={login?.openAtLogin ?? false}
            onChange={(v) => {
              if (login?.supported && !busy) void toggleLogin(v)
            }}
            label={t('settings.loginItem')}
            disabled={!login?.supported || busy}
          />
        }
      >
        <p className="text-subtle text-[11px] leading-relaxed">{t('settings.loginItemHint')}</p>
        {loginNote && <p className="border-edge bg-app/40 text-warning mt-2 rounded-lg border px-3 py-2 text-[11px]">{loginNote}</p>}
      </SettingsCard>

      <SettingsCard
        glyph="external"
        title={t('settings.closeToTray')}
        extra={<Switch checked={closeToTray} onChange={setCloseToTray} label={t('settings.closeToTray')} />}
      >
        <p className="text-subtle text-[11px] leading-relaxed">{t('settings.closeToTrayHint')}</p>
      </SettingsCard>
    </div>
  )
}
