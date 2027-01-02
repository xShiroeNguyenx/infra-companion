import {
  DAILY_ACTIVITY_KINDS,
  DAILY_SAMPLE_MAX,
  type DailyActivity,
  type DailyActivityEntry,
  type DailyActivityKind,
  type DailyReportStats,
  type DailyWorkStep,
  type McpActivityDto,
  redactCommand
} from '@infra/shared'
import { addWork, commandWork, kindWork, orderWork } from './work'

/**
 * Gộp các lần làm việc thô thành dòng "Hoạt động trong ngày": cùng loại + cùng chi tiết thành một
 * dòng, đếm số lần và gom tên host.
 *
 * Riêng lệnh gõ ở terminal: gộp hết thành MỘT dòng mỗi ngày, chi tiết là vài công cụ dùng nhiều nhất
 * (`mysql, tail, systemctl`). Một dòng cho mỗi chữ đầu lệnh thì danh sách dài vô nghĩa.
 */

const MAX_HOST_LABELS = 50
const MAX_ACTIVITIES = 200
const TOP_TOOLS = 3
/** Mẫu cụ thể giữ lại mỗi dòng hoạt động (lệnh đã che / câu hỏi AI). */
const MAX_SAMPLES = 8

const KIND_SET = new Set<string>(DAILY_ACTIVITY_KINDS)

export function isDailyActivityKind(value: unknown): value is DailyActivityKind {
  return typeof value === 'string' && KIND_SET.has(value)
}

/**
 * Chữ đầu của một lệnh shell — chỉ để biết đã dùng công cụ gì. Bỏ `sudo`, gán biến `A=b`, đường
 * dẫn `/usr/bin/`. Trả null khi chữ đó không giống tên một chương trình (chuỗi dài, nhiều chữ số):
 * có người dán nhầm token vào prompt, và báo cáo thì hay được chép đi.
 */
export function commandTool(command: string): string | null {
  const words = command.trim().split(/\s+/)
  let i = 0
  while (i < words.length) {
    const w = words[i]!
    if (w === 'sudo' || w === 'time' || w === 'nohup' || w === 'exec' || w === 'command' || w === 'env') i++
    else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) i++
    else if (w.startsWith('-') && i > 0) i += /^-[ugCgh]$/.test(w) ? 2 : 1 // cờ của sudo; `-u deploy` ăn luôn đối số
    else break
  }
  const raw = words[i]
  if (!raw) return null
  const base = raw.replace(/^.*\//, '').toLowerCase()
  if (!/^[a-z][a-z0-9._+-]{0,19}$/.test(base)) return null
  if ((base.match(/\d/g) ?? []).length > 3) return null
  return base
}

function addLabels(target: string[], seen: Set<string>, labels: readonly string[]): void {
  for (const label of labels) {
    if (typeof label !== 'string') continue
    const l = label.trim()
    if (!l || seen.has(l) || target.length >= MAX_HOST_LABELS) continue
    seen.add(l)
    target.push(l)
  }
}

/**
 * Ghép nhật ký với nguồn có sẵn. Kết nối terminal có ở cả hai (bảng `history` chỉ giữ lần mới nhất
 * mỗi máy nên nhật ký mới ghi lại từng lần): khung nào nhật ký đã có kết nối thì bỏ bản của `history`,
 * kẻo một lần mở đếm thành hai. Khung trước khi có nhật ký (tạo bù lần đầu) vẫn dùng `history`.
 */
export function mergeDailySources(journal: readonly DailyActivityEntry[], sources: readonly DailyActivityEntry[]): DailyActivityEntry[] {
  const journalHasTerminal = journal.some((e) => e.kind === 'terminal')
  // MCP: nhật ký riêng của MCP (`mcp-activity.json`) có từ trước khi nhật ký báo cáo ghi MCP. Chỉ lấy
  // phần TRƯỚC lần ghi đầu tiên của nhật ký báo cáo, để một lời gọi không bị đếm hai lần.
  const firstJournalMcp = journal.reduce((m, e) => (e.kind === 'mcp' ? Math.min(m, e.ts) : m), Infinity)
  return [
    ...journal,
    ...sources.filter((e) => (e.kind === 'terminal' ? !journalHasTerminal : e.kind === 'mcp' ? e.ts < firstJournalMcp : true))
  ]
}

/** Công cụ MCP chỉ để dò đường (liệt kê máy, xem sơ đồ) — không phải "đã kiểm tra máy nào". */
const MCP_LOOKUP_TOOLS = new Set(['list_hosts', 'get_infra_map', 'impact_of', 'log_work', 'list_skills', 'skill_view', 'propose_skill'])

/** Lời gọi này có phải là "đã kiểm tra một máy" không. `log_work` đã có chỗ riêng là đầu việc. */
export function isMcpWorkTool(tool: string): boolean {
  return !MCP_LOOKUP_TOOLS.has(tool)
}

/**
 * Nhật ký MCP → các lần làm việc: chỉ lời gọi đã chạy thật (`ok` / `error`), bỏ lệnh bị chặn,
 * bị từ chối, còn chờ duyệt, và các lời gọi dò đường. Lệnh qua bộ che thêm một lần cho chắc.
 */
