import { useEffect, useState } from 'react'
import {
  DAILY_SHORT_INSTRUCTIONS_MAX,
  DAILY_SHORT_SAMPLES_MAX,
  DAILY_SHORT_TEXT_MAX,
  type DailyReportDto,
  type DailyReportStateDto
} from '@infra/shared'
import { Button, TextArea, TextInput } from '../ui'
import { MonGlyph } from '../MonitorGlyphs'
import { useT } from '../../i18n'
import { ipcErrorText } from '../../lib/mcpView'
import { useToastsStore } from '../../stores/toasts'

/**
 * Bản rút gọn của báo cáo — thứ người dùng dán vào timesheet / logtime. AI viết lại theo vài mục cũ
 * người dùng dán vào "Văn phong", nên ra đúng giọng của họ. Luôn do người dùng bấm (gửi lên AI).
 */
export function DailyShortCard({
  report,
  state,
  onReport,
  onSaveSettings,
  onError
}: {
  report: DailyReportDto
  state: DailyReportStateDto
  onReport: (report: DailyReportDto) => void
  onSaveSettings: (patch: Partial<DailyReportStateDto['settings']>) => void
  onError: (message: string | null) => void
}) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const { settings } = state
  const short = report.data.short
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [styleOpen, setStyleOpen] = useState(false)
  const [samples, setSamples] = useState(settings.shortSamples)
  const [instructions, setInstructions] = useState(settings.shortInstructions)

  // Đổi sang báo cáo khác thì bỏ bản đang sửa dở
  useEffect(() => setEditing(null), [report.dateKey])
  useEffect(() => {
    setSamples(settings.shortSamples)
    setInstructions(settings.shortInstructions)
  }, [settings.shortSamples, settings.shortInstructions])

  const errorText = (err: unknown): string => {
    const raw = ipcErrorText(err)
    if (raw.includes('DAILY_REPORT_AI_NOT_CONFIGURED')) return t('drep.aiNotConfigured')
    if (raw.includes('DAILY_REPORT_AI_EMPTY')) return t('drep.shortEmpty')
    if (raw.includes('DAILY_REPORT_AI_FAILED')) return t('drep.shortFailed')
    if (raw.includes('DAILY_REPORT_EMPTY')) return t('drep.shortEditEmpty')
    return raw
  }

  const shorten = (): void => {
    onError(null)
    setBusy(true)
    void window.infra.dailyReport
      .shorten(report.dateKey)
      .then((r) => {
        onReport(r)
        setEditing(null)
      })
      .catch((err: unknown) => {
        if (!ipcErrorText(err).includes('DAILY_REPORT_BUSY')) onError(errorText(err))
      })
      .finally(() => setBusy(false))
  }

  const save = (text: string | null): void => {
    onError(null)
    void window.infra.dailyReport
      .updateShort(report.dateKey, text)
      .then((r) => {
        onReport(r)
        setEditing(null)
      })
      .catch((err: unknown) => onError(errorText(err)))
  }

  const copy = (): void => {
    if (!short) return
    void navigator.clipboard.writeText(short.text).then(() => push(t('drep.shortCopied'), 'info'))
  }

  const saveStyle = (): void => {
    if (samples.trim() === settings.shortSamples && instructions.trim() === settings.shortInstructions) return
    onSaveSettings({ shortSamples: samples, shortInstructions: instructions })
  }

  const stale = !!short && report.updatedAt > short.createdAt
  const canAsk = state.aiConfigured && !busy && editing === null

  return (
    <div className="ui-card border-edge bg-elevated overflow-hidden rounded-xl border">
      <div className="border-edge flex items-center gap-2 border-b px-4 py-2.5">
        <MonGlyph id="pen" size={14} className="text-accent shrink-0" />
        <span className="text-content min-w-0 flex-1 truncate text-sm font-semibold">{t('drep.shortTitle')}</span>
        {short && editing === null && (
          <>
            <Button type="button" className="shrink-0 !px-2 !py-1 !text-xs" onClick={copy}>
              <span className="inline-flex items-center gap-1">
                <MonGlyph id="copy" size={12} />
                {t('drep.copy')}
              </span>
            </Button>
            <Button type="button" className="shrink-0 !px-2 !py-1" title={t('drep.edit')} aria-label={t('drep.edit')} onClick={() => setEditing(short.text)}>
              <MonGlyph id="pen" size={12} />
            </Button>
            <Button
              type="button"
              className="shrink-0 !px-2 !py-1"
              title={t('drep.shortAgain')}
              aria-label={t('drep.shortAgain')}
              disabled={!canAsk}
              onClick={shorten}
            >
              <MonGlyph id={busy ? 'refresh' : 'spark'} size={12} className={busy ? 'animate-spin' : ''} />
            </Button>
          </>
        )}
        <Button
          type="button"
          className={`shrink-0 !px-2 !py-1 !text-xs ${styleOpen ? '!border-accent/60 !text-accent' : ''}`}
          aria-expanded={styleOpen}
          onClick={() => setStyleOpen((v) => !v)}
        >
          {t('drep.styleButton')}
        </Button>
      </div>

      {styleOpen && (
        <div className="border-edge bg-input/30 space-y-2 border-b px-4 py-3">
          <div className="text-muted text-[11px] leading-snug">{t('drep.styleHint')}</div>
          <TextArea
            rows={4}
            className="!font-sans !text-xs"
            maxLength={DAILY_SHORT_SAMPLES_MAX}
            placeholder={t('drep.styleSamplesPlaceholder')}
            value={samples}
            onChange={(e) => setSamples(e.target.value)}
            onBlur={saveStyle}
          />
          <TextInput
            className="!text-xs"
            maxLength={DAILY_SHORT_INSTRUCTIONS_MAX}
            placeholder={t('drep.styleInstructionsPlaceholder')}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            onBlur={saveStyle}
          />
        </div>
      )}

      {editing !== null ? (
        <div className="space-y-2 p-3">
          <TextArea
            rows={3}
            className="!font-sans !text-sm"
            maxLength={DAILY_SHORT_TEXT_MAX}
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
            autoFocus
          />
          <div className="flex items-center gap-2">
            <Button type="button" className="!text-xs" onClick={() => save(null)}>
              {t('drep.shortDelete')}
            </Button>
            <span className="flex-1" />
            <Button type="button" className="!text-xs" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" variant="primary" className="!text-xs" onClick={() => save(editing)}>
              {t('common.save')}
            </Button>
          </div>
        </div>
      ) : short ? (
        <div className="px-4 py-3">
          <div className="text-content text-sm leading-relaxed break-words whitespace-pre-wrap select-text">{short.text}</div>
          {(stale || short.edited) && (
            <div className="text-subtle mt-2 text-[11px]">{stale ? t('drep.shortStale') : t('drep.shortEdited')}</div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="text-muted min-w-[14rem] flex-1 text-xs leading-snug">
            {!state.aiConfigured ? t('drep.aiNotConfigured') : settings.shortSamples ? t('drep.shortEmptyState') : t('drep.shortNoStyle')}
          </div>
          <Button type="button" variant="primary" className="shrink-0 !text-xs" disabled={!canAsk} onClick={shorten}>
            <span className="inline-flex items-center gap-1.5">
              <MonGlyph id={busy ? 'refresh' : 'spark'} size={12} className={busy ? 'animate-spin' : ''} />
              {busy ? t('drep.shortWorking') : t('drep.shortMake')}
            </span>
          </Button>
        </div>
      )}
    </div>
  )
}
