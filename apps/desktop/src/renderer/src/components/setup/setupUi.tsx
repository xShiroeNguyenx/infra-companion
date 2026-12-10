import { useEffect, useState, type ReactNode } from 'react'
import type { SetupHazard, SetupJobStatus, SetupRootMode, SetupSessionStatus } from '@infra/shared'
import type { I18nKey } from '../../i18n/dict'
import { MonGlyph, type MonGlyphId } from '../MonitorGlyphs'

/** Phần trình bày dùng chung của màn hình MCP Installer. Không gọi IPC. */

export function Card({ icon, title, extra, children, className = '' }: { icon: MonGlyphId; title: string; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`ui-card border-edge bg-elevated min-w-0 rounded-xl border ${className}`}>
      <div className="border-edge flex min-h-10 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <MonGlyph id={icon} size={15} className="text-accent" />
        <span className="text-content text-sm font-semibold">{title}</span>
        {extra}
      </div>
      {children}
    </section>
  )
}

export const JOB_STATUS_LABEL: Record<SetupJobStatus, I18nKey> = {
  awaiting: 'setup.job.awaiting',
  queued: 'setup.job.queued',
  running: 'setup.job.running',
  done: 'setup.job.done',
  failed: 'setup.job.failed',
  denied: 'setup.job.denied',
  stopped: 'setup.job.stopped',
  timeout: 'setup.job.timeout',
  blocked: 'setup.job.blocked'
}

export const JOB_STATUS_STYLE: Record<SetupJobStatus, string> = {
  awaiting: 'border-warning/50 text-warning bg-warning/10',
  queued: 'border-accent/40 text-accent bg-accent-soft/30',
  running: 'border-accent/60 text-accent bg-accent-soft/40',
  done: 'border-success/50 text-success bg-success/10',
  failed: 'border-danger/50 text-danger bg-danger/10',
  denied: 'border-edge-strong text-muted',
  stopped: 'border-edge-strong text-muted',
  timeout: 'border-danger/50 text-danger bg-danger/10',
  blocked: 'border-danger/50 text-danger bg-danger/10'
}

export function JobStatusChip({ status, label }: { status: SetupJobStatus; label: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${JOB_STATUS_STYLE[status]}`}>
      {status === 'running' && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
      {label}
    </span>
  )
}

export const HAZARD_LABEL: Record<SetupHazard, I18nKey> = {
  lockout: 'setup.hazard.lockout',
  'remote-script': 'setup.hazard.remoteScript',
  destructive: 'setup.hazard.destructive',
  'hidden-chars': 'setup.hazard.hiddenChars',
  secret: 'setup.hazard.secret'
}

export const ROOT_MODE_LABEL: Record<SetupRootMode, I18nKey> = {
  root: 'setup.root.root',
  'sudo-nopasswd': 'setup.root.sudoNopasswd',
  'sudo-password': 'setup.root.sudoPassword'
}

export const SESSION_TITLE: Record<SetupSessionStatus, I18nKey> = {
  checking: 'setup.session.checking',
  ready: 'setup.session.ready',
  running: 'setup.session.running',
  paused: 'setup.session.paused',
  finishing: 'setup.session.finishing',
  finished: 'setup.session.finished',
  stopped: 'setup.session.stopped',
  failed: 'setup.session.failed'
}

/** "1:05:09" / "4:09" */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

export function formatClock(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** Đồng hồ trôi theo giây khi `running`; đứng yên khi không cần (không tốn render). */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  return now
}
