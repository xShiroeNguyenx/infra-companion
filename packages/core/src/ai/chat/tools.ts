import {
  AI_CHAT_CLIENT,
  metricHistoryResolution,
  type AiChatToolOutcome,
  type McpActivityDto,
  type MetricHistoryPointDto
} from '@infra/shared'
import { MCP_NOT_SHARED, MCP_TOOLS, createMcpToolRunner, type McpBackend } from '../../mcp/tools'
import type { ChatToolSpec } from './providers'

/**
 * Bộ công cụ của trợ lý trong app.
 *
 * Năm công cụ đầu chạy qua ĐÚNG runner của MCP server (`createMcpToolRunner`) — cùng bộ lọc lệnh
 * chỉ-đọc, cùng hộp duyệt, cùng che bí mật, cùng nhật ký Hoạt động AI. Khác MCP ở hai chỗ:
 *  · "host được chia sẻ" = host trong cuộc trò chuyện (main đưa vào `access()` với mức `auto`),
 *    không phải danh sách của trang MCP;
 *  · lời gọi CHỜ user trả lời hộp duyệt (người hỏi đang ngồi ngay đó), thay vì trả "đang chờ,
 *    gọi lại" sau 20 giây như với client bên ngoài.
 * Thêm `get_metric_history` — lịch sử metrics app đã ghi, thứ trả lời được "từ lúc nào".
 */

export interface AiChatToolBackend extends McpBackend {
  metricHistory(hostId: string, fromTs: number, toTs: number, res: 1 | 10): MetricHistoryPointDto[]
}

/** Chờ user trả lời hộp duyệt: hộp tự coi là từ chối sau 120 giây, chờ dư một chút. */
export const AI_CHAT_APPROVAL_WAIT_MS = 125_000

export const AI_CHAT_NOT_IN_CHAT =
  'Host not found, or not part of this conversation. A saved host joins the conversation when the user names it — ask the user which host they mean.'

const DESCRIPTIONS: Record<string, string> = {
  list_hosts:
    'List the hosts in this conversation: the host of the terminal the user is working in, plus saved hosts the user named. ' +
    'Returns id, label, group and protocol. Other saved hosts become available only when the user names them.',
  get_monitoring:
    'Latest resource sample (CPU, load, memory, disk, swap, network, TCP connections, top process, service uptimes) for hosts in this ' +
    'conversation that the app is monitoring right now. Hosts without a sample are reported as not monitored.',
  list_events:
    'Alerts, recoveries and markers the app recorded for hosts in this conversation, newest first — what went wrong and when.',
  get_inventory:
    'Facts last collected by the Fleet Inventory tool: OS, kernel, CPU count, memory, root disk, uptime, listening ports, virtualization, ' +
    'pending reboot and software versions. Does not connect to the host. Use it to tailor commands to the OS.',
  run_command:
    'Run ONE read-only shell command on an SSH host in this conversation; returns exit code, stdout and stderr. Well-known read-only ' +
    'commands (cat, tail, grep, ls, df, free, ps, ss, journalctl, systemctl status, docker ps/logs, kubectl get…) run at once. Others ' +
    '(shells, interpreters, database clients, shell variables, files that may hold credentials) open an approval prompt and the call ' +
    'waits for the user’s answer. Commands that write, delete, restart or install are always refused — write those in your answer for ' +
    'the user to run instead. Prefer simple pipelines of plain commands. Secrets in the output are masked; long output is truncated.'
}

