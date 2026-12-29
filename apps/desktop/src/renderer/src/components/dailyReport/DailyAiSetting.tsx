import type { DailyAiEngine, DailyReportStateDto } from '@infra/shared'
import { CodexStatusLine } from '../CodexStatusLine'
import { Select } from '../ui'
import { useT } from '../../i18n'

/** Chọn AI viết báo cáo: theo Cài đặt AI chung của app, hay luôn dùng Codex CLI đang đăng nhập trong app. */
export function DailyAiSetting({
  state,
  onSave
}: {
  state: DailyReportStateDto
  onSave: (patch: Partial<DailyReportStateDto['settings']>) => void
}) {
  const t = useT()
  const { settings, aiReady } = state
  const codex = settings.aiEngine === 'codex'

  return (
    <div className="border-edge grid gap-x-3 gap-y-2 border-t pt-3 @3xl:col-span-3 @3xl:grid-cols-3">
      <label className={`flex items-center gap-2 text-sm ${aiReady ? '' : 'opacity-60'}`}>
        <input
          type="checkbox"
          className="accent-[var(--c-accent)]"
          checked={settings.aiSummary}
          disabled={!aiReady && !settings.aiSummary}
          onChange={(e) => onSave({ aiSummary: e.target.checked })}
        />
        <span className="text-content">{t('drep.aiSummary')}</span>
      </label>
      <label className="flex min-w-0 items-center gap-2 text-sm">
        <span className="text-muted shrink-0">{t('drep.aiEngine')}</span>
        <Select className="min-w-0" value={settings.aiEngine} onChange={(e) => onSave({ aiEngine: e.target.value as DailyAiEngine })}>
          <option value="provider">{t('drep.engineProvider')}</option>
          <option value="codex">{t('drep.engineCodex')}</option>
        </Select>
      </label>
      <div className="flex min-w-0 items-center">
        {codex ? <CodexStatusLine /> : !aiReady && <span className="text-warning text-xs leading-snug">{t('drep.aiNotConfigured')}</span>}
      </div>
      <div className="text-subtle text-[11px] leading-snug @3xl:col-span-3">
        {t('drep.aiEngineNote')} {codex ? t('drep.aiNoteCodex') : t('drep.aiNote')}
      </div>
    </div>
  )
}
