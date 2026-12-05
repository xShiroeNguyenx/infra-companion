import { useEffect, useMemo, useRef, useState } from 'react'
import { mcpClientSnippets, type McpActivityDto, type McpHostAccess, type McpStateDto } from '@infra/shared'
import { Button, ConfirmModal, Select, TextInput } from './ui'
import { McpTopology, type McpTopologyNode } from './McpTopology'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { useDataStore } from '../stores/data'

/**
 * F50 — MCP server của app, mở dạng TAB: sơ đồ "AI bên ngoài → máy này → host đang chia sẻ" ở
 * trên (cái máy tính chính là công tắc bật/tắt), nhật ký những gì AI đã gọi ngay bên dưới — lệnh
 * dài cần bề ngang — còn cột phải là cổng, token, cấu hình client và danh bạ host.
 *
 * Token chỉ nằm trong state của component này, đúng một lần sau khi tạo — main chỉ giữ bản băm
 * nên không còn đường nào xem lại (muốn có lại thì tạo token mới). Tab KHÔNG unmount khi user
 * nhảy sang tab khác, nên có nút "Ẩn token" để không phải đóng tab mới xoá được nó khỏi màn hình.
 */

const ACCESS_LABEL: Record<McpHostAccess, I18nKey> = {
  hidden: 'mcp.accessHidden',
  data: 'mcp.accessData',
  ask: 'mcp.accessAsk',
  auto: 'mcp.accessAuto'
}

const OUTCOME_STYLE: Record<McpActivityDto['outcome'], string> = {
  ok: 'text-success',
  error: 'text-warning',
  blocked: 'text-danger',
  denied: 'text-danger',
  pending: 'text-subtle'
}

const OUTCOME_LABEL: Record<McpActivityDto['outcome'], I18nKey> = {
  ok: 'mcp.outcomeOk',
  error: 'mcp.outcomeError',
  blocked: 'mcp.outcomeBlocked',
  denied: 'mcp.outcomeDenied',
  pending: 'mcp.outcomePending'
}

const MAX_ACTIVITY_SHOWN = 100
/** Đường nối của host vừa được gọi sáng lên trong ngần này ms. */
const PULSE_MS = 2500
const MAX_CLIENTS_SHOWN = 3

function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT()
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
      {copied ? t('mcp.copied') : label}
    </Button>
  )
}

function Card({ title, extra, children, className = '' }: { title: string; extra?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`border-edge bg-panel rounded-lg border ${className}`}>
      <div className="border-edge flex min-h-10 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <span className="text-content text-sm font-medium">{title}</span>
        {extra}
      </div>
      {children}
    </section>
  )
}

