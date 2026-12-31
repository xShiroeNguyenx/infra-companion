/**
 * "Văn phòng hạ tầng" — ai đang làm gì trên server nào, NGAY LÚC NÀY, vẽ thành người ngồi ở bàn.
 *
 * Mỗi hình người ứng với đúng MỘT việc đang xảy ra thật mà app biết: một phiên terminal/SFTP/VNC
 * đang mở, một lượt lệnh hàng loạt (Bulk) đang chạy, một lời gọi của AI qua MCP, một job hẹn giờ
 * đang chạy. Không có nguồn nào thì không có người — màn hình này không bao giờ tự bịa ra hoạt
 * động để trông cho sống.
 *
 * Phần "xem lại" (cuối file) dựng cùng mặt bằng đó cho một khoảng thời gian ĐÃ QUA, từ những gì
 * app có lưu: lịch sử lệnh, lịch sử kết nối, lượt chạy job, nhật ký MCP và thông báo.
 *
 * Toàn bộ phần quyết định "ai ngồi đâu, đi đường nào, bàn nào đang báo động" là hàm thuần ở đây
 * (test ở `packages/core/src/office/office.test.ts`); renderer chỉ vẽ và làm chuyển động.
 */
import type { CommandHistoryEntry } from './commandHistory'
import type { McpActivityDto } from './mcp'
import type { JobRunDto, ScheduledJobDto } from './jobs'
import type { AppEventDto, BulkRunEvent, GroupDto, HistoryEntry, HostDto, TransferQueueSummaryDto, TunnelRuleDto, TunnelStateDto } from './types'

export type OfficeActorKind = 'you' | 'ai' | 'job'
/** working = đang làm; waiting = đang nối / chờ duyệt; error = lời gọi vừa bị lỗi hoặc bị chặn. */
export type OfficeActorState = 'working' | 'waiting' | 'error'
export type OfficeSessionKind = 'terminal' | 'sftp' | 'vnc' | 'bulk'

/** Phiên SFTP đang truyền file: số file còn lại và phần trăm byte đã xong (null = chưa biết tổng). */
export interface OfficeCarrying {
  files: number
  pct: number | null
}

export interface OfficeActor {
  /** Khoá ổn định qua các lần tính lại — renderer dựa vào nó để biết ai vừa đến, ai vừa đi. */
  id: string
  kind: OfficeActorKind
  /** null = việc không gắn với host nào (AI hỏi danh sách host…) → đứng ở sảnh. */
  hostId: string | null
  state: OfficeActorState
  /** Tên hiện cạnh người: tên client AI, tên job; rỗng với phiên của chính user. */
  name: string
  /** `you`: loại phiên. */
  session?: OfficeSessionKind
  /** `you`: tab đang giữ phiên — để bấm vào người là nhảy tới tab đó. */
  tabId?: string
  /** `ai`: tool vừa gọi và lệnh (đã che bí mật từ main). */
  tool?: string
  command?: string
  detail?: string
  /** `ai`: thời điểm lời gọi. */
  ts?: number
  /** `you` + sftp: đang bê file — vẽ thêm cái hộp trên tay. */
  carrying?: OfficeCarrying
  /** `you` + bulk: lượt này đã chạy xong, người còn nán lại vài giây để kịp thấy kết quả. */
  finished?: boolean
  /** Xem lại: người này đại diện cho bao nhiêu việc trong khoảng đang xem. */
  count?: number
}

/** Một phiên đang mở, rút gọn từ store tab của renderer. */
export interface OfficeSessionInput {
  /** id pane (terminal) hoặc id tab (sftp/vnc). */
  id: string
  tabId: string
  kind: OfficeSessionKind
  hostId: string
  connected: boolean
  /** Chỉ với SFTP: hàng đợi truyền của phiên đang có việc. */
  carrying?: OfficeCarrying
}

/** Một host trong một lượt Bulk — gom từ `BulkRunEvent` bằng `officeBulkReduce`. */
export interface OfficeBulkEntry {
  runId: string
  hostId: string
  phase: BulkRunEvent['phase']
  /** Lúc nhận sự kiện kết thúc; null = còn đang chạy. */
  endedAt: number | null
  ok: boolean
  error?: string
}

/** Lượt Bulk xong rồi còn nán lại bao lâu. Lệnh `uptime` xong trong 200ms — không nán thì không ai kịp thấy bàn nào lỗi. */
export const OFFICE_BULK_LINGER_MS = 6_000

function bulkAlive(entry: OfficeBulkEntry, now: number): boolean {
  return entry.endedAt === null || now - entry.endedAt <= OFFICE_BULK_LINGER_MS
}

/**
 * Cập nhật danh sách Bulk theo một sự kiện mới, đồng thời bỏ các mục đã hết thời gian nán lại.
 * Trả mảng MỚI. Sự kiện đến trễ của một host đã kết thúc không được "hồi sinh" nó thành đang chạy.
 */
export function officeBulkReduce(list: readonly OfficeBulkEntry[], event: BulkRunEvent, now: number): OfficeBulkEntry[] {
  const out = list.filter((e) => bulkAlive(e, now) && !(e.runId === event.runId && e.hostId === event.hostId))
  const prev = list.find((e) => e.runId === event.runId && e.hostId === event.hostId)
  if (prev && prev.endedAt !== null && event.phase !== 'done' && event.phase !== 'error') {
    if (bulkAlive(prev, now)) out.push(prev)
    return out
  }
  const ended = event.phase === 'done' || event.phase === 'error'
  out.push({
    runId: event.runId,
    hostId: event.hostId,
    phase: event.phase,
    endedAt: ended ? (prev?.endedAt ?? now) : null,
    ok: event.phase !== 'error' && (event.code ?? 0) === 0,
    error: event.error
  })
  return out
}