const METRIC_HISTORY_TOOL: ChatToolSpec = {
  name: 'get_metric_history',
  description:
    'Monitoring history the app recorded for one host (per-minute averages for the last 48 hours, 10-minute averages for 30 days): ' +
    'load (1-minute load average as % of CPU cores — 100 means every core busy), CPU %, CPU steal %, memory %, root disk %, TCP connections ' +
    'and how often the host answered. Returns min / average / max with the time of each peak, gaps with no data, and a downsampled series. ' +
    'Use it to find WHEN a problem started and whether it is still going on. Only hosts the app has been monitoring have history.',
  parameters: {
    type: 'object',
    properties: {
      host_id: { type: 'string', description: 'Host id from list_hosts.' },
      hours: { type: 'number', description: 'Length of the window in hours (default 6, max 720).' },
      end_hours_ago: { type: 'number', description: 'Window ends this many hours before now (default 0 = now).' }
    },
    required: ['host_id'],
    additionalProperties: false
  }
}

/** Danh sách công cụ gửi model — schema tham số lấy thẳng từ MCP để hai bên không lệch nhau. */
export const AI_CHAT_TOOLS: readonly ChatToolSpec[] = [
  ...MCP_TOOLS.map((t) => ({ name: t.name, description: DESCRIPTIONS[t.name] ?? t.description, parameters: t.inputSchema as Record<string, unknown> })),
  METRIC_HISTORY_TOOL
]

// ── Lịch sử metrics → bản tóm tắt gọn cho model ──────────────────────────────

const FIELDS = [
  ['load_pct', 'loadPct'],
  ['cpu_pct', 'cpuPct'],
  ['steal_pct', 'stealPct'],
  ['mem_pct', 'memPct'],
  ['disk_pct', 'diskPct'],
  ['conns', 'conns']
] as const

const r1 = (n: number): number => Math.round(n * 10) / 10

/** Giờ địa phương kèm múi, vd `2026-12-08T14:05+07:00` — user nghĩ theo giờ của họ, không theo UTC. */
export function isoLocal(ts: number, tzOffsetMin: number): string {
  const d = new Date(ts + tzOffsetMin * 60_000)
  const sign = tzOffsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(tzOffsetMin)
  const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
  return `${d.toISOString().slice(0, 16)}${off}`
}

