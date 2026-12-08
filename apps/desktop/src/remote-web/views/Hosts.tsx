import { useCallback, useEffect, useState } from 'react'
import type { RemoteHostItem, RemoteHostMetrics } from '@infra/shared'
import { client } from '../lib/client'
import { t, type Key } from '../lib/i18n'
import { callErrorText, type Notify } from '../lib/errors'
import { Button, Spinner } from '../ui'

function barTone(pct: number): string {
  if (pct >= 90) return 'bg-rose-400'
  if (pct >= 75) return 'bg-amber-400'
  return 'bg-cyan-400'
}

function Bar({ label, pct }: { label: string; pct: number | null }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex justify-between text-[11px] text-slate-400">
        <span>{label}</span>
        <span className="font-mono text-slate-200">{pct === null ? '–' : `${Math.round(pct)}%`}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
        {pct !== null && <div className={`h-full rounded-full ${barTone(pct)}`} style={{ width: `${Math.min(100, Math.max(2, pct))}%` }} />}
      </div>
    </div>
  )
}

function ageText(ts: number): string {
  const minutes = Math.floor((Date.now() - ts) / 60_000)
  return minutes < 1 ? t('hosts.now') : t('hosts.age', { m: minutes })
}

function Metrics({ m }: { m: RemoteHostMetrics | null }) {
  if (!m) return <p className="text-xs text-slate-500">{t('hosts.noMetrics')}</p>
  if (!m.ok) return <p className="text-xs text-rose-300">{t('hosts.down')} · {ageText(m.ts)}</p>
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-3">
        <Bar label="CPU" pct={m.cpuPct} />
        <Bar label="MEM" pct={m.memUsedPct} />
        <Bar label="DISK" pct={m.diskUsedPct} />
      </div>
      <p className="text-[11px] text-slate-500">
        {m.load1 !== null && (
          <>
            load <span className="font-mono text-slate-300">{m.load1.toFixed(2)}</span>
            {m.cpuCount !== null && <span> / {m.cpuCount} CPU</span>} ·{' '}
          </>
        )}
        {ageText(m.ts)}
      </p>
    </div>
  )
}

export function HostsView({
  active,
  ready,
  notify,
  onOpenTerm
}: {
  active: boolean
  ready: boolean
  notify: Notify
  onOpenTerm: (host: RemoteHostItem) => void
}) {
  const [hosts, setHosts] = useState<RemoteHostItem[] | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    client
      .call<RemoteHostItem[]>('hosts.list')
      .then(setHosts)
      .catch((error: unknown) => notify(callErrorText(error), 'error'))
      .finally(() => setLoading(false))
  }, [notify])

  // Không tự hỏi lại theo nhịp: mỗi lần hỏi tính là "đang thao tác", trang để mở sẽ không bao giờ hết phiên
  useEffect(() => {
    if (ready && active) load()
  }, [ready, active, load])

  if (!hosts) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label={t('common.loading')} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex justify-end">
        <Button kind="ghost" onClick={load} disabled={loading || !ready} className="min-h-9 px-3 text-sm">
          ↻ {t('common.refresh')}
        </Button>
      </div>
      {hosts.length === 0 && <p className="px-2 py-8 text-center text-[15px] leading-relaxed text-slate-400">{t('hosts.empty')}</p>}
      {hosts.map((host) => (
        <article
          key={host.id}
          className={`rounded-xl border bg-[#10101d] p-4 ${host.production ? 'border-fuchsia-500/40' : 'border-white/10'}`}
        >
          <div className="mb-2 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-[16px] font-semibold text-slate-50">{host.label}</h2>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                {host.group && <span className="truncate">{host.group}</span>}
                {host.production && (
                  <span className="rounded bg-fuchsia-500/20 px-1.5 py-px font-medium text-fuchsia-200">{t('hosts.prod')}</span>
                )}
              </p>
            </div>
            <span className="shrink-0 rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-slate-300">
              {t(`hosts.access.${host.access}` as Key)}
            </span>
          </div>
          <Metrics m={host.metrics} />
          {host.canTerminal && (
            <div className="mt-3 flex justify-end">
              <Button kind="primary" className="min-h-10 px-5" disabled={!ready} onClick={() => onOpenTerm(host)}>
                ›_ {t('hosts.openTerm')}
              </Button>
            </div>
          )}
        </article>
      ))}
    </div>
  )
}
