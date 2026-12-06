import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  buildOffice,
  officeActors,
  officeAlerts,
  officeAlertsAt,
  officeBulkReduce,
  officeCarrying,
  officeHistoryActors,
  officeHistoryBuckets,
  officeHistoryItems,
  officeHistoryLatestBucket,
  officeHistoryWindow,
  officeNextExpiry,
  officeRoute,
  type AppEventDto,
  type McpActivityDto,
  type OfficeActor,
  type OfficeActorKind,
  type OfficeBulkEntry,
  type OfficeDesk,
  type OfficeHistoryItem,
  type OfficeSessionInput,
  type TransferQueueSessionDto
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
/** Xem lại: "job đang chạy" là sai thì — job đó đã chạy xong từ lâu. */
const KIND_KEY_PAST: Record<OfficeActorKind, I18nKey> = { you: 'office.kindYou', ai: 'office.kindAi', job: 'office.kindJobPast' }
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

const HOUR = 3_600_000
/** Các khoảng xem lại. Số ô cố định nên khoảng càng dài thì mỗi ô càng rộng (1 giờ → 75 giây/ô, 7 ngày → 3,5 giờ/ô). */
const RANGES: ReadonlyArray<{ ms: number; key: I18nKey }> = [
  { ms: HOUR, key: 'office.range1h' },
  { ms: 6 * HOUR, key: 'office.range6h' },
  { ms: 24 * HOUR, key: 'office.range24h' },
  { ms: 7 * 24 * HOUR, key: 'office.range7d' }
]
const BUCKETS = 48
/** Cảnh báo nổ ra TRƯỚC khoảng xem lại vẫn có thể còn đỏ trong khoảng đó — đọc lùi thêm chừng này. */
const ALERT_LOOKBACK_MS = 24 * HOUR
/** Danh sách việc ở cột chi tiết: hiện chừng này dòng mới nhất. */
const ITEMS_SHOWN = 150

interface Walker {
  key: string
  actor: OfficeActor
  /** Các điểm dừng theo thứ tự: 'door' hoặc id host. */
  path: string[]
  arriving: boolean
}

interface History {
  from: number
  to: number
  items: OfficeHistoryItem[]
  events: AppEventDto[]
}

/**
 * Hình người 2D vài nét. Ba loại khác nhau ở cái ĐẦU để mù màu vẫn phân biệt được. Hai dấu phụ:
 * cái hộp trên tay = phiên SFTP đang truyền file; tia chớp = lượt lệnh hàng loạt.
 */
function Figure({ kind, state = 'working', size = 18, box, bolt }: { kind: OfficeActorKind; state?: OfficeActor['state']; size?: number; box?: boolean; bolt?: boolean }) {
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
      {box && <rect x="10.6" y="10.4" width="6.4" height="5.2" rx="0.9" fill="#f59e0b" stroke="var(--c-app, #0b0e14)" strokeWidth="0.8" />}
      {bolt && <path d="M3.9 0.6 0.9 5.3h2.2L2.2 8.9l3.9-5.2H3.9z" fill="#fbbf24" stroke="var(--c-app, #0b0e14)" strokeWidth="0.5" strokeLinejoin="round" />}
      {state === 'error' && <circle cx="14.5" cy="3.5" r="2.5" fill="var(--c-danger)" />}
    </svg>
  )
}

function ActorFigure({ actor, size }: { actor: OfficeActor; size?: number }) {
  return <Figure kind={actor.kind} state={actor.state} size={size} box={Boolean(actor.carrying)} bolt={actor.session === 'bulk'} />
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
        <ActorFigure actor={walker.actor} />
      </span>
    </div>
  )
}