/** Hàng đợi SFTP của một phiên → "đang bê file" hay không. Chỉ tính việc CHƯA xong. */
export function officeCarrying(summary: Pick<TransferQueueSummaryDto, 'queued' | 'running' | 'waiting' | 'bytesDone' | 'bytesTotal'> | undefined): OfficeCarrying | undefined {
  if (!summary) return undefined
  const files = summary.queued + summary.running + summary.waiting
  if (files <= 0) return undefined
  const pct = summary.bytesTotal > 0 ? Math.max(0, Math.min(100, Math.round((summary.bytesDone / summary.bytesTotal) * 100))) : null
  return { files, pct }
}

/** AI "ghé" bàn bao lâu sau một lời gọi. Lời gọi MCP xong trong chớp mắt — không giữ lại thì không ai kịp thấy. */
export const OFFICE_AI_VISIT_MS = 20_000
/** Lời gọi chờ duyệt sống tối đa chừng này (main tự coi là từ chối sau 2 phút). */
export const OFFICE_AI_PENDING_MS = 150_000

function aiAlive(entry: McpActivityDto, now: number): boolean {
  const age = now - entry.ts
  if (age < 0) return true
  return entry.outcome === 'pending' ? age <= OFFICE_AI_PENDING_MS : age <= OFFICE_AI_VISIT_MS
}

function aiState(outcome: McpActivityDto['outcome']): OfficeActorState {
  return outcome === 'pending' ? 'waiting' : outcome === 'ok' ? 'working' : 'error'
}

/**
 * Lời gọi MỚI NHẤT của mỗi cặp (client, host) — một AI gọi dồn dập vào cùng một máy vẫn chỉ là
 * một người ngồi đó, không phải mười người.
 */
function latestAiCalls(activity: readonly McpActivityDto[]): McpActivityDto[] {
  const latest = new Map<string, McpActivityDto>()
  for (const entry of activity) {
    const key = `${entry.client}|${entry.hostId ?? ''}`
    const cur = latest.get(key)
    if (!cur || entry.ts >= cur.ts) latest.set(key, entry)
  }
  return [...latest.values()]
}

export function officeActors(input: {
  sessions: readonly OfficeSessionInput[]
  mcp: readonly McpActivityDto[]
  jobs: readonly ScheduledJobDto[]
  runningJobIds: ReadonlySet<string>
  /** Mọi host SSH — job không khai host (kiểm kê) chạy trên tất cả. */
  sshHostIds: readonly string[]
  /** Các lượt Bulk đang chạy hoặc vừa xong. */
  bulk?: readonly OfficeBulkEntry[]
  now: number
}): OfficeActor[] {
  const out: OfficeActor[] = []

  for (const s of input.sessions) {
    out.push({
      id: `you:${s.kind}:${s.id}`,
      kind: 'you',
      hostId: s.hostId,
      state: s.connected ? 'working' : 'waiting',
      name: '',
      session: s.kind,
      tabId: s.tabId,
      ...(s.carrying ? { carrying: s.carrying } : {})
    })
  }

  for (const entry of input.bulk ?? []) {
    if (!bulkAlive(entry, input.now)) continue
    const finished = entry.endedAt !== null
    out.push({
      id: `you:bulk:${entry.runId}:${entry.hostId}`,
      kind: 'you',
      hostId: entry.hostId,
      state: finished ? (entry.ok ? 'working' : 'error') : entry.phase === 'pending' ? 'waiting' : 'working',
      name: '',
      session: 'bulk',
      ...(finished ? { finished: true } : {}),
      ...(entry.error ? { detail: entry.error } : {})
    })
  }

  for (const entry of latestAiCalls(input.mcp)) {
    if (!aiAlive(entry, input.now)) continue
    out.push({
      id: `ai:${entry.client}:${entry.hostId ?? ''}`,
      kind: 'ai',
      hostId: entry.hostId ?? null,
      state: aiState(entry.outcome),
      name: entry.client,
      tool: entry.tool,
      command: entry.command,
      detail: entry.detail,
      ts: entry.ts
    })
  }

  for (const job of input.jobs) {
    if (!input.runningJobIds.has(job.id)) continue
    const targets = job.hostIds.length > 0 ? job.hostIds : input.sshHostIds
    for (const hostId of targets) out.push({ id: `job:${job.id}:${hostId}`, kind: 'job', hostId, state: 'working', name: job.label })
  }

  return out
}

/**
 * Bao lâu nữa thì có một AI rời đi — để renderer hẹn MỘT timer đúng lúc đó thay vì chạy interval.
 * null = không có AI nào đang ghé, không cần timer.
 */
export function officeNextExpiry(mcp: readonly McpActivityDto[], now: number, bulk: readonly OfficeBulkEntry[] = []): number | null {
  let soonest: number | null = null
  for (const entry of bulk) {
    if (entry.endedAt === null || !bulkAlive(entry, now)) continue
    const left = entry.endedAt + OFFICE_BULK_LINGER_MS - now
    if (soonest === null || left < soonest) soonest = left
  }
  for (const entry of latestAiCalls(mcp)) {
    if (!aiAlive(entry, now)) continue
    const left = entry.ts + (entry.outcome === 'pending' ? OFFICE_AI_PENDING_MS : OFFICE_AI_VISIT_MS) - now
    if (soonest === null || left < soonest) soonest = left
  }
  return soonest === null ? null : Math.max(0, soonest) + 50
}

export type OfficeAlert = 'warning' | 'critical'

/**
 * Bàn nào đang báo động: sự kiện MỚI NHẤT của host là một cảnh báo chưa xác nhận. Một `recover`
 * đến sau, hoặc user bấm xác nhận, là bàn hết đỏ. `info`/`marker` không đổi trạng thái của bàn.
 */
