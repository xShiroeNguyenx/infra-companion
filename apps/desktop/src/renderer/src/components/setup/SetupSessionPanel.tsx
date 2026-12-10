import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  computeSetupProgress,
  isSetupJobFinal,
  isSetupSessionEnded,
  type SetupJobDto,
  type SetupLogLineDto,
  type SetupSessionDto
} from '@infra/shared'
import { useT } from '../../i18n'
import type { I18nKey } from '../../i18n/dict'
import { useMonitorStore } from '../../stores/monitor'
import { useToastsStore } from '../../stores/toasts'
import { ipcErrorText } from '../../lib/mcpView'
import { MonGlyph } from '../MonitorGlyphs'
import { Button, TextArea } from '../ui'
import { DiffView, FileSummary, SecretRow, SecretsTab } from './SetupSecrets'
import { HAZARD_LABEL, JOB_STATUS_LABEL, JobStatusChip, ROOT_MODE_LABEL, SESSION_TITLE, formatClock, formatElapsed, useNow } from './setupUi'

/**
 * Vùng chính của MCP Installer: câu hỏi duyệt (nằm NGAY trên màn hình giám sát, không phải hộp
 * nổi — người dùng phải nhìn được output trong lúc quyết định), các thẻ Tiến trình / Log / Lệnh /
 * File đã sửa / Tài nguyên, và thanh tiến trình tổng ở đáy.
 */

type Tab = 'progress' | 'log' | 'commands' | 'files' | 'secrets' | 'resources'

const LOG_RENDER_MAX = 1500

export function SetupSessionPanel({ session, log }: { session: SetupSessionDto | null; log: SetupLogLineDto[] }) {
  const t = useT()
  const [tab, setTab] = useState<Tab>('progress')
  const live = !!session && !isSetupSessionEnded(session.status)
  const now = useNow(live)

  if (!session) return <EmptyState />

  const progress = computeSetupProgress(session.plan.steps, session.jobs, { ended: !live, now })
  const awaiting = session.jobs.filter((job) => job.status === 'awaiting' && !job.waitingPlan)
  const waitingPlan = session.jobs.filter((job) => job.status === 'awaiting' && job.waitingPlan).length
  const queued = session.jobs.filter((job) => job.status === 'queued').length
  const elapsed = (session.endedAt ?? now) - session.startedAt
  const leftMin = Math.max(0, Math.round((session.expiresAt - now) / 60_000))
  const ranCount = session.jobs.filter((job) => job.status !== 'awaiting').length

  const tabs: { id: Tab; label: string }[] = [
    { id: 'progress', label: t('setup.tab.progress') },
    { id: 'log', label: t('setup.tab.log') },
    { id: 'commands', label: t('setup.tab.commands', { count: ranCount }) },
    { id: 'files', label: t('setup.tab.files', { count: session.changedFiles.length }) },
    { id: 'secrets', label: t('setup.tab.secrets', { count: session.secrets.length }) },
    { id: 'resources', label: t('setup.tab.resources') }
  ]

  return (
    <section className="ui-card border-edge bg-elevated flex h-[640px] min-w-0 flex-col overflow-hidden rounded-xl border @5xl:h-auto @5xl:min-h-0">
      <SessionHeader session={session} live={live} elapsed={elapsed} leftMin={leftMin} />

      {live && !session.watching && (queued > 0 || session.status === 'running') && (
        <div className="border-warning/40 bg-warning/10 text-warning flex items-center gap-2 border-b px-4 py-2 text-xs">
          <MonGlyph id="warn" size={14} />
          {t('setup.notWatching')}
        </div>
      )}
      {session.status === 'failed' && session.error && (
        <div className="border-danger/40 bg-danger/10 text-danger border-b px-4 py-2 text-xs break-words">{session.error}</div>
      )}

      {/* Nhiều lệnh cùng chờ duyệt thì cuộn trong vùng này, chừa chỗ cho khung log */}
      {(awaiting.length > 0 || (session.plan.status === 'awaiting' && session.plan.pending)) && (
        <div className="max-h-[45%] shrink-0 overflow-y-auto">
          {session.plan.status === 'awaiting' && session.plan.pending && <PlanApproval session={session} waiting={waitingPlan} />}
          {awaiting.map((job) => (
            <ApprovalCard key={job.id} job={job} session={session} />
          ))}
        </div>
      )}

      {/* overflow-x-auto kéo theo overflow-y auto: viền -mb-px của tab làm hiện thanh cuộn dọc thừa */}
      <div className="border-edge flex shrink-0 gap-1 overflow-x-auto overflow-y-hidden border-b px-3">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-xs font-medium ${tab === item.id ? 'border-accent text-accent' : 'text-muted hover:text-content border-transparent'}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {tab === 'progress' && <ProgressTab session={session} progress={progress} log={log} />}
        {tab === 'log' && <LogConsole lines={log} jobs={session.jobs} className="min-h-0 flex-1" />}
        {tab === 'commands' && <CommandsTab session={session} now={now} />}
        {tab === 'files' && <FilesTab files={session.changedFiles} />}
        {tab === 'secrets' && <SecretsTab session={session} />}
        {tab === 'resources' && <ResourcesTab session={session} />}
      </div>

      <div className="border-edge bg-panel/40 flex shrink-0 items-center gap-3 border-t px-4 py-2.5">
        <span className="text-muted shrink-0 text-xs font-medium">{t('setup.overall')}</span>
        <div className="bg-input h-2 min-w-0 flex-1 overflow-hidden rounded-full">
          <div className={`h-full rounded-full transition-all ${session.status === 'failed' ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${progress.percent}%` }} />
        </div>
        <span className="text-content w-10 shrink-0 text-right text-xs font-bold tabular-nums">{progress.percent}%</span>
        <span className="text-muted shrink-0 text-xs tabular-nums">
          {progress.steps.length > 0
            ? t('setup.stepOf', { current: Math.min(progress.steps.length, (progress.current ?? progress.steps.length - 1) + 1), total: progress.steps.length })
            : t('setup.commandsDone', { count: session.jobs.filter((job) => job.status === 'done').length })}
        </span>
      </div>
    </section>
  )
}

