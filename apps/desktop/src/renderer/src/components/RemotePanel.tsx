import { useEffect, useMemo, useRef, useState } from 'react'
import {
  formatRemoteFingerprint,
  normalizeRemoteFixedUrl,
  type RemoteDeviceDto,
  type RemoteHostAccess,
  type RemoteMode,
  type RemoteOfferDto,
  type RemoteSettingsDto,
  type RemoteSettingsInput,
  type RemoteStatusDto
} from '@infra/shared'
import { Button, ConfirmModal, Select, TextInput } from './ui'
import { useT } from '../i18n'
import { useDataStore } from '../stores/data'
import { qrShape } from '../lib/qrShape'
import { REMOTE_ACCESS_LABEL, remoteErrorText, remoteIpcErrorText, remotePhaseView, secondsLeft } from '../lib/remoteView'

/**
 * Điều khiển từ điện thoại, mở dạng TAB (khuôn của trang MCP): cột chính là trạng thái, phiên đang mở,
 * ghép bằng QR và danh sách thiết bị; cột phải là cấu hình đường hầm và quyền theo từng host.
 *
 * Bí mật ghép (nằm trong liên kết của QR) chỉ ở state của component này, đúng một lần sau khi tạo.
 * Tab không unmount khi chuyển tab, nên đóng tab là huỷ luôn lời mời còn sống: không để một mã ghép
 * dùng được nằm lại trong main mà không còn ai nhìn thấy nó.
 */

const MAX_PORT = 65535
const MIN_PORT = 1024

function CopyButton({ text, label, doneLabel }: { text: string; label: string; doneLabel: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      className="shrink-0 px-2 py-1 text-xs"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
    >
      {copied ? doneLabel : label}
    </Button>
  )
}

function Card({ title, extra, children, className = '' }: { title: string; extra?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`ui-panel border-edge bg-panel rounded-lg border ${className}`}>
      <div className="border-edge flex min-h-10 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <span className="text-content text-sm font-medium">{title}</span>
        {extra}
      </div>
      {children}
    </section>
  )
}