export function officeAlerts(events: readonly AppEventDto[]): Map<string, OfficeAlert> {
  return officeAlertsAt(events, Number.POSITIVE_INFINITY)
}

/**
 * Bàn nào ĐANG báo động tại thời điểm `at`: chỉ xét sự kiện đã xảy ra tới lúc đó, và một lần xác
 * nhận chỉ có hiệu lực nếu nó diễn ra trước `at`. Dùng cho phần xem lại; `at = ∞` là hiện tại.
 */
export function officeAlertsAt(events: readonly AppEventDto[], at: number): Map<string, OfficeAlert> {
  const latest = new Map<string, AppEventDto>()
  for (const event of events) {
    if (event.ts > at) continue
    if (!event.hostId || (event.kind !== 'alert' && event.kind !== 'recover')) continue
    const cur = latest.get(event.hostId)
    if (!cur || event.ts > cur.ts || (event.ts === cur.ts && event.id > cur.id)) latest.set(event.hostId, event)
  }
  const out = new Map<string, OfficeAlert>()
  for (const [hostId, event] of latest) {
    if (event.kind !== 'alert' || (event.ackedAt !== null && event.ackedAt <= at)) continue
    out.set(hostId, event.severity === 'critical' ? 'critical' : 'warning')
  }
  return out
}

/**
 * Đường tới một host: các gate phải đi qua, theo thứ tự. Host không khai jump chain thì thừa kế
 * của nhóm gần nhất có khai (đúng luật kết nối thật). Bỏ id không còn tồn tại và chính host đó.
 */
export function officeRoute(hostId: string, hosts: readonly HostDto[], groups: readonly GroupDto[]): string[] {
  const host = hosts.find((h) => h.id === hostId)
  if (!host) return []
  let chain = host.jumpChain
  if (!chain) {
    const byId = new Map(groups.map((g) => [g.id, g]))
    const seen = new Set<string>()
    let current = host.groupId
    while (current && !seen.has(current)) {
      seen.add(current)
      const group = byId.get(current)
      if (!group) break
      if (group.jumpChain) {
        chain = group.jumpChain
        break
      }
      current = group.parentId
    }
  }
  const known = new Set(hosts.map((h) => h.id))
  return (chain ?? []).filter((id) => id !== hostId && known.has(id))
}

export interface OfficeDesk {
  host: HostDto
  actors: OfficeActor[]
  alert: OfficeAlert | null
}

export interface OfficeRoom {
  /** null = host chưa thuộc nhóm nào. */
  groupId: string | null
  name: string
  color: string | null
  production: boolean
  desks: OfficeDesk[]
  /** Tổng số người trong phòng. */
  people: number
}

export interface OfficeFloor {
  rooms: OfficeRoom[]
  /** Người không gắn với host nào (AI gọi tool cấp fleet). */
  lobby: OfficeActor[]
  counts: Record<OfficeActorKind, number>
  /** Số bàn đang báo động. */
  alerts: number
}

/**
 * Xếp mặt bằng. Thứ tự phòng và bàn KHÔNG phụ thuộc hoạt động (phòng theo tên nhóm, bàn theo tên
 * host): người ta nhớ vị trí bằng mắt, bàn mà nhảy chỗ mỗi lần có ai đến thì sơ đồ hết đọc được.
 * Người gắn với host không còn tồn tại thì bỏ.
 */
export function buildOffice(
  hosts: readonly HostDto[],
  groups: readonly GroupDto[],
  actors: readonly OfficeActor[],
  alerts: ReadonlyMap<string, OfficeAlert>
): OfficeFloor {
  const byHost = new Map<string, OfficeActor[]>()
  const lobby: OfficeActor[] = []
  const known = new Set(hosts.map((h) => h.id))
  const counts: Record<OfficeActorKind, number> = { you: 0, ai: 0, job: 0 }
  for (const actor of actors) {
    if (actor.hostId === null) {
      lobby.push(actor)
      counts[actor.kind] += 1
      continue
    }
    if (!known.has(actor.hostId)) continue
    counts[actor.kind] += 1
    const list = byHost.get(actor.hostId)
    if (list) list.push(actor)
    else byHost.set(actor.hostId, [actor])
  }

  const groupById = new Map(groups.map((g) => [g.id, g]))
  const rooms = new Map<string, OfficeRoom>()
  let alertCount = 0
  for (const host of hosts) {
    const group = host.groupId ? groupById.get(host.groupId) : undefined
    const key = group?.id ?? ''
    let room = rooms.get(key)
    if (!room) {
      room = { groupId: group?.id ?? null, name: group?.name ?? '', color: group?.color ?? null, production: group?.production ?? false, desks: [], people: 0 }
      rooms.set(key, room)
    }
    const deskActors = byHost.get(host.id) ?? []
    const alert = alerts.get(host.id) ?? null
    if (alert) alertCount += 1
    room.desks.push({ host, actors: deskActors, alert })
    room.people += deskActors.length
  }

  const natural = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  const list = [...rooms.values()]
  for (const room of list) room.desks.sort((a, b) => natural(a.host.label, b.host.label))
  list.sort((a, b) => {
    if (a.groupId === null) return 1
    if (b.groupId === null) return -1
    return natural(a.name, b.name)
  })
  return { rooms: list, lobby, counts, alerts: alertCount }
}

// ───────────────────────── Xem lại ─────────────────────────

export type OfficeHistorySource = 'command' | 'connect' | 'ai' | 'job'

