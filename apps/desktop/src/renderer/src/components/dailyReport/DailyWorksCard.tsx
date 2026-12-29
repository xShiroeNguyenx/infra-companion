import { useEffect, useState } from 'react'
import {
  DAILY_WORK_MAX_ITEMS,
  DAILY_WORK_RESULT_MAX,
  DAILY_WORK_STATUSES,
  DAILY_WORK_TITLE_MAX,
  type DailyReportDto,
  type DailyWorkEdit,
  type DailyWorkItem,
  type DailyWorkStatus
} from '@infra/shared'
import { Button, Select, TextInput } from '../ui'
import { MonGlyph } from '../MonitorGlyphs'
import { useT, type I18nKey } from '../../i18n'
import { ipcErrorText } from '../../lib/mcpView'
import { hostsText } from './dailyReportView'

const STATUS_LABEL: Record<DailyWorkStatus, I18nKey> = {
  investigated: 'drep.work.investigated',
  proposed: 'drep.work.proposed',
  fixed: 'drep.work.fixed',
  checked: 'drep.work.checked',
  done: 'drep.work.done'
}

function StatusSelect({ value, onChange, className = '' }: { value: DailyWorkStatus; onChange: (s: DailyWorkStatus) => void; className?: string }) {
  const t = useT()
  return (
    <Select
      className={`!w-44 shrink-0 !py-1 !text-xs ${className}`}
      aria-label={t('drep.workStatus')}
      value={value}
      onChange={(e) => onChange(e.target.value as DailyWorkStatus)}
    >
      {DAILY_WORK_STATUSES.map((s) => (
        <option key={s} value={s}>
          {t(STATUS_LABEL[s])}
        </option>
      ))}
    </Select>
  )
}

type Draft = Pick<DailyWorkEdit, 'key' | 'title' | 'status' | 'result'>