/** Ô đen trên nền TRẮNG ở mọi theme: camera đọc mã đảo màu kém, và viền trắng là một phần của mã. */
function QrCode({ text, label }: { text: string; label: string }) {
  const shape = useMemo(() => qrShape(text), [text])
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${shape.size} ${shape.size}`} className="h-52 w-52 shrink-0 rounded" shapeRendering="crispEdges">
      <rect width={shape.size} height={shape.size} fill="#fff" />
      <path d={shape.path} fill="#000" />
    </svg>
  )
}

interface TunnelDraft {
  mode: RemoteMode
  port: string
  fixedUrl: string
  binaryPath: string
}

function draftOf(settings: RemoteSettingsDto): TunnelDraft {
  return { mode: settings.mode, port: String(settings.port), fixedUrl: settings.fixedUrl, binaryPath: settings.binaryPath }
}

/** Cấu hình đang lưu ở main, dạng gửi lại được (không kèm token = giữ nguyên token). */
function inputOf(settings: RemoteSettingsDto): RemoteSettingsInput {
  return { mode: settings.mode, port: settings.port, fixedUrl: settings.fixedUrl, binaryPath: settings.binaryPath, hosts: settings.hosts }
}

export function RemotePanel() {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const [status, setStatus] = useState<RemoteStatusDto | null>(null)
  const [settings, setSettings] = useState<RemoteSettingsDto | null>(null)
  const [devices, setDevices] = useState<RemoteDeviceDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [offer, setOffer] = useState<RemoteOfferDto | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [draft, setDraft] = useState<TunnelDraft | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [savedAt, setSavedAt] = useState(0)
  const [revoking, setRevoking] = useState<RemoteDeviceDto | null>(null)
  const [filter, setFilter] = useState('')
  const [sharedOnly, setSharedOnly] = useState(false)

  const refreshDevices = (): void => {
    void window.infra.remote
      .devices()
      .then(setDevices)
      .catch(() => setDevices([]))
  }

  useEffect(() => {
    void window.infra.remote
      .status()
      .then(setStatus)
      .catch((err: unknown) => setError(remoteIpcErrorText(err, t)))
    void window.infra.remote
      .getSettings()
      .then((next) => {
        setSettings(next)
        setDraft(draftOf(next))
      })
      .catch((err: unknown) => setError(remoteIpcErrorText(err, t)))
    // Danh sách thiết bị: effect theo `sessionKey` bên dưới đọc lần đầu (nó cũng chạy lúc mount)
    const offStatus = window.infra.remote.onStatus(setStatus)
    const offDevices = window.infra.remote.onDevices(refreshDevices)
    return () => {
      offStatus()
      offDevices()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- đăng ký một lần lúc mount
  }, [])

  // Chấm "đang kết nối" của danh sách thiết bị đi theo phiên: có phiên mở/đóng là đọc lại danh sách
  const sessionKey = (status?.sessions ?? [])
    .map((s) => s.deviceId)
    .sort()
    .join(',')
  useEffect(() => {
    refreshDevices()
  }, [sessionKey])

  // Lời mời còn sống = main vẫn báo đúng hạn của nó; đã quét / bị dò / huỷ / hết hạn thì main báo null
  const offerLive = offer !== null && status?.offerExpiresAt === offer.expiresAt && now < offer.expiresAt
  useEffect(() => {
    if (!offerLive) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [offerLive])

  const offerLiveRef = useRef(false)
  offerLiveRef.current = offerLive
  useEffect(
    () => () => {
      if (offerLiveRef.current) void window.infra.remote.cancelOffer()
    },
    []
  )

  const groupName = useMemo(() => new Map(groups.map((group) => [group.id, group.name])), [groups])
  const sortedHosts = useMemo(() => [...hosts].sort((a, b) => a.label.localeCompare(b.label)), [hosts])

  if (!status || !settings || !draft) {
    return <div className="text-muted p-4 text-sm">{error ?? '…'}</div>
  }

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(remoteIpcErrorText(err, t))
    } finally {
      setBusy(false)
    }
  }

  const toggle = (): Promise<void> =>
    run(async () => {
      setStatus(await (status.enabled ? window.infra.remote.disable() : window.infra.remote.enable()))
    })
  const retry = (): Promise<void> => run(async () => setStatus(await window.infra.remote.enable()))

  const createOffer = (): Promise<void> =>
    run(async () => {
      const next = await window.infra.remote.createOffer()
      setOffer(next)
      setNow(Date.now())
      // Sự kiện trạng thái mang hạn của lời mời có thể tới SAU kết quả này → đọc lại cho khớp ngay
      setStatus(await window.infra.remote.status())
    })
  const cancelOffer = (): Promise<void> =>
    run(async () => {
      await window.infra.remote.cancelOffer()
      setOffer(null)
    })

  const portNumber = Number(draft.port)
  const portValid = Number.isInteger(portNumber) && portNumber >= MIN_PORT && portNumber <= MAX_PORT
  const fixedUrlValid = draft.mode !== 'fixed' || !draft.fixedUrl.trim() || normalizeRemoteFixedUrl(draft.fixedUrl) !== null
  const dirty =
    draft.mode !== settings.mode ||
    portNumber !== settings.port ||
    draft.fixedUrl.trim() !== settings.fixedUrl ||
    draft.binaryPath.trim() !== settings.binaryPath ||
    tokenInput.trim() !== '' ||
    clearToken
  const saveTunnel = (): Promise<void> =>
    run(async () => {
      const token = tokenInput.trim() ? tokenInput.trim() : clearToken ? '' : undefined
      const next = await window.infra.remote.saveSettings({
        mode: draft.mode,
        port: portNumber,
        fixedUrl: draft.fixedUrl.trim(),
        binaryPath: draft.binaryPath.trim(),
        hosts: settings.hosts,
        ...(token === undefined ? {} : { token })
      })
      setSettings(next)
      setDraft(draftOf(next))
      setTokenInput('')
      setClearToken(false)
      setSavedAt(Date.now())
    })

  // Đổi quyền một host gửi lại cấu hình ĐANG LƯU (không phải bản nháp đường hầm chưa bấm Lưu)
  const setAccess = (hostId: string, access: RemoteHostAccess): void =>
    void run(async () => {
      const next = await window.infra.remote.saveSettings({ ...inputOf(settings), hosts: { ...settings.hosts, [hostId]: access } })
      setSettings(next)
    })

  const { text: phaseText, className: phaseClass } = remotePhaseView(status, t)
  const errorText = remoteErrorText(status, settings.port, t)
  const ready = status.phase === 'ready'
  const currentOrigin = status.url ? new URL(status.url).origin : null
  const accessOf = (hostId: string): RemoteHostAccess => settings.hosts[hostId] ?? 'hidden'
  const sharedCount = hosts.filter((host) => accessOf(host.id) !== 'hidden').length
  const needle = filter.trim().toLowerCase()
  const shownHosts = sortedHosts.filter(
    (host) =>
      (!sharedOnly || accessOf(host.id) !== 'hidden') &&
      (!needle || host.label.toLowerCase().includes(needle) || (groupName.get(host.groupId ?? '') ?? '').toLowerCase().includes(needle))
  )

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @6xl:flex-row @6xl:overflow-hidden">
        {/* ════ Cột chính: trạng thái, phiên, ghép, thiết bị ════ */}
        <div className="flex min-w-0 flex-col gap-4 p-4 @6xl:flex-1 @6xl:overflow-y-auto">
          <p className="text-muted max-w-4xl text-xs leading-relaxed">{t('remote.desc')}</p>

          {error && <div className="border-danger text-danger rounded border px-3 py-2 text-xs">{error}</div>}

          <Card
            title={t('remote.statusTitle')}
            extra={
              <>
                <span className={`text-xs ${phaseClass}`}>{phaseText}</span>
                <span className="ml-auto flex items-center gap-2">
                  {status.enabled && status.phase === 'error' && (
                    <Button type="button" className="px-2 py-1 text-xs" disabled={busy} onClick={() => void retry()}>
                      {t('remote.retry')}
                    </Button>
                  )}
                  <Button type="button" variant={status.enabled ? 'default' : 'primary'} className="px-3 py-1 text-xs" disabled={busy} onClick={() => void toggle()}>
                    {status.enabled ? t('remote.turnOff') : t('remote.turnOn')}
                  </Button>
                </span>
              </>
            }
          >
            <div className="flex flex-col gap-2.5 px-3 py-2.5 text-xs">
              {status.phase === 'downloading' && (
                <div>
                  <div className="bg-input h-1.5 overflow-hidden rounded">
                    <div className="bg-accent h-full rounded transition-[width]" style={{ width: `${Math.round((status.progress ?? 0) * 100)}%` }} />
                  </div>
                  <p className="text-subtle mt-1.5 text-[11px] leading-relaxed">{t('remote.downloadHint')}</p>
                </div>
              )}

              {errorText && (
                <div className="border-danger/60 bg-danger/5 rounded border px-2.5 py-2">
                  <div className="text-danger leading-relaxed">{errorText}</div>
                  {status.errorDetail && (
                    <div className="text-subtle mt-1 font-mono text-[11px] break-all">
                      {t('remote.detail')}: {status.errorDetail}
                    </div>
                  )}
                </div>
              )}

              {status.url && (
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted w-28 shrink-0">{t('remote.address')}</span>
                    <code className={`min-w-0 flex-1 truncate font-mono text-[11px] ${ready ? 'text-content' : 'text-subtle'}`} title={status.url}>
                      {status.url}
                    </code>
                    <CopyButton text={status.url} label={t('remote.copy')} doneLabel={t('remote.copied')} />
                  </div>
                  {status.mode === 'quick' && <p className="text-subtle mt-1 pl-30 text-[11px] leading-relaxed">{t('remote.quickAddressHint')}</p>}
                </div>
              )}

              <div>
                <div className="flex items-center gap-2">
                  <span className="text-muted w-28 shrink-0">{t('remote.fingerprint')}</span>
                  <code className="text-content min-w-0 flex-1 font-mono text-[11px] tracking-wider break-all">{status.fingerprint ? formatRemoteFingerprint(status.fingerprint) : '—'}</code>
                </div>
                <p className="text-subtle mt-1 pl-30 text-[11px] leading-relaxed">{t('remote.fingerprintHint')}</p>
              </div>
            </div>
          </Card>

          <Card
            title={t('remote.sessionsTitle')}
            extra={
              status.sessions.length > 0 && (
                <Button type="button" variant="danger" className="ml-auto px-2.5 py-1 text-xs" title={t('remote.kickHint')} onClick={() => void run(() => window.infra.remote.kick())}>
                  {t('remote.kickAll')}
                </Button>
              )
            }
          >
            {status.sessions.length === 0 ? (
              <div className="text-subtle px-3 py-2.5 text-xs">{t('remote.sessionsNone')}</div>
            ) : (
              <div>
                {status.sessions.map((session) => (
                  <div key={`${session.deviceId}-${session.startedAt}`} className="border-edge flex items-center gap-2 border-b px-3 py-2 text-xs last:border-b-0">
                    <span className="bg-success h-2 w-2 shrink-0 rounded-full" />
                    <span className="text-content min-w-0 flex-1 truncate font-medium">📱 {session.deviceName}</span>
                    <span className="text-subtle shrink-0 text-[11px]">{t('remote.sessionSince', { time: new Date(session.startedAt).toLocaleTimeString() })}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={t('remote.pairTitle')}>
            <div className="flex flex-col gap-4 p-3 @2xl:flex-row @2xl:items-start">
              {offerLive && offer ? (
                <div className="flex shrink-0 flex-col items-center gap-2">
                  <QrCode text={offer.link} label={t('remote.pairTitle')} />
                  <span className="text-warning text-xs tabular-nums">{t('remote.pairExpiresIn', { s: secondsLeft(offer.expiresAt, now) })}</span>
                  <Button type="button" className="px-2 py-1 text-xs" disabled={busy} onClick={() => void cancelOffer()}>
                    {t('remote.pairCancel')}
                  </Button>
                </div>
              ) : (
                <div className="border-edge-strong flex h-52 w-52 shrink-0 flex-col items-center justify-center gap-2 rounded border border-dashed p-3 text-center">
                  <span className="text-4xl opacity-60">📱</span>
                  <Button type="button" variant="primary" className="px-3 py-1 text-xs" disabled={busy || !ready} onClick={() => void createOffer()}>
                    {t('remote.pairCreate')}
                  </Button>
                  {!ready ? (
                    <span className="text-subtle text-[11px] leading-snug">{t('remote.pairNotReady')}</span>
                  ) : (
                    offer && <span className="text-subtle text-[11px] leading-snug">{t('remote.pairExpired')}</span>
                  )}
                </div>
              )}
              <div className="min-w-0 flex-1 text-xs leading-relaxed">
                <ol className="text-content flex list-decimal flex-col gap-1.5 pl-4">
                  <li>{t('remote.pairStep1')}</li>
                  <li>{t('remote.pairStep2')}</li>
                  <li>{t('remote.pairStep3')}</li>
                </ol>
                <p className="text-warning mt-3 text-[11px]">{t('remote.pairOnce')}</p>
              </div>
            </div>
          </Card>

          <Card title={t('remote.devicesTitle')} extra={<span className="text-subtle ml-auto text-xs">{devices.length}</span>}>
            {devices.length === 0 ? (
              <div className="text-subtle px-3 py-2.5 text-xs">{t('remote.devicesEmpty')}</div>
            ) : (
              <div>
                {devices.map((device) => {
                  const locked = device.lockedUntil !== null && device.lockedUntil > Date.now()
                  const otherOrigin = currentOrigin !== null && device.origin !== currentOrigin
                  return (
                    <div key={device.id} className="border-edge hover:bg-hover flex items-center gap-2 border-b px-3 py-2 last:border-b-0">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${device.online ? 'bg-success' : 'bg-edge-strong'}`}
                        title={device.online ? t('remote.deviceOnline') : undefined}
                      />
                      <div className="min-w-0 flex-1 leading-tight">
                        <div className="text-content truncate text-xs font-medium">
                          {device.name}
                          {device.online && <span className="text-success ml-2 text-[10px] font-normal">{t('remote.deviceOnline')}</span>}
                        </div>
                        <div className="text-subtle mt-0.5 flex flex-wrap gap-x-2 text-[10px]">
                          <span className="font-mono">{formatRemoteFingerprint(device.fingerprint)}</span>
                          <span>{t('remote.devicePaired', { date: new Date(device.pairedAt).toLocaleDateString() })}</span>
                          <span>
                            {device.lastSeenAt ? t('remote.deviceLastSeen', { date: new Date(device.lastSeenAt).toLocaleString() }) : t('remote.deviceNever')}
                          </span>
                          {!device.pinSet && <span className="text-warning">{t('remote.deviceNoPin')}</span>}
                          {locked && device.lockedUntil !== null && (
                            <span className="text-danger">{t('remote.deviceLocked', { time: new Date(device.lockedUntil).toLocaleTimeString() })}</span>
                          )}
                          {otherOrigin && <span className="text-warning">{t('remote.deviceOtherOrigin')}</span>}
                        </div>
                      </div>
                      <Button type="button" className="shrink-0 px-2 py-1 text-xs" disabled={busy} onClick={() => setRevoking(device)}>
                        {t('remote.revoke')}
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>

          <div className="border-warning/60 bg-warning/5 rounded-lg border px-3 py-2.5 text-xs leading-relaxed">
            <div className="text-warning mb-1 font-medium">⚠ {t('remote.limitTitle')}</div>
            <p className="text-muted">{t('remote.limitText')}</p>
          </div>
        </div>

        {/* ════ Cột phải: đường hầm + quyền theo host ════ */}
        <aside className="border-edge flex shrink-0 flex-col gap-4 p-4 @6xl:w-[400px] @6xl:overflow-y-auto @6xl:border-l">
          <Card title={t('remote.sectionConnect')}>
            <div className="flex flex-col gap-3 p-3 text-xs">
              <div>
                <div className="ui-well bg-input border-edge flex rounded-md border p-0.5">
                  {(['quick', 'fixed'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setDraft({ ...draft, mode })}
                      className={`min-w-0 flex-1 cursor-pointer rounded px-2 py-1 text-[11px] ${draft.mode === mode ? 'bg-accent text-white' : 'text-muted hover:bg-hover'}`}
                    >
                      {mode === 'quick' ? t('remote.modeQuick') : t('remote.modeFixed')}
                    </button>
                  ))}
                </div>
                <p className="text-subtle mt-1.5 text-[11px] leading-relaxed">
                  {draft.mode === 'quick' ? t('remote.modeQuickHint') : t('remote.modeFixedHint', { port: portValid ? portNumber : settings.port })}
                </p>
              </div>

              {draft.mode === 'fixed' && (
                <div className="border-edge flex flex-col gap-2 border-t pt-3">
                  <div className="flex items-center gap-2">
                    <span className="text-muted w-16 shrink-0">{t('remote.fixedUrl')}</span>
                    <TextInput
                      className={`!min-w-0 !flex-1 !py-1 !text-xs ${fixedUrlValid ? '' : '!border-danger'}`}
                      value={draft.fixedUrl}
                      placeholder="https://remote.example.com"
                      spellCheck={false}
                      onChange={(e) => setDraft({ ...draft, fixedUrl: e.target.value })}
                    />
                  </div>
                  {!fixedUrlValid && <p className="text-danger pl-18 text-[11px]">{t('remote.ipc.bad-fixed-url')}</p>}
                  <div className="flex items-center gap-2">
                    <span className="text-muted w-16 shrink-0">{t('remote.token')}</span>
                    <TextInput
                      type="password"
                      autoComplete="off"
                      className="!min-w-0 !flex-1 !py-1 !text-xs"
                      value={tokenInput}
                      placeholder={t('remote.tokenPlaceholder')}
                      onChange={(e) => {
                        setTokenInput(e.target.value)
                        if (e.target.value) setClearToken(false)
                      }}
                    />
                  </div>
                  <div className="flex items-start gap-2 pl-18">
                    <span className={`min-w-0 flex-1 text-[11px] leading-snug ${settings.hasToken && !clearToken ? 'text-subtle' : 'text-warning'}`}>
                      {settings.hasToken && !clearToken ? t('remote.tokenSaved') : t('remote.tokenNone')}
                    </span>
                    {settings.hasToken && !clearToken && (
                      <button
                        type="button"
                        className="text-muted hover:text-content shrink-0 cursor-pointer text-[11px] underline"
                        onClick={() => {
                          setClearToken(true)
                          setTokenInput('')
                        }}
                      >
                        {t('remote.tokenClear')}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="border-edge border-t pt-3">
                <div className="flex items-center gap-2">
                  <span className="text-muted w-16 shrink-0">{t('remote.port')}</span>
                  <TextInput
                    className={`!w-24 !py-1 !text-xs ${portValid ? '' : '!border-danger'}`}
                    value={draft.port}
                    inputMode="numeric"
                    onChange={(e) => setDraft({ ...draft, port: e.target.value })}
                  />
                </div>
                <p className="text-subtle mt-1 text-[11px] leading-relaxed">{t('remote.portHint')}</p>
              </div>

              <div className="border-edge border-t pt-3">
                <div className="flex items-center gap-2">
                  <span className="text-muted w-16 shrink-0">{t('remote.binaryPath')}</span>
                  <TextInput
                    className={`!min-w-0 !flex-1 !py-1 !text-xs ${draft.binaryPath ? '!font-mono' : ''}`}
                    value={draft.binaryPath}
                    placeholder={t('remote.binaryPathPlaceholder')}
                    spellCheck={false}
                    onChange={(e) => setDraft({ ...draft, binaryPath: e.target.value })}
                  />
                </div>
                <p className="text-subtle mt-1 text-[11px] leading-relaxed">{t('remote.binaryPathHint')}</p>
              </div>

              <div className="border-edge flex items-center gap-2 border-t pt-3">
                <span className="text-subtle min-w-0 flex-1 text-[11px] leading-snug">{status.enabled && dirty ? t('remote.restartNote') : ''}</span>
                {savedAt > 0 && !dirty && <span className="text-success text-[11px]">{t('remote.saved')}</span>}
                <Button type="button" variant="primary" className="px-3 py-1 text-xs" disabled={busy || !dirty || !portValid || !fixedUrlValid} onClick={() => void saveTunnel()}>
                  {t('remote.save')}
                </Button>
              </div>
            </div>
          </Card>

          <Card
            title={t('remote.hosts')}
            className="flex max-h-[28rem] min-h-64 flex-col @6xl:max-h-none @6xl:min-h-0 @6xl:flex-1"
            extra={<span className="text-subtle ml-auto text-xs">{t('remote.hostsShared', { n: sharedCount, total: hosts.length })}</span>}
          >
            <div className="border-edge flex items-center gap-2 border-b px-3 py-1.5">
              <TextInput className="!min-w-0 !flex-1 !py-1 !text-xs" value={filter} placeholder={t('remote.hostFilter')} onChange={(e) => setFilter(e.target.value)} />
              <label className="text-muted flex shrink-0 cursor-pointer items-center gap-1.5 text-xs">
                <input type="checkbox" checked={sharedOnly} onChange={(e) => setSharedOnly(e.target.checked)} />
                {t('remote.sharedOnly')}
              </label>
            </div>
            {hosts.length === 0 ? (
              <div className="text-subtle px-3 py-3 text-xs">{t('remote.noHosts')}</div>
            ) : shownHosts.length === 0 ? (
              <div className="text-subtle px-3 py-3 text-xs">{t('remote.noMatch')}</div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto">
                {shownHosts.map((host) => {
                  const access = accessOf(host.id)
                  // Terminal / lệnh chỉ đi qua SSH: host loại khác chỉ cho xem
                  const options: RemoteHostAccess[] = host.protocol === 'ssh' ? ['hidden', 'data', 'ask', 'auto'] : ['hidden', 'data']
                  const sub = [groupName.get(host.groupId ?? ''), host.protocol.toUpperCase()].filter(Boolean).join(' · ')
                  return (
                    <div key={host.id} className="border-edge hover:bg-hover flex items-center gap-2 border-b px-3 py-1.5 last:border-b-0">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${access === 'hidden' ? 'bg-edge-strong' : access === 'auto' ? 'bg-warning' : access === 'ask' ? 'bg-accent' : 'bg-muted'}`}
                      />
                      <div className="min-w-0 flex-1 leading-tight" title={`${host.label} · ${sub}`}>
                        <div className={`truncate text-xs ${access === 'hidden' ? 'text-muted' : 'text-content font-medium'}`}>{host.label}</div>
                        <div className="text-subtle truncate text-[10px]">{sub}</div>
                      </div>
                      <Select
                        className={`!w-40 shrink-0 !py-0.5 !text-xs ${access === 'auto' ? '!border-warning' : ''}`}
                        value={options.includes(access) ? access : 'data'}
                        disabled={busy}
                        onChange={(e) => setAccess(host.id, e.target.value as RemoteHostAccess)}
                      >
                        {options.map((option) => (
                          <option key={option} value={option}>
                            {t(REMOTE_ACCESS_LABEL[option])}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )
                })}
              </div>
            )}
            <p className="text-subtle border-edge border-t px-3 py-2 text-[11px] leading-relaxed">{t('remote.hostsHint')}</p>
          </Card>
        </aside>
      </div>

      {revoking && (
        <ConfirmModal
          title={t('remote.revoke')}
          message={t('remote.revokeConfirm', { name: revoking.name })}
          confirmLabel={t('remote.revoke')}
          onCancel={() => setRevoking(null)}
          onConfirm={() => {
            const id = revoking.id
            setRevoking(null)
            void run(async () => {
              await window.infra.remote.revokeDevice(id)
              refreshDevices()
            })
          }}
        />
      )}
    </div>
  )
}