/** Một việc đã xảy ra, đã quy về cùng một dạng cho mọi nguồn. */
export interface OfficeHistoryItem {
  /** Khoá ổn định: nguồn + id của bản ghi gốc. */
  id: string
  source: OfficeHistorySource
  kind: OfficeActorKind
  ts: number
  /** `ts` + thời lượng; bằng `ts` khi không biết thời lượng. */
  endTs: number
  /** null = không gắn host (AI gọi tool cấp fleet). */
  hostId: string | null
  /** Tên client AI / tên job; rỗng với việc của chính user. */
  name: string
  /** Lệnh đã chạy, tool đã gọi, hoặc đích kết nối. */
  text: string
  /** null = không biết kết quả (kết nối, lệnh không đọc được mã thoát). */
  ok: boolean | null
  detail?: string
}

/**
 * Gom mọi nguồn lịch sử về một danh sách, cũ trước. Bỏ: lệnh/kết nối không gắn host đã lưu (shell
 * local, quick connect), lời gọi MCP còn đang chờ duyệt (chưa phải việc đã xảy ra), lượt job bị
 * bỏ qua (không chạy trên máy nào).
 */
export function officeHistoryItems(input: {
  commands: readonly CommandHistoryEntry[]
  connections: readonly HistoryEntry[]
  mcp: readonly McpActivityDto[]
  jobs: readonly ScheduledJobDto[]
  jobRuns: readonly JobRunDto[]
}): OfficeHistoryItem[] {
  const out: OfficeHistoryItem[] = []

  for (const c of input.commands) {
    if (!c.hostId) continue
    out.push({
      id: `command:${c.id}`,
      source: 'command',
      kind: 'you',
      ts: c.startedAt,
      endTs: c.startedAt + Math.max(0, c.durationMs),
      hostId: c.hostId,
      name: '',
      text: c.command,
      ok: c.exitCode === null ? null : c.exitCode === 0
    })
  }

  for (const h of input.connections) {
    if (!h.hostId) continue
    out.push({ id: `connect:${h.id}`, source: 'connect', kind: 'you', ts: h.connectedAt, endTs: h.connectedAt, hostId: h.hostId, name: '', text: h.target, ok: null })
  }

  input.mcp.forEach((m, index) => {
    if (m.outcome === 'pending') return
    out.push({
      // Nhật ký MCP không có id — thời điểm + vị trí là đủ ổn định trong một lần tải
      id: `ai:${m.ts}:${index}`,
      source: 'ai',
      kind: 'ai',
      ts: m.ts,
      endTs: m.ts,
      hostId: m.hostId ?? null,
      name: m.client,
      text: m.command ?? m.tool,
      ok: m.outcome === 'ok',
      detail: m.detail
    })
  })

  const jobLabel = new Map(input.jobs.map((j) => [j.id, j.label]))
  for (const run of input.jobRuns) {
    for (const host of run.hosts) {
      out.push({
        id: `job:${run.jobId}:${run.id}:${host.hostId}`,
        source: 'job',
        kind: 'job',
        ts: run.startedAt,
        endTs: run.startedAt + Math.max(0, host.durationMs),
        hostId: host.hostId,
        // Job đã bị xoá thì vẫn còn lượt chạy — giữ lại, chỉ là không còn tên
        name: jobLabel.get(run.jobId) ?? '',
        text: jobLabel.get(run.jobId) ?? run.jobId,
        ok: host.ok,
        detail: host.error ?? undefined
      })
    }
  }

  return out.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
}

export interface OfficeHistoryBucket {
  from: number
  to: number
  counts: Record<OfficeActorKind, number>
  /** Số việc kết thúc lỗi trong ô này. */
  errors: number
}

/**
 * Chia khoảng [from, to) thành `count` ô đều nhau và đếm việc theo loại — dữ liệu cho biểu đồ
 * cột của thanh thời gian. Một việc kéo dài (job chạy 20 phút) được đếm ở MỌI ô nó phủ qua: câu
 * hỏi của màn này là "lúc đó có ai ở máy không", không phải "lúc đó có ai bắt đầu việc không".
 */
export function officeHistoryBuckets(items: readonly OfficeHistoryItem[], from: number, to: number, count: number): OfficeHistoryBucket[] {
  const n = Math.max(1, Math.floor(count))
  const span = Math.max(1, to - from)
  const size = span / n
  const buckets: OfficeHistoryBucket[] = Array.from({ length: n }, (_, i) => ({
    from: Math.round(from + i * size),
    to: Math.round(from + (i + 1) * size),
    counts: { you: 0, ai: 0, job: 0 },
    errors: 0
  }))
  for (const item of items) {
    if (item.endTs < from || item.ts >= to) continue
    const first = Math.max(0, Math.floor((item.ts - from) / size))
    const last = Math.min(n - 1, Math.floor((Math.min(item.endTs, to - 1) - from) / size))
    for (let i = first; i <= last; i++) {
      const bucket = buckets[i]!
      bucket.counts[item.kind] += 1
      if (item.ok === false) bucket.errors += 1
    }
  }
  return buckets
}

/** Các việc phủ qua khoảng [from, to), cũ trước. */
export function officeHistoryWindow(items: readonly OfficeHistoryItem[], from: number, to: number): OfficeHistoryItem[] {
  return items.filter((item) => item.endTs >= from && item.ts < to)
}

/**
 * Việc trong một khoảng → người ngồi ở bàn. Gộp theo (loại, tên, host): bạn gõ 40 lệnh trên một
 * máy trong nửa giờ vẫn là MỘT người ở bàn đó, kèm `count = 40`. Chỉ cần một việc lỗi là người đó
 * mang dấu lỗi; lệnh hiển thị là việc MỚI NHẤT.
 */