/** Ô nhập một đầu việc: trạng thái, tiêu đề, kết quả. Dùng cho cả thêm mới lẫn sửa. */
function WorkForm({ draft, onChange, onSave, onCancel }: { draft: Draft; onChange: (d: Draft) => void; onSave: () => void; onCancel: () => void }) {
  const t = useT()
  const ready = draft.title.trim().length > 0
  return (
    <form
      className="bg-input/30 space-y-2 px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) onSave()
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusSelect value={draft.status} onChange={(status) => onChange({ ...draft, status })} />
        <TextInput
          className="min-w-[14rem] flex-1 !py-1 !text-sm"
          maxLength={DAILY_WORK_TITLE_MAX}
          placeholder={t('drep.workTitlePlaceholder')}
          value={draft.title}
          onChange={(e) => onChange({ ...draft, title: e.target.value })}
          autoFocus
        />
      </div>
      <TextInput
        className="!py-1 !text-xs"
        maxLength={DAILY_WORK_RESULT_MAX}
        placeholder={t('drep.workResultPlaceholder')}
        value={draft.result}
        onChange={(e) => onChange({ ...draft, result: e.target.value })}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" className="!text-xs" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" className="!text-xs" disabled={!ready}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}

/**
 * Đầu việc trong ngày: mỗi dòng một việc (không phải một máy). Trợ lý AI nối qua MCP ghi vào, người
 * dùng đổi trạng thái / sửa / thêm / xoá ngay tại chỗ — bản rút gọn phía trên đổi theo.
 */
export function DailyWorksCard({
  report,
  notesOn,
  alsoLines,
  stats,
  onReport,
  onError
}: {
  report: DailyReportDto
  /** Đang cho trợ lý AI ghi đầu việc. */
  notesOn: boolean
  /** Phần tóm tắt không thuộc đầu việc nào ("Ngoài ra: …"). */
  alsoLines: readonly string[]
  /** Dòng số liệu cuối thẻ (khi thẻ Tóm tắt không hiện). */
  stats: string | null
  onReport: (report: DailyReportDto) => void
  onError: (message: string | null) => void
}) {
  const t = useT()
  const works = report.data.works ?? []
  const [draft, setDraft] = useState<Draft | null>(null)

  useEffect(() => setDraft(null), [report.dateKey])

  const save = (edit: DailyWorkEdit): void => {
    onError(null)
    void window.infra.dailyReport
      .saveWork(report.dateKey, edit)
      .then((r) => {
        onReport(r)
        setDraft(null)
      })
      .catch((err: unknown) => {
        const raw = ipcErrorText(err)
        onError(raw.includes('DAILY_WORK_EMPTY') ? t('drep.workEmptyTitle') : raw.includes('DAILY_WORK_FULL') ? t('drep.workFull', { n: DAILY_WORK_MAX_ITEMS }) : raw)
      })
  }
  const editOf = (w: DailyWorkItem): Draft => ({ key: w.key, title: w.title, status: w.status, result: w.result ?? '' })
  const form = draft && <WorkForm draft={draft} onChange={setDraft} onSave={() => save(draft)} onCancel={() => setDraft(null)} />

  return (
    <section className="ui-card border-edge bg-elevated min-w-0 overflow-hidden rounded-xl border">
      <div className="border-edge flex min-h-11 items-center gap-2 border-b px-4 py-1.5">
        <MonGlyph id="check" size={14} className="text-accent shrink-0" />
        <span className="text-content min-w-0 flex-1 truncate text-sm font-semibold">{t('drep.worksTitle')}</span>
        <Button
          type="button"
          className="shrink-0 !px-2 !py-1 !text-xs"
          disabled={draft !== null || works.length >= DAILY_WORK_MAX_ITEMS}
          onClick={() => setDraft({ key: null, title: '', status: 'investigated', result: '' })}
        >
          <span className="inline-flex items-center gap-1">
            <MonGlyph id="plus" size={12} />
            {t('drep.workAdd')}
          </span>
        </Button>
      </div>

      {works.length === 0 && !draft && (
        <div className="text-muted px-4 py-3 text-xs leading-snug">{notesOn ? t('drep.worksEmpty') : t('drep.worksEmptyOff')}</div>
      )}

      {works.map((w) =>
        draft?.key === w.key ? (
          <div key={w.key} className="border-edge/70 border-b last:border-b-0">
            {form}
          </div>
        ) : (
          <div key={w.key} className="border-edge/70 flex flex-wrap items-start gap-x-3 gap-y-1.5 border-b px-4 py-2 last:border-b-0">
            <StatusSelect value={w.status} onChange={(status) => save({ ...editOf(w), status })} />
            <div className="min-w-[14rem] flex-1 pt-0.5 leading-snug">
              <div className="text-content text-sm break-words">{w.title}</div>
              {w.result && <div className="text-muted mt-0.5 text-xs break-words">{w.result}</div>}
              {(w.hostLabels.length > 0 || w.by) && (
                <div className="text-subtle mt-0.5 truncate text-[11px]">
                  {[hostsText(w.hostLabels, 6), w.by ? t('drep.workBy', { name: w.by }) : null].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
            <div className="flex shrink-0 gap-1">
              <Button type="button" className="!px-2 !py-1" title={t('drep.edit')} aria-label={t('drep.edit')} disabled={draft !== null} onClick={() => setDraft(editOf(w))}>
                <MonGlyph id="pen" size={12} />
              </Button>
              <Button
                type="button"
                className="!px-2 !py-1"
                title={t('drep.workRemove')}
                aria-label={t('drep.workRemove')}
                disabled={draft !== null}
                onClick={() => save({ ...editOf(w), removed: true })}
              >
                <MonGlyph id="trash" size={12} />
              </Button>
            </div>
          </div>
        )
      )}
      {draft?.key === null && <div className={works.length > 0 ? 'border-edge/70 border-t' : ''}>{form}</div>}

      {works.length > 0 && alsoLines.length > 0 && (
        <div className="border-edge/70 text-muted space-y-1 border-t px-4 py-2 text-xs leading-relaxed">
          {alsoLines.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      )}
      {stats && <div className="border-edge text-muted border-t px-4 py-2 text-[11px]">{stats}</div>}
    </section>
  )
}
