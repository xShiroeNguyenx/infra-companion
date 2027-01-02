import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  mcpBulkAccess,
  mcpClientSnippets,
  mcpHostSpark,
  summarizeMcpActivity,
  hostTagsMatch,
  type McpActivityDto,
  type McpActivityOutcome,
  type McpHostAccess,
  type McpStateDto
} from '@infra/shared'
import { Button, ConfirmModal, Select, TextInput } from './ui'
import { McpTopology, type McpTopologyNode } from './McpTopology'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { useDataStore } from '../stores/data'
import { useTabsStore } from '../stores/tabs'
import { MCP_OUTCOME_LABEL, MCP_OUTCOME_STYLE, ipcErrorText, mcpClientName, mcpStatusView } from '../lib/mcpView'

/**
 * F50 — MCP server của app, mở dạng TAB: đầu trang là số liệu đếm từ nhật ký, cột chính có hai thẻ
 * (Tổng quan = sơ đồ "AI bên ngoài → máy này → host đang chia sẻ" + vài lời gọi mới nhất; Lời gọi
 * = cả nhật ký có lọc), cột phải là cổng, token, cấu hình client và danh bạ host.
 *
 * Chỉ hiện thứ app thật sự biết: cấu hình + trạng thái cổng (`McpStateDto`) và nhật ký lời gọi.
 * Không có độ trễ hay % uptime — main không đo, nên trang không vẽ chỗ cho chúng.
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

const MAX_ACTIVITY_SHOWN = 100
const RECENT_SHOWN = 5
/** Đường nối của host vừa được gọi sáng lên trong ngần này ms. */
const PULSE_MS = 2500
const MAX_CLIENTS_SHOWN = 3
const SPARK_WINDOW = 3600_000
const SPARK_BUCKETS = 12
const OUTCOMES: McpActivityOutcome[] = ['ok', 'pending', 'error', 'blocked', 'denied']

function CopyButton({ text, label, icon }: { text: string; label: string; icon?: boolean }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const onClick = (): void => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  if (icon) {
    return (
      <button
        type="button"
        title={copied ? t('mcp.copied') : label}
        aria-label={label}
        onClick={onClick}
        className="border-edge text-subtle hover:bg-hover hover:text-content grid size-8 shrink-0 place-items-center rounded-md border"
      >
        <MonGlyph id={copied ? 'check' : 'copy'} size={14} />
      </button>
    )
  }
  return (
    <Button type="button" className="shrink-0 px-2 py-1 text-xs" onClick={onClick}>
      <span className="inline-flex items-center gap-1.5">
        <MonGlyph id={copied ? 'check' : 'copy'} size={12} />
        {copied ? t('mcp.copied') : label}
      </span>
    </Button>
  )
}

function Card({ icon, title, extra, children, className = '' }: { icon: MonGlyphId; title: string; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`ui-card border-edge bg-elevated rounded-xl border ${className}`}>
      <div className="border-edge flex min-h-11 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <MonGlyph id={icon} size={16} className="text-accent" />
        <span className="text-content text-sm font-semibold">{title}</span>
        {extra}
      </div>
      {children}
    </section>
  )
}

function StatTile({ icon, tone, value, label, sub, title }: { icon: MonGlyphId; tone: string; value: ReactNode; label: string; sub?: ReactNode; title?: string }) {
  return (
    <div className="ui-card border-edge bg-elevated flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5" title={title}>
      <span className={`grid size-10 shrink-0 place-items-center rounded-lg border ${tone}`}>
        <MonGlyph id={icon} size={19} />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="text-content block truncate text-xl font-bold tabular-nums">{value}</span>
        <span className="text-muted block truncate text-[11px]">{label}</span>
        {sub && <span className="block truncate text-[10px]">{sub}</span>}
      </span>
    </div>
  )
}

