import { useCallback, useEffect, useState } from 'react'
import type { RemoteTunnelItem } from '@infra/shared'
import { client } from '../lib/client'
import { t, type Key } from '../lib/i18n'
import { callErrorText, type Notify } from '../lib/errors'
import { Button, Spinner } from '../ui'

const DOT: Record<string, string> = {
  active: 'bg-emerald-400 shadow-[0_0_6px_#34d399]',
  starting: 'bg-amber-400 animate-pulse',
  error: 'bg-rose-400',
  stopped: 'bg-slate-500'
}

export function TunnelsView({ active, ready, notify }: { active: boolean; ready: boolean; notify: Notify }) {
  const [items, setItems] = useState<RemoteTunnelItem[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    client
      .call<RemoteTunnelItem[]>('tunnels.list')
      .then(setItems)
      .catch((error: unknown) => notify(callErrorText(error), 'error'))
  }, [notify])

  useEffect(() => {
    if (ready && active) load()
  }, [ready, active, load])

  // Desktop đẩy trạng thái mới của từng tunnel (bật xong, rơi lỗi…)
  useEffect(
    () =>
      client.on('tunnel', (data) => {
        const item = data as RemoteTunnelItem
        setItems((list) => (list ? list.map((x) => (x.id === item.id ? item : x)) : list))
      }),
    []
  )

  const toggle = async (item: RemoteTunnelItem): Promise<void> => {
    const running = item.status === 'active' || item.status === 'starting'
    setBusy(item.id)
    try {
      const next = await client.call<RemoteTunnelItem>(running ? 'tunnels.stop' : 'tunnels.start', { id: item.id }, 90_000)
      setItems((list) => (list ? list.map((x) => (x.id === next.id ? next : x)) : list))
      if (next.status === 'error') notify(next.detail ?? t('tunnels.error'), 'error')
    } catch (error) {
      notify(callErrorText(error), 'error')
    } finally {
      setBusy(null)
    }
  }

  if (!items) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label={t('common.loading')} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex justify-end">
        <Button kind="ghost" onClick={load} disabled={!ready} className="min-h-9 px-3 text-sm">
          ↻ {t('common.refresh')}
        </Button>
      </div>
      {items.length === 0 && <p className="px-2 py-8 text-center text-[15px] text-slate-400">{t('tunnels.empty')}</p>}
      {items.map((item) => {
        const running = item.status === 'active' || item.status === 'starting'
        return (
          <article key={item.id} className="rounded-xl border border-white/10 bg-[#10101d] p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-50">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[item.status] ?? DOT.stopped}`} />
                  <span className="truncate">{item.label}</span>
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  {item.hostLabel} · <span className="font-mono">{item.type}:{item.bindPort}</span> ·{' '}
                  {t(`tunnels.${item.status}` as Key)}
                </p>
              </div>
              {item.canControl && (
                <Button
                  kind={running ? 'default' : 'primary'}
                  className="min-h-10 shrink-0 px-4"
                  disabled={!ready || busy !== null}
                  onClick={() => void toggle(item)}
                >
                  {busy === item.id ? '…' : running ? t('tunnels.stop') : t('tunnels.start')}
                </Button>
              )}
            </div>
            {item.status === 'error' && item.detail && <p className="mt-2 break-words text-xs text-rose-300">{item.detail}</p>}
          </article>
        )
      })}
    </div>
  )
}
