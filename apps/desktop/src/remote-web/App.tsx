import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { REMOTE_PIN_MAX, REMOTE_PIN_MIN, formatRemoteFingerprint, formatRemoteSas, isValidRemotePin } from '@infra/shared'
import { Main } from './Main'
import { client, type Phase } from './lib/client'
import { t, timeText, type Key } from './lib/i18n'
import { Button, Screen, Spinner, useSecondsLeft } from './ui'

function guessDeviceName(): string {
  const ua = navigator.userAgent
  if (/iPhone/i.test(ua)) return 'iPhone'
  if (/iPad/i.test(ua)) return 'iPad'
  if (/Android/i.test(ua)) return 'Android'
  return 'Phone'
}

function usePhase(): Phase {
  return useSyncExternalStore(
    (fn) => client.subscribe(fn),
    () => client.phase
  )
}

export function App({ pairLink }: { pairLink: { secret: string; fingerprint: string } | null }) {
  const phase = usePhase()
  const [pairForm, setPairForm] = useState(pairLink !== null)
  /** Đã từng vào được: mất kết nối giữa chừng thì giữ nguyên màn hình chính (terminal, danh sách) + băng báo. */
  const [hadReady, setHadReady] = useState(false)
  const [hasDevice, setHasDevice] = useState(false)

  useEffect(() => {
    // Có link ghép: chỉ nạp thiết bị cũ (để báo "sẽ thay thế"), chưa kết nối gì tới khi bấm Ghép
    if (pairLink) void client.load().then((device) => setHasDevice(device !== null))
    else void client.start()
  }, [pairLink])

  useEffect(() => {
    if (phase.k === 'ready') setHadReady(true)
    if (phase.k === 'revoked' || phase.k === 'unpaired' || phase.k === 'pin' || (phase.k === 'offline' && phase.reason !== 'network')) {
      setHadReady(false)
    }
  }, [phase])

  if (pairForm && pairLink) {
    return (
      <PairForm
        fingerprint={pairLink.fingerprint}
        hasDevice={hasDevice}
        onStart={(name) => {
          setPairForm(false)
          void client.pair(pairLink.secret, pairLink.fingerprint, name)
        }}
      />
    )
  }

  switch (phase.k) {
    case 'boot':
      return (
        <Screen>
          <Spinner label={t('boot')} />
        </Screen>
      )
    case 'unpaired':
      return (
        <Screen title={t('unpaired.title')}>
          <p className="text-[15px] leading-relaxed text-slate-300">{t('unpaired.text')}</p>
        </Screen>
      )
    case 'pairing':
      return <PairWaiting phase={phase} fingerprint={pairLink?.fingerprint ?? ''} />
    case 'pair-failed':
      return (
        <Screen title={t('pairFail.title')} tone="danger">
          <p className="mb-6 text-[15px] leading-relaxed text-slate-300">{t(`pairFail.${phase.reason}` as Key)}</p>
          <Button onClick={() => void client.start()}>{t('pairFail.back')}</Button>
        </Screen>
      )
    case 'pin':
      return <PinScreen phase={phase} />
    case 'revoked':
      return (
        <Screen title={t('revoked.title')} tone="danger">
          <p className="text-[15px] leading-relaxed text-slate-300">{t('revoked.text')}</p>
        </Screen>
      )
    case 'ready':
      return <Main phase={phase} banner={null} />
    case 'connecting':
      if (hadReady) return <Main phase={phase} banner={<Banner text={t('connecting')} />} />
      return (
        <Screen>
          <Spinner label={phase.attempt > 0 ? `${t('connecting')} · ${t('connecting.attempt', { n: phase.attempt + 1 })}` : t('connecting')} />
        </Screen>
      )
    case 'offline':
      if (hadReady && phase.reason === 'network') return <Main phase={phase} banner={<OfflineBanner phase={phase} />} />
      return <OfflineScreen phase={phase} />
  }
}

function Banner({ text, action }: { text: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="flex items-center justify-between gap-3 bg-amber-500/15 px-4 py-2 text-sm text-amber-200">
      <span>{text}</span>
      {action && (
        <button className="rounded px-2 py-1 font-medium text-amber-100 active:bg-white/10" onClick={action.run}>
          {action.label}
        </button>
      )}
    </div>
  )
}

function OfflineBanner({ phase }: { phase: Extract<Phase, { k: 'offline' }> }) {
  const left = useSecondsLeft(phase.retryAt)
  const text = left !== null ? `${t('offline.network')} · ${t('offline.retryIn', { s: left })}` : t('offline.network')
  return <Banner text={text} action={{ label: t('offline.retry'), run: () => client.reconnectNow() }} />
}

