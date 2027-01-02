import { useEffect, useState } from 'react'
import type { PluginCheckDefDto, PluginCheckScheduleDto, PluginV2CheckSetupQuestion } from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { usePluginChecksStore } from '../../stores/pluginChecks'
import { pluginText, usePluginsV2Store } from '../../stores/pluginsV2'
import { useSettingsStore } from '../../stores/settings'
import { errorMessage, useToastsStore } from '../../stores/toasts'
import { Button, Modal, Select } from '../ui'
import { RememberNote, everyOptions, everyText } from './PluginChecksView'

/**
 * Plugin nhờ mở hộp đặt lịch (`checks.setup`): mọi phép kiểm của nó cho MỘT mục tiêu, bật / tắt và chọn chu kỳ
 * ngay tại trang plugin thay vì phải tìm sang Lịch chạy tự động. Plugin chỉ mở được hộp; có lịch hay không là
 * do người dùng bấm Lưu ở đây.
 */
export function PluginCheckSetupPrompt() {
  const t = useT()
  const current = usePluginsV2Store((s) => s.setupQueue[0])
  const overview = usePluginChecksStore((s) => s.overview)
  const checks = usePluginsV2Store((s) => s.overview?.plugins.find((p) => p.id === current?.question.pluginId)?.checks)
  useEffect(() => {
    if (!current) return
    void usePluginChecksStore.getState().load()
    const timer = setTimeout(
      () => {
        usePluginsV2Store.getState().answerSetup(current.question.requestId, false)
        useToastsStore.getState().push(t('pv2.db.expired'), 'info')
      },
      Math.max(0, current.expiresAt - Date.now())
    )
    return () => clearTimeout(timer)
  }, [current, t])
  if (!current || !overview || !checks) return null
  const { question } = current
  const rows = checks
    .filter((c) => c.target === question.target.kind)
    .map((check) => ({ check, saved: overview.schedules.find((s) => s.pluginId === question.pluginId && s.checkId === check.id && s.target.id === question.target.id) ?? null }))
  return <SetupDialog key={question.requestId} question={question} rows={rows} remember={overview.remember} />
}

interface Choice {
  on: boolean
  every: number
}

function SetupDialog({ question, rows, remember }: { question: PluginV2CheckSetupQuestion; rows: Array<{ check: PluginCheckDefDto; saved: PluginCheckScheduleDto | null }>; remember: boolean }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  // Chưa có lịch nào cho máy này thì tick sẵn tất cả; đã có thì giữ đúng những gì đang bật
  const fresh = rows.every((r) => r.saved === null)
  const [choices, setChoices] = useState<Record<string, Choice>>(() => Object.fromEntries(rows.map(({ check, saved }) => [check.id, { on: saved ? saved.enabled : fresh, every: saved?.everyMinutes ?? check.defaultEveryMinutes }])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const answer = (saved: boolean): void => usePluginsV2Store.getState().answerSetup(question.requestId, saved)
  const patch = (id: string, change: Partial<Choice>): void => setChoices((c) => ({ ...c, [id]: { ...c[id]!, ...change } }))

  const save = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const failed: string[] = []
      for (const { check, saved } of rows) {
        const c = choices[check.id]!
        if (saved ? saved.enabled === c.on && saved.everyMinutes === c.every : !c.on) continue
        const r = await window.infra.pluginChecks.save({ ...(saved ? { id: saved.id } : {}), pluginId: question.pluginId, checkId: check.id, targetId: question.target.id, everyMinutes: c.every, enabled: c.on })
        // `duplicate`: lần lưu trước đã bật được phép này rồi mới hỏng ở phép sau
        if (!r.ok && r.error !== 'duplicate') failed.push(`${pluginText(check, lang)}: ${t(`pchk.saveErr.${r.error}` as I18nKey)}`)
      }
      if (failed.length === 0) answer(true)
      else setError(failed.join(' · '))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('pchk.setup.title', { name: question.pluginName, target: question.target.label })}
      onClose={() => answer(false)}
      closeOnBackdrop={false}
      width="w-[560px] max-w-full"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button disabled={busy} onClick={() => answer(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {fresh ? t('pchk.enable') : t('common.save')}
          </Button>
        </div>
      }
    >
      <p className="text-muted mb-3 text-xs leading-relaxed">{t('pchk.setup.hint')}</p>
      <div className="mb-3 space-y-2">
        {rows.map(({ check }) => {
          const c = choices[check.id]!
          return (
            <div key={check.id} className="ui-well border-edge bg-input rounded border px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-content flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="accent-accent" checked={c.on} onChange={(e) => patch(check.id, { on: e.target.checked })} />
                  <span className="min-w-0">{pluginText(check, lang)}</span>
                </label>
                <div className="w-36 shrink-0">
                  <Select aria-label={t('pchk.every')} value={c.every} disabled={!c.on} onChange={(e) => patch(check.id, { every: Number(e.target.value) })}>
                    {everyOptions(check.minEveryMinutes, c.every).map((m) => (
                      <option key={m} value={m}>
                        {everyText(t, m)}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <ul className="mt-1.5 space-y-0.5 pl-6 text-[11px]">
                {check.scripts.map((s) => (
                  <li key={s.id}>
                    <span className="text-muted font-mono">{s.file}</span> <span className="text-subtle">{s.description}</span>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
      <p className="text-subtle mb-3 text-[11px] leading-relaxed">{t('pchk.scriptsNote')}</p>
      {!remember && <RememberNote />}
      {error && <p className="text-danger text-xs">{error}</p>}
    </Modal>
  )
}