export function McpPanel() {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const [state, setState] = useState<McpStateDto | null>(null)
  const [activity, setActivity] = useState<McpActivityDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [portText, setPortText] = useState('')
  const [token, setToken] = useState('')
  const [confirmToken, setConfirmToken] = useState(false)
  const [snippetId, setSnippetId] = useState('claude-code')
  const [filter, setFilter] = useState('')
  const [sharedOnly, setSharedOnly] = useState(false)
  const [pulsing, setPulsing] = useState<ReadonlySet<string>>(new Set())
  const pulseTimers = useRef(new Map<string, number>())

  useEffect(() => {
    const timers = pulseTimers.current
    const pulse = (hostId: string): void => {
      window.clearTimeout(timers.get(hostId))
      setPulsing((prev) => new Set(prev).add(hostId))
      timers.set(
        hostId,
        window.setTimeout(() => {
          timers.delete(hostId)
          setPulsing((prev) => {
            const next = new Set(prev)
            next.delete(hostId)
            return next
          })
        }, PULSE_MS)
      )
    }
    void window.infra.mcp
      .get()
      .then((next) => {
        setState(next)
        setPortText(String(next.settings.port))
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
    void window.infra.mcp.activity().then(setActivity)
    const offState = window.infra.mcp.onState(setState)
    const offActivity = window.infra.mcp.onActivity((entry) => {
      setActivity((prev) => [entry, ...prev].slice(0, 300))
      if (entry.hostId) pulse(entry.hostId)
    })
    return () => {
      offState()
      offActivity()
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  /** Chạy một lệnh đổi cấu hình; lỗi (vault khoá, cổng sai…) hiện ngay đầu tab. */
  const run = async (action: () => Promise<McpStateDto>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setState(await action())
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      setBusy(false)
    }
  }

  const generate = (): Promise<void> =>
    run(async () => {
      const result = await window.infra.mcp.generateToken()
      setToken(result.token)
      return result.state
    })

  const groupName = useMemo(() => new Map(groups.map((group) => [group.id, group.name])), [groups])
  const sortedHosts = useMemo(() => [...hosts].sort((a, b) => a.label.localeCompare(b.label)), [hosts])
  /** Tên client đã gọi vào, mới nhất trước, không lặp. */
  const clients = useMemo(() => {
    const seen: string[] = []
    for (const entry of activity) {
      if (entry.client && !seen.includes(entry.client)) seen.push(entry.client)
      if (seen.length >= MAX_CLIENTS_SHOWN) break
    }
    return seen
  }, [activity])

  if (!state) {
    return <div className="text-muted p-4 text-sm">{error ?? '…'}</div>
  }

  const { settings, status } = state
  const accessOf = (hostId: string): McpHostAccess => settings.hosts[hostId] ?? 'hidden'
  const needle = filter.trim().toLowerCase()
  const shownHosts = sortedHosts.filter(
    (host) =>
      (!sharedOnly || accessOf(host.id) !== 'hidden') &&
      (!needle || host.label.toLowerCase().includes(needle) || (groupName.get(host.groupId ?? '') ?? '').toLowerCase().includes(needle))
  )
  const nodes: McpTopologyNode[] = sortedHosts.flatMap((host) => {
    const access = accessOf(host.id)
    if (access === 'hidden') return []
    const group = groupName.get(host.groupId ?? '')
    return [{ id: host.id, label: host.label, sub: [group, host.protocol.toUpperCase()].filter(Boolean).join(' · '), access, pulsing: pulsing.has(host.id) }]
  })
  const snippets = mcpClientSnippets(settings.port, token)
  const snippet = snippets.find((item) => item.id === snippetId) ?? snippets[0]
  const portNumber = Number(portText)
  const portValid = Number.isInteger(portNumber) && portNumber >= 1024 && portNumber <= 65535

  const statusText = !settings.enabled
    ? t('mcp.statusOff')
    : status.running
      ? t('mcp.statusRunning', { url: status.url })
      : status.errorCode === 'port-in-use'
        ? t('mcp.errPortInUse', { port: settings.port })
        : status.errorCode === 'no-token'
          ? t('mcp.errNoToken')
          : t('mcp.errFailed', { error: status.error ?? '' })
  const statusClass = !settings.enabled ? 'text-subtle' : status.running ? 'text-success' : 'text-danger'
  const setAccess = (hostId: string, access: McpHostAccess): void => void run(() => window.infra.mcp.setHostAccess({ [hostId]: access }))

  return (
    // Xếp hai cột theo bề rộng của CHÍNH tab (container query), không theo cửa sổ: sidebar và cột
    // dock AI ăn bớt chỗ nên breakpoint theo viewport sẽ chia cột khi sơ đồ chưa đủ chỗ.
    <div className="@container flex min-h-0 flex-1 flex-col">
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @7xl:flex-row @7xl:overflow-hidden">
      {/* ════ Cột chính: sơ đồ + nhật ký những gì AI đã gọi ════ */}
      <div className="flex min-w-0 flex-col gap-4 p-4 @7xl:flex-1 @7xl:overflow-y-auto">
        <p className="text-muted max-w-4xl text-xs leading-relaxed">{t('mcp.desc')}</p>

        {error && <div className="border-danger text-danger rounded border px-3 py-2 text-xs">{error}</div>}

        <Card title={t('mcp.diagTitle')} extra={<span className={`text-xs ${statusClass}`}>{statusText}</span>}>
          <div className="px-3 py-2">
            <McpTopology
              enabled={settings.enabled}
              running={settings.enabled && status.running}
              busy={busy}
              port={settings.port}
              statusText={statusText}
              clients={clients}
              nodes={nodes}
              onToggle={() => void run(() => window.infra.mcp.setEnabled(!settings.enabled))}
              onUnshare={(hostId) => setAccess(hostId, 'hidden')}
            />
          </div>
        </Card>

        <Card
          title={t('mcp.activity')}
          className="flex max-h-[32rem] min-h-48 flex-col"
          extra={
            <Button
              type="button"
              className="ml-auto px-2 py-1 text-xs"
              disabled={activity.length === 0}
              onClick={() => void window.infra.mcp.clearActivity().then(() => setActivity([]))}
            >
              {t('mcp.activityClear')}
            </Button>
          }
        >
          {activity.length === 0 ? (
            <div className="text-subtle px-3 py-3 text-xs">{t('mcp.activityEmpty')}</div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto font-mono text-[11px]">
              {activity.slice(0, MAX_ACTIVITY_SHOWN).map((entry, index) => (
                <div key={`${entry.ts}-${index}`} className="border-edge border-b px-3 py-1.5 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className={`font-semibold ${OUTCOME_STYLE[entry.outcome]}`}>{t(OUTCOME_LABEL[entry.outcome])}</span>
                    <span className="text-content">{entry.tool}</span>
                    {entry.hostLabel && <span className="text-muted">@ {entry.hostLabel}</span>}
                  </div>
                  {entry.command && <div className="text-content mt-0.5 break-all">$ {entry.command}</div>}
                  {entry.detail && <div className="text-subtle break-all">{entry.detail}</div>}
                  <div className="text-subtle mt-0.5 flex gap-2 text-[10px]">
                    <span>{new Date(entry.ts).toLocaleString()}</span>
                    <span className="ml-auto truncate">{entry.client}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* ════ Cột phải: kết nối client + danh bạ host ════ */}
      <aside className="border-edge flex shrink-0 flex-col gap-4 p-4 @7xl:w-[400px] @7xl:overflow-y-auto @7xl:border-l">
        <Card title={t('mcp.sectionConnect')}>
          <div className="flex flex-col gap-3 p-3">
            {/* Cổng */}
            <div>
              <div className="flex items-center gap-2">
                <span className="text-muted w-12 shrink-0 text-xs">{t('mcp.port')}</span>
                <TextInput className="!w-24 !py-1" value={portText} inputMode="numeric" onChange={(e) => setPortText(e.target.value)} />
                <Button
                  type="button"
                  className="px-2 py-1 text-xs"
                  disabled={busy || !portValid || portNumber === settings.port}
                  onClick={() => void run(() => window.infra.mcp.setPort(portNumber))}
                >
                  {t('mcp.applyPort')}
                </Button>
              </div>
              <p className="text-subtle mt-1 text-[11px] leading-relaxed">{t('mcp.portHint')}</p>
            </div>

            {/* Token */}
            <div className="border-edge border-t pt-3">
              <div className="flex items-center gap-2">
                <span className="text-muted w-12 shrink-0 text-xs">{t('mcp.token')}</span>
                <span className={`min-w-0 flex-1 text-[11px] leading-snug ${settings.hasToken ? 'text-subtle' : 'text-warning'}`}>
                  {settings.hasToken ? t('mcp.tokenSet') : t('mcp.tokenNone')}
                </span>
                <Button type="button" className="shrink-0 px-2 py-1 text-xs" disabled={busy} onClick={() => (settings.hasToken ? setConfirmToken(true) : void generate())}>
                  {settings.hasToken ? t('mcp.tokenRegenerate') : t('mcp.tokenGenerate')}
                </Button>
              </div>
              {token && (
                <div className="mt-2">
                  <div className="border-warning bg-input flex items-center gap-2 rounded border px-2 py-1.5">
                    <code className="text-content min-w-0 flex-1 font-mono text-[11px] break-all">{token}</code>
                    <CopyButton text={token} label={t('mcp.copy')} />
                  </div>
                  <div className="mt-1 flex items-start gap-2">
                    <p className="text-warning min-w-0 flex-1 text-[11px] leading-relaxed">{t('mcp.tokenOnce')}</p>
                    <button type="button" className="text-muted hover:text-content shrink-0 cursor-pointer text-[11px] underline" onClick={() => setToken('')}>
                      {t('mcp.tokenHide')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Cấu hình client */}
            <div className="border-edge border-t pt-3">
              <div className="text-muted mb-1.5 text-xs">{t('mcp.connect')}</div>
              <div className="bg-input border-edge flex rounded-md border p-0.5">
                {snippets.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    title={item.title}
                    onClick={() => setSnippetId(item.id)}
                    className={`min-w-0 flex-1 cursor-pointer truncate rounded px-2 py-1 text-[11px] ${item.id === snippet?.id ? 'bg-accent text-white' : 'text-muted hover:bg-hover'}`}
                  >
                    {item.title.replace(/\s*\(.*\)$/, '')}
                  </button>
                ))}
              </div>
              {snippet && (
                <>
                  {snippet.title.includes('(') && <div className="text-subtle mt-1.5 font-mono text-[10px]">{snippet.title.replace(/^.*\((.*)\)$/, '$1')}</div>}
                  <div className="border-edge-strong bg-input mt-1.5 rounded border">
                    <pre className="text-content max-h-48 overflow-y-auto px-2 py-1.5 font-mono text-[11px] break-all whitespace-pre-wrap">{snippet.text}</pre>
                    <div className="border-edge flex items-center gap-2 border-t px-2 py-1">
                      <span className="text-subtle min-w-0 flex-1 text-[10px] leading-snug">{token ? t('mcp.snippetHasToken') : t('mcp.snippetNoToken')}</span>
                      <CopyButton text={snippet.text} label={t('mcp.copy')} />
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </Card>

        <Card
          title={t('mcp.hosts')}
          className="flex max-h-[28rem] min-h-64 flex-col @7xl:max-h-none @7xl:min-h-0 @7xl:flex-1"
          extra={<span className="text-subtle ml-auto text-xs">{t('mcp.hostsShared', { n: nodes.length, total: hosts.length })}</span>}
        >
          {/* Cột phải chỉ rộng 400px: lọc xuống hàng riêng, nhóm + giao thức gộp vào dòng phụ */}
          <div className="border-edge flex items-center gap-2 border-b px-3 py-1.5">
            <TextInput className="!min-w-0 !flex-1 !py-1 !text-xs" value={filter} placeholder={t('mcp.hostFilter')} onChange={(e) => setFilter(e.target.value)} />
            <label className="text-muted flex shrink-0 cursor-pointer items-center gap-1.5 text-xs">
              <input type="checkbox" checked={sharedOnly} onChange={(e) => setSharedOnly(e.target.checked)} />
              {t('mcp.sharedOnly')}
            </label>
          </div>
          {hosts.length === 0 ? (
            <div className="text-subtle px-3 py-3 text-xs">{t('mcp.noHosts')}</div>
          ) : shownHosts.length === 0 ? (
            <div className="text-subtle px-3 py-3 text-xs">{t('mcp.noMatch')}</div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {shownHosts.map((host) => {
                const access = accessOf(host.id)
                // Lệnh chỉ chạy qua SSH: host loại khác chỉ chia sẻ được dữ liệu
                const options: McpHostAccess[] = host.protocol === 'ssh' ? ['hidden', 'data', 'ask', 'auto'] : ['hidden', 'data']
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
                      onChange={(e) => setAccess(host.id, e.target.value as McpHostAccess)}
                    >
                      {options.map((option) => (
                        <option key={option} value={option}>
                          {t(ACCESS_LABEL[option])}
                        </option>
                      ))}
                    </Select>
                  </div>
                )
              })}
            </div>
          )}
          <p className="text-subtle border-edge border-t px-3 py-2 text-[11px] leading-relaxed">{t('mcp.hostsHint')}</p>
        </Card>
      </aside>

      {confirmToken && (
        <ConfirmModal
          title={t('mcp.tokenRegenerate')}
          message={t('mcp.tokenRegenerateConfirm')}
          confirmLabel={t('mcp.tokenRegenerate')}
          onCancel={() => setConfirmToken(false)}
          onConfirm={() => {
            setConfirmToken(false)
            void generate()
          }}
        />
      )}
    </div>
    </div>
  )
}
