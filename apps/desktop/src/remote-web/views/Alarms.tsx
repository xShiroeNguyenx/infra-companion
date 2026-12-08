import type { RemoteAlarmItem } from '@infra/shared'
import { t, timeText } from '../lib/i18n'
import { Button, Spinner } from '../ui'

const STRIPE: Record<string, string> = {
  critical: 'border-l-rose-500',
  warning: 'border-l-amber-400',
  info: 'border-l-cyan-400'
}

export function AlarmsView({ alarms, onRefresh, ready }: { alarms: RemoteAlarmItem[] | null; onRefresh: () => void; ready: boolean }) {
  if (!alarms) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label={t('common.loading')} />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2 p-4">
      <div className="flex justify-end">
        <Button kind="ghost" onClick={onRefresh} disabled={!ready} className="min-h-9 px-3 text-sm">
          ↻ {t('common.refresh')}
        </Button>
      </div>
      {alarms.length === 0 && <p className="px-2 py-8 text-center text-[15px] text-slate-400">{t('alarms.empty')}</p>}
      {alarms.map((alarm) => (
        <article
          key={alarm.id}
          className={`rounded-lg border border-l-4 border-white/10 bg-[#10101d] px-3 py-2.5 ${
            alarm.kind === 'recover' ? 'border-l-emerald-400' : (STRIPE[alarm.severity] ?? STRIPE.info)
          }`}
        >
          <div className="flex items-baseline justify-between gap-2 text-[11px] text-slate-400">
            <span className="truncate">{alarm.hostLabel ?? 'Infra Companion'}</span>
            <span className="shrink-0 font-mono">{timeText(alarm.ts)}</span>
          </div>
          <p className="mt-0.5 text-[14px] leading-snug text-slate-100">{alarm.title}</p>
          {alarm.detail && <p className="mt-1 line-clamp-3 break-words text-xs text-slate-400">{alarm.detail}</p>}
        </article>
      ))}
    </div>
  )
}