export function summarizeMetricHistory(
  points: readonly MetricHistoryPointDto[],
  opts: { hostLabel: string; from: number; to: number; res: 1 | 10; tzOffsetMin: number; maxRows?: number }
): Record<string, unknown> {
  const t = (ts: number): string => isoLocal(ts, opts.tzOffsetMin)
  const base = { host: opts.hostLabel, from: t(opts.from), to: t(opts.to), resolution_minutes: opts.res, points: points.length }
  if (points.length === 0) return { ...base, note: 'No history in this window — the app was not monitoring this host then.' }

  const metrics: Record<string, unknown> = {}
  for (const [key, field] of FIELDS) {
    const values = points.filter((p) => p[field] !== null) as Array<MetricHistoryPointDto & Record<typeof field, number>>
    if (values.length === 0) continue
    let peak = values[0]!
    let min = peak[field]
    let sum = 0
    for (const p of values) {
      if (p[field] > peak[field]) peak = p
      if (p[field] < min) min = p[field]
      sum += p[field]
    }
    metrics[key] = { min: r1(min), avg: r1(sum / values.length), max: r1(peak[field]), max_at: t(peak.ts), latest: r1(values[values.length - 1]![field]) }
  }

  // Khoảng không có dữ liệu: app không theo dõi, hoặc không nối được tới host
  const step = opts.res * 60_000
  const gaps: Array<{ from: string; to: string }> = []
  for (let i = 1; i < points.length && gaps.length < 10; i++) {
    if (points[i]!.ts - points[i - 1]!.ts > 3 * step) gaps.push({ from: t(points[i - 1]!.ts + step), to: t(points[i]!.ts) })
  }
  const answered = points.reduce((s, p) => s + p.okRatio, 0) / points.length

  // Chuỗi rút gọn: gom từng nhóm điểm liền nhau, giữ ĐỈNH của nhóm (đỉnh mới là thứ cần thấy)
  const maxRows = opts.maxRows ?? 60
  const size = Math.max(1, Math.ceil(points.length / maxRows))
  const series: Array<Record<string, unknown>> = []
  for (let i = 0; i < points.length; i += size) {
    const group = points.slice(i, i + size)
    const peak = (field: (typeof FIELDS)[number][1]): number | null => {
      const v = group.map((p) => p[field]).filter((x): x is number => x !== null)
      return v.length ? r1(Math.max(...v)) : null
    }
    series.push({ t: t(group[0]!.ts), load: peak('loadPct'), cpu: peak('cpuPct'), steal: peak('stealPct'), mem: peak('memPct'), conns: peak('conns') })
  }

  return {
    ...base,
    answered_pct: r1(answered * 100),
    metrics,
    gaps,
    series_note: size > 1 ? `each row is the peak of ${size} consecutive ${opts.res}-minute points` : `one row per ${opts.res}-minute point`,
    series
  }
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export interface AiChatToolResult {
  text: string
  isError: boolean
  outcome: AiChatToolOutcome
}

/**
 * Hàm chạy công cụ cho MỘT lượt trả lời. `backend.access()` phải trả đúng các host trong cuộc trò
 * chuyện (mức `auto`) — runner MCP dùng nó để quyết host nào được thấy.
 */
export function createAiChatToolRunner(
  backend: AiChatToolBackend,
  opts: { tzOffsetMin: number; approvalWaitMs?: number }
): (name: string, args: Record<string, unknown>) => Promise<AiChatToolResult> {
  // Runner MCP tự ghi nhật ký — bắt lấy kết cục của lời gọi vừa xong để giao diện hiện đúng biểu tượng
  let lastOutcome: AiChatToolOutcome = 'ok'
  const tracked: AiChatToolBackend = {
    ...backend,
    log: (entry) => {
      lastOutcome = entry.outcome
      backend.log(entry)
    }
  }
  const mcp = createMcpToolRunner(tracked, { approvalWaitMs: opts.approvalWaitMs ?? AI_CHAT_APPROVAL_WAIT_MS, chargeApprovalWait: false })

  const metricHistory = (args: Record<string, unknown>): AiChatToolResult => {
    const fail = (text: string, outcome: AiChatToolOutcome = 'error'): AiChatToolResult => ({ text, isError: true, outcome })
    if (!backend.vaultUnlocked()) return fail('The Infra Companion vault is locked. Ask the user to unlock the app, then try again.')
    const access = backend.access()
    const host = backend.hosts().find((h) => h.id === args.host_id && (access[h.id] ?? 'hidden') !== 'hidden')
    if (!host) return fail(AI_CHAT_NOT_IN_CHAT)
    const now = backend.now()
    const hours = Math.min(720, Math.max(0.25, num(args.hours) ?? 6))
    const endAgo = Math.min(720, Math.max(0, num(args.end_hours_ago) ?? 0))
    const to = now - endAgo * 3_600_000
    const from = to - hours * 3_600_000
    const res = metricHistoryResolution(from, to, now)
    const summary = summarizeMetricHistory(backend.metricHistory(host.id, from, to, res), {
      hostLabel: host.label,
      from,
      to,
      res,
      tzOffsetMin: opts.tzOffsetMin
    })
    const entry: McpActivityDto = { ts: now, client: AI_CHAT_CLIENT, tool: 'get_metric_history', hostId: host.id, hostLabel: host.label, outcome: 'ok' }
    try {
      backend.log(entry)
    } catch {
      /* ghi nhật ký hỏng không được làm hỏng câu trả lời */
    }
    return { text: JSON.stringify(summary, null, 1), isError: false, outcome: 'ok' }
  }

  return async (name, args) => {
    if (name === 'get_metric_history') return metricHistory(args)
    lastOutcome = 'ok'
    const result = await mcp(name, args, { client: AI_CHAT_CLIENT })
    const text = result.text === MCP_NOT_SHARED ? AI_CHAT_NOT_IN_CHAT : result.text
    return { text, isError: result.isError === true, outcome: result.isError === true && lastOutcome === 'ok' ? 'error' : lastOutcome }
  }
}
