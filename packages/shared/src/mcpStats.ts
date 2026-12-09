import { AI_CHAT_CLIENT } from './aiChat'
import type { McpActivityDto, McpActivityOutcome, McpHostAccess } from './mcp'

/**
 * Số liệu đầu trang MCP — đếm từ nhật ký lời gọi mà main giữ (không đo gì thêm). Nhật ký có trần
 * số dòng nên "24 giờ" ở đây là "trong phần nhật ký còn giữ", nơi gọi phải nói đúng như vậy.
 */
export interface McpActivitySummary {
  /** Số lời gọi trong 24 giờ qua. */
  calls24h: number
  /** Client bên ngoài khác nhau đã gọi (trợ lý trong app không tính — nó không nối qua MCP). */
  clients: string[]
  byOutcome: Record<McpActivityOutcome, number>
  /** Lời gọi gần nhất (ms), null nếu nhật ký trống. */
  lastTs: number | null
}

const DAY = 24 * 3600_000

export function summarizeMcpActivity(activity: readonly McpActivityDto[], now: number): McpActivitySummary {
  const byOutcome: Record<McpActivityOutcome, number> = { ok: 0, error: 0, blocked: 0, denied: 0, pending: 0 }
  const clients: string[] = []
  let calls24h = 0
  let lastTs: number | null = null
  for (const entry of activity) {
    byOutcome[entry.outcome]++
    if (now - entry.ts <= DAY) calls24h++
    if (lastTs === null || entry.ts > lastTs) lastTs = entry.ts
    if (entry.client && entry.client !== AI_CHAT_CLIENT && !clients.includes(entry.client)) clients.push(entry.client)
  }
  return { calls24h, clients, byOutcome, lastTs }
}

/**
 * Số lời gọi tới một host chia theo `buckets` khoảng đều nhau trong `windowMs` vừa qua (cũ → mới) —
 * vẽ đường nhỏ cạnh host ở sơ đồ. Lời gọi ngoài cửa sổ hoặc ở tương lai (lệch đồng hồ) bị bỏ.
 */
export function mcpHostSpark(activity: readonly McpActivityDto[], hostId: string, now: number, windowMs: number, buckets: number): number[] {
  const out = new Array<number>(buckets).fill(0)
  const size = windowMs / buckets
  for (const entry of activity) {
    if (entry.hostId !== hostId) continue
    const age = now - entry.ts
    if (age < 0 || age >= windowMs) continue
    out[buckets - 1 - Math.floor(age / size)]!++
  }
  return out
}

/**
 * Đặt một mức cho nhiều host một lúc. Host không chạy lệnh được (không phải SSH) chỉ nhận tối đa
 * `data`; mức `auto` KHÔNG cho đặt hàng loạt — tự chạy lệnh phải là quyết định từng host một.
 * Trả về đúng những host đổi mức (host đã ở mức đó thì bỏ qua).
 */
export function mcpBulkAccess(
  hosts: readonly { id: string; protocol: string }[],
  current: Readonly<Record<string, McpHostAccess>>,
  level: Exclude<McpHostAccess, 'auto'>
): Record<string, McpHostAccess> {
  const changes: Record<string, McpHostAccess> = {}
  for (const host of hosts) {
    const next: McpHostAccess = level === 'ask' && host.protocol !== 'ssh' ? 'data' : level
    if ((current[host.id] ?? 'hidden') !== next) changes[host.id] = next
  }
  return changes
}
