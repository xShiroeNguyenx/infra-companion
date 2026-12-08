import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { formatRemoteFingerprint, type RemoteAlarmItem } from '@infra/shared'
import { client, type Phase } from './lib/client'
import { callErrorText, type Notify } from './lib/errors'
import { t } from './lib/i18n'
import { AlarmsView } from './views/Alarms'
import { HostsView } from './views/Hosts'
import { TerminalView, type OpenRequest } from './views/Terminal'
import { TunnelsView } from './views/Tunnels'
import { Button, ConfirmSheet, Sheet, Toasts, type ToastItem } from './ui'

type Tab = 'hosts' | 'terminal' | 'tunnels' | 'alarms'

let toastSeq = 0

/** Màn hình chính sau khi vào được: 4 tab ở đáy, terminal luôn mount để giữ màn hình khi chuyển tab. */
export function Main({ phase, banner }: { phase: Phase; banner: ReactNode }) {
  const ready = phase.k === 'ready'
  const [tab, setTab] = useState<Tab>('hosts')
  const tabRef = useRef<Tab>('hosts')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [menu, setMenu] = useState(false)
  const [forgetAsk, setForgetAsk] = useState(false)
  const [alarms, setAlarms] = useState<RemoteAlarmItem[] | null>(null)
  const [unseen, setUnseen] = useState(0)
  const [openReq, setOpenReq] = useState<OpenRequest | null>(null)
  const desktopRef = useRef('')
  if (phase.k === 'ready') desktopRef.current = phase.desktop

  const notify: Notify = useCallback((text, kind = 'info') => {
    const id = ++toastSeq
    setToasts((list) => [...list.slice(-2), { id, text, kind }])
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 2500)
  }, [])

  const go = (next: Tab): void => {
    tabRef.current = next
    setTab(next)
    if (next === 'alarms') setUnseen(0)
  }

  const loadAlarms = useCallback(() => {
    client
      .call<RemoteAlarmItem[]>('alarms.list')
      .then(setAlarms)
      .catch((error: unknown) => notify(callErrorText(error), 'error'))
  }, [notify])

  useEffect(() => {
    if (ready) loadAlarms()
  }, [ready, loadAlarms])

  // Báo động mới do desktop đẩy xuống — không phải hỏi lại theo nhịp
  useEffect(
    () =>
      client.on('alarm', (data) => {
        const item = data as RemoteAlarmItem
        setAlarms((list) => [item, ...(list ?? []).filter((a) => a.id !== item.id)].slice(0, 200))
        if (tabRef.current !== 'alarms') setUnseen((n) => n + 1)
      }),
    []
  )

  const onOpenHandled = useCallback(() => setOpenReq(null), [])

  const nav: Array<{ id: Tab; label: string; icon: string }> = [
    { id: 'hosts', label: t('nav.hosts'), icon: '▦' },
    { id: 'terminal', label: t('nav.terminal'), icon: '›_' },
    { id: 'tunnels', label: t('nav.tunnels'), icon: '⇄' },
    { id: 'alarms', label: t('nav.alarms'), icon: '◉' }
  ]

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#0b0b16] px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${ready ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'}`} />
          <span className="truncate text-[15px] font-medium text-slate-100">{desktopRef.current || 'Infra Companion'}</span>
        </div>
        <button className="h-10 w-10 rounded-lg text-xl text-slate-300 active:bg-white/10" onClick={() => setMenu(true)} aria-label="menu">
          ⋯
        </button>
      </header>
      {banner}

      {/* overflow-hidden: xterm lúc mới tạo rộng 80 cột, tràn ra trang thì trang có thanh cuộn và lần đo đầu hụt 15px */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <section className={tab === 'hosts' ? 'h-full overflow-y-auto' : 'hidden'}>
          <HostsView
            active={tab === 'hosts'}
            ready={ready}
            notify={notify}
            onOpenTerm={(host) => {
              setOpenReq({ hostId: host.id, label: host.label, at: Date.now() })
              go('terminal')
            }}
          />
        </section>
        {/* Terminal luôn mount (chỉ ẩn) để giữ xterm + màn hình khi chuyển tab */}
        <section className={tab === 'terminal' ? 'flex h-full flex-col' : 'invisible absolute inset-0 -z-10 flex flex-col'}>
          <TerminalView active={tab === 'terminal'} ready={ready} openReq={openReq} onOpenHandled={onOpenHandled} notify={notify} />
        </section>
        <section className={tab === 'tunnels' ? 'h-full overflow-y-auto' : 'hidden'}>
          <TunnelsView active={tab === 'tunnels'} ready={ready} notify={notify} />
        </section>
        <section className={tab === 'alarms' ? 'h-full overflow-y-auto' : 'hidden'}>
          <AlarmsView alarms={alarms} onRefresh={loadAlarms} ready={ready} />
        </section>
      </main>

      <nav className="grid shrink-0 grid-cols-4 border-t border-white/10 bg-[#0b0b16] pb-[env(safe-area-inset-bottom)]">
        {nav.map((item) => (
          <button
            key={item.id}
            onClick={() => go(item.id)}
            className={`relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${tab === item.id ? 'text-cyan-300' : 'text-slate-400'}`}
          >
            <span className="font-mono text-base leading-none">{item.icon}</span>
            {item.label}
            {item.id === 'alarms' && unseen > 0 && (
              <span className="absolute right-[calc(50%-22px)] top-1.5 min-w-4 rounded-full bg-rose-500 px-1 text-[10px] font-semibold leading-4 text-white">
                {unseen > 99 ? '99+' : unseen}
              </span>
            )}
          </button>
        ))}
      </nav>

      <Toasts items={toasts} />

      <Sheet open={menu} onClose={() => setMenu(false)}>
        <p className="mb-1 text-[15px] font-medium text-slate-100">{client.device?.name}</p>
        {client.device && (
          <p className="mb-5 break-all text-xs text-slate-400">
            {t('menu.fingerprint', { fp: formatRemoteFingerprint(client.device.fingerprint) })}
          </p>
        )}
        <div className="flex flex-col gap-3">
          <Button
            onClick={() => {
              setMenu(false)
              void client.logout()
            }}
          >
            {t('menu.logout')}
          </Button>
          <Button
            kind="ghost"
            className="text-rose-300"
            onClick={() => {
              setMenu(false)
              setForgetAsk(true)
            }}
          >
            {t('menu.forget')}
          </Button>
        </div>
      </Sheet>
      <ConfirmSheet
        open={forgetAsk}
        text={t('menu.forgetConfirm')}
        okLabel={t('menu.forget')}
        danger
        onCancel={() => setForgetAsk(false)}
        onOk={() => {
          setForgetAsk(false)
          void client.forget()
        }}
      />
    </div>
  )
}
