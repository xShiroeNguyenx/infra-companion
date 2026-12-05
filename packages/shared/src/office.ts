/**
 * "Văn phòng hạ tầng" — ai đang làm gì trên server nào, NGAY LÚC NÀY, vẽ thành người ngồi ở bàn.
 *
 * Mỗi hình người ứng với đúng MỘT việc đang xảy ra thật mà app biết: một phiên terminal/SFTP/VNC
 * đang mở, một lời gọi của AI qua MCP, một job hẹn giờ đang chạy. Không có nguồn nào thì không có
 * người — màn hình này không bao giờ tự bịa ra hoạt động để trông cho sống.
 *
 * Toàn bộ phần quyết định "ai ngồi đâu, đi đường nào, bàn nào đang báo động" là hàm thuần ở đây
 * (test ở `packages/core/src/office/office.test.ts`); renderer chỉ vẽ và làm chuyển động.
 */
import type { McpActivityDto } from './mcp'
import type { ScheduledJobDto } from './jobs'
import type { AppEventDto, GroupDto, HostDto } from './types'

export type OfficeActorKind = 'you' | 'ai' | 'job'
/** working = đang làm; waiting = đang nối / chờ duyệt; error = lời gọi vừa bị lỗi hoặc bị chặn. */
export type OfficeActorState = 'working' | 'waiting' | 'error'
export type OfficeSessionKind = 'terminal' | 'sftp' | 'vnc'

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
}

/** Một phiên đang mở, rút gọn từ store tab của renderer. */
export interface OfficeSessionInput {
  /** id pane (terminal) hoặc id tab (sftp/vnc). */
  id: string
  tabId: string
  kind: OfficeSessionKind
  hostId: string
  connected: boolean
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
      tabId: s.tabId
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
export function officeNextExpiry(mcp: readonly McpActivityDto[], now: number): number | null {
  let soonest: number | null = null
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
  const latest = new Map<string, AppEventDto>()
  for (const event of events) {
    if (!event.hostId || (event.kind !== 'alert' && event.kind !== 'recover')) continue
    const cur = latest.get(event.hostId)
    if (!cur || event.ts > cur.ts || (event.ts === cur.ts && event.id > cur.id)) latest.set(event.hostId, event)
  }
  const out = new Map<string, OfficeAlert>()
  for (const [hostId, event] of latest) {
    if (event.kind !== 'alert' || event.ackedAt !== null) continue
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
