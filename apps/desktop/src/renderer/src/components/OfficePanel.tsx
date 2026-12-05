import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  buildOffice,
  officeActors,
  officeAlerts,
  officeNextExpiry,
  officeRoute,
  type McpActivityDto,
  type OfficeActor,
  type OfficeActorKind,
  type OfficeDesk,
  type OfficeSessionInput
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useEventsStore } from '../stores/events'
import { useJobsStore } from '../stores/jobs'
import { useTabsStore } from '../stores/tabs'
import { Button } from './ui'
import { ComputerIcon, ServerIcon } from './diagram'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

/** Màu theo LOẠI người — cố định, không theo theme: phân biệt "ai" quan trọng hơn hợp tông. */
const KIND_COLOR: Record<OfficeActorKind, string> = { you: 'var(--c-accent)', ai: '#a78bfa', job: '#2dd4bf' }
const KIND_KEY: Record<OfficeActorKind, I18nKey> = { you: 'office.kindYou', ai: 'office.kindAi', job: 'office.kindJob' }
const KINDS: readonly OfficeActorKind[] = ['you', 'ai', 'job']

/** Giữ bao nhiêu lời gọi MCP gần nhất — chỉ cần đủ phủ khoảng thời gian AI còn "ghé". */
const MCP_KEEP = 200
/** Quá chừng này người đến/đi trong một nhịp (mở workspace 30 pane, job chạy cả fleet) thì xếp chỗ luôn, không diễn. */
const WALK_BURST = 12
/** Tốc độ đi (px/giây) và trần thời gian một lượt — bàn ở xa cũng không bắt người xem chờ. */
const WALK_SPEED = 320
const WALK_MAX_MS = 2600
const WALK_MIN_MS = 500
const SEATS_SHOWN = 6
const DOOR = 'door'

interface Walker {
  key: string
  actor: OfficeActor
  /** Các điểm dừng theo thứ tự: 'door' hoặc id host. */
  path: string[]
  arriving: boolean
}

/** Hình người 2D vài nét. Ba loại khác nhau ở cái ĐẦU để mù màu vẫn phân biệt được. */
function Figure({ kind, state = 'working', size = 18 }: { kind: OfficeActorKind; state?: OfficeActor['state']; size?: number }) {
  const color = KIND_COLOR[kind]
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden className={`shrink-0 ${state === 'waiting' ? 'opacity-50' : ''}`}>
      {/* thân */}
      <path d="M4 17v-3.2a5 5 0 0 1 10 0V17z" fill={color} />
      {kind === 'you' && <circle cx="9" cy="5" r="3.2" fill={color} />}
      {kind === 'ai' && (
        <>
          <rect x="5.6" y="2.6" width="6.8" height="5.6" rx="1.2" fill={color} />
          <path d="M9 2.6V0.8" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="7.6" cy="5.3" r="0.8" fill="var(--c-app, #0b0e14)" />
          <circle cx="10.4" cy="5.3" r="0.8" fill="var(--c-app, #0b0e14)" />
        </>
      )}
      {kind === 'job' && (
        <>
          <circle cx="9" cy="5" r="3.4" fill="none" stroke={color} strokeWidth="1.4" />
          <path d="M9 3.2V5l1.5 1" fill="none" stroke={color} strokeWidth="1.1" strokeLinecap="round" />
        </>
      )}
      {state === 'error' && <circle cx="14.5" cy="3.5" r="2.5" fill="var(--c-danger)" />}
    </svg>
  )
}

/**
 * Một người đang đi: đo vị trí cửa/bàn trong mặt bằng rồi chạy MỘT animation (Web Animations API)
 * qua các điểm dừng. Không có vòng rAF nào của mình — animation xong là gỡ, màn hình lại đứng yên.
 */