export function officeHistoryActors(items: readonly OfficeHistoryItem[]): OfficeActor[] {
  const map = new Map<string, { actor: OfficeActor; latest: number }>()
  for (const item of items) {
    const key = `${item.kind}|${item.name}|${item.hostId ?? ''}`
    const cur = map.get(key)
    if (!cur) {
      map.set(key, {
        latest: item.ts,
        actor: {
          id: `past:${key}`,
          kind: item.kind,
          hostId: item.hostId,
          state: item.ok === false ? 'error' : 'working',
          name: item.name,
          ...(item.kind === 'you' ? { session: 'terminal' as const } : {}),
          ...(item.kind === 'ai' ? { tool: item.text } : { command: item.text }),
          count: 1
        }
      })
      continue
    }
    cur.actor.count = (cur.actor.count ?? 1) + 1
    if (item.ok === false) cur.actor.state = 'error'
    if (item.ts >= cur.latest) {
      cur.latest = item.ts
      if (item.kind === 'ai') cur.actor.tool = item.text
      else cur.actor.command = item.text
    }
  }
  return [...map.values()].map((v) => v.actor)
}

/** Ô gần hiện tại nhất có việc — chỗ thanh thời gian nên đứng khi vừa mở. Không có việc nào → ô cuối. */
export function officeHistoryLatestBucket(buckets: readonly OfficeHistoryBucket[]): number {
  for (let i = buckets.length - 1; i >= 0; i--) {
    const c = buckets[i]!.counts
    if (c.you + c.ai + c.job > 0) return i
  }
  return Math.max(0, buckets.length - 1)
}

// ───────────────────────── Trung tâm điều khiển (bố cục đảo) ─────────────────────────
//
// Bố cục thứ hai của cùng dữ liệu: mỗi nhóm host là một "đảo" quanh máy này, kèm thẻ đếm, thẻ
// agent/job, dòng hoạt động và dải thẻ host. Mọi con số ở đây vẫn chỉ đến từ thứ app thật sự biết;
// thứ không có nguồn (tiến độ của agent, CPU của agent) thì KHÔNG có hàm nào ở đây bịa ra.

/** Một đảo vẽ tối đa chừng này khối máy chủ; nhóm lớn hơn thì vẽ tượng trưng kèm con số. */
export const OFFICE_ISLAND_BLOCKS = 8

function deskRank(desk: OfficeDesk): number {
  if (desk.alert === 'critical') return 0
  if (desk.alert === 'warning') return 1
  return desk.actors.length > 0 ? 2 : 3
}

/**
 * Chọn các máy được vẽ thành khối trên đảo. Nhóm vừa đủ chỗ thì giữ nguyên thứ tự (vị trí ổn
 * định). Nhóm lớn hơn thì máy đang báo động và máy đang có việc được ưu tiên: đảo là hình tượng
 * trưng, nhưng không được che mất máy đang cần nhìn.
 */
export function officeIslandBlocks(desks: readonly OfficeDesk[], max: number = OFFICE_ISLAND_BLOCKS): OfficeDesk[] {
  const cap = Math.max(1, Math.floor(max))
  if (desks.length <= cap) return [...desks]
  return desks
    .map((desk, index) => ({ desk, index }))
    .sort((a, b) => deskRank(a.desk) - deskRank(b.desk) || a.index - b.index)
    .slice(0, cap)
    .sort((a, b) => a.index - b.index)
    .map((e) => e.desk)
}

/** Mỗi hàng tối đa chừng này đảo — nhiều hơn thì thêm hàng, không bóp nhỏ đảo. */
export const OFFICE_ISLANDS_PER_ROW = 5

export interface OfficeIslandStrip {
  width: number
  height: number
  hub: { x: number; y: number }
  /** Mép trái của vùng đảo: đường nối đi từ máy này tới đây rồi mới chạy ngang. */
  laneX: number
  /** Tâm từng đảo, cùng thứ tự với danh sách nhóm; `lane` = cao độ đoạn chạy ngang của đường nối tới nó. */
  spots: Array<{ x: number; y: number; lane: number }>
}

const STRIP_W = 1080
const STRIP_LANE_X = 176
const STRIP_ROW_H = 160
/** Tâm đảo cách đỉnh hàng: chừa chỗ cho nhãn nhóm (cao 80 phía trên tâm). */
const STRIP_TOP = 86

/**
 * Bản dẹt cho Dashboard: máy này ở bên trái, các đảo xếp hàng ngang bên phải, đường nối chạy dưới chân
 * đảo. Đảo giữ nguyên cỡ (nên chữ vẫn đọc được), chỉ bỏ khoảng trống của bố cục toả tròn.
 * Đảo càng xa thì đường càng thấp, nên đường này không cắt ngang chỗ đường kia rẽ lên.
 */
export function officeIslandStrip(count: number): OfficeIslandStrip {
  const n = Math.max(0, Math.floor(count))
  const rows = Math.max(1, Math.ceil(n / OFFICE_ISLANDS_PER_ROW))
  const height = rows * STRIP_ROW_H
  const spots: OfficeIslandStrip['spots'] = []
  for (let r = 0; r < rows; r++) {
    const inRow = Math.floor(n / rows) + (r < n % rows ? 1 : 0)
    const y = r * STRIP_ROW_H + STRIP_TOP
    const pitch = (STRIP_W - STRIP_LANE_X) / Math.max(1, inRow)
    for (let i = 0; i < inRow; i++) spots.push({ x: Math.round(STRIP_LANE_X + pitch * (i + 0.5)), y, lane: y + 53 + i * 4 })
  }
  return { width: STRIP_W, height, hub: { x: 86, y: height / 2 - 18 }, laneX: STRIP_LANE_X, spots }
}

/** Một dãy bàn trong phòng vẽ tối đa chừng này máy; nhóm lớn hơn thì chọn như `officeIslandBlocks`. */
export const OFFICE_ROOM_SEATS = 5

export interface OfficeRoomLayout {
  width: number
  height: number
  wallHeight: number
  /** Bề ngang một chỗ ngồi. */
  slot: number
  /** Góc trên trái mặt bàn của từng nhóm, cùng thứ tự với danh sách đưa vào. */
  desks: Array<{ x: number; y: number; width: number }>
}