function EmptyState() {
  const t = useT()
  const items: { icon: 'send' | 'check' | 'term' | 'save'; key: I18nKey }[] = [
    { icon: 'send', key: 'setup.empty.step1' },
    { icon: 'check', key: 'setup.empty.step2' },
    { icon: 'term', key: 'setup.empty.step3' },
    { icon: 'save', key: 'setup.empty.step4' }
  ]
  return (
    <section className="ui-card border-edge bg-elevated flex min-h-[560px] min-w-0 flex-col items-center justify-center gap-5 overflow-y-auto rounded-xl border p-8 text-center @5xl:min-h-0">
      <span className="border-accent/40 bg-accent-soft/40 text-accent grid size-16 place-items-center rounded-2xl border">
        <MonGlyph id="server" size={30} />
      </span>
      <div>
        <div className="text-content text-base font-semibold">{t('setup.empty.title')}</div>
        <div className="text-muted mt-1 max-w-md text-xs">{t('setup.empty.desc')}</div>
      </div>
      <ol className="grid w-full max-w-2xl gap-2 text-left @3xl:grid-cols-2">
        {items.map((item, index) => (
          <li key={item.key} className="border-edge bg-panel/50 flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs">
            <span className="bg-accent-soft/50 text-accent grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold">{index + 1}</span>
            <span className="text-muted">{t(item.key)}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function SessionHeader({ session, live, elapsed, leftMin }: { session: SetupSessionDto; live: boolean; elapsed: number; leftMin: number }) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const run = (action: () => Promise<unknown>): void => {
    action().catch((error: unknown) => push(ipcErrorText(error)))
  }
  const busy = session.jobs.some((job) => job.status === 'running' || job.status === 'queued' || job.status === 'awaiting')
  const ended = isSetupSessionEnded(session.status)
  const tone = session.status === 'failed' ? 'text-danger' : ended ? 'text-success' : session.status === 'paused' ? 'text-warning' : 'text-accent'

  return (
    <div className="border-edge flex flex-wrap items-center gap-3 border-b px-4 py-3">
      <span className={`grid size-9 shrink-0 place-items-center rounded-lg border border-current/30 ${tone}`}>
        <MonGlyph id={ended ? (session.status === 'finished' ? 'check' : 'x') : 'pulse'} size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-content truncate text-sm font-semibold">{t(SESSION_TITLE[session.status], { host: session.hostLabel })}</div>
        <div className="text-muted mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px]">
          <span className="text-content font-medium">{session.hostLabel}</span>
          {session.os && <span>· {session.os.name}</span>}
          {session.rootMode && <span>· {t(ROOT_MODE_LABEL[session.rootMode])}</span>}
          <span className="tabular-nums">· {t('setup.elapsed', { time: formatElapsed(elapsed) })}</span>
          {live && <span className="tabular-nums">· {t('setup.rootLeft', { minutes: leftMin })}</span>}
          {session.agentClient && <span>· {t('setup.agentIs', { name: session.agentClient })}</span>}
        </div>
      </div>
      {live && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" className="!px-2 !py-1 !text-xs" title={t('setup.extendHint')} onClick={() => run(() => window.infra.setup.extend(60))}>
            +1h
          </Button>
          {session.status === 'paused' ? (
            <Button type="button" className="!py-1 !text-xs" onClick={() => run(() => window.infra.setup.resume())}>
              <span className="inline-flex items-center gap-1">
                <MonGlyph id="play" size={11} />
                {t('setup.resume')}
              </span>
            </Button>
          ) : (
            <Button type="button" className="!py-1 !text-xs" disabled={session.status === 'checking' || session.status === 'finishing'} onClick={() => run(() => window.infra.setup.pause())}>
              {t('setup.pause')}
            </Button>
          )}
          <Button
            type="button"
            className="!py-1 !text-xs"
            disabled={busy || session.status === 'checking' || session.status === 'finishing'}
            title={busy ? t('setup.finishBusy') : t('setup.finishHint')}
            onClick={() => run(() => window.infra.setup.finish())}
          >
            <span className="inline-flex items-center gap-1">
              <MonGlyph id="check" size={11} />
              {t('setup.finish')}
            </span>
          </Button>
          <Button type="button" variant="danger" className="!py-1 !text-xs" disabled={session.status === 'finishing'} title={t('setup.stopHint')} onClick={() => run(() => window.infra.setup.stop())}>
            <span className="inline-flex items-center gap-1">
              <MonGlyph id="x" size={11} />
              {t('setup.stop')}
            </span>
          </Button>
        </div>
      )}
      {ended && (
        <div className="flex flex-wrap items-center gap-1.5">
          {session.reportPath && (
            <>
              <Button type="button" variant="primary" className="!py-1 !text-xs" onClick={() => run(() => window.infra.setup.openReport(session.reportPath ?? ''))}>
                {t('setup.openReport')}
              </Button>
              <Button type="button" className="!py-1 !text-xs" onClick={() => run(() => window.infra.setup.revealReport(session.reportPath ?? ''))}>
                {t('setup.showInFolder')}
              </Button>
            </>
          )}
          <Button type="button" className="!py-1 !text-xs" onClick={() => run(() => window.infra.setup.clear())}>
            {t('setup.newSession')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Câu hỏi duyệt một lệnh, kèm sửa lệnh trước khi cho chạy. */
function ApprovalCard({ job, session }: { job: SetupJobDto; session: SetupSessionDto }) {
  const t = useT()
  const raw = job.pendingCommand ?? job.command
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(raw)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const step = job.step !== null ? session.plan.steps[job.step] : undefined
  const missing = job.missingSecrets ?? []
  const missingRows = session.secrets.filter((secret) => missing.includes(secret.name))
  const file = job.kind === 'file' ? job.file : undefined

  const decide = async (approve: boolean): Promise<void> => {
    setSending(true)
    setError(null)
    try {
      const res = await window.infra.setup.decide({ jobId: job.id, approve, command: approve && editing && text !== raw ? text : undefined })
      if (!res.ok) setError(res.error === 'blocked' ? t('setup.editBlocked') : res.error === 'missing-secret' ? t('setup.missingSecret') : t('setup.editInvalid'))
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="border-warning/40 bg-warning/5 border-b px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <MonGlyph id="lock" size={14} className="text-warning" />
        <span className="text-content font-semibold">{file ? t('setup.file.title', { seq: job.seq }) : t('setup.approveTitle', { seq: job.seq })}</span>
        {step && <span className="text-muted">· {t('setup.inStep', { step: (job.step ?? 0) + 1, title: step.title })}</span>}
        {job.hazards.map((hazard) => (
          <span key={hazard} className="border-danger/50 bg-danger/10 text-danger rounded-full border px-2 py-0.5 text-[10px] font-semibold">
            {t(HAZARD_LABEL[hazard])}
          </span>
        ))}
        <span className="text-subtle ml-auto text-[10px]">{t('setup.timeoutIs', { minutes: job.timeoutMinutes })}</span>
      </div>
      {file ? (
        <div className="mt-2 space-y-1.5">
          <FileSummary file={file} />
          <DiffView file={file} className="max-h-72" />
          <div className="text-subtle text-[10px]">{t('setup.file.note')}</div>
        </div>
      ) : editing ? (
        <TextArea className="mt-2 !font-mono !text-xs" rows={Math.min(8, Math.max(2, text.split('\n').length))} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      ) : (
        <pre className="border-edge bg-app text-content mt-2 max-h-40 overflow-auto rounded-md border px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">{raw}</pre>
      )}
      {missingRows.length > 0 && (
        <div className="border-warning/40 bg-warning/5 mt-2 rounded-md border px-3 py-1.5">
          <div className="text-warning text-[11px] font-semibold">{t('setup.secretsNeeded')}</div>
          {missingRows.map((secret) => (
            <SecretRow key={secret.name} secret={secret} compact />
          ))}
        </div>
      )}
      {error && <div className="text-danger mt-1.5 text-xs">{error}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="primary"
          className="!py-1 !text-xs"
          disabled={sending || (editing && !text.trim()) || missing.length > 0}
          title={missing.length > 0 ? t('setup.missingSecret') : undefined}
          onClick={() => void decide(true)}
        >
          {editing && text !== raw ? t('setup.approveEdited') : t('setup.approve')}
        </Button>
        <Button type="button" className="!py-1 !text-xs" disabled={sending} onClick={() => void decide(false)}>
          {t('setup.deny')}
        </Button>
        {!file && (
        <Button
          type="button"
          className="!py-1 !text-xs"
          disabled={sending}
          onClick={() => {
            setEditing((value) => !value)
            setText(raw)
            setError(null)
          }}
        >
          {editing ? t('setup.cancelEdit') : t('setup.edit')}
        </Button>
        )}
        <span className="text-subtle text-[10px]">{t('setup.runsAsRoot')}</span>
      </div>
    </div>
  )
}

/** Duyệt cả danh sách lệnh agent gửi (chế độ "Duyệt theo danh sách"). */
function PlanApproval({ session, waiting }: { session: SetupSessionDto; waiting: number }) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const steps = session.plan.pending ?? []
  const count = steps.reduce((sum, step) => sum + step.commands.length, 0)
  const decide = (approve: boolean): void => {
    window.infra.setup.decidePlan(approve).catch((error: unknown) => push(ipcErrorText(error)))
  }
  return (
    <div className="border-warning/40 bg-warning/5 border-b px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <MonGlyph id="list" size={14} className="text-warning" />
        <span className="text-content font-semibold">{t('setup.planTitle', { steps: steps.length, commands: count })}</span>
        {waiting > 0 && <span className="text-muted">· {t('setup.planWaiting', { count: waiting })}</span>}
      </div>
      <ol className="border-edge bg-app mt-2 max-h-64 space-y-2 overflow-auto rounded-md border px-3 py-2">
        {steps.map((step, index) => (
          <li key={index} className="text-xs">
            <div className="text-content font-semibold">
              {index + 1}. {step.title}
            </div>
            {step.commands.map((command, commandIndex) => (
              <div key={commandIndex} className="text-muted mt-0.5 pl-4 font-mono break-all whitespace-pre-wrap">
                $ {command}
              </div>
            ))}
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button type="button" variant="primary" className="!py-1 !text-xs" onClick={() => decide(true)}>
          {t('setup.approvePlan')}
        </Button>
        <Button type="button" className="!py-1 !text-xs" onClick={() => decide(false)}>
          {t('setup.rejectPlan')}
        </Button>
        <span className="text-subtle text-[10px]">{t('setup.planNote')}</span>
      </div>
    </div>
  )
}

const STEP_STYLE = {
  pending: 'border-edge-strong text-subtle',
  running: 'border-accent text-accent',
  done: 'border-success bg-success/15 text-success',
  failed: 'border-danger bg-danger/15 text-danger',
  skipped: 'border-edge-strong text-subtle'
} as const

function ProgressTab({ session, progress, log }: { session: SetupSessionDto; progress: ReturnType<typeof computeSetupProgress>; log: SetupLogLineDto[] }) {
  const t = useT()
  const rows =
    progress.steps.length > 0
      ? progress.steps.map((step, index) => ({ key: `s${index}`, title: step.title, status: step.status, done: step.done, total: step.total, durationMs: step.durationMs }))
      : session.jobs.map((job) => ({
          key: job.id,
          title: job.editedCommand ?? job.command,
          status: job.status === 'done' ? 'done' : job.status === 'running' || job.status === 'queued' || job.status === 'awaiting' ? 'running' : isSetupJobFinal(job.status) ? 'failed' : 'pending',
          done: job.status === 'done' ? 1 : 0,
          total: 1,
          durationMs: job.startedAt ? (job.endedAt ?? Date.now()) - job.startedAt : 0
        }))
  return (
    <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-0 @6xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @6xl:grid-rows-[minmax(0,1fr)]">
      <div className="border-edge max-h-48 min-h-0 overflow-auto border-b px-4 py-3 @6xl:max-h-none @6xl:border-r @6xl:border-b-0">
        {rows.length === 0 ? (
          <div className="text-muted py-8 text-center text-xs">{session.status === 'checking' ? t('setup.checkingHint') : t('setup.noPlanYet')}</div>
        ) : (
          <ol className="space-y-1.5">
            {rows.map((row, index) => (
              <li key={row.key} className={`flex items-center gap-3 rounded-lg px-2 py-1.5 ${row.status === 'running' ? 'bg-accent-soft/30' : ''}`}>
                <span className={`grid size-6 shrink-0 place-items-center rounded-full border text-[10px] font-bold ${STEP_STYLE[row.status as keyof typeof STEP_STYLE]}`}>
                  {row.status === 'done' ? <MonGlyph id="check" size={11} /> : row.status === 'failed' ? <MonGlyph id="x" size={11} /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-xs ${progress.steps.length > 0 ? 'font-medium' : 'font-mono'} ${row.status === 'pending' || row.status === 'skipped' ? 'text-muted' : 'text-content'}`}>{row.title}</span>
                  {row.status === 'running' && row.total > 1 && (
                    <span className="bg-input mt-1 block h-1 overflow-hidden rounded-full">
                      <span className="bg-accent block h-full rounded-full" style={{ width: `${Math.round((row.done / row.total) * 100)}%` }} />
                    </span>
                  )}
                </span>
                {progress.steps.length > 0 && <span className="text-subtle shrink-0 text-[10px] tabular-nums">{row.done}/{row.total}</span>}
                <span className="text-subtle w-14 shrink-0 text-right text-[10px] tabular-nums">{row.durationMs > 0 ? formatElapsed(row.durationMs) : ''}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      <LogConsole lines={log} jobs={session.jobs} className="min-h-0" />
    </div>
  )
}

/** Dòng hệ thống (duyệt, thoát, dừng…) — chữ theo ngôn ngữ giao diện, không phải chuỗi main gửi. */
function systemText(line: SetupLogLineDto, t: ReturnType<typeof useT>): string {
  switch (line.event) {
    case 'ready':
      return t('setup.ev.ready', { mode: line.text in ROOT_MODE_LABEL ? t(ROOT_MODE_LABEL[line.text as keyof typeof ROOT_MODE_LABEL]) : line.text })
    case 'command':
      return `$ ${line.text}`
    case 'exit':
      return t('setup.ev.exit', { code: line.code ?? '?' })
    case 'approved':
      return t('setup.ev.approved')
    case 'approved-plan':
      return t('setup.ev.approvedPlan')
    case 'denied':
      return t('setup.ev.denied')
    case 'stopped':
      return line.text === 'agent' ? t('setup.ev.stoppedAgent') : line.text === 'session' ? t('setup.ev.stoppedSession') : t('setup.ev.stoppedUser')
    case 'timeout':
      return t('setup.ev.timeout')
    case 'blocked':
      return t('setup.ev.blocked', { reason: line.text })
    case 'error':
      return t('setup.ev.error', { reason: line.text })
    case 'plan':
      return line.text === 'approved'
        ? t('setup.ev.planApproved')
        : line.text === 'rejected'
          ? t('setup.ev.planRejected')
          : line.text === 'awaiting'
            ? t('setup.ev.planAwaiting')
            : t('setup.ev.planRecorded')
    case 'paused':
      return t('setup.ev.paused')
    case 'resumed':
      return t('setup.ev.resumed')
    case 'finished':
      return line.text === 'finished' ? t('setup.ev.finished') : t('setup.ev.ended')
    case 'rejected':
      return t('setup.ev.rejected', { name: line.text })
    case 'rekeyed':
      return t('setup.ev.rekeyed')
    case 'secret':
      return t('setup.ev.secret', { name: line.text })
    default:
      return line.text
  }
}

export function LogConsole({ lines, jobs, className = '' }: { lines: SetupLogLineDto[]; jobs: SetupJobDto[]; className?: string }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const seqOf = useMemo(() => new Map(jobs.map((job) => [job.id, job.seq])), [jobs])
  const shown = lines.length > LOG_RENDER_MAX ? lines.slice(-LOG_RENDER_MAX) : lines

  useLayoutEffect(() => {
    const el = ref.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [shown])

  return (
    <div
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 24
      }}
      className={`bg-app overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed ${className}`}
    >
      {shown.length === 0 && <div className="text-subtle py-6 text-center font-sans text-xs">{t('setup.logEmpty')}</div>}
      {lines.length > LOG_RENDER_MAX && <div className="text-subtle pb-1 font-sans text-[10px]">{t('setup.logTrimmed', { count: lines.length - LOG_RENDER_MAX })}</div>}
      {shown.map((line, index) => {
        const seq = line.jobId ? seqOf.get(line.jobId) : undefined
        const tone =
          line.source === 'system'
            ? line.event === 'command'
              ? 'text-accent font-semibold'
              : line.event === 'error' || line.event === 'blocked' || line.event === 'timeout' || (line.event === 'exit' && line.code !== 0)
                ? 'text-danger'
                : line.event === 'exit'
                  ? 'text-success'
                  : 'text-muted italic'
            : line.source === 'stderr'
              ? 'text-warning/90'
              : 'text-content'
        return (
          <div key={index} className="flex gap-2">
            <span className="text-subtle shrink-0 select-none">{formatClock(line.ts)}</span>
            <span className="text-subtle w-7 shrink-0 text-right select-none">{seq !== undefined ? `#${seq}` : ''}</span>
            <span className={`min-w-0 break-all whitespace-pre-wrap ${tone}`}>{line.source === 'system' ? systemText(line, t) : line.text}</span>
          </div>
        )
      })}
    </div>
  )
}

function CommandsTab({ session, now }: { session: SetupSessionDto; now: number }) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const jobs = [...session.jobs].reverse()
  if (jobs.length === 0) return <div className="text-muted p-8 text-center text-xs">{t('setup.noCommands')}</div>
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full text-xs">
        <thead className="bg-panel/60 text-muted sticky top-0 text-left text-[10px] tracking-wide uppercase">
          <tr>
            <th className="px-3 py-1.5 font-medium">#</th>
            <th className="px-2 py-1.5 font-medium">{t('setup.col.status')}</th>
            <th className="px-2 py-1.5 font-medium">{t('setup.col.command')}</th>
            <th className="px-2 py-1.5 font-medium">{t('setup.col.approvedBy')}</th>
            <th className="px-2 py-1.5 text-right font-medium">{t('setup.col.duration')}</th>
            <th className="px-3 py-1.5" />
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => {
            const duration = job.startedAt ? (job.endedAt ?? now) - job.startedAt : 0
            const canStop = job.status === 'running' || job.status === 'queued' || job.status === 'awaiting'
            return (
              <tr key={job.id} className="border-edge/60 hover:bg-hover/40 border-b align-top">
                <td className="text-subtle px-3 py-1.5 tabular-nums">{job.seq}</td>
                <td className="px-2 py-1.5">
                  <JobStatusChip status={job.status} label={t(JOB_STATUS_LABEL[job.status])} />
                </td>
                <td className="text-content px-2 py-1.5 font-mono break-all">
                  {job.editedCommand ?? job.command}
                  {job.editedCommand && <span className="text-subtle block font-sans text-[10px]">{t('setup.editedFrom', { command: job.command })}</span>}
                  {job.detail && job.status !== 'done' && <span className="text-subtle block font-sans text-[10px]">{job.detail}</span>}
                  {job.file && (
                    <details className="mt-1 font-sans">
                      <summary className="text-accent cursor-pointer text-[10px]">{t('setup.file.showDiff')}</summary>
                      <DiffView file={job.file} className="mt-1 max-h-64" />
                      {job.file.backupPath && <div className="text-subtle mt-1 text-[10px]">{t('setup.file.backup', { path: job.file.backupPath })}</div>}
                    </details>
                  )}
                </td>
                <td className="text-muted px-2 py-1.5 whitespace-nowrap">{job.approvedBy === 'plan' ? t('setup.byPlan') : job.approvedBy === 'user' ? t('setup.byUser') : '—'}</td>
                <td className="text-muted px-2 py-1.5 text-right whitespace-nowrap tabular-nums">{duration > 0 ? formatElapsed(duration) : ''}</td>
                <td className="px-3 py-1.5 text-right">
                  {canStop && (
                    <button
                      type="button"
                      className="text-danger hover:underline"
                      onClick={() => window.infra.setup.stopJob(job.id).catch((error: unknown) => push(ipcErrorText(error)))}
                    >
                      {job.status === 'running' ? t('setup.stopJob') : t('setup.withdrawJob')}
                    </button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function FilesTab({ files }: { files: string[] }) {
  const t = useT()
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
      <div className="text-subtle mb-2 text-[11px]">{t('setup.filesHint')}</div>
      {files.length === 0 ? (
        <div className="text-muted py-6 text-center text-xs">{t('setup.noFiles')}</div>
      ) : (
        <ul className="space-y-0.5 font-mono text-xs">
          {files.map((file) => (
            <li key={file} className="text-content flex items-center gap-2">
              <MonGlyph id="folder" size={12} className="text-subtle shrink-0" />
              <span className="break-all">{file}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ResourcesTab({ session }: { session: SetupSessionDto }) {
  const t = useT()
  const sample = useMonitorStore((s) => s.data[session.hostId]?.sample ?? null)
  const meter = (label: string, value: number | null): ReactNode => (
    <div className="border-edge bg-panel/40 rounded-lg border px-3 py-2">
      <div className="text-muted text-[11px]">{label}</div>
      <div className="text-content text-lg font-bold tabular-nums">{value === null ? '—' : `${Math.round(value)}%`}</div>
      <div className="bg-input mt-1 h-1.5 overflow-hidden rounded-full">
        <div className={`h-full rounded-full ${value !== null && value >= 90 ? 'bg-danger' : value !== null && value >= 75 ? 'bg-warning' : 'bg-accent'}`} style={{ width: `${Math.min(100, value ?? 0)}%` }} />
      </div>
    </div>
  )
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
      {sample?.ok ? (
        <div className="grid grid-cols-2 gap-2 @4xl:grid-cols-4">
          {meter(t('setup.res.cpu'), sample.cpuPct)}
          {meter(t('setup.res.ram'), sample.memUsedPct)}
          {meter(t('setup.res.disk', { mount: sample.diskMount ?? '/' }), sample.diskUsedPct)}
          <div className="border-edge bg-panel/40 rounded-lg border px-3 py-2">
            <div className="text-muted text-[11px]">{t('setup.res.load')}</div>
            <div className="text-content text-lg font-bold tabular-nums">{sample.loadText ?? '—'}</div>
            <div className="text-subtle text-[10px]">{t('setup.res.updated', { time: formatClock(sample.ts) })}</div>
          </div>
        </div>
      ) : (
        <div className="border-edge bg-panel/40 text-muted rounded-lg border px-3 py-3 text-xs">{t('setup.res.noMonitor')}</div>
      )}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted">{t('setup.res.host')}</dt>
        <dd className="text-content">{session.hostLabel}</dd>
        <dt className="text-muted">{t('setup.res.os')}</dt>
        <dd className="text-content">{session.os?.name ?? '—'}</dd>
        <dt className="text-muted">{t('setup.res.rootMode')}</dt>
        <dd className="text-content">{session.rootMode ? t(ROOT_MODE_LABEL[session.rootMode]) : '—'}</dd>
        <dt className="text-muted">{t('setup.res.approval')}</dt>
        <dd className="text-content">{session.approvalMode === 'plan' ? t('setup.mode.plan') : t('setup.mode.each')}</dd>
        <dt className="text-muted">{t('setup.res.jobTimeout')}</dt>
        <dd className="text-content">{t('setup.minutes', { count: session.jobTimeoutMinutes })}</dd>
        <dt className="text-muted">{t('setup.res.started')}</dt>
        <dd className="text-content tabular-nums">{new Date(session.startedAt).toLocaleString()}</dd>
      </dl>
    </div>
  )
}
