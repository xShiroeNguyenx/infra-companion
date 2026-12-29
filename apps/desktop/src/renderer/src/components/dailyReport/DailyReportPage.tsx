import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  dailyWorkSummaryLine,
  isDailyReportTime,
  localDateKey,
  type DailyReportDto,
  type DailyReportListItem,
  type DailyReportStateDto
} from '@infra/shared'
import { Button, ConfirmModal, TextArea, TextInput } from '../ui'
import { HeaderWave } from '../HeaderWave'
import { MonGlyph, type MonGlyphId } from '../MonitorGlyphs'
import { useT } from '../../i18n'
import { ipcErrorText } from '../../lib/mcpView'
import { useSettingsStore } from '../../stores/settings'
import { useToastsStore } from '../../stores/toasts'
import { artDailyReport } from '../../lib/toolArt'
import { DailyAiSetting } from './DailyAiSetting'
import { DailyShortCard } from './DailyShortCard'
import { DailyWorkSetting } from './DailyWorkSetting'
import { DailyWorksCard } from './DailyWorksCard'
import {
  AI_ISSUE_TEXT,
  KIND_GLYPH,
  KIND_LABEL,
  activityName,
  filterReports,
  hhmm,
  hostsText,
  isPartial,
  kindTone,
  longDate,
  monthLabel,
  relativeDay,
  reportMarkdown,
  shiftMonth,
  weekdayShort,
  type DailyLang
} from './dailyReportView'

/**
 * Báo cáo hằng ngày, mở dạng TAB: đầu trang (giờ tự tạo + bật/tắt + Tạo ngay), cột trái là lịch sử
 * theo tháng có ô tìm, cột phải là báo cáo đang chọn — bản để dán vào timesheet, đầu việc trong ngày,
 * tóm tắt (khi không có đầu việc, hoặc AI viết / người dùng đã sửa), và danh sách hoạt động.
 *
 * Báo cáo tạo ở main (bộ hẹn giờ / nút "Tạo ngay"); trang chỉ đọc và sửa tóm tắt.
 */

function Card({ icon, title, right, children }: { icon: MonGlyphId; title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="ui-card border-edge bg-elevated min-w-0 rounded-xl border">
      <div className="border-edge flex min-h-11 items-center gap-2 border-b px-3 py-1.5">
        <MonGlyph id={icon} size={16} className="text-accent" />
        <span className="text-content min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
        {right}
      </div>
      {children}
    </section>
  )
}

function IconButton({ icon, label, onClick, disabled }: { icon: MonGlyphId; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <Button type="button" className="shrink-0 !px-2.5 !py-1 !text-xs" disabled={disabled} onClick={onClick}>
      <span className="inline-flex items-center gap-1.5">
        <MonGlyph id={icon} size={12} />
        {label}
      </span>
    </Button>
  )
}