const ROOM_SLOT = 78
const ROOM_WALL = 236
const ROOM_MARGIN = 40
const ROOM_GAP = 40
const ROOM_ROW_H = 186
/** Mặt bàn hàng đầu cách chân tường: chừa chỗ cho góc nghỉ và bảng tên nhóm. */
const ROOM_FIRST = 96
/** Từ mặt bàn hàng cuối tới mép dưới phòng (chân ghế + bồn cây). */
const ROOM_BOTTOM = 158
/** Phòng rộng dần theo số nhóm: ít nhóm mà phòng vẫn rộng thì bàn nhỏ xíu giữa sàn trống. */
const ROOM_SIZES: ReadonlyArray<{ width: number; rows: number }> = [
  { width: 940, rows: 2 },
  { width: 1120, rows: 3 },
  { width: 1300, rows: 4 },
  { width: 1500, rows: Number.POSITIVE_INFINITY }
]

function roomRows(widths: readonly number[], room: number): number[][] {
  const rows: number[][] = []
  let used = Number.POSITIVE_INFINITY
  widths.forEach((w, i) => {
    if (used + ROOM_GAP + w > room - 2 * ROOM_MARGIN) {
      rows.push([i])
      used = w
    } else {
      rows[rows.length - 1]!.push(i)
      used += ROOM_GAP + w
    }
  })
  return rows
}

/**
 * Xếp các dãy bàn vào phòng theo hàng, giữ nguyên thứ tự nhóm: vị trí chỉ đổi khi số máy hay số nhóm
 * đổi, không đổi theo hoạt động. `seats` = số máy được vẽ của từng nhóm. Dãy ít máy vẫn rộng bằng hai
 * chỗ để đủ chỗ cho tên nhóm.
 */
export function officeRoomLayout(seats: readonly number[]): OfficeRoomLayout {
  const widths = seats.map((n) => Math.min(OFFICE_ROOM_SEATS, Math.max(2, Math.floor(n))) * ROOM_SLOT + 26)
  const size = ROOM_SIZES.find((s) => roomRows(widths, s.width).length <= s.rows)!
  const rows = roomRows(widths, size.width)
  const desks: OfficeRoomLayout['desks'] = []
  rows.forEach((row, r) => {
    const free = size.width - row.reduce((sum, i) => sum + widths[i]!, 0)
    const gap = free / (row.length + 1)
    let x = gap
    for (const i of row) {
      desks.push({ x: Math.round(x), y: ROOM_WALL + ROOM_FIRST + r * ROOM_ROW_H, width: widths[i]! })
      x += widths[i]! + gap
    }
  })
  return { width: size.width, height: ROOM_WALL + ROOM_FIRST + Math.max(0, rows.length - 1) * ROOM_ROW_H + ROOM_BOTTOM, wallHeight: ROOM_WALL, slot: ROOM_SLOT, desks }
}

export interface OfficeAgent {
  name: string
  /** Các host agent này đang chạm tới (không kể lời gọi cấp fleet). */
  hostIds: string[]
  /** Xấu nhất trong các lời gọi: lỗi > chờ duyệt > đang làm. */
  state: OfficeActorState
  tool?: string
  command?: string
  detail?: string
  /** Số việc mà thẻ này đại diện (xem lại: số lời gọi; trực tiếp: số host đang chạm). */
  count: number
}

const STATE_RANK: Record<OfficeActorState, number> = { error: 0, waiting: 1, working: 2 }

/**
 * Gom người loại AI theo tên client: một agent gọi vào ba máy là MỘT thẻ với ba host. Tool và
 * lệnh hiển thị là của lời gọi mới nhất.
 */