/** Một dòng nhật ký: kết quả · tool @ host, lệnh, lý do, giờ + client. */
function ActivityRow({ entry }: { entry: McpActivityDto }) {
  const t = useT()
  return (
    <div className="border-edge/70 hover:bg-hover/50 border-b px-3 py-2 font-mono text-[11px] last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-2">
        <span className={`font-semibold ${MCP_OUTCOME_STYLE[entry.outcome]}`}>{t(MCP_OUTCOME_LABEL[entry.outcome])}</span>
        <span className="text-content">{entry.tool}</span>
        {entry.hostLabel && <span className="text-muted">@ {entry.hostLabel}</span>}
        <span className="text-subtle ml-auto font-sans text-[10px]">{new Date(entry.ts).toLocaleString()}</span>
      </div>
      {entry.command && <div className="text-content mt-0.5 break-all">$ {entry.command}</div>}
      {entry.detail && <div className="text-subtle break-all">{entry.detail}</div>}
      <div className="text-subtle mt-0.5 truncate font-sans text-[10px]">{mcpClientName(entry.client, t)}</div>
    </div>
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
  const [tab, setTab] = useState<'overview' | 'requests'>('overview')
  const [outcomeFilter, setOutcomeFilter] = useState<McpActivityOutcome | null>(null)
  const [query, setQuery] = useState('')
  /** Nhịp phút: đường nhỏ "1 giờ qua" và số 24 giờ trôi theo thời gian dù không có lời gọi mới. */
  const [now, setNow] = useState(() => Date.now())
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
      setNow(Date.now())
      if (entry.hostId) pulse(entry.hostId)
    })
    const tick = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      offState()
      offActivity()
      window.clearInterval(tick)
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
      setError(ipcErrorText(err))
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
  const summary = useMemo(() => summarizeMcpActivity(activity, now), [activity, now])
  const clients = summary.clients.slice(0, MAX_CLIENTS_SHOWN)

  const shownActivity = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return activity.filter(
      (entry) =>
        (!outcomeFilter || entry.outcome === outcomeFilter) &&
        (!needle || [entry.tool, entry.hostLabel ?? '', entry.command ?? '', entry.client, entry.detail ?? ''].join(' ').toLowerCase().includes(needle))
    )
  }, [activity, outcomeFilter, query])

  if (!state) {
    return <div className="text-muted p-4 text-sm">{error ?? '…'}</div>
  }

  const { settings, status } = state
  const running = settings.enabled && status.running
  const failed = settings.enabled && !status.running
  const accessOf = (hostId: string): McpHostAccess => settings.hosts[hostId] ?? 'hidden'
  const needle = filter.trim().toLowerCase()
  const shownHosts = sortedHosts.filter(
    (host) =>
      (!sharedOnly || accessOf(host.id) !== 'hidden') &&
      (!needle || host.label.toLowerCase().includes(needle) || (groupName.get(host.groupId ?? '') ?? '').toLowerCase().includes(needle) || hostTagsMatch(host, needle))
  )
  const nodes: McpTopologyNode[] = sortedHosts.flatMap((host) => {
    const access = accessOf(host.id)
    if (access === 'hidden') return []
    const group = groupName.get(host.groupId ?? '')
    return [
      {
        id: host.id,
        label: host.label,
        sub: [group, host.protocol.toUpperCase()].filter(Boolean).join(' · '),
        access,
        pulsing: pulsing.has(host.id),
        spark: mcpHostSpark(activity, host.id, now, SPARK_WINDOW, SPARK_BUCKETS)
      }
    ]
  })
  const snippets = mcpClientSnippets(settings.port, token)
  const snippet = snippets.find((item) => item.id === snippetId) ?? snippets[0]
  const portNumber = Number(portText)
  const portValid = Number.isInteger(portNumber) && portNumber >= 1024 && portNumber <= 65535

  const { text: statusText, className: statusClass } = mcpStatusView(state, t)
  const setAccess = (hostId: string, access: McpHostAccess): void => void run(() => window.infra.mcp.setHostAccess({ [hostId]: access }))
  const toggleServer = (): void => void run(() => window.infra.mcp.setEnabled(!settings.enabled))
  const blocked = summary.byOutcome.blocked + summary.byOutcome.denied

  // ─────────────── đầu trang ───────────────
  const header = (
    <div className="ui-card border-edge bg-elevated relative isolate flex items-center gap-4 overflow-hidden rounded-xl border px-4 py-3">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="layers" size={26} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('mcp.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs" title={t('mcp.desc')}>
          {t('mcp.subtitle')}
        </div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
      <span className={`hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium @3xl:inline-flex ${running ? 'border-success/60 text-success' : failed ? 'border-danger/60 text-danger' : 'border-edge-strong text-muted'}`}>
        <span className={`size-1.5 rounded-full bg-current ${running ? 'animate-pulse' : ''}`} />
        {running ? t('mcp.stateOn') : failed ? t('mcp.stateError') : t('mcp.statusOff')}
      </span>
      <Button type="button" variant={settings.enabled ? 'default' : 'primary'} className="shrink-0 !text-xs" disabled={busy} onClick={toggleServer}>
        <span className="inline-flex items-center gap-1.5">
          <MonGlyph id={settings.enabled ? 'x' : 'play'} size={12} />
          {settings.enabled ? t('mcp.turnOff') : t('mcp.turnOn')}
        </span>
      </Button>
    </div>
  )

  const stats = (
    <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-3 @6xl:grid-cols-6">
      <StatTile
        icon="pulse"
        tone={running ? 'border-success/40 bg-success/10 text-success' : failed ? 'border-danger/40 bg-danger/10 text-danger' : 'border-edge-strong text-muted'}
        value={<span className={statusClass}>{running ? t('mcp.stateOn') : failed ? t('mcp.stateError') : t('mcp.statusOff')}</span>}
        label={t('mcp.statStatus')}
        sub={<span className="text-subtle font-mono">127.0.0.1:{settings.port}</span>}
        title={statusText}
      />
      <StatTile
        icon="server"
        tone="border-accent/40 bg-accent-soft/40 text-accent"
        value={nodes.length}
        label={t('mcp.statShared')}
        sub={<span className="text-subtle">{t('mcp.statSharedSub', { total: hosts.length })}</span>}
      />
      <StatTile
        icon="users"
        tone="border-[var(--tone-violet)]/40 text-[var(--tone-violet)]"
        value={summary.clients.length}
        label={t('mcp.statClients')}
        sub={<span className="text-subtle">{summary.clients[0] ?? t('mcp.statNoClient')}</span>}
      />
      <StatTile
        icon="webhook"
        tone="border-[var(--tone-blue)]/40 text-[var(--tone-blue)]"
        value={summary.calls24h}
        label={t('mcp.statCalls')}
        sub={summary.lastTs ? <span className="text-subtle">{t('mcp.statLast', { time: new Date(summary.lastTs).toLocaleTimeString() })}</span> : undefined}
        title={t('mcp.statLogNote')}
      />
      <StatTile
        icon="clock"
        tone={summary.byOutcome.pending > 0 ? 'border-warning/40 bg-warning/10 text-warning' : 'border-edge-strong text-muted'}
        value={summary.byOutcome.pending}
        label={t('mcp.statPending')}
        title={t('mcp.statLogNote')}
      />
      <StatTile
        icon="shield"
        tone={blocked > 0 ? 'border-danger/40 bg-danger/10 text-danger' : 'border-edge-strong text-muted'}
        value={blocked}
        label={t('mcp.statBlocked')}
        sub={summary.byOutcome.error > 0 ? <span className="text-warning">{t('mcp.statErrorsSub', { n: summary.byOutcome.error })}</span> : undefined}
        title={t('mcp.statLogNote')}
      />
    </div>
  )

  // ─────────────── cột chính: hai thẻ ───────────────
  const tabButton = (id: 'overview' | 'requests', icon: MonGlyphId, label: string): ReactNode => (
    <button type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs">
      <MonGlyph id={icon} size={13} />
      {label}
    </button>
  )

  const clearButton = (
    <Button
      type="button"
      className="px-2 py-1 text-xs"
      disabled={activity.length === 0}
      onClick={() => void window.infra.mcp.clearActivity().then(() => setActivity([]))}
    >
      {t('mcp.activityClear')}
    </Button>
  )

  const overview = (
    <div className="flex flex-col gap-3 p-3">
      <McpTopology
        enabled={settings.enabled}
        running={running}
        busy={busy}
        port={settings.port}
        statusText={statusText}
        clients={clients}
        nodes={nodes}
        onToggle={toggleServer}
        onUnshare={(hostId) => setAccess(hostId, 'hidden')}
      />
      <div className="border-edge overflow-hidden rounded-lg border">
        <div className="border-edge bg-panel/60 flex items-center gap-2 border-b px-3 py-1.5">
          <MonGlyph id="list" size={14} className="text-accent" />
          <span className="text-content text-xs font-semibold">{t('mcp.activity')}</span>
          <div className="flex-1" />
          {activity.length > RECENT_SHOWN && (
            <button type="button" className="text-accent text-[11px] hover:underline" onClick={() => setTab('requests')}>
              {t('mcp.seeAll', { n: activity.length })}
            </button>
          )}
          {clearButton}
        </div>
        {activity.length === 0 ? (
          <div className="text-subtle px-3 py-3 text-xs">{t('mcp.activityEmpty')}</div>
        ) : (
          activity.slice(0, RECENT_SHOWN).map((entry, index) => <ActivityRow key={`${entry.ts}-${index}`} entry={entry} />)
        )}
      </div>
    </div>
  )

  const requests = (
    <div className="flex min-h-0 flex-col">
      <div className="border-edge flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <label className="ui-field border-edge bg-input focus-within:border-accent flex min-w-48 flex-1 items-center gap-2 rounded-md border px-2.5 py-1.5">
          <MonGlyph id="search" size={14} className="text-subtle" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('mcp.searchPh')}
            className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
        </label>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" aria-pressed={outcomeFilter === null} onClick={() => setOutcomeFilter(null)} className="ui-pill px-2.5 py-1 text-[11px]">
            {t('mcp.filterAll')} {activity.length}
          </button>
          {OUTCOMES.filter((o) => summary.byOutcome[o] > 0).map((o) => (
            <button key={o} type="button" aria-pressed={outcomeFilter === o} onClick={() => setOutcomeFilter(outcomeFilter === o ? null : o)} className="ui-pill px-2.5 py-1 text-[11px]">
              <span className={MCP_OUTCOME_STYLE[o]}>{t(MCP_OUTCOME_LABEL[o])}</span> {summary.byOutcome[o]}
            </button>
          ))}
        </div>
        {clearButton}
      </div>
      {activity.length === 0 ? (
        <div className="text-subtle px-3 py-6 text-center text-xs">{t('mcp.activityEmpty')}</div>
      ) : shownActivity.length === 0 ? (
        <div className="text-subtle px-3 py-6 text-center text-xs">{t('mcp.noRequestMatch')}</div>
      ) : (
        <div className="max-h-[40rem] min-h-0 overflow-y-auto">
          {shownActivity.slice(0, MAX_ACTIVITY_SHOWN).map((entry, index) => (
            <ActivityRow key={`${entry.ts}-${index}`} entry={entry} />
          ))}
        </div>
      )}
    </div>
  )

  const main = (
    <section className="ui-card border-edge bg-elevated min-w-0 overflow-hidden rounded-xl border @7xl:flex-1">
      <div className="border-edge flex flex-wrap items-center gap-2 border-b px-3 py-2">
        {tabButton('overview', 'grid', t('mcp.tabOverview'))}
        {tabButton('requests', 'list', `${t('mcp.tabRequests')} (${activity.length})`)}
        <div className="flex-1" />
        <span className={`truncate text-[11px] ${statusClass}`} title={statusText}>
          {statusText}
        </span>
      </div>
      {tab === 'overview' ? overview : requests}
    </section>
  )

  // ─────────────── cột phải ───────────────
  const bulkOptions: Exclude<McpHostAccess, 'auto'>[] = ['hidden', 'data', 'ask']
  const aside = (
    <aside className="flex min-w-0 flex-col gap-4 @7xl:w-[400px] @7xl:shrink-0">
      <Card icon="link" title={t('mcp.sectionConnect')}>
        <div className="flex flex-col gap-3 p-3">
          {/* Cổng */}
          <div>
            <div className="flex items-center gap-2">
              <span className="text-muted w-16 shrink-0 text-xs">{t('mcp.port')}</span>
              <TextInput className="!w-24 !py-1 font-mono" value={portText} inputMode="numeric" onChange={(e) => setPortText(e.target.value)} />
              <Button
                type="button"
                className="px-2 py-1 text-xs"
                disabled={busy || !portValid || portNumber === settings.port}
                onClick={() => void run(() => window.infra.mcp.setPort(portNumber))}
              >
                {t('mcp.applyPort')}
              </Button>
            </div>
            <p className="text-subtle mt-1 pl-[72px] text-[11px] leading-relaxed">{t('mcp.portHint')}</p>
          </div>

          {/* Endpoint */}
          <div className="flex items-center gap-2">
            <span className="text-muted w-16 shrink-0 text-xs">{t('mcp.endpoint')}</span>
            <code className="ui-well border-edge bg-input text-content min-w-0 flex-1 truncate rounded-md border px-2 py-1.5 font-mono text-[11px]" title={status.url}>
              {status.url}
            </code>
            <CopyButton text={status.url} label={t('mcp.copy')} icon />
          </div>

          {/* Token */}
          <div className="border-edge border-t pt-3">
            <div className="flex items-center gap-2">
              <span className="text-muted w-16 shrink-0 text-xs">{t('mcp.token')}</span>
              <span className={`min-w-0 flex-1 text-[11px] leading-snug ${settings.hasToken ? 'text-subtle' : 'text-warning'}`}>
                {settings.hasToken ? t('mcp.tokenSet') : t('mcp.tokenNone')}
              </span>
            </div>
            {token && (
              <div className="mt-2">
                <div className="border-warning bg-input flex items-center gap-2 rounded-md border px-2 py-1.5">
                  <code className="text-content min-w-0 flex-1 font-mono text-[11px] break-all">{token}</code>
                  <CopyButton text={token} label={t('mcp.copy')} icon />
                </div>
                <div className="mt-1 flex items-start gap-2">
                  <p className="text-warning min-w-0 flex-1 text-[11px] leading-relaxed">{t('mcp.tokenOnce')}</p>
                  <button type="button" className="text-muted hover:text-content shrink-0 cursor-pointer text-[11px] underline" onClick={() => setToken('')}>
                    {t('mcp.tokenHide')}
                  </button>
                </div>
              </div>
            )}
            <Button
              type="button"
              variant={settings.hasToken ? 'default' : 'primary'}
              className="mt-2 w-full !text-xs"
              disabled={busy}
              onClick={() => (settings.hasToken ? setConfirmToken(true) : void generate())}
            >
              {settings.hasToken ? t('mcp.tokenRegenerate') : t('mcp.tokenGenerate')}
            </Button>
          </div>
        </div>
      </Card>

      <Card icon="term" title={t('mcp.configTitle')}>
        <div className="p-3">
          <div className="flex flex-wrap gap-1">
            {snippets.map((item) => (
              <button
                key={item.id}
                type="button"
                title={item.title}
                aria-pressed={item.id === snippet?.id}
                onClick={() => setSnippetId(item.id)}
                className="ui-pill max-w-full truncate px-2.5 py-1 text-[11px]"
              >
                {item.title.replace(/\s*\(.*\)$/, '')}
              </button>
            ))}
          </div>
          {snippet && (
            <>
              {snippet.title.includes('(') && <div className="text-subtle mt-2 font-mono text-[10px]">{snippet.title.replace(/^.*\((.*)\)$/, '$1')}</div>}
              <div className="ui-well border-edge-strong bg-input mt-2 rounded-md border">
                <pre className="text-content max-h-56 overflow-y-auto px-2.5 py-2 font-mono text-[11px] break-all whitespace-pre-wrap">{snippet.text}</pre>
                <div className="border-edge flex items-center gap-2 border-t px-2 py-1.5">
                  <span className="text-subtle min-w-0 flex-1 text-[10px] leading-snug">{token ? t('mcp.snippetHasToken') : t('mcp.snippetNoToken')}</span>
                  <CopyButton text={snippet.text} label={t('mcp.copy')} />
                </div>
              </div>
            </>
          )}
        </div>
      </Card>

      <Card icon="spark" title={t('mcp.skillsTitle')}>
        <div className="flex flex-col gap-2 p-3">
          <label className="text-content flex cursor-pointer items-start gap-2 text-xs leading-relaxed">
            <input
              type="checkbox"
              className="accent-accent mt-0.5"
              checked={settings.skills}
              disabled={busy}
              onChange={(e) => void run(() => window.infra.mcp.setSkills(e.target.checked))}
            />
            {t('mcp.skillsAllow')}
          </label>
          <p className="text-subtle text-[11px] leading-relaxed">{t('mcp.skillsHint')}</p>
          <button type="button" className="text-accent self-start text-[11px] hover:underline" onClick={() => useTabsStore.getState().openToolTab('skills')}>
            {t('mcp.skillsOpen')}
          </button>
        </div>
      </Card>

      <Card
        icon="server"
        title={t('mcp.hosts')}
        className="flex max-h-[34rem] min-h-64 flex-col"
        extra={<span className="text-subtle ml-auto text-xs">{t('mcp.hostsShared', { n: nodes.length, total: hosts.length })}</span>}
      >
        <div className="border-edge flex flex-col gap-2 border-b px-3 py-2">
          <div className="flex items-center gap-2">
            <TextInput className="!min-w-0 !flex-1 !py-1 !text-xs" value={filter} placeholder={t('mcp.hostFilter')} onChange={(e) => setFilter(e.target.value)} />
            <label className="text-muted flex shrink-0 cursor-pointer items-center gap-1.5 text-xs">
              <input type="checkbox" className="accent-accent" checked={sharedOnly} onChange={(e) => setSharedOnly(e.target.checked)} />
              {t('mcp.sharedOnly')}
            </label>
          </div>
          {/* Đặt hàng loạt cho đúng những host đang hiện — không có "Tự chạy" (xem mcpBulkAccess) */}
          {shownHosts.length > 1 && (
            <div className="flex items-center gap-2" title={t('mcp.bulkNoAuto')}>
              <span className="text-subtle min-w-0 flex-1 truncate text-[11px]">{t('mcp.bulkLabel', { n: shownHosts.length })}</span>
              <Select
                className="!w-40 shrink-0 !py-0.5 !text-xs"
                value=""
                disabled={busy}
                onChange={(e) => {
                  const level = e.target.value as Exclude<McpHostAccess, 'auto'>
                  if (!level) return
                  const changes = mcpBulkAccess(shownHosts, settings.hosts, level)
                  if (Object.keys(changes).length > 0) void run(() => window.infra.mcp.setHostAccess(changes))
                }}
              >
                <option value="">{t('mcp.bulkPick')}</option>
                {bulkOptions.map((option) => (
                  <option key={option} value={option}>
                    {t(ACCESS_LABEL[option])}
                  </option>
                ))}
              </Select>
            </div>
          )}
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
                <div key={host.id} className="border-edge/70 hover:bg-hover flex items-center gap-2 border-b px-3 py-1.5 last:border-b-0">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${access === 'hidden' ? 'bg-edge-strong' : access === 'auto' ? 'bg-warning' : access === 'ask' ? 'bg-accent' : 'bg-muted'}`} />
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
  )

  return (
    // Xếp hai cột theo bề rộng của CHÍNH tab (container query), không theo cửa sổ: sidebar và cột
    // dock AI ăn bớt chỗ nên breakpoint theo viewport sẽ chia cột khi sơ đồ chưa đủ chỗ.
    <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex flex-col gap-4 p-4">
        {header}
        {error && <div className="border-danger text-danger rounded-md border px-3 py-2 text-xs">{error}</div>}
        {stats}
        <div className="flex flex-col gap-4 @7xl:flex-row @7xl:items-start">
          {main}
          {aside}
        </div>
      </div>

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
  )
}