function WalkerFigure({ walker, floor, onDone }: { walker: Walker; floor: RefObject<HTMLDivElement | null>; onDone: (walker: Walker) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const root = floor.current
    if (!el || !root) {
      onDone(walker)
      return
    }
    const base = root.getBoundingClientRect()
    const stops: Array<{ x: number; y: number }> = []
    for (const id of walker.path) {
      const target = root.querySelector(id === DOOR ? '[data-office-door]' : `[data-office-desk="${CSS.escape(id)}"]`)
      if (!target) continue
      const r = target.getBoundingClientRect()
      stops.push({ x: r.left - base.left + r.width / 2 - 9, y: r.top - base.top + r.height / 2 - 9 })
    }
    // Bàn đích không có trên màn hình (bị lọc, host vừa xoá) → không có gì để diễn
    if (stops.length < 2) {
      onDone(walker)
      return
    }
    const lengths = stops.slice(1).map((p, i) => Math.hypot(p.x - stops[i]!.x, p.y - stops[i]!.y))
    const total = lengths.reduce((a, b) => a + b, 0) || 1
    let travelled = 0
    const frames = stops.map((p, i) => {
      if (i > 0) travelled += lengths[i - 1]!
      return { transform: `translate(${p.x}px, ${p.y}px)`, offset: travelled / total }
    })
    const duration = Math.min(WALK_MAX_MS, Math.max(WALK_MIN_MS, (total / WALK_SPEED) * 1000))
    const animation = el.animate(frames, { duration, easing: 'linear', fill: 'forwards' })
    animation.onfinish = () => onDone(walker)
    return () => animation.cancel()
    // Chỉ chạy một lần cho mỗi walker: đường đi đã chốt lúc tạo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div ref={ref} className="office-walker pointer-events-none absolute top-0 left-0 z-10">
      <span className="block">
        <Figure kind={walker.actor.kind} state={walker.actor.state} />
      </span>
    </div>
  )
}