function useReducedMotion(): boolean {
  const [reduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  return reduced
}

const two = (n: number): string => String(n).padStart(2, '0')
function clock(ts: number, seconds = false): string {
  const d = new Date(ts)
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`
}
function dayClock(ts: number): string {
  const d = new Date(ts)
  return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${clock(ts)}`
}

/**
 * "Văn phòng hạ tầng": mỗi nhóm host là một phòng, mỗi host một bàn, mỗi việc ĐANG xảy ra là một
 * người ngồi ở bàn đó — phiên terminal/SFTP/VNC của bạn (đang truyền file thì bê thêm cái hộp),
 * lượt lệnh hàng loạt, AI gọi qua MCP, job hẹn giờ đang chạy. Người mới đến đi từ cửa (máy này)
 * tới bàn, ghé gate nếu host nằm sau jump host; xong việc thì đi về.
 *
 * Chế độ **Xem lại** dựng cùng mặt bằng cho một ô thời gian đã qua, từ lịch sử app có lưu: kéo
 * thanh thời gian tới 2 giờ sáng là thấy lúc đó ai đã làm gì ở máy nào. Ở chế độ này không có ai
 * đi lại — đó là ảnh chụp của quá khứ, không phải việc đang diễn ra.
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
  const [bulk, setBulk] = useState<OfficeBulkEntry[]>([])
  const [queues, setQueues] = useState<Record<string, TransferQueueSessionDto>>({})
  const [now, setNow] = useState(() => Date.now())
  const [onlyBusy, setOnlyBusy] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [walkers, setWalkers] = useState<Walker[]>([])
  /** Người đang trên đường tới bàn — chưa vẽ vào ghế cho tới khi đi tới nơi. */
  const [arriving, setArriving] = useState<Set<string>>(() => new Set())
  const [mode, setMode] = useState<'live' | 'replay'>('live')
  const [rangeMs, setRangeMs] = useState(24 * HOUR)
  const [history, setHistory] = useState<History | null>(null)
  const [histBusy, setHistBusy] = useState(false)
  const [histError, setHistError] = useState<string | null>(null)
  const [bucketIdx, setBucketIdx] = useState(0)
  const floorRef = useRef<HTMLDivElement>(null)
  const seen = useRef<Map<string, OfficeActor> | null>(null)
  const walkSeq = useRef(0)
  const histGen = useRef(0)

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
    const offMcp = window.infra.mcp.onActivity((entry) => {
      setMcp((cur) => [...cur, entry].slice(-MCP_KEEP))
      setNow(Date.now())
    })
    // Lệnh hàng loạt: sự kiện từng host của MỌI lượt chạy trong cửa sổ này (kể cả lượt bấm ở tab Bulk)
    const offBulk = window.infra.bulk.onEvent((event) => {
      const at = Date.now()
      setBulk((cur) => officeBulkReduce(cur, event, at))
      setNow(at)
    })
    // Hàng đợi truyền SFTP: phiên nào đang có việc thì người ở bàn đó bê thêm cái hộp
    void window.infra.sftp
      .queueGet()
      .then((snapshot) => {
        if (alive) setQueues(snapshot.sessions)
      })
      .catch(() => undefined)
    const offQueue = window.infra.sftp.onQueue((snapshot) => setQueues(snapshot.sessions))
    return () => {
      alive = false
      histGen.current += 1
      offMcp()
      offBulk()
      offQueue()
    }
  }, [])

  // MỘT timer hẹn đúng lúc người kế tiếp (AI ghé, Bulk nán lại) rời đi — không interval, không ai thì không có timer
  useEffect(() => {
    const ms = officeNextExpiry(mcp, now, bulk)
    if (ms === null) return
    const timer = setTimeout(() => setNow(Date.now()), ms)
    return () => clearTimeout(timer)
  }, [mcp, bulk, now])

  const loadHistory = async (range = rangeMs): Promise<void> => {
    const my = ++histGen.current
    setHistBusy(true)
    setHistError(null)
    const to = Date.now()
    const from = to - range
    try {
      const jobsStore = useJobsStore.getState()
      if (!jobsStore.loaded) await jobsStore.load().catch(() => undefined)
      const jobList = useJobsStore.getState().jobs
      const [commands, connections, calls, pastEvents, runs] = await Promise.all([
        window.infra.commandHistory.list({}),
        window.infra.data.listHistory(2000),
        window.infra.mcp.activity(),
        window.infra.events.list({ since: from - ALERT_LOOKBACK_MS, limit: 5000 }),
        // Một job hỏng lịch sử không được làm hỏng cả màn xem lại
        Promise.all(jobList.map((job) => window.infra.jobs.runs(job.id).catch(() => [])))
      ])
      if (my !== histGen.current) return
      const items = officeHistoryWindow(officeHistoryItems({ commands, connections, mcp: calls, jobs: jobList, jobRuns: runs.flat() }), from, to)
      setHistory({ from, to, items, events: pastEvents })
      setBucketIdx(officeHistoryLatestBucket(officeHistoryBuckets(items, from, to, BUCKETS)))
    } catch (e) {
      if (my === histGen.current) setHistError(e instanceof Error ? e.message : String(e))
    } finally {
      if (my === histGen.current) setHistBusy(false)
    }
  }

  const pickMode = (next: 'live' | 'replay'): void => {
    if (next === mode) return
    setMode(next)
    // Hai chế độ là hai tập người khác hẳn nhau: không ai "vừa đến" hay "vừa đi" khi chuyển qua lại
    seen.current = null
    setWalkers([])
    setArriving(new Set())
    if (next === 'replay') void loadHistory()
    else setNow(Date.now())
  }

  const buckets = useMemo(() => (history ? officeHistoryBuckets(history.items, history.from, history.to, BUCKETS) : []), [history])
  const bucket = buckets[Math.min(bucketIdx, buckets.length - 1)] ?? null
  const bucketItems = useMemo(() => (history && bucket ? officeHistoryWindow(history.items, bucket.from, bucket.to) : []), [history, bucket])
  const replay = mode === 'replay'

  const sessions: OfficeSessionInput[] = []
  for (const tab of tabs) {
    if (tab.kind === 'terminal') {
      for (const pane of tab.panes)
        if (pane.origin?.kind === 'host' && pane.status !== 'exited')
          sessions.push({ id: pane.id, tabId: tab.id, kind: 'terminal', hostId: pane.origin.hostId, connected: pane.status === 'connected' })
    } else if (tab.kind === 'sftp' && tab.sftpHostId) {
      sessions.push({
        id: tab.id,
        tabId: tab.id,
        kind: 'sftp',
        hostId: tab.sftpHostId,
        connected: true,
        carrying: tab.sftpSessionId ? officeCarrying(queues[tab.sftpSessionId]?.summary) : undefined
      })
    } else if (tab.kind === 'vnc' && tab.vncHostId) {
      sessions.push({ id: tab.id, tabId: tab.id, kind: 'vnc', hostId: tab.vncHostId, connected: true })
    }
  }

  const liveActors = officeActors({
    sessions,
    mcp,
    jobs,
    runningJobIds: runningJobs,
    sshHostIds: hosts.filter((h) => h.protocol === 'ssh').map((h) => h.id),
    bulk,
    now
  })
  const actors = replay ? officeHistoryActors(bucketItems) : liveActors
  const alerts = replay ? (history && bucket ? officeAlertsAt(history.events, bucket.to) : new Map()) : officeAlerts(events)
  const floor = buildOffice(hosts, groups, actors, alerts)
  const actorKey = liveActors.map((a) => a.id).join('|')

  // Ai vừa đến, ai vừa đi → cho đi bộ. Lần tính đầu tiên chỉ ghi nhận (người đã ngồi sẵn thì
  // không diễn lại cảnh đi vào mỗi lần mở tab). Đang xem lại thì không ghi nhận gì: lúc quay về
  // "trực tiếp" mốc so sánh là null nên mọi người hiện sẵn ở bàn.
  useEffect(() => {
    if (replay) return
    const prev = seen.current
    const next = new Map(liveActors.map((a) => [a.id, a]))
    seen.current = next
    if (!prev) return
    // Tab đang ẩn (display:none) thì không đo được vị trí và cũng không ai xem
    if (reducedMotion || !floorRef.current || floorRef.current.offsetParent === null) return
    const added = liveActors.filter((a) => !prev.has(a.id) && a.hostId !== null)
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
    // liveActors/hosts/groups được đọc ở thời điểm actorKey đổi — đó chính là lúc cần so
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actorKey, replay])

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
  const hostLabel = (hostId: string | null): string => (hostId ? (hosts.find((h) => h.id === hostId)?.label ?? '?') : '')
  const rooms = floor.rooms
    .map((room) => ({ ...room, desks: onlyBusy ? room.desks.filter((d) => d.actors.length > 0 || d.alert) : room.desks }))
    .filter((room) => room.desks.length > 0)
  const totalPeople = floor.counts.you + floor.counts.ai + floor.counts.job

  const describe = (actor: OfficeActor): string => {
    if (actor.id.startsWith('past:')) {
      const n = actor.count ?? 1
      if (actor.kind === 'you') return t('office.pastYou', { n })
      if (actor.kind === 'ai') return t('office.pastAi', { name: actor.name, n })
      return actor.name ? t('office.pastJob', { name: actor.name, n }) : t('office.pastJobUnnamed', { n })
    }
    if (actor.kind === 'you') {
      if (actor.session === 'bulk')
        return t(actor.finished ? (actor.state === 'error' ? 'office.youBulkFailed' : 'office.youBulkDone') : actor.state === 'waiting' ? 'office.youBulkQueued' : 'office.youBulk')
      if (actor.session === 'sftp' && actor.carrying)
        return actor.carrying.pct === null
          ? t('office.youSftpCarryingNoPct', { files: actor.carrying.files })
          : t('office.youSftpCarrying', { files: actor.carrying.files, pct: actor.carrying.pct })
      return t(actor.session === 'sftp' ? 'office.youSftp' : actor.session === 'vnc' ? 'office.youVnc' : actor.state === 'waiting' ? 'office.youConnecting' : 'office.youTerminal')
    }
    if (actor.kind === 'job') return t('office.jobRunning', { name: actor.name })
    const what = actor.tool ?? ''
    if (actor.state === 'waiting') return t('office.aiWaiting', { name: actor.name, tool: what })
    if (actor.state === 'error') return t('office.aiRefused', { name: actor.name, tool: what })
    return t('office.aiCalled', { name: actor.name, tool: what })
  }

  // Xem lại: việc của bàn đang chọn, hoặc của cả ô khi chưa chọn bàn nào — mới nhất trước
  const listed = replay ? (selectedDesk ? bucketItems.filter((i) => i.hostId === selectedDesk.host.id) : bucketItems) : []
  const listedShown = listed.slice(-ITEMS_SHOWN).reverse()
  const bucketMax = Math.max(1, ...buckets.map((b) => b.counts.you + b.counts.ai + b.counts.job))

  const itemRow = (item: OfficeHistoryItem, withHost: boolean) => (
    <li key={item.id} className="border-edge bg-input rounded border px-2 py-1">
      <div className="flex items-center gap-1.5">
        <Figure kind={item.kind} state={item.ok === false ? 'error' : 'working'} size={14} />
        <span className="text-subtle shrink-0 font-mono text-[10px] tabular-nums">{clock(item.ts, true)}</span>
        <span className="text-muted min-w-0 flex-1 truncate text-[10px]">
          {item.name || t(item.source === 'connect' ? 'office.srcConnect' : 'office.srcYou')}
          {withHost && item.hostId ? ` · ${hostLabel(item.hostId)}` : ''}
        </span>
        {item.ok !== null && <span className={`shrink-0 text-[10px] ${item.ok ? 'text-success' : 'text-danger'}`}>{item.ok ? '✓' : '✗'}</span>}
      </div>
      <code className={`mt-0.5 block font-mono text-[10px] break-all ${item.ok === false ? 'text-danger' : 'text-content'}`}>{item.text}</code>
      {item.detail && <p className="text-subtle mt-0.5 text-[10px] leading-snug break-words">{item.detail}</p>}
    </li>
  )

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @5xl:flex-row @5xl:overflow-hidden">
        {/* ════ Mặt bằng ════ */}
        <div className="min-w-0 p-4 @5xl:flex-1 @5xl:overflow-y-auto">
          <p className="text-muted mb-3 max-w-4xl text-xs leading-relaxed">{t('office.desc')}</p>

          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="border-edge flex overflow-hidden rounded border text-xs" role="tablist">
              {(['live', 'replay'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => pickMode(m)}
                  className={`cursor-pointer px-3 py-1 ${mode === m ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
                >
                  {t(m === 'live' ? 'office.modeLive' : 'office.modeReplay')}
                </button>
              ))}
            </div>
            {KINDS.map((kind) => (
              <span key={kind} className="flex items-center gap-1.5 text-xs">
                <Figure kind={kind} size={16} />
                <span className="text-content font-semibold tabular-nums">{floor.counts[kind]}</span>
                <span className="text-muted">{t((replay ? KIND_KEY_PAST : KIND_KEY)[kind])}</span>
              </span>
            ))}
            <span className="flex items-center gap-1.5 text-xs">
              <span className={`inline-block size-2 rounded-full ${floor.alerts > 0 ? 'bg-danger' : 'bg-edge-strong'}`} />
              <span className={`font-semibold tabular-nums ${floor.alerts > 0 ? 'text-danger' : 'text-content'}`}>{floor.alerts}</span>
              <span className="text-muted">{t(replay ? 'office.alertDesksPast' : 'office.alertDesks')}</span>
            </span>
            <label className="text-muted ml-auto flex cursor-pointer items-center gap-1.5 text-xs">
              <input type="checkbox" checked={onlyBusy} onChange={(e) => setOnlyBusy(e.target.checked)} />
              {t('office.onlyBusy')}
            </label>
          </div>

          {/* ════ Thanh thời gian (xem lại) ════ */}
          {replay && (
            <div className="border-warning/50 bg-input mb-3 rounded border px-3 py-2">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-warning text-[11px] font-medium">{t('office.replayBanner')}</span>
                <div className="border-edge ml-auto flex overflow-hidden rounded border text-[11px]">
                  {RANGES.map((r) => (
                    <button
                      key={r.ms}
                      type="button"
                      aria-pressed={rangeMs === r.ms}
                      onClick={() => {
                        setRangeMs(r.ms)
                        void loadHistory(r.ms)
                      }}
                      className={`cursor-pointer px-2 py-0.5 ${rangeMs === r.ms ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
                    >
                      {t(r.key)}
                    </button>
                  ))}
                </div>
                <Button className="!px-2 !py-0.5 !text-xs" disabled={histBusy} onClick={() => void loadHistory()} title={t('office.replayReload')}>
                  {histBusy ? '…' : '↻'}
                </Button>
              </div>

              {histError && <p className="text-danger mb-2 text-xs">{histError}</p>}
              {!history && <p className="text-subtle py-4 text-center text-xs">{histBusy ? t('office.replayLoading') : ''}</p>}

              {history && (
                <>
                  {/* Mỗi cột = một ô thời gian, chồng theo loại. Bấm cột để xem văn phòng lúc đó. */}
                  <div className="flex h-14 items-end gap-px" role="group" aria-label={t('office.modeReplay')}>
                    {buckets.map((b, i) => {
                      const total = b.counts.you + b.counts.ai + b.counts.job
                      const on = i === bucketIdx
                      return (
                        <button
                          key={b.from}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setBucketIdx(i)}
                          title={`${dayClock(b.from)} – ${clock(b.to)} · ${t('office.replayCount', { n: total })}`}
                          className={`group relative flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end rounded-sm ${on ? 'bg-accent-soft/50' : 'hover:bg-hover'}`}
                        >
                          {b.errors > 0 && <span className="bg-danger absolute top-0 left-1/2 size-1 -translate-x-1/2 rounded-full" />}
                          <span className="flex w-full flex-col-reverse overflow-hidden rounded-sm" style={{ height: total > 0 ? `${Math.max(8, (total / bucketMax) * 82)}%` : 2 }}>
                            {total === 0 ? (
                              <span className="bg-edge h-full w-full" />
                            ) : (
                              KINDS.map((kind) => b.counts[kind] > 0 && <span key={kind} style={{ flex: b.counts[kind], background: KIND_COLOR[kind] }} />)
                            )}
                          </span>
                          <span className={`mt-px h-0.5 w-full rounded-sm ${on ? 'bg-accent' : 'bg-transparent'}`} />
                        </button>
                      )
                    })}
                  </div>
                  <div className="text-subtle mt-0.5 flex justify-between text-[10px] tabular-nums">
                    <span>{dayClock(history.from)}</span>
                    <span>{dayClock(history.to)}</span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Button className="!px-2 !py-0.5 !text-xs" disabled={bucketIdx <= 0} onClick={() => setBucketIdx((i) => Math.max(0, i - 1))} title={t('office.replayPrev')}>
                      ◀
                    </Button>
                    <Button
                      className="!px-2 !py-0.5 !text-xs"
                      disabled={bucketIdx >= buckets.length - 1}
                      onClick={() => setBucketIdx((i) => Math.min(buckets.length - 1, i + 1))}
                      title={t('office.replayNext')}
                    >
                      ▶
                    </Button>
                    {bucket && (
                      <span className="text-content text-xs font-medium tabular-nums">
                        {dayClock(bucket.from)} – {clock(bucket.to)}
                      </span>
                    )}
                    <span className="text-muted text-[11px]">{history.items.length === 0 ? t('office.replayEmpty') : t('office.replayCount', { n: bucketItems.length })}</span>
                  </div>
                </>
              )}
            </div>
          )}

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
                        <ActorFigure actor={actor} />
                        <span className="text-muted max-w-28 truncate text-[10px]">{actor.name}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {rooms.length === 0 && <p className="text-subtle border-edge rounded border px-3 py-10 text-center text-xs">{t(replay ? 'office.replayNobody' : 'office.nobody')}</p>}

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
                                <ActorFigure key={actor.id} actor={actor} size={16} />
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

              {!replay && walkers.map((walker) => <WalkerFigure key={walker.key} walker={walker} floor={floorRef} onDone={walkDone} />)}
            </div>
          )}

          <p className="text-subtle mt-3 max-w-4xl text-[10px] leading-relaxed">{t(replay ? 'office.replayNote' : 'office.note')}</p>
        </div>

        {/* ════ Chi tiết một bàn ════ */}
        <aside className="border-edge shrink-0 border-t p-4 @5xl:w-[340px] @5xl:overflow-y-auto @5xl:border-t-0 @5xl:border-l">
          {!selectedDesk && !replay && <p className="text-subtle text-xs leading-relaxed">{t('office.pickDesk')}</p>}

          {selectedDesk && (
            <>
              <div className="mb-1 flex items-center gap-2">
                <ServerIcon live={selectedDesk.actors.length > 0} size={20} />
                <span className="text-content min-w-0 truncate text-sm font-medium">{selectedDesk.host.label}</span>
              </div>
              <p className="text-subtle mb-3 text-[11px]">{groupName(selectedDesk) || t('office.ungrouped')}</p>

              {selectedDesk.alert && (
                <div className={`mb-3 rounded border px-2.5 py-1.5 text-[11px] ${selectedDesk.alert === 'critical' ? 'border-danger/60 text-danger' : 'border-warning/60 text-warning'}`}>
                  {t(replay ? 'office.alertPast' : selectedDesk.alert === 'critical' ? 'office.alertCritical' : 'office.alertWarning')}
                  <button type="button" className="ml-2 cursor-pointer underline" onClick={() => useTabsStore.getState().openToolTab('notifications')}>
                    {t('office.openNotifications')}
                  </button>
                </div>
              )}

              {selectedDesk.actors.length === 0 ? (
                <p className="text-subtle mb-3 text-xs">{t(replay ? 'office.replayDeskNone' : 'office.deskEmpty')}</p>
              ) : (
                <ul className="mb-3 flex flex-col gap-1.5">
                  {selectedDesk.actors.map((actor) => (
                    <li key={actor.id} className="border-edge bg-input rounded border px-2.5 py-1.5">
                      <div className="flex items-center gap-2">
                        <ActorFigure actor={actor} />
                        <span className={`min-w-0 flex-1 text-[11px] leading-snug ${actor.state === 'error' ? 'text-danger' : 'text-content'}`}>{describe(actor)}</span>
                        {!replay && actor.kind === 'you' && actor.tabId && (
                          <button type="button" className="text-accent-fg shrink-0 cursor-pointer text-[11px] underline" onClick={() => useTabsStore.getState().setActive(actor.tabId!)}>
                            {t('office.goTab')}
                          </button>
                        )}
                      </div>
                      {/* Xem lại: từng việc đã có ở danh sách bên dưới, không lặp lại lệnh ở đây */}
                      {!replay && actor.command && <code className="text-muted mt-1 block font-mono text-[10px] break-all">{actor.command}</code>}
                      {!replay && actor.detail && <p className="text-subtle mt-1 text-[10px] leading-snug break-words">{actor.detail}</p>}
                    </li>
                  ))}
                </ul>
              )}

              {!replay && selectedDesk.host.protocol === 'ssh' && (
                <Button className="!px-2.5 !py-1 !text-xs" onClick={() => void useTabsStore.getState().openSsh(selectedDesk.host.id)}>
                  {t('office.openTerminal')}
                </Button>
              )}
            </>
          )}

          {replay && (
            <>
              <div className="text-subtle mb-1.5 flex items-baseline gap-2 text-[10px] font-semibold tracking-wider uppercase">
                <span>{t(selectedDesk ? 'office.replayDeskItems' : 'office.replayAllItems')}</span>
                <span className="ml-auto font-normal tabular-nums">{listed.length}</span>
              </div>
              {listed.length === 0 ? (
                <p className="text-subtle text-xs leading-relaxed">{history ? t(selectedDesk ? 'office.replayDeskNone' : 'office.replayBucketNone') : ''}</p>
              ) : (
                <ul className="flex flex-col gap-1">{listedShown.map((item) => itemRow(item, !selectedDesk))}</ul>
              )}
              {listed.length > listedShown.length && <p className="text-subtle mt-1.5 text-[10px]">{t('office.replayMore', { n: listed.length - listedShown.length })}</p>}
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
