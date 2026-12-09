import { useState } from 'react'
import { NOTIFY_SECONDS_LIMITS, OSC133_BASH_SNIPPET } from '@infra/shared'
import { useT } from '../i18n'
import { useSettingsStore, type CommandAlias } from '../stores/settings'
import { useToastsStore } from '../stores/toasts'
import { MonGlyph } from './MonitorGlyphs'
import { SettingsCard, Switch } from './SettingsParts'
import { ConfirmModal, TextInput } from './ui'

/** Số gợi ý tối đa trong dropdown — cùng con số TerminalPane dùng. */
const SUGGEST_MAX = 8

/**
 * Cài đặt → Auto-complete: shell integration, báo lệnh chạy lâu, lịch sử lệnh, gợi ý lệnh và
 * danh sách lệnh tắt. Mọi thứ lưu ngay khi đổi như trước, không có bước "Áp dụng".
 */
export function SettingsSmart() {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const {
    autoCompleteEnabled,
    commandAliases,
    setAutoCompleteEnabled,
    setCommandAliases,
    shellMarksEnabled,
    setShellMarksEnabled,
    notifyLongCommands,
    setNotifyLongCommands,
    notifyLongSeconds,
    setNotifyLongSeconds,
    commandHistoryEnabled,
    setCommandHistoryEnabled
  } = useSettingsStore()
  /** F24 — đang hỏi xác nhận xoá sạch lịch sử lệnh (mất dữ liệu, không hoàn lại). */
  const [clearCmdHistory, setClearCmdHistory] = useState(false)
  const [probe, setProbe] = useState('')
  // Chữ đang gõ trong ô giây — chỉ lưu (đã kẹp) khi rời ô hoặc Enter, để gõ dở "1" không bị kẹp lên 5
  const [secDraft, setSecDraft] = useState<string | null>(null)
  const commitSeconds = (): void => {
    if (secDraft !== null && secDraft !== '') setNotifyLongSeconds(Number(secDraft))
    setSecDraft(null)
  }
  const stepSeconds = (delta: number): void => setNotifyLongSeconds(notifyLongSeconds + delta)

  const updateAlias = (i: number, patch: Partial<CommandAlias>): void =>
    setCommandAliases(commandAliases.map((a, idx) => (idx === i ? { ...a, ...patch } : a)))
  const removeAlias = (i: number): void => setCommandAliases(commandAliases.filter((_, idx) => idx !== i))
  const addAlias = (): void => setCommandAliases([...commandAliases, { trigger: '', command: '' }])

  // Lọc y như terminal: từ tắt bắt đầu bằng chữ đã gõ, không phân biệt hoa thường
  const low = probe.trim().toLowerCase()
  const matches = low ? commandAliases.filter((a) => a.trigger && a.trigger.toLowerCase().startsWith(low)).slice(0, SUGGEST_MAX) : []

  const btn = 'ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs'

  return (
    <div className="@container space-y-4">
      <div className="grid gap-4 @3xl:grid-cols-2">
        {/* F23/F26 — Shell integration đứng ĐẦU: phải bật trước thì các tuỳ chọn dưới mới có tác dụng */}
        <SettingsCard
          glyph="term"
          title={t('settings.shellMarksTitle')}
          sub={t('settings.shellMarks')}
          extra={<Switch checked={shellMarksEnabled} onChange={setShellMarksEnabled} label={t('settings.shellMarks')} />}
        >
          <p className="text-subtle mb-3 text-[11px] leading-relaxed">{t('settings.shellMarksHint')}</p>
          <button
            type="button"
            className={btn}
            onClick={() => {
              void navigator.clipboard.writeText(OSC133_BASH_SNIPPET).then(() => push(t('settings.shellMarksCopied'), 'info'))
            }}
          >
            {t('settings.shellMarksCopy')}
          </button>
        </SettingsCard>

        <SettingsCard
          glyph="clock"
          title={t('settings.notifyLong')}
          extra={<Switch checked={notifyLongCommands} onChange={setNotifyLongCommands} label={t('settings.notifyLong')} />}
        >
          <p className="text-subtle text-[11px] leading-relaxed">{t('settings.notifyLongHint')}</p>
          <div className={`mt-3 flex items-center justify-between gap-3 ${notifyLongCommands ? '' : 'opacity-50'}`}>
            <label htmlFor="notify-long-seconds" className="text-muted text-xs font-medium">
              {t('settings.notifyLongSeconds')}
            </label>
            <div className="border-edge-strong bg-input flex shrink-0 items-center overflow-hidden rounded-lg border">
              <button
                type="button"
                disabled={!notifyLongCommands || notifyLongSeconds <= NOTIFY_SECONDS_LIMITS.min}
                onClick={() => stepSeconds(-5)}
                title={t('settings.notifyLongLess')}
                aria-label={t('settings.notifyLongLess')}
                className="text-muted hover:bg-hover hover:text-content grid h-8 w-8 place-items-center disabled:opacity-40"
              >
                <MonGlyph id="dash" size={14} />
              </button>
              <input
                id="notify-long-seconds"
                inputMode="numeric"
                disabled={!notifyLongCommands}
                value={secDraft ?? String(notifyLongSeconds)}
                onChange={(e) => setSecDraft(e.target.value.replace(/[^0-9]/g, ''))}
                onBlur={commitSeconds}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitSeconds()
                }}
                className="text-content border-edge h-8 w-16 border-x bg-transparent text-center font-mono text-xs tabular-nums outline-none"
              />
              <button
                type="button"
                disabled={!notifyLongCommands || notifyLongSeconds >= NOTIFY_SECONDS_LIMITS.max}
                onClick={() => stepSeconds(5)}
                title={t('settings.notifyLongMore')}
                aria-label={t('settings.notifyLongMore')}
                className="text-muted hover:bg-hover hover:text-content grid h-8 w-8 place-items-center disabled:opacity-40"
              >
                <MonGlyph id="plus" size={14} />
              </button>
            </div>
          </div>
        </SettingsCard>

        {/* F24 — lịch sử lệnh ĂN THEO shell integration: không có OSC 133 thì không biết ranh giới lệnh */}
        <SettingsCard
          glyph="save"
          title={t('cmdHistory.settingLabel')}
          extra={<Switch checked={commandHistoryEnabled} onChange={setCommandHistoryEnabled} label={t('cmdHistory.settingLabel')} />}
        >
          <p className="text-subtle mb-3 text-[11px] leading-relaxed">{t('cmdHistory.settingHint')}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btn}
              onClick={() => {
                void window.infra.commandHistory.export(null).then((path) => {
                  if (path) push(t('cmdHistory.exported', { path }), 'info')
                })
              }}
            >
              <MonGlyph id="external" size={13} />
              {t('cmdHistory.export')}
            </button>
            <button
              type="button"
              className={btn}
              onClick={() => {
                void window.infra.commandHistory.import().then((result) => {
                  // LUÔN 'info': `push` mặc định kind='error' nên `undefined` sẽ ra toast ĐỎ cho những
                  // kết quả bình thường — 'Đã huỷ', hay nhập lại đúng file vừa xuất (added=0).
                  if (result.message) push(result.message, 'info')
                })
              }}
            >
              <MonGlyph id="download" size={13} />
              {t('cmdHistory.import')}
            </button>
            {/* Xoá sạch là mất dữ liệu, nên hỏi trước — cùng khuôn với các nút xoá khác. */}
            <button
              type="button"
              onClick={() => setClearCmdHistory(true)}
              className="ui-tbtn border-danger/40 text-danger hover:bg-danger/10 flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs"
            >
              <MonGlyph id="trash" size={13} />
              {t('cmdHistory.clear')}
            </button>
          </div>
        </SettingsCard>

        <SettingsCard
          glyph="spark"
          title={t('settings.autocompleteEnable')}
          extra={<Switch checked={autoCompleteEnabled} onChange={setAutoCompleteEnabled} label={t('settings.autocompleteEnable')} />}
        >
          <p className="text-subtle text-[11px] leading-relaxed">{t('settings.autocompleteHint')}</p>
        </SettingsCard>
      </div>

      <div className="grid gap-4 @4xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <SettingsCard glyph="list" title={t('settings.aliasesTitle')} sub={t('settings.aliasesSub')}>
          <div className={`space-y-2 ${autoCompleteEnabled ? '' : 'opacity-60'}`}>
            <div className="text-subtle grid grid-cols-[8rem_minmax(0,1fr)_auto] gap-2 px-1 text-[10px] font-semibold tracking-wide uppercase">
              <span>{t('settings.aliasTrigger')}</span>
              <span>{t('settings.aliasCommand')}</span>
              <span className="w-8" />
            </div>
            {commandAliases.map((alias, i) => (
              <div key={i} className="border-edge bg-app/30 grid grid-cols-[8rem_minmax(0,1fr)_auto] items-start gap-2 rounded-lg border p-2">
                <TextInput
                  value={alias.trigger}
                  onChange={(e) => updateAlias(i, { trigger: e.target.value })}
                  placeholder={t('settings.aliasTriggerPh')}
                  className="!font-mono !text-xs"
                />
                <div className="flex min-w-0 flex-col gap-1">
                  <TextInput
                    value={alias.command}
                    onChange={(e) => updateAlias(i, { command: e.target.value })}
                    placeholder={t('settings.aliasCommandPh')}
                    className="!font-mono !text-xs"
                  />
                  <TextInput
                    value={alias.note ?? ''}
                    onChange={(e) => updateAlias(i, { note: e.target.value })}
                    placeholder={t('settings.aliasNotePh')}
                    className="!text-[11px]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeAlias(i)}
                  className="border-edge text-subtle hover:text-danger hover:border-danger/50 grid size-8 place-items-center rounded-md border"
                  title={t('settings.aliasRemove')}
                  aria-label={t('settings.aliasRemove')}
                >
                  <MonGlyph id="trash" size={14} />
                </button>
              </div>
            ))}
            {commandAliases.length === 0 && <p className="text-subtle py-3 text-center text-xs">{t('settings.aliasEmpty')}</p>}
            <button
              type="button"
              onClick={addAlias}
              className="ui-tbtn border-accent/40 text-accent hover:bg-accent-soft/40 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-2 py-2 text-xs font-medium"
            >
              <MonGlyph id="plus" size={13} />
              {t('settings.aliasAdd')}
            </button>
          </div>
        </SettingsCard>

        <SettingsCard glyph="search" title={t('settings.aliasPreview')} sub={t('settings.aliasPreviewSub')} className="@4xl:self-start">
          {/* Terminal thu nhỏ: gõ thử một từ tắt, dropdown lọc đúng như khi gõ ở terminal thật */}
          <div className="border-edge-strong bg-app overflow-hidden rounded-lg border">
            <div className="border-edge bg-panel flex h-7 items-center gap-1.5 border-b px-3">
              <span className="bg-danger size-2 rounded-full" />
              <span className="bg-warning size-2 rounded-full" />
              <span className="bg-success size-2 rounded-full" />
            </div>
            <div className="p-3 font-mono text-xs">
              <label className="flex items-center gap-1">
                <span className="text-success shrink-0">deploy@app-01</span>
                <span className="text-muted shrink-0">:~$</span>
                <input
                  value={probe}
                  data-probe
                  onChange={(e) => setProbe(e.target.value)}
                  spellCheck={false}
                  placeholder={t('settings.aliasPreviewPh')}
                  className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent outline-none"
                />
              </label>
              {low !== '' && (
                <div className="border-edge-strong bg-elevated mt-2 overflow-hidden rounded-md border shadow-lg">
                  {!autoCompleteEnabled ? (
                    <p className="text-subtle px-3 py-2 font-sans text-[11px]">{t('settings.aliasPreviewOff')}</p>
                  ) : matches.length === 0 ? (
                    <p className="text-subtle px-3 py-2 font-sans text-[11px]">{t('settings.aliasPreviewNone')}</p>
                  ) : (
                    matches.map((a, i) => (
                      <div key={i} className={`flex items-baseline gap-3 px-3 py-1.5 ${i === 0 ? 'bg-accent-soft/60' : ''}`}>
                        <span className="text-content shrink-0">{a.trigger}</span>
                        <span className="text-muted min-w-0 flex-1 truncate">{a.command}</span>
                        {a.note && <span className="text-subtle hidden truncate font-sans text-[10px] @lg:inline">{a.note}</span>}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </SettingsCard>
      </div>

      {clearCmdHistory && (
        <ConfirmModal
          title={t('cmdHistory.clear')}
          message={t('cmdHistory.clearConfirm')}
          confirmLabel={t('cmdHistory.clear')}
          onCancel={() => setClearCmdHistory(false)}
          onConfirm={() => {
            setClearCmdHistory(false)
            void window.infra.commandHistory.clear(null).then((n) => push(t('cmdHistory.cleared', { n }), 'info'))
          }}
        />
      )}
    </div>
  )
}
