import { useEffect, useMemo, useRef, useState } from 'react'
import { EVENT_SOURCES, dayKey, groupEventsByDay, tally, type AppEventDto, type AppEventSource } from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useEventsStore } from '../stores/events'
import { useSettingsStore } from '../stores/settings'
import { Button, ModalOrPanel, Select, TextInput } from './ui'
import { OpenInTabButton } from './OpenInTabButton'
import { useT, type I18nKey } from '../i18n'

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const

const SOURCE_ICON: Record<AppEventSource, string> = {
  monitor: '📊',
  replication: '🔁',
  watcher: '📡',
  tunnel: '🔀',
  http: '🌐',
  terminal: '🖍',
  user: '📌',
  app: 'ℹ️',
  remote: '📱'
}

const SOURCE_KEY: Record<AppEventSource, I18nKey> = {
  monitor: 'events.src.monitor',
  replication: 'events.src.replication',
  watcher: 'events.src.watcher',
  tunnel: 'events.src.tunnel',
  http: 'events.src.http',
  terminal: 'events.src.terminal',
  user: 'events.src.user',
  app: 'events.src.app',
  remote: 'events.src.remote'
}

/** Biểu đồ tổng quan vẽ ngần này ngày gần nhất. */
const OVERVIEW_DAYS = 14
const TOP_HOSTS = 6
const HOUR_TICKS = [0, 6, 12, 18]

type Tone = 'critical' | 'warning' | 'recover' | 'marker' | 'info'
const TONE_BG: Record<Tone, string> = { critical: 'bg-danger', warning: 'bg-warning', recover: 'bg-success', marker: 'bg-accent', info: 'bg-edge-strong' }
/** Thứ tự xếp chồng trong cột: nặng nhất nằm dưới cùng, sát trục. */
const STACK: readonly Tone[] = ['critical', 'warning', 'info', 'recover', 'marker']

/** Một màu cho mỗi sự kiện — cùng quy tắc với chấm ở đầu từng dòng. */
function toneOf(event: Pick<AppEventDto, 'kind' | 'severity'>): Tone {
  if (event.kind === 'marker') return 'marker'
  if (event.kind === 'recover') return 'recover'
  return event.severity === 'critical' ? 'critical' : event.severity === 'warning' ? 'warning' : 'info'
}

/** Vị trí trong ngày (0…1) theo giờ máy đang chạy app. */
function dayFraction(ts: number): number {
  const d = new Date(ts)
  return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86_400
}

/**
 * Dải 24 giờ của MỘT ngày: mỗi sự kiện một vạch đúng giờ nó xảy ra. Trả lời "chuyện dồn vào lúc
 * nào" — ba cảnh báo cùng lúc 03:10 là một sự cố, ba cảnh báo rải cả ngày là ba chuyện khác nhau.
 */
function DayStrip({ items }: { readonly items: readonly AppEventDto[] }) {
  return (
    <div className="bg-input border-edge relative h-3 min-w-0 flex-1 overflow-hidden rounded-sm border">
      {HOUR_TICKS.slice(1).map((hour) => (
        <span key={hour} className="bg-edge absolute inset-y-0 w-px" style={{ left: `${(hour / 24) * 100}%` }} />
      ))}
      {items.map((ev) => (
        <span
          key={ev.id}
          className={`absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-[1px] ${TONE_BG[toneOf(ev)]}`}
          style={{ left: `${dayFraction(ev.ts) * 100}%` }}
          title={`${new Date(ev.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${ev.title}`}
        />
      ))}
    </div>
  )
}

/**
 * Trung tâm thông báo — lịch sử cảnh báo của MỌI hệ theo dõi (monitoring, replication, uptime
 * watcher, tunnel, theo dõi URL) ở một chỗ, có xác nhận từng cái / đọc hết, cộng thêm **đánh dấu
 * sự kiện** (deploy, restart…) do user tự ghi để đối chiếu trên biểu đồ metrics.
 *
 * Trước đây mỗi cảnh báo là một toast trôi mất; mở app sáng hôm sau không biết đêm qua có gì.
 * Mở dạng popup hoặc `embedded` trong tab (ToolTabView) như các công cụ khác.
 */
