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
import type { AppEventDto, BulkRunEvent, GroupDto, HistoryEntry, HostDto, TransferQueueSummaryDto } from './types'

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
      state: entry.outcome === 'pending' ? 'waiting' : entry.outcome === 'ok' ? 'working' : 'error',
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
