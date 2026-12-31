import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  EVENT_SOURCES,
  EVENT_TONES,
  dailyToneCounts,
  dayKey,
  eventDisplayTitle,
  eventTone,
  filterEvents,
  groupEventsByDay,
  groupSimilarEvents,
  lossOutcomes,
  niceAxis,
  summarizeLoss,
  tally,
  type AppEventDto,
  type AppEventSource,
  type EventGroup,
  type EventTone,
  type GroupDto,
  type HostDto,
  type LossOutcome
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { MAX_EVENTS, useEventsStore } from '../stores/events'
import { useSettingsStore } from '../stores/settings'
import { Button, ModalOrPanel, Select, TextInput } from './ui'
import { Switch } from './SettingsParts'
import { OpenInTabButton } from './OpenInTabButton'
import { useT, type I18nKey } from '../i18n'
import { INFRA_MAP_VISIBLE } from '../lib/features'

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const
const DAY_MS = 86_400_000

/** Khoảng thời gian chọn được. Biểu đồ vẽ đúng ngần ấy cột ngày. */
const RANGES = [7, 14, 30] as const
type RangeDays = (typeof RANGES)[number]
const TOP_HOSTS = 6
/** Số lần ghi nhận hiện trong một nhóm đang mở; cũ hơn thì gộp thành một dòng "+N". */
const MAX_OCCURRENCES = 20
const HOUR_MARKS = [0, 6, 12, 18, 24]

/** Tab nguồn hiện thẳng trên thanh; các nguồn còn lại nằm trong menu "Khác". */
const MAIN_SOURCES: readonly AppEventSource[] = ['monitor', 'replication', 'watcher', 'tunnel', 'http', 'map', 'check', 'terminal']
const MORE_SOURCES: readonly AppEventSource[] = EVENT_SOURCES.filter((s) => !MAIN_SOURCES.includes(s))

const SOURCE_KEY: Record<AppEventSource, I18nKey> = {
  monitor: 'events.src.monitor',
  replication: 'events.src.replication',
  watcher: 'events.src.watcher',
  tunnel: 'events.src.tunnel',
  http: 'events.src.http',
  map: 'events.src.map',
  check: 'events.src.check',
  terminal: 'events.src.terminal',
  user: 'events.src.user',
  app: 'events.src.app',
  remote: 'events.src.remote'
}

const LOSS_TEXT: Record<LossOutcome['state'], string> = { open: 'text-warning font-medium', recovered: 'text-success', unknown: 'text-subtle' }

const TONE_BAR: Record<EventTone, string> = {
  critical: 'bg-danger',
  warning: 'bg-warning',
  recover: 'bg-success',
  marker: 'bg-accent',
  info: 'bg-edge-strong'
}
const TONE_PILL: Record<EventTone, string> = {
  critical: 'border-danger/50 bg-danger/15 text-danger',
  warning: 'border-warning/50 bg-warning/15 text-warning',
  recover: 'border-success/50 bg-success/15 text-success',
  marker: 'border-accent/50 bg-accent/15 text-accent-fg',
  info: 'border-edge-strong bg-hover text-muted'
}
const TONE_EDGE: Record<EventTone, string> = {
  critical: 'border-l-danger',
  warning: 'border-l-warning',
  recover: 'border-l-success',
  marker: 'border-l-accent',
  info: 'border-l-edge-strong'
}
/** Thứ tự xếp chồng trong cột: nặng nhất nằm dưới cùng, sát trục. */
const STACK: readonly EventTone[] = ['critical', 'warning', 'info', 'recover', 'marker']
const LEGEND: readonly EventTone[] = ['critical', 'warning', 'recover', 'marker']

/** Cột của bảng sự kiện: mở rộng · mức độ · sự kiện · host · lần cuối · thao tác. Header và mọi dòng dùng chung. */
const ROW_GRID = 'grid grid-cols-[20px_124px_minmax(0,1fr)_112px_44px_52px] items-center gap-x-3'

/** Phạm vi: cả fleet, một nhóm (gồm nhóm con) hoặc một host. */
type Scope = 'all' | `g:${string}` | `h:${string}`

function scopeHostIds(scope: Scope, hosts: readonly HostDto[], groups: readonly GroupDto[]): Set<string> | null {
  if (scope === 'all') return null
  if (scope.startsWith('h:')) return new Set([scope.slice(2)])
  const root = scope.slice(2)
  const children = new Map<string, string[]>()
  for (const g of groups) {
    if (!g.parentId) continue
    const list = children.get(g.parentId) ?? []
    list.push(g.id)
    children.set(g.parentId, list)
  }
  const inScope = new Set<string>()
  const stack = [root]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (inScope.has(id)) continue
    inScope.add(id)
    stack.push(...(children.get(id) ?? []))
  }
  return new Set(hosts.filter((h) => h.groupId && inScope.has(h.groupId)).map((h) => h.id))
}

/** Vị trí trong ngày (0…1) theo giờ máy đang chạy app. */
function dayFraction(ts: number): number {
  const d = new Date(ts)
  return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86_400
}

