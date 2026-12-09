import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, displayKey, eventToCombo, isValidShortcut, type ShortcutAction } from '../lib/shortcuts'
import { useSettingsStore } from '../stores/settings'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { SettingsCard } from './SettingsParts'

const ACTION_GLYPH: Record<ShortcutAction, MonGlyphId> = {
  copy: 'copy',
  paste: 'download',
  find: 'search',
  explain: 'spark',
  prevPrompt: 'up',
  nextPrompt: 'down'
}

/** Tách combo thành từng phím để vẽ thành nút phím. `Ctrl++` (phím cộng) vẫn tách đúng. */
function comboKeys(combo: string): string[] {
  if (combo.endsWith('++')) return [...combo.slice(0, -2).split('+'), '+'].map(displayKey)
  return combo.split('+').map(displayKey)
}

function Keys({ combo }: { readonly combo: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      {comboKeys(combo).map((k, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="text-subtle text-[10px]">+</span>}
          <kbd className="border-edge-strong bg-app text-content rounded border border-b-2 px-1.5 py-0.5 font-mono text-[11px]">{k}</kbd>
        </span>
      ))}
    </span>
  )
}

/** Cài đặt → Phím tắt: danh sách có ô tìm, bấm vào phím để ghi tổ hợp mới. */
export function SettingsShortcuts() {
  const t = useT()
  const { shortcuts, setShortcut, resetShortcuts } = useSettingsStore()
  // Đang "ghi" phím tắt cho action nào (null = không ghi) + lỗi combo không hợp lệ
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const [scError, setScError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  // Ghi phím tắt: bắt keydown pha CAPTURE (chạy trước Esc-đóng-Settings + trước xterm) → chuẩn hoá
  // combo. Esc = huỷ ghi (stopPropagation nên KHÔNG đóng Settings). Modifier đơn → chờ phím chính.
  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecording(null)
        return
      }
      const combo = eventToCombo(e)
      if (!combo) return // mới bấm Ctrl/Shift… chờ phím chính
      if (!isValidShortcut(combo)) {
        setScError(t('settings.scInvalid'))
        return
      }
      setScError(null)
      setShortcut(recording, combo)
      setRecording(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, setShortcut, t])

  const q = query.trim().toLowerCase()
  const rows = SHORTCUT_ACTIONS.filter(
    (a) => !q || t(`settings.sc.${a}`).toLowerCase().includes(q) || shortcuts[a].toLowerCase().includes(q)
  )
  const changed = SHORTCUT_ACTIONS.some((a) => shortcuts[a] !== DEFAULT_SHORTCUTS[a])

  return (
    <div className="@container">
      <div className="grid gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
        <SettingsCard glyph="info" title={t('settings.scHowTitle')} className="@4xl:self-start">
          <ol className="space-y-2.5">
            {(['settings.scStep1', 'settings.scStep2', 'settings.scStep3'] as const).map((k, i) => (
              <li key={k} className="flex items-start gap-2.5">
                <span className="border-accent/40 bg-accent-soft/40 text-accent grid size-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold">
                  {i + 1}
                </span>
                <span className="text-muted text-xs leading-relaxed">{t(k)}</span>
              </li>
            ))}
          </ol>
          <p className="border-edge bg-app/40 text-subtle mt-3 rounded-lg border px-3 py-2 text-[11px] leading-relaxed">{t('settings.shortcutsHint')}</p>
          <p className="text-subtle mt-2 text-[11px] leading-relaxed">{t('settings.scNote')}</p>
        </SettingsCard>

        <SettingsCard
          glyph="bolt"
          title={t('settings.scListTitle')}
          sub={t('settings.scListSub')}
          extra={
            <button
              type="button"
              disabled={!changed}
              onClick={() => {
                setRecording(null)
                setScError(null)
                resetShortcuts()
              }}
              className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs disabled:opacity-40"
            >
              <MonGlyph id="refresh" size={12} />
              {t('settings.scResetAll')}
            </button>
          }
        >
          <div className="relative mb-3">
            <MonGlyph id="search" size={14} className="text-subtle pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('settings.scSearchPh')}
              className="ui-field border-edge-strong bg-input text-content w-full rounded-lg border py-1.5 pr-3 pl-8 text-xs outline-none"
            />
          </div>

          <div className="border-edge overflow-hidden rounded-lg border">
            <div className="border-edge bg-app/40 text-subtle grid grid-cols-[minmax(0,1fr)_12rem_2rem] gap-3 border-b px-3 py-2 text-[10px] font-semibold tracking-wide uppercase">
              <span>{t('settings.scColAction')}</span>
              <span>{t('settings.scColKeys')}</span>
              <span />
            </div>
            {rows.map((action) => {
              const dup = SHORTCUT_ACTIONS.some((a) => a !== action && shortcuts[a] === shortcuts[action])
              const rec = recording === action
              const isDefault = shortcuts[action] === DEFAULT_SHORTCUTS[action]
              return (
                <div key={action} className="border-edge grid grid-cols-[minmax(0,1fr)_12rem_2rem] items-center gap-3 border-b px-3 py-2 last:border-b-0">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <MonGlyph id={ACTION_GLYPH[action]} size={16} className="text-muted" />
                    <span className="text-content truncate text-sm">{t(`settings.sc.${action}`)}</span>
                    {dup && !rec && (
                      <span className="text-warning shrink-0" title={t('settings.scConflict')}>
                        <MonGlyph id="warn" size={14} />
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setScError(null)
                      setRecording(rec ? null : action)
                    }}
                    title={t('settings.scEditTitle')}
                    className={`flex h-8 items-center rounded-md border px-2 text-left ${
                      rec ? 'border-accent bg-accent-soft/40 text-accent animate-pulse text-xs' : dup ? 'border-warning/50 hover:bg-hover' : 'border-transparent hover:border-edge-strong hover:bg-hover'
                    }`}
                  >
                    {rec ? t('settings.scPress') : <Keys combo={shortcuts[action]} />}
                  </button>
                  {/* Trả riêng một phím về mặc định — chỉ hiện khi đã đổi */}
                  {isDefault ? (
                    <span />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShortcut(action, DEFAULT_SHORTCUTS[action])}
                      title={t('settings.scResetOne', { keys: DEFAULT_SHORTCUTS[action] })}
                      aria-label={t('settings.scResetOne', { keys: DEFAULT_SHORTCUTS[action] })}
                      className="text-subtle hover:bg-hover hover:text-content grid size-7 place-items-center rounded-md"
                    >
                      <MonGlyph id="refresh" size={13} />
                    </button>
                  )}
                </div>
              )
            })}
            {rows.length === 0 && <p className="text-subtle px-3 py-4 text-center text-xs">{t('settings.scNoMatch')}</p>}
          </div>
          {scError && <p className="text-danger mt-2 text-xs">{scError}</p>}
        </SettingsCard>
      </div>
    </div>
  )
}