function useReducedMotion(): boolean {
  const [reduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  return reduced
}

/**
 * "Văn phòng hạ tầng": mỗi nhóm host là một phòng, mỗi host một bàn, mỗi việc ĐANG xảy ra là một
 * người ngồi ở bàn đó — phiên terminal/SFTP/VNC của bạn, AI gọi qua MCP, job hẹn giờ đang chạy.
 * Người mới đến đi từ cửa (máy này) tới bàn, ghé gate nếu host nằm sau jump host; xong việc thì
 * đi về.
 *
 * Chỉ dùng những gì app ĐÃ biết: không mở thêm kết nối nào tới server, không hỏi server xem ai
 * đang đăng nhập. Người vào server bằng công cụ khác sẽ không hiện ở đây — ghi rõ ở chú thích.
 *
 * Chuyển động chỉ có khi có người đến/đi, và chỉ khi tab này đang hiện; lúc yên thì không vẽ lại gì.
 */
export function OfficePanel() {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const tabs = useTabsStore((s) => s.tabs)
  const jobs = useJobsStore((s) => s.jobs)
  const runningJobs = useJobsStore((s) => s.running)
  const events = useEventsStore((s) => s.events)
  const reducedMotion = useReducedMotion()

  const [mcp, setMcp] = useState<McpActivityDto[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [onlyBusy, setOnlyBusy] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [walkers, setWalkers] = useState<Walker[]>([])
  /** Người đang trên đường tới bàn — chưa vẽ vào ghế cho tới khi đi tới nơi. */
  const [arriving, setArriving] = useState<Set<string>>(() => new Set())
  const floorRef = useRef<HTMLDivElement>(null)
  const seen = useRef<Map<string, OfficeActor> | null>(null)
  const walkSeq = useRef(0)

  useEffect(() => {
    // Job và thông báo có store riêng nhưng chỉ nạp khi mở màn hình của chúng — nạp ở đây nếu chưa
    if (!useJobsStore.getState().loaded) void useJobsStore.getState().load().catch(() => undefined)
    if (!useEventsStore.getState().loaded) void useEventsStore.getState().load().catch(() => undefined)
    let alive = true
    void window.infra.mcp
      .activity()
      .then((list) => {
        if (!alive) return
        // Danh sách ban đầu về SAU lần vẽ đầu: AI vốn đã ngồi sẵn không phải "vừa đến" — xoá mốc
        // so sánh để lượt tính kế tiếp chỉ ghi nhận, không cho họ đi bộ vào lại
        seen.current = null
        setMcp(list.slice(-MCP_KEEP))
        setNow(Date.now())
      })
      .catch(() => undefined)
    const off = window.infra.mcp.onActivity((entry) => {
      setMcp((cur) => [...cur, entry].slice(-MCP_KEEP))
      setNow(Date.now())
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  // MỘT timer hẹn đúng lúc người AI kế tiếp rời đi — không interval, không có AI thì không có timer
  useEffect(() => {
    const ms = officeNextExpiry(mcp, now)
    if (ms === null) return
    const timer = setTimeout(() => setNow(Date.now()), ms)
    return () => clearTimeout(timer)
  }, [mcp, now])

  const sessions: OfficeSessionInput[] = []
  for (const tab of tabs) {
    if (tab.kind === 'terminal') {
      for (const pane of tab.panes)
        if (pane.origin?.kind === 'host' && pane.status !== 'exited')
          sessions.push({ id: pane.id, tabId: tab.id, kind: 'terminal', hostId: pane.origin.hostId, connected: pane.status === 'connected' })
    } else if (tab.kind === 'sftp' && tab.sftpHostId) {
      sessions.push({ id: tab.id, tabId: tab.id, kind: 'sftp', hostId: tab.sftpHostId, connected: true })
    } else if (tab.kind === 'vnc' && tab.vncHostId) {
      sessions.push({ id: tab.id, tabId: tab.id, kind: 'vnc', hostId: tab.vncHostId, connected: true })
    }
  }

  const actors = officeActors({
    sessions,
    mcp,
    jobs,
    runningJobIds: runningJobs,
    sshHostIds: hosts.filter((h) => h.protocol === 'ssh').map((h) => h.id),
    now
  })
  const floor = buildOffice(hosts, groups, actors, officeAlerts(events))
  const actorKey = actors.map((a) => a.id).join('|')

  // Ai vừa đến, ai vừa đi → cho đi bộ. Lần tính đầu tiên chỉ ghi nhận (người đã ngồi sẵn thì
  // không diễn lại cảnh đi vào mỗi lần mở tab).
  useEffect(() => {
    const prev = seen.current
    const next = new Map(actors.map((a) => [a.id, a]))
    seen.current = next
    if (!prev) return
    // Tab đang ẩn (display:none) thì không đo được vị trí và cũng không ai xem
    if (reducedMotion || !floorRef.current || floorRef.current.offsetParent === null) return
    const added = actors.filter((a) => !prev.has(a.id) && a.hostId !== null)
    const removed = [...prev.values()].filter((a) => !next.has(a.id) && a.hostId !== null)
    if (added.length + removed.length === 0 || added.length + removed.length > WALK_BURST) return
    const fresh: Walker[] = [
      ...added.map((actor) => ({
        key: `w${++walkSeq.current}`,
        actor,
        path: [DOOR, ...officeRoute(actor.hostId!, hosts, groups), actor.hostId!],
        arriving: true
      })),
      ...removed.map((actor) => ({
        key: `w${++walkSeq.current}`,
        actor,
        path: [actor.hostId!, ...officeRoute(actor.hostId!, hosts, groups).reverse(), DOOR],
        arriving: false
      }))
    ]
    setWalkers((cur) => [...cur, ...fresh])
    if (added.length > 0) setArriving((cur) => new Set([...cur, ...added.map((a) => a.id)]))
    // actors/hosts/groups được đọc ở thời điểm actorKey đổi — đó chính là lúc cần so
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actorKey])

  const walkDone = (walker: Walker): void => {
    setWalkers((cur) => cur.filter((w) => w.key !== walker.key))
    if (walker.arriving)
      setArriving((cur) => {
        if (!cur.has(walker.actor.id)) return cur
        const next = new Set(cur)
        next.delete(walker.actor.id)
        return next
      })
  }

  const allDesks = floor.rooms.flatMap((r) => r.desks)
  const selectedDesk = allDesks.find((d) => d.host.id === selected) ?? null
  const groupName = (desk: OfficeDesk): string => groups.find((g) => g.id === desk.host.groupId)?.name ?? ''
  const rooms = floor.rooms
    .map((room) => ({ ...room, desks: onlyBusy ? room.desks.filter((d) => d.actors.length > 0 || d.alert) : room.desks }))
    .filter((room) => room.desks.length > 0)
  const totalPeople = floor.counts.you + floor.counts.ai + floor.counts.job

  const describe = (actor: OfficeActor): string => {
    if (actor.kind === 'you')
      return t(actor.session === 'sftp' ? 'office.youSftp' : actor.session === 'vnc' ? 'office.youVnc' : actor.state === 'waiting' ? 'office.youConnecting' : 'office.youTerminal')
    if (actor.kind === 'job') return t('office.jobRunning', { name: actor.name })
    const what = actor.tool ?? ''
    if (actor.state === 'waiting') return t('office.aiWaiting', { name: actor.name, tool: what })
    if (actor.state === 'error') return t('office.aiRefused', { name: actor.name, tool: what })
    return t('office.aiCalled', { name: actor.name, tool: what })
  }

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @5xl:flex-row @5xl:overflow-hidden">
        {/* ════ Mặt bằng ════ */}
        <div className="min-w-0 p-4 @5xl:flex-1 @5xl:overflow-y-auto">
          <p className="text-muted mb-3 max-w-4xl text-xs leading-relaxed">{t('office.desc')}</p>

          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            {KINDS.map((kind) => (
              <span key={kind} className="flex items-center gap-1.5 text-xs">
                <Figure kind={kind} size={16} />
                <span className="text-content font-semibold tabular-nums">{floor.counts[kind]}</span>
                <span className="text-muted">{t(KIND_KEY[kind])}</span>
              </span>
            ))}
            <span className="flex items-center gap-1.5 text-xs">
              <span className={`inline-block size-2 rounded-full ${floor.alerts > 0 ? 'bg-danger' : 'bg-edge-strong'}`} />
              <span className={`font-semibold tabular-nums ${floor.alerts > 0 ? 'text-danger' : 'text-content'}`}>{floor.alerts}</span>
              <span className="text-muted">{t('office.alertDesks')}</span>
            </span>
            <label className="text-muted ml-auto flex cursor-pointer items-center gap-1.5 text-xs">
              <input type="checkbox" checked={onlyBusy} onChange={(e) => setOnlyBusy(e.target.checked)} />
              {t('office.onlyBusy')}
            </label>
          </div>

          {hosts.length === 0 ? (
            <p className="text-subtle border-edge rounded border px-3 py-10 text-center text-xs">{t('office.noHosts')}</p>
          ) : (
            <div ref={floorRef} className="relative">
              {/* Cửa ra vào = máy này. Người đến đi từ đây; AI gọi tool cấp fleet đứng lại ở sảnh. */}
              <div className="border-edge bg-panel mb-3 flex items-center gap-3 rounded border px-3 py-2">
                <div data-office-door className="shrink-0">
                  <ComputerIcon lit={totalPeople > 0} size={40} />
                </div>
                <div className="min-w-0">
                  <div className="text-content text-xs font-medium">{t('office.door')}</div>
                  <div className="text-subtle text-[10px] leading-snug">{t('office.doorHint')}</div>
                </div>
                {floor.lobby.length > 0 && (
                  <div className="border-edge ml-auto flex items-center gap-2 border-l pl-3">
                    <span className="text-subtle text-[10px]">{t('office.lobby')}</span>
                    {floor.lobby.map((actor) => (
                      <span key={actor.id} className="flex items-center gap-1" title={describe(actor)}>
                        <Figure kind={actor.kind} state={actor.state} />
                        <span className="text-muted max-w-28 truncate text-[10px]">{actor.name}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {rooms.length === 0 && <p className="text-subtle border-edge rounded border px-3 py-10 text-center text-xs">{t('office.nobody')}</p>}

              <div className="grid items-start gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))' }}>
                {rooms.map((room) => (
                  <section key={room.groupId ?? ''} className="border-edge overflow-hidden rounded border">
                    <header className="bg-panel border-edge flex items-center gap-2 border-b px-2.5 py-1.5" style={room.color ? { boxShadow: `inset 3px 0 0 ${room.color}` } : undefined}>
                      <span className="text-content min-w-0 truncate text-xs font-medium">{room.name || t('office.ungrouped')}</span>
                      {room.production && <span className="border-danger/60 text-danger shrink-0 rounded border px-1 text-[9px] leading-tight">PRODUCTION</span>}
                      <span className="text-subtle ml-auto shrink-0 text-[10px] tabular-nums">
                        {room.people > 0 ? t('office.roomPeople', { n: room.people, desks: room.desks.length }) : t('office.roomDesks', { desks: room.desks.length })}
                      </span>
                    </header>
                    <div className="grid gap-1.5 p-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))' }}>
                      {room.desks.map((desk) => {
                        const seated = desk.actors.filter((a) => !arriving.has(a.id))
                        const on = selected === desk.host.id
                        return (
                          <button
                            key={desk.host.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setSelected(on ? null : desk.host.id)}
                            title={desk.host.label}
                            className={`bg-input hover:bg-hover flex min-h-[74px] cursor-pointer flex-col items-center gap-1 rounded border px-1.5 py-1.5 ${
                              on ? 'border-accent' : desk.alert === 'critical' ? 'border-danger' : desk.alert === 'warning' ? 'border-warning' : 'border-edge'
                            }`}
                          >
                            <span className="relative" data-office-desk={desk.host.id}>
                              <ServerIcon live={desk.actors.length > 0} size={18} />
                              {desk.alert && (
                                <span className={`absolute -top-1 -right-1.5 size-2 rounded-full ${desk.alert === 'critical' ? 'bg-danger' : 'bg-warning'}`} />
                              )}
                            </span>
                            <span className={`w-full truncate text-center text-[10px] leading-tight ${desk.actors.length > 0 ? 'text-content' : 'text-muted'}`}>{desk.host.label}</span>
                            <span className="flex min-h-[18px] flex-wrap items-center justify-center gap-0.5">
                              {seated.slice(0, SEATS_SHOWN).map((actor) => (
                                <Figure key={actor.id} kind={actor.kind} state={actor.state} size={16} />
                              ))}
                              {seated.length > SEATS_SHOWN && <span className="text-subtle text-[9px]">+{seated.length - SEATS_SHOWN}</span>}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </section>
                ))}
              </div>

              {walkers.map((walker) => (
                <WalkerFigure key={walker.key} walker={walker} floor={floorRef} onDone={walkDone} />
              ))}
            </div>
          )}

          <p className="text-subtle mt-3 max-w-4xl text-[10px] leading-relaxed">{t('office.note')}</p>
        </div>

        {/* ════ Chi tiết một bàn ════ */}
        <aside className="border-edge shrink-0 border-t p-4 @5xl:w-[340px] @5xl:overflow-y-auto @5xl:border-t-0 @5xl:border-l">
          {!selectedDesk ? (
            <p className="text-subtle text-xs leading-relaxed">{t('office.pickDesk')}</p>
          ) : (
            <>
              <div className="mb-1 flex items-center gap-2">
                <ServerIcon live={selectedDesk.actors.length > 0} size={20} />
                <span className="text-content min-w-0 truncate text-sm font-medium">{selectedDesk.host.label}</span>
              </div>
              <p className="text-subtle mb-3 text-[11px]">{groupName(selectedDesk) || t('office.ungrouped')}</p>

              {selectedDesk.alert && (
                <div className={`mb-3 rounded border px-2.5 py-1.5 text-[11px] ${selectedDesk.alert === 'critical' ? 'border-danger/60 text-danger' : 'border-warning/60 text-warning'}`}>
                  {t(selectedDesk.alert === 'critical' ? 'office.alertCritical' : 'office.alertWarning')}
                  <button type="button" className="ml-2 cursor-pointer underline" onClick={() => useTabsStore.getState().openToolTab('notifications')}>
                    {t('office.openNotifications')}
                  </button>
                </div>
              )}

              {selectedDesk.actors.length === 0 ? (
                <p className="text-subtle mb-3 text-xs">{t('office.deskEmpty')}</p>
              ) : (
                <ul className="mb-3 flex flex-col gap-1.5">
                  {selectedDesk.actors.map((actor) => (
                    <li key={actor.id} className="border-edge bg-input rounded border px-2.5 py-1.5">
                      <div className="flex items-center gap-2">
                        <Figure kind={actor.kind} state={actor.state} />
                        <span className={`min-w-0 flex-1 text-[11px] leading-snug ${actor.state === 'error' ? 'text-danger' : 'text-content'}`}>{describe(actor)}</span>
                        {actor.kind === 'you' && actor.tabId && (
                          <button type="button" className="text-accent-fg shrink-0 cursor-pointer text-[11px] underline" onClick={() => useTabsStore.getState().setActive(actor.tabId!)}>
                            {t('office.goTab')}
                          </button>
                        )}
                      </div>
                      {actor.command && <code className="text-muted mt-1 block font-mono text-[10px] break-all">{actor.command}</code>}
                      {actor.detail && <p className="text-subtle mt-1 text-[10px] leading-snug break-words">{actor.detail}</p>}
                    </li>
                  ))}
                </ul>
              )}

              {selectedDesk.host.protocol === 'ssh' && (
                <Button className="!px-2.5 !py-1 !text-xs" onClick={() => void useTabsStore.getState().openSsh(selectedDesk.host.id)}>
                  {t('office.openTerminal')}
                </Button>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
