import type { DailyReportSettings, DailyWorkLang } from '@infra/shared'
import { Select } from '../ui'
import { useT } from '../../i18n'

/** Đầu việc: cho trợ lý AI nối qua MCP ghi vào báo cáo hay không, và báo cáo viết bằng ngôn ngữ nào. */
export function DailyWorkSetting({ settings, onSave }: { settings: DailyReportSettings; onSave: (patch: Partial<DailyReportSettings>) => void }) {
  const t = useT()
  return (
    <div className="border-edge grid gap-x-3 gap-y-2 border-t pt-3 @3xl:col-span-3 @3xl:grid-cols-3">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="accent-[var(--c-accent)]"
          checked={settings.workNotes}
          onChange={(e) => onSave({ workNotes: e.target.checked })}
        />
        <span className="text-content">{t('drep.workNotes')}</span>
      </label>
      <label className="flex min-w-0 items-center gap-2 text-sm">
        <span className="text-muted shrink-0">{t('drep.workLang')}</span>
        <Select className="min-w-0" value={settings.workLang} onChange={(e) => onSave({ workLang: e.target.value as DailyWorkLang })}>
          <option value="ui">{t('drep.workLangUi')}</option>
          <option value="vi">Tiếng Việt</option>
          <option value="en">English</option>
          <option value="ja">日本語</option>
        </Select>
      </label>
      <div className="text-subtle text-[11px] leading-snug @3xl:col-span-3">{t('drep.workNotesNote')}</div>
    </div>
  )
}