export function NotificationsModal({ onClose, embedded }: { onClose?: () => void; embedded?: boolean }) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const hosts = useDataStore((s) => s.hosts)
  const events = useEventsStore((s) => s.events)
  const unread = useEventsStore((s) => s.unread)
  const load = useEventsStore((s) => s.load)
  const ack = useEventsStore((s) => s.ack)
  const ackAll = useEventsStore((s) => s.ackAll)
  const remove = useEventsStore((s) => s.remove)
  const addMarker = useEventsStore((s) => s.addMarker)
  const [source, setSource] = useState<AppEventSource | 'all'>('all')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [markerTitle, setMarkerTitle] = useState('')
  const [markerHost, setMarkerHost] = useState('')
  /** Lọc theo host — bấm một host ở hàng "báo nhiều nhất". Lọc ở renderer, trên những gì đã tải. */
  const [onlyHost, setOnlyHost] = useState<string | null>(null)
  const dayRefs = useRef(new Map<string, HTMLDivElement>())

  useEffect(() => {
    void load({ sources: source === 'all' ? undefined : [source], unackedOnly: unreadOnly })
  }, [load, source, unreadOnly])

  const hostLabel = useMemo(() => new Map(hosts.map((h) => [h.id, h.label])), [hosts])
  const shownEvents = useMemo(() => (onlyHost ? events.filter((ev) => ev.hostId === onlyHost) : events), [events, onlyHost])
  const groups = useMemo(() => groupEventsByDay(shownEvents), [shownEvents])
  /** Host có nhiều CẢNH BÁO nhất (không tính đã hồi phục, ghi chú, đánh dấu) trong những gì đang tải. */
  const topHosts = useMemo(
    () => tally(events, (ev) => (ev.kind === 'alert' ? ev.hostId : null)).slice(0, TOP_HOSTS),
    [events]
  )
  /** 14 ngày gần nhất, cũ bên trái → hôm nay bên phải; ngày không có gì vẫn giữ cột trống. */
  const overview = useMemo(() => {
    const byDay = new Map<string, Record<Tone, number>>()
    for (const ev of shownEvents) {
      const key = dayKey(ev.ts)
      let row = byDay.get(key)
      if (!row) {
        row = { critical: 0, warning: 0, recover: 0, marker: 0, info: 0 }
        byDay.set(key, row)
      }
      row[toneOf(ev)] += 1
    }
    const days = Array.from({ length: OVERVIEW_DAYS }, (_, i) => {
      const date = new Date()
      date.setHours(12, 0, 0, 0)
      date.setDate(date.getDate() - (OVERVIEW_DAYS - 1 - i))
      const key = dayKey(date.getTime())
      const counts = byDay.get(key) ?? { critical: 0, warning: 0, recover: 0, marker: 0, info: 0 }
      return { key, date, counts, total: STACK.reduce((n, tone) => n + counts[tone], 0) }
    })
    return { days, peak: Math.max(1, ...days.map((day) => day.total)) }
  }, [shownEvents])
  const todayKey = dayKey(Date.now())
  const yesterdayKey = dayKey(Date.now() - 86_400_000)

  const dayTitle = (day: string): string => {
    if (day === todayKey) return t('events.today')
    if (day === yesterdayKey) return t('events.yesterday')
    const [y, m, d] = day.split('-').map(Number)
    return new Date(y!, m! - 1, d!).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
  }

  const submitMarker = async (): Promise<void> => {
    const title = markerTitle.trim()
    if (!title) return
    await addMarker({ hostId: markerHost || null, title })
    setMarkerTitle('')
  }

  return (
    <ModalOrPanel
      embedded={embedded}
      title={`🔔 ${t('events.title')}`}
      onClose={onClose}
      headerExtra={embedded ? undefined : <OpenInTabButton kind="notifications" onDone={onClose} />}
    >
      <div className={embedded ? 'w-full' : 'w-[760px] max-w-full'}>
        {/* Đánh dấu sự kiện: một dòng nhập + host (tuỳ chọn) — thứ user chủ động ghi, nằm trên cùng cho dễ với */}
        <form
          className="mb-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void submitMarker()
          }}
        >
          <span className="shrink-0 text-sm">📌</span>
          <TextInput
            value={markerTitle}
            onChange={(e) => setMarkerTitle(e.target.value)}
            placeholder={t('events.markerPh')}
            className="min-w-48 flex-1"
          />
          <Select value={markerHost} onChange={(e) => setMarkerHost(e.target.value)} className="max-w-48">
            <option value="">{t('events.markerFleet')}</option>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.label}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="primary" disabled={!markerTitle.trim()}>
            {t('events.addMarker')}
          </Button>
          <p className="text-subtle w-full text-[10px] leading-relaxed">{t('events.markerHint')}</p>
        </form>

        {/* Bộ lọc nguồn + chỉ chưa đọc + đọc hết */}
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {(['all', ...EVENT_SOURCES] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSource(s)}
              className={`rounded-full border px-2 py-0.5 text-[11px] ${
                source === s ? 'border-accent text-content bg-accent-soft/40' : 'border-edge text-muted hover:bg-hover'
              }`}
            >
              {s === 'all' ? t('events.filterAll') : `${SOURCE_ICON[s]} ${t(SOURCE_KEY[s])}`}
            </button>
          ))}
          <div className="flex-1" />
          <label className="text-muted flex cursor-pointer items-center gap-1 text-[11px]">
            <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} className="accent-accent" />
            {t('events.unreadOnly')}
          </label>
          <Button type="button" className="!px-2 !py-1 !text-xs" disabled={unread === 0} onClick={() => void ackAll()}>
            ✓ {t('events.ackAll')}
            {unread > 0 && <span className="text-subtle ml-1">({unread})</span>}
          </Button>
        </div>

        {/* ── tổng quan 14 ngày + host báo nhiều nhất ── */}
        {events.length > 0 && (
          <div className="ui-well border-edge bg-input mb-3 rounded border px-2.5 py-2">
            <div className="text-subtle mb-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px]">
              <span className="font-semibold tracking-wider uppercase">{t('events.overview', { n: OVERVIEW_DAYS })}</span>
              <span className="min-w-0 flex-1 truncate">{t('events.overviewHint')}</span>
              {(['critical', 'warning', 'recover', 'marker'] as const).map((tone) => (
                <span key={tone} className="inline-flex items-center gap-1">
                  <span className={`inline-block size-2 rounded-sm ${TONE_BG[tone]}`} />
                  {t(`events.tone.${tone}`)}
                </span>
              ))}
            </div>
            <div className="flex h-14 items-end gap-1">
              {overview.days.map((day) => (
                <button
                  key={day.key}
                  type="button"
                  disabled={day.total === 0}
                  onClick={() => dayRefs.current.get(day.key)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="group/day flex h-full min-w-0 flex-1 flex-col justify-end enabled:cursor-pointer"
                  title={`${day.date.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' })} · ${t('events.dayCount', { n: day.total })}`}
                >
                  {day.total === 0 ? (
                    <span className="bg-edge block h-0.5 rounded-sm" />
                  ) : (
                    <span className="flex flex-col-reverse overflow-hidden rounded-t-sm group-hover/day:brightness-125" style={{ height: `${Math.max(12, (day.total / overview.peak) * 100)}%` }}>
                      {STACK.map((tone) => day.counts[tone] > 0 && <span key={tone} className={TONE_BG[tone]} style={{ flexGrow: day.counts[tone], flexBasis: 0 }} />)}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="text-subtle mt-0.5 flex gap-1 text-[9px]">
              {overview.days.map((day, i) => (
                <span key={day.key} className={`min-w-0 flex-1 truncate text-center ${day.key === todayKey ? 'text-content font-medium' : ''}`}>
                  {/* Nhãn thưa cho đỡ rối: đầu dải, mỗi thứ Hai, và hôm nay */}
                  {i === 0 || day.date.getDay() === 1 || day.key === todayKey ? day.date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' }) : ''}
                </span>
              ))}
            </div>
            {(topHosts.length > 0 || onlyHost) && (
              <div className="border-edge mt-2 flex flex-wrap items-center gap-1.5 border-t pt-2 text-[11px]">
                <span className="text-subtle text-[10px]">{t('events.topHosts')}</span>
                {topHosts.map((row) => {
                  const on = onlyHost === row.key
                  return (
                    <button
                      key={row.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setOnlyHost(on ? null : row.key)}
                      className={`inline-flex max-w-48 cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 ${on ? 'border-accent text-content bg-accent-soft/40' : 'border-edge text-muted hover:bg-hover'}`}
                    >
                      <span className="truncate">{hostLabel.get(row.key) ?? t('events.hostGone')}</span>
                      <span className="text-danger shrink-0 tabular-nums">{row.count}</span>
                    </button>
                  )
                })}
                {onlyHost && (
                  <button type="button" className="text-accent-fg hover:text-content cursor-pointer text-[10px] underline" onClick={() => setOnlyHost(null)}>
                    {t('events.clearHost')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {events.length === 0 ? (
          <p className="text-subtle py-10 text-center text-xs leading-relaxed">{t('events.empty')}</p>
        ) : (
          <div className={`space-y-3 ${embedded ? '' : 'max-h-[60vh] overflow-y-auto pr-1'}`}>
            {groups.map((group) => (
              <div
                key={group.day}
                ref={(node) => {
                  if (node) dayRefs.current.set(group.day, node)
                  else dayRefs.current.delete(group.day)
                }}
              >
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-subtle shrink-0 text-[10px] font-semibold tracking-wider uppercase">{dayTitle(group.day)}</span>
                  <span className="text-subtle shrink-0 text-[10px] tabular-nums">00</span>
                  <DayStrip items={group.items} />
                  <span className="text-subtle shrink-0 text-[10px] tabular-nums">24</span>
                </div>
                <div className="ui-panel border-edge bg-panel divide-edge/70 divide-y rounded border">
                  {group.items.map((ev) => (
                    <EventRow
                      key={ev.id}
                      event={ev}
                      hostLabel={ev.hostId ? hostLabel.get(ev.hostId) : undefined}
                      time={new Date(ev.ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                      onAck={() => void ack(ev.id)}
                      onRemove={() => void remove(ev.id)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalOrPanel>
  )
}

function EventRow({
  event,
  hostLabel,
  time,
  onAck,
  onRemove
}: {
  readonly event: AppEventDto
  readonly hostLabel?: string
  readonly time: string
  readonly onAck: () => void
  readonly onRemove: () => void
}) {
  const t = useT()
  const unread = event.kind !== 'marker' && event.ackedAt === null
  const dot =
    event.kind === 'marker'
      ? 'bg-accent'
      : event.kind === 'recover'
        ? 'bg-success'
        : event.severity === 'critical'
          ? 'bg-danger'
          : event.severity === 'warning'
            ? 'bg-warning'
            : 'bg-edge-strong'
  return (
    <div className={`group flex items-start gap-2.5 px-3 py-2 ${unread ? '' : 'opacity-70'}`}>
      <span className={`mt-1.5 size-2 shrink-0 rounded-full ${dot}`} />
      <span className="mt-0.5 shrink-0 text-sm leading-none">{SOURCE_ICON[event.source]}</span>
      <div className="min-w-0 flex-1">
        <div className={`truncate text-xs ${unread ? 'text-content font-medium' : 'text-muted'}`}>{event.title}</div>
        {(event.detail || hostLabel) && (
          <div className="text-subtle truncate text-[10px]">
            {hostLabel && <span className="mr-2">🖥 {hostLabel}</span>}
            {event.detail}
          </div>
        )}
      </div>
      <span className="text-subtle shrink-0 text-[11px] tabular-nums">{time}</span>
      {unread && (
        <button
          type="button"
          className="text-subtle hover:bg-hover hover:text-success shrink-0 rounded px-1 text-xs"
          title={t('events.ack')}
          aria-label={t('events.ack')}
          onClick={onAck}
        >
          ✓
        </button>
      )}
      <button
        type="button"
        className="text-subtle hover:bg-hover hover:text-danger shrink-0 rounded px-1 text-xs opacity-0 group-hover:opacity-100"
        title={t('common.delete')}
        aria-label={t('common.delete')}
        onClick={onRemove}
      >
        ✕
      </button>
    </div>
  )
}