export function officeAgents(actors: readonly OfficeActor[]): OfficeAgent[] {
  const map = new Map<string, { agent: OfficeAgent; latest: number }>()
  for (const actor of actors) {
    if (actor.kind !== 'ai') continue
    const ts = actor.ts ?? 0
    let cur = map.get(actor.name)
    if (!cur) {
      cur = { latest: Number.NEGATIVE_INFINITY, agent: { name: actor.name, hostIds: [], state: 'working', count: 0 } }
      map.set(actor.name, cur)
    }
    const agent = cur.agent
    if (actor.hostId !== null && !agent.hostIds.includes(actor.hostId)) agent.hostIds.push(actor.hostId)
    if (STATE_RANK[actor.state] < STATE_RANK[agent.state]) agent.state = actor.state
    agent.count += actor.count ?? 1
    if (ts >= cur.latest) {
      cur.latest = ts
      agent.tool = actor.tool
      agent.command = actor.command
      agent.detail = actor.detail
    }
  }
  return [...map.values()].map((v) => v.agent).sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Thẻ agent giữ lâu hơn người trên đảo. Một phiên AI gọi MCP thưa thớt (đọc kết quả, nghĩ, rồi
 * mới gọi tiếp), nên nếu thẻ cũng chỉ sống 20 giây như người ngồi bàn thì gần như không bao giờ
 * kịp thấy nó.
 */
export const OFFICE_AGENT_RECENT_MS = 10 * 60_000

export interface OfficeRecentAgent extends OfficeAgent {
  /** Thời điểm lời gọi mới nhất. */
  lastTs: number
  /** Còn đang "ghé" (vừa gọi, hoặc lệnh còn chờ duyệt). false = chỉ còn là "x phút trước". */
  live: boolean
}

/**
 * Các agent đã gọi qua MCP trong `windowMs` vừa qua, mỗi client một thẻ, mới nhất lên đầu.
 * Agent còn đang ghé thì `state` là trạng thái lúc này (xấu nhất trong các máy nó đang ghé), y như
 * người trên đảo. Agent đã rời thì `state` là kết quả lời gọi CUỐI: một lỗi đã được lời gọi thành
 * công sau đó che đi thì không còn đáng báo. Lời chờ duyệt đã quá hạn tính là lỗi vì main đã tự
 * từ chối nó: lệnh đó không chạy.
 */
export function officeRecentAgents(mcp: readonly McpActivityDto[], now: number, windowMs: number = OFFICE_AGENT_RECENT_MS): OfficeRecentAgent[] {
  const byClient = new Map<string, McpActivityDto[]>()
  for (const entry of mcp) {
    if (now - entry.ts > windowMs) continue
    const list = byClient.get(entry.client)
    if (list) list.push(entry)
    else byClient.set(entry.client, [entry])
  }

  const out: OfficeRecentAgent[] = []
  for (const [name, calls] of byClient) {
    const sorted = [...calls].sort((a, b) => b.ts - a.ts)
    const latest = sorted[0]
    const hostIds: string[] = []
    for (const call of sorted) if (call.hostId && !hostIds.includes(call.hostId)) hostIds.push(call.hostId)

    let liveState: OfficeActorState | null = null
    for (const call of latestAiCalls(sorted)) {
      if (!aiAlive(call, now)) continue
      const state = aiState(call.outcome)
      if (liveState === null || STATE_RANK[state] < STATE_RANK[liveState]) liveState = state
    }
    const state = liveState ?? (latest.outcome === 'pending' ? 'error' : aiState(latest.outcome))

    out.push({
      name,
      hostIds,
      state,
      count: sorted.length,
      lastTs: latest.ts,
      live: liveState !== null,
      ...(latest.tool ? { tool: latest.tool } : {}),
      ...(latest.command ? { command: latest.command } : {}),
      ...(latest.detail ? { detail: latest.detail } : {})
    })
  }
  return out.sort((a, b) => Number(b.live) - Number(a.live) || b.lastTs - a.lastTs || a.name.localeCompare(b.name))
}

export interface OfficeJobProgress {
  elapsedMs: number | null
  /** 0–95. null = không có lượt trước để ước lượng. KHÔNG phải tiến độ job báo về. */
  pct: number | null
  /** null khi không ước lượng được, hoặc job đã chạy lâu hơn lượt trước. */
  remainingMs: number | null
}

/**
 * Job không báo tiến độ. Thứ duy nhất có là thời gian đã chạy và thời lượng của lượt TRƯỚC, nên
 * đây là ước lượng — giao diện phải ghi rõ như vậy. Dừng ở 95% khi chạy lâu hơn lượt trước: thanh
 * đầy 100% mà job vẫn chạy là nói dối.
 */
export function officeJobProgress(startedAt: number | null, estimateMs: number | null, now: number): OfficeJobProgress {
  if (startedAt === null) return { elapsedMs: null, pct: null, remainingMs: null }
  const elapsedMs = Math.max(0, now - startedAt)
  if (estimateMs === null || estimateMs <= 0) return { elapsedMs, pct: null, remainingMs: null }
  if (elapsedMs >= estimateMs) return { elapsedMs, pct: 95, remainingMs: null }
  return { elapsedMs, pct: Math.min(95, Math.round((elapsedMs / estimateMs) * 100)), remainingMs: estimateMs - elapsedMs }
}

export interface OfficeResources {
  /** Số máy có mẫu đo dùng được — mọi con số bên dưới chỉ tính trên chừng này máy. */
  hosts: number
  /** Trung bình. */
  cpuPct: number | null
  memPct: number | null
  /** Máy ĐẦY NHẤT, không phải trung bình: đĩa đầy ở một máy là sự cố dù các máy khác còn trống. */
  diskMaxPct: number | null
  /** Tổng. */
  rxKbps: number | null
  txKbps: number | null
}

/** Gộp mẫu đo mới nhất của các máy đang được Monitoring theo dõi. Mẫu lỗi hoặc chưa có thì bỏ. */
export function officeResources(
  samples: ReadonlyArray<{ ok: boolean; cpuPct: number | null; memUsedPct: number | null; diskUsedPct: number | null; netRxKbps: number | null; netTxKbps: number | null } | null>
): OfficeResources {
  const ok = samples.filter((s): s is NonNullable<typeof s> => s !== null && s.ok)
  const nums = (pick: (s: (typeof ok)[number]) => number | null): number[] => ok.map(pick).filter((v): v is number => v !== null && Number.isFinite(v))
  const avg = (list: number[]): number | null => (list.length > 0 ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null)
  const sum = (list: number[]): number | null => (list.length > 0 ? Math.round(list.reduce((a, b) => a + b, 0)) : null)
  const disk = nums((s) => s.diskUsedPct)
  return {
    hosts: ok.length,
    cpuPct: avg(nums((s) => s.cpuPct)),
    memPct: avg(nums((s) => s.memUsedPct)),
    diskMaxPct: disk.length > 0 ? Math.max(...disk) : null,
    rxKbps: sum(nums((s) => s.netRxKbps)),
    txKbps: sum(nums((s) => s.netTxKbps))
  }
}

export type OfficeFeedKind = OfficeActorKind | 'alert' | 'recover'

export interface OfficeFeedItem {
  id: string
  ts: number
  kind: OfficeFeedKind
  hostId: string | null
  /** Tên client AI / tên job / tiêu đề thông báo. */
  name: string
  /** Lệnh, tool, hoặc chi tiết thông báo. */
  text: string
  ok: boolean | null
}

/**
 * Dòng "hoạt động theo thời gian thực": lời gọi MCP, lượt job gần nhất và cảnh báo / phục hồi,
 * MỚI NHẤT TRƯỚC. Mỗi lượt job là một dòng (không tách theo host như phần xem lại). Lời gọi còn
 * chờ duyệt vẫn hiện (ok = null) vì đó là việc đang cần người nhìn.
 */
export function officeFeed(input: {
  mcp: readonly McpActivityDto[]
  jobs: readonly ScheduledJobDto[]
  jobRuns: readonly JobRunDto[]
  events: readonly AppEventDto[]
  limit: number
}): OfficeFeedItem[] {
  const out: OfficeFeedItem[] = []
  input.mcp.forEach((m, index) => {
    out.push({
      id: `ai:${m.ts}:${index}`,
      ts: m.ts,
      kind: 'ai',
      hostId: m.hostId ?? null,
      name: m.client,
      text: m.command ?? m.tool,
      ok: m.outcome === 'pending' ? null : m.outcome === 'ok'
    })
  })
  const jobLabel = new Map(input.jobs.map((j) => [j.id, j.label]))
  for (const run of input.jobRuns) {
    if (run.status === 'skipped') continue
    out.push({
      id: `job:${run.jobId}:${run.id}`,
      ts: run.startedAt + Math.max(0, run.durationMs),
      kind: 'job',
      hostId: run.hosts.length === 1 ? run.hosts[0]!.hostId : null,
      name: jobLabel.get(run.jobId) ?? '',
      text: summarizeHosts(run),
      ok: run.status === 'ok'
    })
  }
  for (const event of input.events) {
    if (event.kind !== 'alert' && event.kind !== 'recover') continue
    out.push({ id: `event:${event.id}`, ts: event.ts, kind: event.kind, hostId: event.hostId, name: event.title, text: event.detail ?? '', ok: event.kind === 'recover' })
  }
  return out.sort((a, b) => b.ts - a.ts || a.id.localeCompare(b.id)).slice(0, Math.max(0, Math.floor(input.limit)))
}

function summarizeHosts(run: JobRunDto): string {
  const failed = run.hosts.filter((h) => !h.ok).length
  return failed > 0 ? `${run.hosts.length - failed}/${run.hosts.length}` : `${run.hosts.length}/${run.hosts.length}`
}

export type OfficeHostFilter = 'all' | 'online' | 'job' | 'you' | 'ai' | 'alert'

/** Một thẻ host có khớp bộ lọc không. `online` là kết quả theo dõi uptime; undefined = không biết. */
export function officeDeskMatches(desk: OfficeDesk, filter: OfficeHostFilter, online?: boolean): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'online':
      return online === true
    case 'alert':
      return desk.alert !== null
    default:
      return desk.actors.some((a) => a.kind === filter)
  }
}