export function mcpActivityEntries(list: readonly McpActivityDto[], start: number, end: number): DailyActivityEntry[] {
  const out: DailyActivityEntry[] = []
  for (const a of list) {
    if (!a || typeof a.ts !== 'number' || a.ts <= start || a.ts > end) continue
    if (a.outcome !== 'ok' && a.outcome !== 'error') continue
    if (!isMcpWorkTool(a.tool) || a.tool.startsWith('setup_')) continue
    const command = typeof a.command === 'string' ? redactCommand(a.command.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).text : ''
    out.push({
      ts: a.ts,
      kind: 'mcp',
      hostLabels: typeof a.hostLabel === 'string' && a.hostLabel.trim() ? [a.hostLabel.trim()] : [],
      detail: typeof a.client === 'string' && a.client.trim() ? a.client.trim().slice(0, 60) : null,
      failed: a.outcome === 'error' ? 1 : 0,
      samples: command ? [command.slice(0, DAILY_SAMPLE_MAX)] : []
    })
  }
  return out
}

/** Loại việc mà mẫu là LỆNH (suy ra việc được); với `ai-chat` mẫu là câu hỏi. */
const COMMAND_SAMPLE_KINDS = new Set<DailyActivityKind>(['commands', 'bulk', 'mcp'])

type Group = DailyActivity & { seen: Set<string>; tools: Map<string, number>; sampleSet: Set<string>; steps: DailyWorkStep[]; kept: string[] }

/**
 * Lọc các lần trong khung (start, end] rồi gộp. Kết quả sắp theo thời điểm bắt đầu.
 *
 * Lệnh gõ ở terminal và lời gọi MCP gộp theo TỪNG HOST (báo cáo kể "trên app-01 đã làm gì"), chi tiết là vài công
 * cụ dùng nhiều nhất. Mỗi dòng giữ vài mẫu cụ thể và danh sách việc suy ra được (`work`).
 */
export function aggregateDailyActivities(
  entries: readonly DailyActivityEntry[],
  window: { start: number; end: number }
): DailyActivity[] {
  const groups = new Map<string, Group>()
  const sorted = entries.filter((e) => !!e && Number.isFinite(e.ts)).sort((x, y) => x.ts - y.ts)
  for (const e of sorted) {
    if (!isDailyActivityKind(e.kind)) continue
    if (e.ts <= window.start || e.ts > window.end) continue
    const count = Math.max(1, Math.floor(e.count ?? 1))
    const failed = Math.min(count, Math.max(0, Math.floor(e.failed ?? 0)))
    const detail = e.kind === 'commands' ? null : (e.detail ?? null)
    const hostKey = e.kind === 'commands' || e.kind === 'terminal' || e.kind === 'mcp' ? (e.hostLabels?.[0] ?? '') : ''
    const key = `${e.kind}\u0000${detail ?? ''}\u0000${hostKey}`
    let g = groups.get(key)
    if (!g) {
      g = {
        kind: e.kind,
        detail,
        firstTs: e.ts,
        lastTs: e.ts,
        count: 0,
        failed: 0,
        hostLabels: [],
        seen: new Set(),
        tools: new Map(),
        sampleSet: new Set(),
        steps: [],
        kept: []
      }
      groups.set(key, g)
      addWork(g.steps, kindWork(e.kind, detail))
    }
    g.firstTs = Math.min(g.firstTs, e.ts)
    g.lastTs = Math.max(g.lastTs, e.ts)
    g.count += count
    g.failed += failed
    addLabels(g.hostLabels, g.seen, e.hostLabels ?? [])
    if (e.kind === 'commands' && e.detail) g.tools.set(e.detail, (g.tools.get(e.detail) ?? 0) + count)
    for (const raw of e.samples ?? []) {
      if (typeof raw !== 'string') continue
      const sample = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, DAILY_SAMPLE_MAX)
      if (!sample) continue
      if (COMMAND_SAMPLE_KINDS.has(e.kind)) addWork(g.steps, commandWork(sample))
      if (!g.sampleSet.has(sample) && g.kept.length < MAX_SAMPLES) {
        g.sampleSet.add(sample)
        g.kept.push(sample)
      }
    }
  }
  const out: DailyActivity[] = []
  for (const g of groups.values()) {
    let detail = g.detail
    if (g.kind === 'commands' && g.tools.size > 0) {
      detail = [...g.tools.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, TOP_TOOLS)
        .map(([tool]) => tool)
        .join(', ')
    }
    out.push({
      kind: g.kind,
      detail,
      firstTs: g.firstTs,
      lastTs: g.lastTs,
      count: g.count,
      failed: g.failed,
      hostLabels: g.hostLabels,
      samples: g.kept,
      work: orderWork(g.steps)
    })
  }
  out.sort((a, b) => a.firstTs - b.firstTs || a.kind.localeCompare(b.kind))
  return out.slice(0, MAX_ACTIVITIES)
}

/** Số liệu đầu báo cáo. */
export function dailyReportStats(activities: readonly DailyActivity[]): DailyReportStats {
  const hosts = new Set<string>()
  let work = 0
  let commands = 0
  let failedCommands = 0
  for (const a of activities) {
    work += 1
    for (const l of a.hostLabels) hosts.add(l)
    if (a.kind === 'commands') {
      commands += a.count
      failedCommands += a.failed
    }
  }
  return { activities: work, hosts: hosts.size, commands, failedCommands }
}

/** Vài loại việc nổi bật nhất (cho dòng phụ trong danh sách lịch sử). */
export function topDailyKinds(activities: readonly DailyActivity[], limit = 3): DailyActivityKind[] {
  const weight = new Map<DailyActivityKind, number>()
  for (const a of activities) {
    // Lệnh gõ tay đếm theo phiên chứ không theo số lệnh, kẻo 200 lệnh lấn hết mọi thứ khác
    const w = a.kind === 'commands' ? 1 : a.count
    weight.set(a.kind, (weight.get(a.kind) ?? 0) + w + a.hostLabels.length * 0.1)
  }
  return [...weight.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([kind]) => kind)
}