// ── icon nhỏ, vẽ theo currentColor ──────────────────────────────────────────

function Icon({ d, size = 14, className = '' }: { d: ReactNode; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden>
      {d}
    </svg>
  )
}
const ICONS = {
  pulse: <path d="M1.5 8h3l2-4.5 3 9 2-4.5h3" />,
  pin: <path d="M6 1.8h4l-.6 4 2.6 2.4H4l2.6-2.4zM8 8.2v6" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3.5 3.5" />
    </>
  ),
  sliders: <path d="M2 5h7M12 5h2M2 11h2M7 11h7M10.5 3.5v3M5.5 9.5v3" />,
  checks: <path d="m1.5 8.5 3 3 5-6M8.5 11.5l.5.5 5-6" />,
  check: <path d="m3 8.5 3 3 7-7" />,
  dots: (
    <>
      <circle cx="3.5" cy="8" r=".6" fill="currentColor" />
      <circle cx="8" cy="8" r=".6" fill="currentColor" />
      <circle cx="12.5" cy="8" r=".6" fill="currentColor" />
    </>
  ),
  chevronDown: <path d="m4 6 4 4 4-4" />,
  chevronRight: <path d="m6 4 4 4-4 4" />,
  arrowDown: <path d="M8 3v10M4 9l4 4 4-4" />,
  triangle: <path d="M8 2 14.5 13.5h-13zM8 6.5v3M8 11.6v.1" />,
  okCircle: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="m5.5 8.2 1.8 1.8 3.4-3.6" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7.2v3.6M8 5v.1" />
    </>
  ),
  corner: <path d="M4 3v5.5h8M10 6.5l2 2-2 2" />
}
const TONE_ICON: Record<EventTone, ReactNode> = {
  critical: ICONS.triangle,
  warning: ICONS.triangle,
  recover: ICONS.okCircle,
  marker: ICONS.pin,
  info: ICONS.info
}

// ── popover tự đóng khi bấm ra ngoài / Esc ──────────────────────────────────