// ---------------------------------------------------------------------------
// Việc chạy nền: tunnel đang mở + phiên truyền file SFTP đang chạy
// (thay cho ô "Job đang chạy" — job do app tự chạy hiếm khi có, còn tunnel/truyền file thì
// kéo dài hàng phút tới hàng giờ nên ô hầu như không trống)
// ---------------------------------------------------------------------------

export interface OfficeTunnel {
  id: string
  hostId: string
  label: string
  type: TunnelRuleDto['type']
  /** Cổng nghe ở phía mở (local với L/D, remote với R). */
  bindPort: number
  /** `host:port` đích; null với SOCKS (D). */
  dest: string | null
  /** `starting` = đang mở dở — hiện màu chờ, không phải xanh. */
  status: 'active' | 'starting'
}

/**
 * Tunnel đang mở hoặc đang mở dở. Tunnel lỗi/dừng không vào (đó không phải "việc đang chạy";
 * lỗi đã có cảnh báo riêng). Đang mở dở xếp sau, rồi theo tên cho thứ tự đứng yên giữa các lần vẽ.
 */
export function officeTunnels(rules: readonly TunnelRuleDto[], states: Readonly<Record<string, Pick<TunnelStateDto, 'status'> | undefined>>): OfficeTunnel[] {
  const out: OfficeTunnel[] = []
  for (const rule of rules) {
    const status = states[rule.id]?.status
    if (status !== 'active' && status !== 'starting') continue
    out.push({
      id: rule.id,
      hostId: rule.hostId,
      label: rule.label,
      type: rule.type,
      bindPort: rule.bindPort,
      dest: rule.type === 'D' || !rule.destHost || rule.destPort == null ? null : `${rule.destHost}:${rule.destPort}`,
      status
    })
  }
  return out.sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
}

export interface OfficeTransfer {
  sessionId: string
  /** Máy của phiên SFTP; null khi không còn tab nào trỏ tới phiên đó. */
  hostId: string | null
  /** File còn trong hàng (đang chạy + chờ). */
  files: number
  /** % theo byte; null khi chưa biết tổng. */
  pct: number | null
  bytesPerSec: number
  etaMs: number | null
  failed: number
}

/**
 * Phiên SFTP đang có file trong hàng. Phiên rảnh (đã xong hết) không vào — kể cả còn file lỗi:
 * lỗi đã hiện ở hàng đợi của tab SFTP, ở đây chỉ là "đang chạy". Xếp theo máy rồi theo phiên.
 */
export function officeTransfers(
  sessions: Readonly<Record<string, { summary: TransferQueueSummaryDto } | undefined>>,
  hostOfSession: Readonly<Record<string, string | undefined>>
): OfficeTransfer[] {
  const out: OfficeTransfer[] = []
  for (const [sessionId, session] of Object.entries(sessions)) {
    const carrying = officeCarrying(session?.summary)
    if (!session || !carrying) continue
    out.push({
      sessionId,
      hostId: hostOfSession[sessionId] ?? null,
      files: carrying.files,
      pct: carrying.pct,
      bytesPerSec: Math.max(0, session.summary.bytesPerSec),
      etaMs: session.summary.etaMs,
      failed: session.summary.failed
    })
  }
  return out.sort((a, b) => (a.hostId ?? '￿').localeCompare(b.hostId ?? '￿') || a.sessionId.localeCompare(b.sessionId))
}