function OfflineScreen({ phase }: { phase: Extract<Phase, { k: 'offline' }> }) {
  const left = useSecondsLeft(phase.retryAt)
  const danger = phase.reason === 'bad-desktop' || phase.reason === 'protocol'
  return (
    <Screen title={t(`offline.${phase.reason}` as Key)} tone={danger ? 'danger' : 'default'}>
      {phase.reason === 'bad-desktop' && <p className="mb-4 text-[15px] leading-relaxed text-rose-200">{t('offline.badDesktopHint')}</p>}
      {left !== null && <p className="mb-4 text-sm text-slate-400">{t('offline.retryIn', { s: left })}</p>}
      {client.device && phase.reason !== 'bad-desktop' && (
        <Button kind="primary" onClick={() => client.reconnectNow()}>
          {t('offline.retry')}
        </Button>
      )}
    </Screen>
  )
}

function PairForm({ fingerprint, hasDevice, onStart }: { fingerprint: string; hasDevice: boolean; onStart: (name: string) => void }) {
  const [name, setName] = useState(guessDeviceName)
  return (
    <Screen title={t('pair.title')}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) onStart(name.trim())
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm text-slate-300">
          {t('pair.nameLabel')}
          <input
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            className="min-h-11 rounded-lg border border-white/15 bg-white/5 px-3 text-[16px] text-slate-50 outline-none focus:border-cyan-400"
          />
        </label>
        <p className="text-xs text-slate-400">
          {t('pair.fingerprint')}: <span className="font-mono text-slate-300">{formatRemoteFingerprint(fingerprint)}</span>
        </p>
        {hasDevice && <p className="text-sm text-amber-300">{t('pair.replace')}</p>}
        <Button kind="primary" type="submit" disabled={!name.trim()}>
          {t('pair.start')}
        </Button>
      </form>
    </Screen>
  )
}

function PairWaiting({ phase, fingerprint }: { phase: Extract<Phase, { k: 'pairing' }>; fingerprint: string }) {
  if (!phase.sas) {
    return (
      <Screen>
        <Spinner label={t('pair.connecting')} />
      </Screen>
    )
  }
  return (
    <Screen title={t('pair.compare')}>
      <div className="mb-5 rounded-xl border border-cyan-400/40 bg-cyan-400/5 py-6 text-center font-mono text-5xl tracking-widest text-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.15)]">
        {formatRemoteSas(phase.sas)}
      </div>
      <p className="mb-4 text-[15px] leading-relaxed text-slate-300">{t('pair.compareHint')}</p>
      <p className="text-xs text-slate-500">
        {t('pair.fingerprint')}: <span className="font-mono">{formatRemoteFingerprint(fingerprint)}</span>
      </p>
    </Screen>
  )
}

function PinScreen({ phase }: { phase: Extract<Phase, { k: 'pin' }> }) {
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const lockedLeft = useSecondsLeft(phase.bad?.retryAt ?? null)
  const locked = lockedLeft !== null && lockedLeft > 0

  useEffect(() => {
    // PIN sai → xoá ô để gõ lại
    if (phase.bad) {
      setPin('')
      setAgain('')
      inputRef.current?.focus()
    }
  }, [phase.bad])

  const submit = (): void => {
    if (!isValidRemotePin(pin)) return setError(t('pin.invalid'))
    if (phase.mode === 'set' && pin !== again) return setError(t('pin.mismatch'))
    setError(null)
    void client.submitPin(pin)
  }

  const field = 'min-h-12 rounded-lg border border-white/15 bg-white/5 px-3 text-center font-mono text-2xl tracking-[0.4em] text-slate-50 outline-none focus:border-cyan-400'
  return (
    <Screen title={phase.mode === 'set' ? t('pin.titleSet') : t('pin.titleEnter')}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <p className="text-sm text-slate-400">{t('pin.device', { name: phase.device })}</p>
        {phase.mode === 'set' && <p className="text-sm leading-relaxed text-slate-300">{t('pin.setHint')}</p>}
        <input
          ref={inputRef}
          autoFocus
          type="password"
          inputMode="numeric"
          autoComplete="off"
          minLength={REMOTE_PIN_MIN}
          maxLength={REMOTE_PIN_MAX}
          value={pin}
          disabled={locked || phase.busy}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          className={field}
        />
        {phase.mode === 'set' && (
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            placeholder={t('pin.again')}
            maxLength={REMOTE_PIN_MAX}
            value={again}
            disabled={phase.busy}
            onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))}
            className={`${field} placeholder:font-sans placeholder:text-base placeholder:tracking-normal`}
          />
        )}
        {error && <p className="text-sm text-rose-300">{error}</p>}
        {phase.bad && !locked && <p className="text-sm text-rose-300">{t('pin.bad', { n: phase.bad.left })}</p>}
        {locked && phase.bad?.retryAt && <p className="text-sm text-amber-300">{t('pin.lockedUntil', { time: timeText(phase.bad.retryAt) })}</p>}
        <Button kind="primary" type="submit" disabled={locked || phase.busy || pin.length < REMOTE_PIN_MIN}>
          {phase.busy ? t('common.loading') : t('pin.submit')}
        </Button>
      </form>
    </Screen>
  )
}