function Popover({
  align = 'left',
  trigger,
  children
}: {
  align?: 'left' | 'right'
  trigger: (state: { open: boolean; toggle: () => void }) => ReactNode
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    // Pha capture + chặn lan: Esc chỉ đóng popover, không đóng luôn hộp thoại đang chứa nó
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen((v) => !v) })}
      {open && (
        <div className={`ui-dialog bg-elevated border-edge-strong absolute top-full z-30 mt-1 min-w-48 rounded-md border p-1 shadow-xl ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

function MenuItem({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`hover:bg-hover flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left text-xs ${danger ? 'text-danger' : 'text-content'}`}
    >
      {children}
    </button>
  )
}

/**
 * Trung tâm thông báo — lịch sử cảnh báo của MỌI hệ theo dõi (monitoring, replication, kiểm tra
 * kết nối server, tunnel, theo dõi URL, sơ đồ hạ tầng) ở một chỗ, có xác nhận từng cái / đọc hết,
 * cộng thêm **đánh dấu sự kiện** (deploy, restart…) do user tự ghi để đối chiếu trên biểu đồ metrics.
 *
 * Bố cục dạng trang: biểu đồ theo ngày + host báo nhiều nhất ở trên, bảng sự kiện theo ngày ở dưới.
 * Bảng mặc định GOM NHÓM những cảnh báo giống nhau (cùng câu, khác host hoặc khác số đếm): một sự cố
 * kéo cả cụm máy báo cùng một câu thì hiện một dòng "3 host", không phải ba dòng giống hệt.
 * Mở dạng popup hoặc `embedded` trong tab (ToolTabView) như các công cụ khác.
 */
export function NotificationsModal({ onClose, embedded }: { onClose?: () => void; embedded?: boolean }) {
  const t = useT()
  return (
    <ModalOrPanel
      embedded={embedded}
      title={`🔔 ${t('events.centerTitle')}`}
      onClose={onClose}
      width="w-[min(1180px,92vw)]"
      headerExtra={embedded ? undefined : <OpenInTabButton kind="notifications" onDone={onClose} />}
    >
      <NotificationCenter embedded={!!embedded} />
    </ModalOrPanel>
  )
}

function NotificationCenter({ embedded }: { embedded: boolean }) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const events = useEventsStore((s) => s.events)
  const unread = useEventsStore((s) => s.unread)
  const load = useEventsStore((s) => s.load)
  const ack = useEventsStore((s) => s.ack)
  const ackAll = useEventsStore((s) => s.ackAll)
  const remove = useEventsStore((s) => s.remove)
  const addMarker = useEventsStore((s) => s.addMarker)

  const [range, setRange] = useState<RangeDays>(14)
  const [since, setSince] = useState(() => Date.now() - 14 * DAY_MS)
  const [scope, setScope] = useState<Scope>('all')
  const [source, setSource] = useState<AppEventSource | 'all'>('all')
  const [tones, setTones] = useState<ReadonlySet<EventTone> | null>(null)
  const [text, setText] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [openOnly, setOpenOnly] = useState(false)
  const [grouped, setGrouped] = useState(true)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [markerOpen, setMarkerOpen] = useState(false)
  const [markerTitle, setMarkerTitle] = useState('')
  const [markerHost, setMarkerHost] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const dayRefs = useRef(new Map<string, HTMLDivElement>())

  // Tải cả khoảng thời gian một lần (mọi nguồn, cả đã đọc), lọc ở renderer: đổi tab / mức độ / ô tìm
  // là tức thì, và biểu đồ + host báo nhiều nhất không bị bộ lọc của bảng làm sai lệch
  useEffect(() => {
    const from = Date.now() - range * DAY_MS
    setSince(from)
    void load({ since: from, limit: MAX_EVENTS })
  }, [load, range])

  // Phím "/" nhảy vào ô tìm — chỉ khi trang này đang hiện và người dùng không gõ ở chỗ khác
  // (terminal giữ focus trong textarea của xterm nên không bao giờ bị cướp phím)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      const root = rootRef.current
      if (!root || root.offsetParent === null) return
      const active = document.activeElement
      const typing =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      if (typing) return
      if (active && active !== document.body && !root.contains(active)) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const hostLabel = useMemo(() => new Map(hosts.map((h) => [h.id, h.label])), [hosts])
  const labelOf = (id: string): string => hostLabel.get(id) ?? t('events.hostGone')
  const scopeIds = useMemo(() => scopeHostIds(scope, hosts, groups), [scope, hosts, groups])

  /** Sự kiện trong khoảng thời gian + phạm vi host: nền của biểu đồ và bảng xếp hạng host. */
  const scoped = useMemo(() => filterEvents(events.filter((ev) => ev.ts >= since), { hostIds: scopeIds }), [events, since, scopeIds])
  /** Tính trên MỌI sự kiện đã tải, trước khi lọc: bộ lọc bỏ mất lần nối lại thì cảnh báo nào cũng thành chưa khôi phục. */
  const outcomes = useMemo(() => lossOutcomes(events, Date.now()), [events])
  const listed = useMemo(
    () =>
      filterEvents(
        openOnly ? scoped.filter((ev) => outcomes.get(ev.id)?.state === 'open') : scoped,
        { sources: source === 'all' ? null : new Set([source]), tones, text, unreadOnly },
        (id) => hostLabel.get(id)
      ),
    [scoped, outcomes, openOnly, source, tones, text, unreadOnly, hostLabel]
  )
  const days = useMemo(() => groupEventsByDay(listed), [listed])
  const chart = useMemo(() => {
    const rows = dailyToneCounts(scoped, range, Date.now())
    const axis = niceAxis(Math.max(0, ...rows.map((r) => r.total)), 4, 4)
    return { rows, axis }
  }, [scoped, range])
  const topHosts = useMemo(() => tally(scoped, (ev) => (ev.kind === 'alert' ? ev.hostId : null)).slice(0, TOP_HOSTS), [scoped])
  const filtersActive = source !== 'all' || tones !== null || text.trim() !== '' || unreadOnly || openOnly

  const todayKey = dayKey(Date.now())
  const yesterdayKey = dayKey(Date.now() - DAY_MS)
  const fmtTime = (ts: number): string => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const fmtDate = (ts: number): string => new Date(ts).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })
  /** Ghi kèm ngày khi khôi phục khác ngày với cảnh báo. */
  const lossText = (outcome: LossOutcome, alertTs: number): string =>
    outcome.state === 'recovered'
      ? t('events.loss.recovered', { time: dayKey(outcome.at) === dayKey(alertTs) ? fmtTime(outcome.at) : `${fmtTime(outcome.at)} · ${fmtDate(outcome.at)}` })
      : t(`events.loss.${outcome.state}`)
  const dayTitle = (day: string, sample: number): string => {
    const name =
      day === todayKey
        ? t('events.today')
        : day === yesterdayKey
          ? t('events.yesterday')
          : new Date(sample).toLocaleDateString(locale, { weekday: 'long' })
    return `${name} · ${fmtDate(sample)}`
  }

  const toggleExpanded = (key: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const ackMany = async (items: readonly AppEventDto[]): Promise<void> => {
    for (const ev of items) if (ev.kind !== 'marker' && ev.ackedAt === null) await ack(ev.id)
  }
  const clearFilters = (): void => {
    setSource('all')
    setTones(null)
    setText('')
    setUnreadOnly(false)
    setOpenOnly(false)
  }
  const submitMarker = async (): Promise<void> => {
    const title = markerTitle.trim()
    if (!title) return
    await addMarker({ hostId: markerHost || null, title })
    setMarkerTitle('')
    setMarkerOpen(false)
  }

  const sortedGroups = useMemo(() => [...groups].sort((a, b) => a.name.localeCompare(b.name)), [groups])
  const sortedHosts = useMemo(() => [...hosts].sort((a, b) => a.label.localeCompare(b.label)), [hosts])
  const moreActive = source !== 'all' && MORE_SOURCES.includes(source)
  const visibleMain = MAIN_SOURCES.filter((s) => s !== 'map' || INFRA_MAP_VISIBLE)

  return (
    <div ref={rootRef} className={`w-full ${embedded ? 'px-2 py-1' : ''}`}>
      {/* ── tiêu đề + phạm vi + khoảng thời gian + đánh dấu sự kiện ── */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {embedded && <h1 className="text-content text-2xl font-bold tracking-tight">{t('events.centerTitle')}</h1>}
        {unread > 0 && (
          <span className="border-accent/40 bg-accent/15 text-accent-fg rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums">
            {t('events.unreadBadge', { n: unread })}
          </span>
        )}
        <span className="flex-1" />
        <Select value={scope} onChange={(e) => setScope(e.target.value as Scope)} className="!w-auto max-w-56" aria-label={t('events.colHost')}>
          <option value="all">{t('events.markerFleet')}</option>
          {sortedGroups.length > 0 && (
            <optgroup label={t('events.scopeGroups')}>
              {sortedGroups.map((g) => (
                <option key={g.id} value={`g:${g.id}`}>
                  {g.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={t('events.scopeHosts')}>
            {sortedHosts.map((h) => (
              <option key={h.id} value={`h:${h.id}`}>
                {h.label}
              </option>
            ))}
          </optgroup>
        </Select>
        <Select value={range} onChange={(e) => setRange(Number(e.target.value) as RangeDays)} className="!w-auto">
          {RANGES.map((n) => (
            <option key={n} value={n}>
              {t('events.rangeDays', { n })}
            </option>
          ))}
        </Select>
        <Button variant="primary" onClick={() => setMarkerOpen((v) => !v)} aria-expanded={markerOpen} className="inline-flex items-center gap-1.5">
          <Icon d={ICONS.pin} />
          {t('events.markEvent')}
        </Button>
      </div>

      {markerOpen && (
        <form
          className="ui-card mb-4 flex flex-wrap items-center gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submitMarker()
          }}
        >
          <TextInput autoFocus value={markerTitle} onChange={(e) => setMarkerTitle(e.target.value)} placeholder={t('events.markerPh')} className="min-w-48 flex-1" />
          <Select value={markerHost} onChange={(e) => setMarkerHost(e.target.value)} className="!w-auto max-w-56">
            <option value="">{t('events.markerFleet')}</option>
            {sortedHosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.label}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="primary" disabled={!markerTitle.trim()}>
            {t('events.addMarker')}
          </Button>
          <Button type="button" onClick={() => setMarkerOpen(false)}>
            {t('common.cancel')}
          </Button>
          <p className="text-subtle w-full text-[11px] leading-relaxed">{t('events.markerHint')}</p>
        </form>
      )}

      {/* ── biểu đồ theo ngày + host báo nhiều nhất ── */}
      <div className="mb-4 grid gap-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(260px,340px)]">
        <section className="ui-card min-w-0 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 className="text-content inline-flex items-center gap-2 text-sm font-semibold">
              <Icon d={ICONS.pulse} size={16} className="text-accent-fg" />
              {t('events.activity')}
            </h2>
            <span className="flex-1" />
            {LEGEND.map((tone) => (
              <span key={tone} className="text-muted inline-flex items-center gap-1.5 text-[11px]">
                <span className={`inline-block size-2 rounded-sm ${TONE_BAR[tone]}`} />
                {t(`events.pill.${tone}`)}
              </span>
            ))}
          </div>
          <ActivityChart
            rows={chart.rows}
            top={chart.axis.top}
            ticks={chart.axis.ticks}
            todayKey={todayKey}
            labelOf={(noon) => fmtDate(noon)}
            titleOf={(noon, n) => t('events.chartDay', { day: new Date(noon).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' }), n })}
            onPick={(key) => dayRefs.current.get(key)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />
        </section>

        <section className="ui-card min-w-0 p-4">
          <h2 className="text-content mb-1 text-sm font-semibold">{t('events.topHostsTitle')}</h2>
          <p className="text-subtle mb-3 text-[11px]">{t('events.topHostsHint')}</p>
          {topHosts.length === 0 ? (
            <p className="text-subtle py-4 text-center text-xs">{t('events.topHostsEmpty')}</p>
          ) : (
            <ul className="space-y-1">
              {topHosts.map((row) => {
                const on = scope === `h:${row.key}`
                const peak = topHosts[0]!.count
                return (
                  <li key={row.key}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => setScope(on ? 'all' : `h:${row.key}`)}
                      className={`grid w-full cursor-pointer grid-cols-[minmax(0,96px)_minmax(0,1fr)_32px] items-center gap-3 rounded px-1.5 py-1 text-left ${on ? 'bg-accent/15' : 'hover:bg-hover'}`}
                    >
                      <span className={`truncate font-mono text-xs ${on ? 'text-content' : 'text-muted'}`}>{labelOf(row.key)}</span>
                      <span className="bg-input block h-2 overflow-hidden rounded-full">
                        <span className="bg-accent block h-full rounded-full" style={{ width: `${Math.max(4, (row.count / peak) * 100)}%` }} />
                      </span>
                      <span className="text-content text-right text-xs tabular-nums">{row.count}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      {/* ── tab nguồn + đánh dấu đã đọc ── */}
      <div className="border-edge mb-3 flex flex-wrap items-end gap-x-1 border-b">
        {(['all', ...visibleMain] as const).map((s) => (
          <SourceTab key={s} active={source === s} onClick={() => setSource(s)}>
            {s === 'all' ? t('events.filterAll') : t(SOURCE_KEY[s])}
          </SourceTab>
        ))}
        <Popover
          trigger={({ toggle }) => (
            <SourceTab active={moreActive} onClick={toggle}>
              <span className="inline-flex items-center gap-1">
                {moreActive ? t(SOURCE_KEY[source as AppEventSource]) : t('events.moreSources')}
                <Icon d={ICONS.chevronDown} size={12} />
              </span>
            </SourceTab>
          )}
        >
          {(close) =>
            MORE_SOURCES.map((s) => (
              <MenuItem
                key={s}
                onClick={() => {
                  setSource(s)
                  close()
                }}
              >
                <span className="w-3">{source === s && <Icon d={ICONS.check} size={12} />}</span>
                {t(SOURCE_KEY[s])}
              </MenuItem>
            ))
          }
        </Popover>
        <span className="flex-1" />
        <button
          type="button"
          disabled={unread === 0}
          onClick={() => void ackAll()}
          className="text-accent-fg hover:text-content mb-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-xs font-medium disabled:cursor-default disabled:opacity-40"
        >
          <Icon d={ICONS.checks} />
          {t('events.markAllRead')}
          {unread > 0 && <span className="tabular-nums">({unread})</span>}
        </button>
      </div>

      {/* ── tìm + mức độ + chỉ chưa đọc + gom nhóm ── */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="ui-field border-edge-strong bg-input focus-within:border-accent flex min-w-56 flex-1 items-center gap-2 rounded border px-2.5 py-1.5 @3xl:max-w-md">
          <Icon d={ICONS.search} className="text-subtle" />
          <input
            ref={searchRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && text) {
                e.stopPropagation()
                setText('')
              }
            }}
            placeholder={t('events.searchPh')}
            className="text-content placeholder-subtle min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
          <kbd className="border-edge-strong text-subtle rounded border px-1.5 font-mono text-[10px]" title={t('events.searchKey')}>
            /
          </kbd>
        </label>
        <Popover
          trigger={({ toggle, open }) => (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              className={`ui-field bg-input hover:bg-hover inline-flex cursor-pointer items-center gap-2 rounded border px-2.5 py-1.5 text-sm ${tones ? 'border-accent text-content' : 'border-edge-strong text-muted'}`}
            >
              <Icon d={ICONS.sliders} />
              {t('events.severity')}
              {tones && <span className="bg-accent rounded-full px-1.5 text-[10px] text-white tabular-nums">{tones.size}</span>}
              <Icon d={ICONS.chevronDown} size={12} />
            </button>
          )}
        >
          {() => (
            <>
              <MenuItem onClick={() => setTones(null)}>
                <span className="w-3">{tones === null && <Icon d={ICONS.check} size={12} />}</span>
                {t('events.severityAll')}
              </MenuItem>
              <div className="border-edge my-1 border-t" />
              {EVENT_TONES.map((tone) => {
                const on = tones?.has(tone) ?? false
                return (
                  <MenuItem
                    key={tone}
                    onClick={() => {
                      const next = new Set(tones ?? [])
                      if (on) next.delete(tone)
                      else next.add(tone)
                      setTones(next.size === 0 || next.size === EVENT_TONES.length ? null : next)
                    }}
                  >
                    <span className="w-3">{on && <Icon d={ICONS.check} size={12} />}</span>
                    <span className={`inline-block size-2 rounded-sm ${TONE_BAR[tone]}`} />
                    {t(`events.pill.${tone}`)}
                  </MenuItem>
                )
              })}
            </>
          )}
        </Popover>
        <span className="flex-1" />
        <label className="text-content inline-flex items-center gap-2 text-sm">
          {t('events.unreadOnly')}
          <Switch checked={unreadOnly} onChange={setUnreadOnly} label={t('events.unreadOnly')} />
        </label>
        {INFRA_MAP_VISIBLE && (
          <label className="text-content inline-flex items-center gap-2 text-sm" title={t('events.openOnlyHint')}>
            {t('events.loss.open')}
            <Switch checked={openOnly} onChange={setOpenOnly} label={t('events.loss.open')} />
          </label>
        )}
        <span className="bg-edge h-5 w-px" />
        <label className="text-content inline-flex items-center gap-2 text-sm" title={t('events.groupSimilarHint')}>
          {t('events.groupSimilar')}
          <Switch checked={grouped} onChange={setGrouped} label={t('events.groupSimilar')} />
        </label>
      </div>

      {events.length >= MAX_EVENTS && <p className="text-warning mb-3 text-[11px]">{t('events.capped', { n: MAX_EVENTS })}</p>}

      {/* ── bảng sự kiện theo ngày ── */}
      {scoped.length === 0 ? (
        <p className="text-subtle py-12 text-center text-xs leading-relaxed">{t('events.empty')}</p>
      ) : days.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-subtle mb-2 text-xs">{t('events.noMatch')}</p>
          {filtersActive && (
            <button type="button" className="text-accent-fg hover:text-content cursor-pointer text-xs underline" onClick={clearFilters}>
              {t('events.clearFilters')}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {days.map((day) => {
            const rows: Array<EventGroup<AppEventDto>> = grouped
              ? groupSimilarEvents(day.items)
              : day.items.map((ev) => ({ key: `e:${ev.id}`, latest: ev, items: [ev], hostIds: ev.hostId ? [ev.hostId] : [], unread: ev.kind !== 'marker' && ev.ackedAt === null ? 1 : 0 }))
            return (
              <div
                key={day.day}
                ref={(node) => {
                  if (node) dayRefs.current.set(day.day, node)
                  else dayRefs.current.delete(day.day)
                }}
                className="scroll-mt-2"
              >
                <div className="mb-2 flex items-center gap-6">
                  <span className="text-content w-40 shrink-0 text-sm font-semibold">{dayTitle(day.day, day.items[0]!.ts)}</span>
                  <DayTimeline items={day.items} fmtTime={fmtTime} />
                </div>
                <div className="ui-panel border-edge bg-panel overflow-hidden rounded-md border">
                  <div className={`${ROW_GRID} border-edge text-subtle border-b px-3 py-2 text-[11px] font-medium`}>
                    <span />
                    <span>{t('events.colSeverity')}</span>
                    <span>{t('events.colEvent')}</span>
                    <span>{t('events.colHost')}</span>
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      {t('events.colLast')}
                      <Icon d={ICONS.arrowDown} size={11} />
                    </span>
                    <span className="sr-only">{t('events.actions')}</span>
                  </div>
                  <div className="divide-edge/70 divide-y">
                    {rows.map((group) => {
                      const key = `${day.day}|${group.key}`
                      return (
                        <GroupRow
                          key={key}
                          group={group}
                          outcomes={outcomes}
                          lossText={lossText}
                          open={expanded.has(key)}
                          onToggle={() => toggleExpanded(key)}
                          labelOf={labelOf}
                          fmtTime={fmtTime}
                          onAck={(items) => void ackMany(items)}
                          onRemove={(id) => void remove(id)}
                          onOnlyHost={(id) => setScope(`h:${id}`)}
                        />
                      )
                    })}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SourceTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`-mb-px cursor-pointer border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
        active ? 'border-accent text-accent-fg font-semibold' : 'text-muted hover:text-content border-transparent'
      }`}
    >
      {children}
    </button>
  )
}

/**
 * Cột chồng theo ngày, trục Y tròn số và lưới gạch đứt. Bấm một cột để nhảy tới ngày đó trong bảng.
 * Nhãn ngày thưa dần khi khoảng dài (30 ngày) để chữ không chồng lên nhau.
 */
function ActivityChart({
  rows,
  top,
  ticks,
  todayKey,
  labelOf,
  titleOf,
  onPick
}: {
  rows: ReturnType<typeof dailyToneCounts>
  top: number
  ticks: number[]
  todayKey: string
  labelOf: (noon: number) => string
  titleOf: (noon: number, n: number) => string
  onPick: (key: string) => void
}) {
  const every = rows.length > 21 ? 3 : rows.length > 14 ? 2 : 1
  return (
    <div className="flex gap-2">
      <div className="text-subtle relative h-36 w-7 shrink-0 text-right text-[10px] tabular-nums">
        {ticks.map((v) => (
          <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 - (v / top) * 100}%` }}>
            {v}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative h-36">
          {ticks.map((v) => (
            <span
              key={v}
              className={`absolute inset-x-0 border-t ${v === 0 ? 'border-edge-strong border-solid' : 'border-edge border-dashed'}`}
              style={{ top: `${100 - (v / top) * 100}%` }}
            />
          ))}
          <div className="absolute inset-0 flex items-end gap-1.5 px-1">
            {rows.map((day) => (
              <button
                key={day.key}
                type="button"
                disabled={day.total === 0}
                onClick={() => onPick(day.key)}
                title={titleOf(day.noon, day.total)}
                className="group/day flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end disabled:cursor-default"
              >
                {day.total > 0 && (
                  <span
                    className="flex w-full max-w-12 flex-col-reverse overflow-hidden rounded-t-sm group-hover/day:brightness-125"
                    style={{ height: `${Math.max(3, (day.total / top) * 100)}%` }}
                  >
                    {STACK.map((tone) => day.counts[tone] > 0 && <span key={tone} className={TONE_BAR[tone]} style={{ flexGrow: day.counts[tone], flexBasis: 0 }} />)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="text-subtle mt-1.5 flex gap-1.5 px-1 text-[10px]">
          {rows.map((day, i) => (
            <span key={day.key} className={`min-w-0 flex-1 truncate text-center tabular-nums ${day.key === todayKey ? 'text-content font-semibold' : ''}`}>
              {(rows.length - 1 - i) % every === 0 ? labelOf(day.noon) : ''}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * Dải 24 giờ của MỘT ngày: mỗi sự kiện một vạch đúng giờ nó xảy ra. Trả lời "chuyện dồn vào lúc
 * nào" — ba cảnh báo cùng lúc 03:10 là một sự cố, ba cảnh báo rải cả ngày là ba chuyện khác nhau.
 */
function DayTimeline({ items, fmtTime }: { items: readonly AppEventDto[]; fmtTime: (ts: number) => string }) {
  return (
    <div className="relative h-8 min-w-0 flex-1">
      <span className="bg-edge-strong absolute inset-x-0 top-2.5 h-px" />
      {HOUR_MARKS.map((h) => (
        <span key={h} className="bg-edge-strong absolute top-1.5 h-2 w-px" style={{ left: `${(h / 24) * 100}%` }} />
      ))}
      {items.map((ev) => (
        <span
          key={ev.id}
          className={`absolute top-0.5 h-4 w-[3px] -translate-x-1/2 rounded-[1px] ${TONE_BAR[eventTone(ev)]}`}
          style={{ left: `${dayFraction(ev.ts) * 100}%` }}
          title={`${fmtTime(ev.ts)} · ${eventDisplayTitle(ev.title)}`}
        />
      ))}
      {HOUR_MARKS.map((h) => (
        <span
          key={h}
          className={`text-subtle absolute top-5 text-[10px] tabular-nums ${h === 0 ? '' : h === 24 ? '-translate-x-full' : '-translate-x-1/2'}`}
          style={{ left: `${(h / 24) * 100}%` }}
        >
          {String(h).padStart(2, '0')}h
        </span>
      ))}
    </div>
  )
}

function TonePill({ tone }: { tone: EventTone }) {
  const t = useT()
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 justify-self-start rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_PILL[tone]}`}>
      <Icon d={TONE_ICON[tone]} size={12} />
      <span className="truncate">{t(`events.pill.${tone}`)}</span>
    </span>
  )
}

function GroupRow({
  group,
  outcomes,
  lossText,
  open,
  onToggle,
  labelOf,
  fmtTime,
  onAck,
  onRemove,
  onOnlyHost
}: {
  group: EventGroup<AppEventDto>
  outcomes: ReadonlyMap<number, LossOutcome>
  lossText: (outcome: LossOutcome, alertTs: number) => string
  open: boolean
  onToggle: () => void
  labelOf: (hostId: string) => string
  fmtTime: (ts: number) => string
  onAck: (items: readonly AppEventDto[]) => void
  onRemove: (id: number) => void
  onOnlyHost: (hostId: string) => void
}) {
  const t = useT()
  const ev = group.latest
  const tone = eventTone(ev)
  const title = eventDisplayTitle(ev.title)
  const isUnread = group.unread > 0
  const single = group.items.length === 1
  const loss = summarizeLoss(group.items, outcomes)
  /** Lần mới nhất của từng host — cho hàng chip "host · giờ" khi mở nhóm. */
  const perHost = group.hostIds.map((id) => ({ id, ts: group.items.find((x) => x.hostId === id)!.ts }))
  const hostCell =
    group.hostIds.length > 1 ? t('events.hostCount', { n: group.hostIds.length }) : group.hostIds[0] ? labelOf(group.hostIds[0]) : t('events.markerFleet')

  return (
    <div className={`border-l-2 ${open ? `${TONE_EDGE[tone]} bg-hover/40` : 'border-l-transparent'}`}>
      <div className={`${ROW_GRID} group px-3 py-2 ${isUnread ? '' : 'opacity-70'}`}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="text-subtle hover:text-content cursor-pointer rounded"
          aria-label={title}
        >
          <Icon d={open ? ICONS.chevronDown : ICONS.chevronRight} />
        </button>
        <TonePill tone={tone} />
        <button type="button" onClick={onToggle} className="flex min-w-0 cursor-pointer items-center gap-2 text-left" title={ev.title}>
          <span className={`truncate text-sm ${isUnread ? 'text-content font-semibold' : 'text-muted'}`}>{title}</span>
          {!single && <span className="border-edge-strong text-subtle shrink-0 rounded border px-1 text-[10px] tabular-nums">{t('events.times', { n: group.items.length })}</span>}
          {loss && (
            <span className={`shrink-0 text-[11px] whitespace-nowrap ${LOSS_TEXT[loss.state]}`} title={loss.state === 'unknown' ? t('events.loss.unknownHint') : undefined}>
              {loss.open > 0 && !single ? t('events.loss.openCount', { n: loss.open }) : lossText(loss, ev.ts)}
            </span>
          )}
        </button>
        <span className="border-edge-strong bg-input text-muted justify-self-start truncate rounded border px-1.5 py-0.5 font-mono text-[11px]" title={group.hostIds.map(labelOf).join(', ')}>
          {hostCell}
        </span>
        <span className="text-muted text-xs tabular-nums">{fmtTime(ev.ts)}</span>
        <div className="flex items-center justify-end gap-0.5">
          {isUnread && (
            <button
              type="button"
              onClick={() => onAck(group.items)}
              className="text-subtle hover:bg-hover hover:text-success cursor-pointer rounded p-1"
              title={single ? t('events.ack') : t('events.ackGroup')}
              aria-label={single ? t('events.ack') : t('events.ackGroup')}
            >
              <Icon d={ICONS.check} />
            </button>
          )}
          <Popover
            align="right"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="text-subtle hover:bg-hover hover:text-content cursor-pointer rounded p-1" aria-label={t('events.actions')} title={t('events.actions')}>
                <Icon d={ICONS.dots} />
              </button>
            )}
          >
            {(close) => (
              <>
                {group.hostIds.length === 1 && (
                  <MenuItem
                    onClick={() => {
                      onOnlyHost(group.hostIds[0]!)
                      close()
                    }}
                  >
                    {t('events.filterThisHost')}
                  </MenuItem>
                )}
                <MenuItem
                  onClick={() => {
                    void navigator.clipboard.writeText(ev.detail ? `${ev.title}\n${ev.detail}` : ev.title)
                    close()
                  }}
                >
                  {t('events.copyText')}
                </MenuItem>
                {isUnread && (
                  <MenuItem
                    onClick={() => {
                      onAck(group.items)
                      close()
                    }}
                  >
                    {single ? t('events.ack') : t('events.ackGroup')}
                  </MenuItem>
                )}
                {single && (
                  <MenuItem
                    danger
                    onClick={() => {
                      onRemove(ev.id)
                      close()
                    }}
                  >
                    {t('common.delete')}
                  </MenuItem>
                )}
              </>
            )}
          </Popover>
        </div>
      </div>

      {open && (
        <div className="pr-3 pb-3 pl-9">
          {/* Nhóm khôi phục: chi tiết (mất từ lúc nào) khác nhau từng lần nên nằm ở từng dòng bên dưới */}
          {ev.detail && (single || ev.kind !== 'recover') && <p className="text-muted mb-2 text-xs leading-relaxed">{ev.detail}</p>}
          {perHost.length > 1 && (
            <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1">
              <Icon d={ICONS.corner} className="text-subtle" />
              {perHost.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => onOnlyHost(h.id)}
                  title={t('events.filterThisHost')}
                  className="text-muted hover:text-content cursor-pointer font-mono text-[11px] tabular-nums"
                >
                  {labelOf(h.id)} · {fmtTime(h.ts)}
                </button>
              ))}
            </div>
          )}
          {!single && (
            <div className="border-edge rounded border">
              <div className="text-subtle border-edge border-b px-2 py-1 text-[10px] font-medium tracking-wider uppercase">{t('events.occurrences')}</div>
              <ul className="divide-edge/60 divide-y">
                {group.items.slice(0, MAX_OCCURRENCES).map((item) => {
                  const itemUnread = item.kind !== 'marker' && item.ackedAt === null
                  const outcome = outcomes.get(item.id)
                  return (
                    <li key={item.id} className="group/occ flex items-center gap-3 px-2 py-1 text-[11px]">
                      <span className="text-subtle w-10 shrink-0 tabular-nums">{fmtTime(item.ts)}</span>
                      <span className="text-muted w-24 shrink-0 truncate font-mono">{item.hostId ? labelOf(item.hostId) : '—'}</span>
                      <span className={`min-w-0 flex-1 truncate ${itemUnread ? 'text-content' : 'text-subtle'}`} title={item.detail ? `${item.title}\n${item.detail}` : item.title}>
                        {eventDisplayTitle(item.title)}
                        {item.kind === 'recover' && item.detail && <span className="text-subtle"> · {item.detail}</span>}
                      </span>
                      {outcome && <span className={`shrink-0 whitespace-nowrap ${LOSS_TEXT[outcome.state]}`}>{lossText(outcome, item.ts)}</span>}
                      {itemUnread && (
                        <button type="button" onClick={() => onAck([item])} className="text-subtle hover:text-success cursor-pointer" title={t('events.ack')} aria-label={t('events.ack')}>
                          <Icon d={ICONS.check} size={12} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemove(item.id)}
                        className="text-subtle hover:text-danger cursor-pointer opacity-0 group-hover/occ:opacity-100"
                        title={t('common.delete')}
                        aria-label={t('common.delete')}
                      >
                        ✕
                      </button>
                    </li>
                  )
                })}
              </ul>
              {group.items.length > MAX_OCCURRENCES && (
                <div className="text-subtle border-edge border-t px-2 py-1 text-[11px]">{t('events.moreOccurrences', { n: group.items.length - MAX_OCCURRENCES })}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