export function DailyReportPage() {
  const t = useT()
  const lang = useSettingsStore((s) => s.language) as DailyLang
  const push = useToastsStore((s) => s.push)
  const [state, setState] = useState<DailyReportStateDto | null>(null)
  const [list, setList] = useState<DailyReportListItem[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [report, setReport] = useState<DailyReportDto | null>(null)
  const [query, setQuery] = useState('')
  const [month, setMonth] = useState(() => localDateKey(Date.now()).slice(0, 7))
  const [showSettings, setShowSettings] = useState(false)
  const [timeText, setTimeText] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const reloadList = async (): Promise<DailyReportListItem[]> => {
    const next = await window.infra.dailyReport.list()
    setList(next)
    return next
  }

  useEffect(() => {
    void window.infra.dailyReport
      .state()
      .then((s) => {
        setState(s)
        setTimeText(s.settings.time)
      })
      .catch((err: unknown) => setError(ipcErrorText(err)))
    void reloadList().then((l) => setSelected((cur) => cur ?? l[0]?.dateKey ?? null))
    const offState = window.infra.dailyReport.onState((s) => {
      setState(s)
      if (!s.vaultLocked) void reloadList()
    })
    const offChanged = window.infra.dailyReport.onChanged((key) => {
      void reloadList()
      setSelected((cur) => cur ?? key)
      setNow(Date.now())
      // Báo cáo đang xem vừa đổi → đọc lại (setSelected không đổi giá trị thì effect bên dưới không chạy)
      setReport((cur) => (cur && cur.dateKey === key ? { ...cur, updatedAt: -1 } : cur))
    })
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      offState()
      offChanged()
      clearInterval(clock)
    }
  }, [])

  const reportStale = report?.updatedAt === -1
  useEffect(() => {
    if (!selected) {
      setReport(null)
      return
    }
    let alive = true
    void window.infra.dailyReport.get(selected).then((r) => {
      if (alive) setReport(r)
    })
    return () => {
      alive = false
    }
  }, [selected, reportStale])

  const kindText = (k: DailyReportListItem['topKinds'][number]): string => t(KIND_LABEL[k])
  const shown = useMemo(() => filterReports(list, query, month, kindText), [list, query, month, lang])

  if (!state) return <div className="text-muted p-4 text-sm">{error ?? '…'}</div>
  const { settings } = state

  const saveSettings = (patch: Partial<DailyReportStateDto['settings']>): void => {
    setError(null)
    void window.infra.dailyReport
      .setSettings(patch)
      .then((s) => {
        setState(s)
        setTimeText(s.settings.time)
      })
      .catch((err: unknown) => setError(ipcErrorText(err)))
  }

  const generateNow = (): void => {
    setError(null)
    void window.infra.dailyReport
      .generate()
      .then((r) => {
        setSelected(r.dateKey)
        setMonth(r.dateKey.slice(0, 7))
        setReport(r)
        void reloadList()
      })
      .catch((err: unknown) => setError(ipcErrorText(err)))
  }

  const copy = (): void => {
    if (!report) return
    void navigator.clipboard.writeText(reportMarkdown(report, lang, t)).then(() => push(t('drep.copied'), 'info'))
  }

  const exportMd = (): void => {
    if (!report) return
    void window.infra.dailyReport
      .exportMarkdown(report.dateKey, reportMarkdown(report, lang, t))
      .then((ok) => ok && push(t('drep.exported'), 'info'))
      .catch((err: unknown) => setError(ipcErrorText(err)))
  }

  const saveEdit = (): void => {
    if (!report || editing === null) return
    const lines = editing.split('\n')
    void window.infra.dailyReport
      .updateSummary(report.dateKey, lines)
      .then((r) => {
        setReport(r)
        setEditing(null)
      })
      .catch((err: unknown) => setError(ipcErrorText(err).includes('DAILY_REPORT_EMPTY') ? t('drep.editEmpty') : ipcErrorText(err)))
  }

  const remove = (): void => {
    if (!report) return
    const key = report.dateKey
    setConfirmDelete(false)
    void window.infra.dailyReport
      .delete(key)
      .then(() => reloadList())
      .then((l) => {
        setSelected(l[0]?.dateKey ?? null)
      })
      .catch((err: unknown) => setError(ipcErrorText(err)))
  }

  // ─────────────── đầu trang ───────────────
  const header = (
    <div className="ui-card border-edge bg-elevated relative isolate flex items-center gap-4 overflow-hidden rounded-xl border px-4 py-3">
      <img src={artDailyReport} alt="" className="size-12 shrink-0 object-contain" draggable={false} />
      <div className="min-w-0 flex-1">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('drep.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs" title={t('drep.subtitle')}>
          {t('drep.subtitle')}
        </div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
      <label className="border-edge-strong bg-input/60 hidden shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-xs @3xl:inline-flex">
        <input
          type="checkbox"
          className="accent-[var(--c-accent)]"
          checked={settings.enabled}
          onChange={(e) => saveSettings({ enabled: e.target.checked })}
        />
        <span className={settings.enabled ? 'text-content' : 'text-muted'}>{t('drep.autoAt', { time: settings.time })}</span>
      </label>
      <Button
        type="button"
        className="shrink-0 !px-2.5 !text-xs"
        title={t('drep.settings')}
        aria-label={t('drep.settings')}
        aria-expanded={showSettings}
        onClick={() => setShowSettings((v) => !v)}
      >
        <MonGlyph id="gear" size={14} />
      </Button>
      <Button type="button" variant="primary" className="shrink-0 !text-xs" disabled={state.generating || state.vaultLocked} onClick={generateNow}>
        <span className="inline-flex items-center gap-1.5">
          <MonGlyph id={state.generating ? 'refresh' : 'spark'} size={12} className={state.generating ? 'animate-spin' : ''} />
          {state.generating ? t('drep.generating') : t('drep.generateNow')}
        </span>
      </Button>
    </div>
  )

  const settingsPanel = showSettings && (
    <div className="ui-card border-edge bg-elevated grid gap-3 rounded-xl border px-4 py-3 @3xl:grid-cols-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-[var(--c-accent)]" checked={settings.enabled} onChange={(e) => saveSettings({ enabled: e.target.checked })} />
        <span className="text-content">{t('drep.enabled')}</span>
      </label>
      <div className="flex items-center gap-2 text-sm">
        <span className="text-muted shrink-0">{t('drep.time')}</span>
        <TextInput
          type="time"
          className="!w-32"
          value={timeText}
          onChange={(e) => setTimeText(e.target.value)}
          onBlur={() => isDailyReportTime(timeText) && timeText !== settings.time && saveSettings({ time: timeText })}
        />
      </div>
      <div className="text-subtle self-center text-[11px] leading-snug">{t('drep.windowNote', { time: settings.time })}</div>
      <DailyWorkSetting settings={settings} onSave={saveSettings} />
      <DailyAiSetting state={state} onSave={saveSettings} />
    </div>
  )

  // ─────────────── cột trái: lịch sử ───────────────
  const historyCard = (
    <Card icon="clock" title={t('drep.history')}>
      <div className="border-edge space-y-2 border-b p-3">
        <div className="relative">
          <MonGlyph id="search" size={13} className="text-subtle pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2" />
          <TextInput className="!pl-8 !text-xs" placeholder={t('drep.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {!query.trim() && (
          <div className="flex items-center gap-2">
            <button type="button" className="text-muted hover:bg-hover rounded p-1" aria-label={t('drep.prevMonth')} onClick={() => setMonth((m) => shiftMonth(m, -1))}>
              <MonGlyph id="chevron" size={14} className="rotate-180" />
            </button>
            <span className="text-content flex-1 text-center text-xs font-semibold">{monthLabel(month, lang)}</span>
            <button type="button" className="text-muted hover:bg-hover rounded p-1" aria-label={t('drep.nextMonth')} onClick={() => setMonth((m) => shiftMonth(m, 1))}>
              <MonGlyph id="chevron" size={14} />
            </button>
          </div>
        )}
      </div>
      {shown.length === 0 ? (
        <div className="text-subtle px-4 py-8 text-center text-xs leading-relaxed">{query.trim() ? t('drep.noMatch') : t('drep.monthEmpty')}</div>
      ) : (
        <div className="max-h-[60vh] overflow-y-auto">
          {shown.map((r) => {
            const active = r.dateKey === selected
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelected(r.dateKey)}
                className={`border-edge/70 flex w-full items-center gap-3 border-b px-3 py-2 text-left last:border-b-0 ${active ? 'bg-accent-soft/50' : 'hover:bg-hover/40'}`}
              >
                <span
                  className={`grid size-10 shrink-0 place-items-center rounded-lg border leading-none ${active ? 'border-accent/60 text-accent' : 'border-edge-strong text-muted'}`}
                >
                  <span className="text-[15px] font-bold tabular-nums">{Number(r.dateKey.slice(8))}</span>
                  <span className="text-[9px] uppercase">{weekdayShort(r.dateKey, lang)}</span>
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="text-content block truncate text-sm font-medium">{relativeDay(r.dateKey, now, lang, t)}</span>
                  <span className="text-subtle block truncate text-[11px]">
                    {r.topKinds.length > 0 ? r.topKinds.map(kindText).join(', ') : t('drep.noWork')}
                  </span>
                </span>
                <MonGlyph id={r.edited ? 'pen' : 'check'} size={13} className={r.edited ? 'text-accent shrink-0' : 'text-success shrink-0'} />
              </button>
            )
          })}
        </div>
      )}
    </Card>
  )

  // ─────────────── cột phải: báo cáo ───────────────
  let reportView: ReactNode
  if (state.vaultLocked) {
    reportView = <div className="text-muted px-4 py-10 text-center text-sm">{t('drep.locked')}</div>
  } else if (!report) {
    reportView = (
      <div className="ui-card border-edge bg-elevated flex flex-col items-center gap-3 rounded-xl border px-6 py-12 text-center">
        <img src={artDailyReport} alt="" className="size-16 object-contain" draggable={false} />
        <div className="text-content text-sm font-semibold">{t('drep.emptyTitle')}</div>
        <div className="text-muted max-w-md text-xs leading-relaxed">{t('drep.emptyBody', { time: settings.time })}</div>
      </div>
    )
  } else {
    const partial = isPartial(report, settings.time)
    const badge = report.edited
      ? { text: t('drep.badgeEdited'), cls: 'border-accent/60 text-accent' }
      : partial
        ? { text: t('drep.badgePartial'), cls: 'border-warning/60 text-warning' }
        : { text: t('drep.badgeSaved'), cls: 'border-success/60 text-success' }
    const made = report.auto ? t('drep.madeAuto', { time: hhmm(report.windowEnd) }) : t('drep.madeManual', { time: hhmm(report.updatedAt) })
    const { stats } = report.data
    const works = report.data.works ?? []
    // Tóm tắt do luật viết từ đầu việc thì lặp lại đúng những gì thẻ Đầu việc đã hiện → chỉ giữ phần "Ngoài ra"
    const worksReplaceSummary =
      works.length > 0 && report.data.summarySource === 'rules' && !report.edited && !report.data.aiIssue && editing === null
    const workLines = new Set(works.map(dailyWorkSummaryLine))
    const alsoLines = worksReplaceSummary ? report.data.summary.filter((line) => !workLines.has(line)) : []
    const statsText = [
      stats.hosts > 0 ? t('drep.statHosts', { n: stats.hosts }) : null,
      stats.commands > 0 ? t('drep.statCommands', { n: stats.commands }) : null,
      stats.failedCommands > 0 ? t('drep.statFailed', { n: stats.failedCommands }) : null
    ]
      .filter(Boolean)
      .join(' · ')
    reportView = (
      <div className="space-y-3">
        <div className="ui-card border-edge bg-elevated flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3">
          <div className="min-w-[16rem] flex-1">
            <div className="flex items-center gap-2">
              <span className="text-content truncate text-base font-bold">{longDate(report.dateKey, lang)}</span>
              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>{badge.text}</span>
            </div>
            <div className="text-muted mt-0.5 truncate text-xs">
              {made} · {t('drep.activityCount', { n: stats.activities })}
              {report.data.summarySource === 'ai' ? ` · ${t('drep.byAi')}` : ''}
            </div>
          </div>
          <IconButton icon="pen" label={t('drep.edit')} disabled={editing !== null} onClick={() => setEditing(report.data.summary.join('\n'))} />
          <IconButton icon="copy" label={t('drep.copy')} onClick={copy} />
          <IconButton icon="download" label={t('drep.exportMd')} onClick={exportMd} />
          <Button type="button" className="shrink-0 !px-2 !py-1" title={t('drep.delete')} aria-label={t('drep.delete')} onClick={() => setConfirmDelete(true)}>
            <MonGlyph id="trash" size={13} />
          </Button>
        </div>

        <DailyShortCard report={report} state={state} onReport={setReport} onSaveSettings={saveSettings} onError={setError} />

        <DailyWorksCard
          report={report}
          notesOn={settings.workNotes}
          alsoLines={alsoLines}
          stats={worksReplaceSummary && statsText ? statsText : null}
          onReport={setReport}
          onError={setError}
        />

        {!worksReplaceSummary && (
          <Card icon="book" title={t('drep.summaryTitle')}>
            {editing !== null ? (
              <div className="space-y-2 p-3">
                <TextArea rows={5} className="!font-sans !text-sm" value={editing} onChange={(e) => setEditing(e.target.value)} autoFocus />
                <div className="flex items-center gap-2">
                  <span className="text-subtle flex-1 text-[11px]">{t('drep.editHint')}</span>
                  <Button type="button" className="!text-xs" onClick={() => setEditing(null)}>
                    {t('common.cancel')}
                  </Button>
                  <Button type="button" variant="primary" className="!text-xs" onClick={saveEdit}>
                    {t('common.save')}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {report.data.aiIssue && !report.edited && (
                  <div className="border-edge text-warning border-b px-4 py-2 text-xs leading-snug">
                    {t('drep.aiFellBack', { reason: t(AI_ISSUE_TEXT[report.data.aiIssue]) })}
                  </div>
                )}
                <ul className="space-y-1.5 px-4 py-3">
                  {report.data.summary.map((line, i) => (
                    <li key={i} className="text-content flex gap-2 text-sm leading-relaxed">
                      <span className="bg-accent mt-2 size-1.5 shrink-0 rounded-full" />
                      <span className="min-w-0">{line}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="border-edge text-muted flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-2 text-[11px]">
              {stats.hosts > 0 && <span>{t('drep.statHosts', { n: stats.hosts })}</span>}
              {stats.commands > 0 && <span>{t('drep.statCommands', { n: stats.commands })}</span>}
              {stats.failedCommands > 0 && <span className="text-danger">{t('drep.statFailed', { n: stats.failedCommands })}</span>}
              {report.edited && <span className="text-accent">{t('drep.editedNote')}</span>}
            </div>
          </Card>
        )}

        <Card icon="list" title={t('drep.activityTitle')}>
          {report.data.activities.length === 0 ? (
            <div className="text-subtle px-4 py-6 text-center text-xs">{t('drep.noActivity')}</div>
          ) : (
            <div>
              {report.data.activities.map((a, i) => (
                <div key={`${a.kind}-${a.detail ?? ''}-${i}`} className="border-edge/70 flex items-center gap-3 border-b px-4 py-2 last:border-b-0">
                  <span className="text-muted w-20 shrink-0 font-mono text-[11px] tabular-nums">
                    {hhmm(a.firstTs)}
                    {a.lastTs - a.firstTs >= 60_000 ? `–${hhmm(a.lastTs)}` : ''}
                  </span>
                  <span className={`grid size-7 shrink-0 place-items-center rounded-lg border ${kindTone(a.kind)}`}>
                    <MonGlyph id={KIND_GLYPH[a.kind]} size={14} />
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="text-content block truncate text-sm">{activityName(a, t)}</span>
                    <span className="text-subtle block truncate text-[11px]">
                      {[a.kind === 'commands' && a.detail ? a.detail : null, hostsText(a.hostLabels)].filter(Boolean).join(' · ') || '—'}
                    </span>
                    {a.samples && a.samples.length > 0 && (
                      <span
                        className={`text-muted mt-0.5 block truncate text-[11px] ${a.kind === 'ai-chat' ? 'italic' : 'font-mono'}`}
                        title={a.samples.join('\n')}
                      >
                        {a.kind === 'ai-chat' ? a.samples.slice(0, 2).map((q) => `“${q}”`).join('  ') : a.samples.slice(0, 3).join('  ·  ')}
                      </span>
                    )}
                  </span>
                  {a.failed > 0 && (
                    <span className="border-danger/60 text-danger shrink-0 rounded-full border px-1.5 py-0.5 text-[10px]">{t('drep.failedBadge', { n: a.failed })}</span>
                  )}
                  {a.count > 1 && <span className="text-muted shrink-0 text-[11px] tabular-nums">×{a.count}</span>}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    )
  }

  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-7xl space-y-3 p-4">
        {header}
        {settingsPanel}
        {error && <div className="border-danger/50 bg-danger/10 text-danger rounded-lg border px-3 py-2 text-xs">{error}</div>}
        <div className="grid gap-3 @4xl:grid-cols-[300px_minmax(0,1fr)]">
          <div className="min-w-0">{historyCard}</div>
          <div className="min-w-0">{reportView}</div>
        </div>
      </div>
      {confirmDelete && report && (
        <ConfirmModal
          title={t('drep.deleteTitle')}
          message={t('drep.deleteBody', { date: longDate(report.dateKey, lang) })}
          onConfirm={remove}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </div>
  )
}
