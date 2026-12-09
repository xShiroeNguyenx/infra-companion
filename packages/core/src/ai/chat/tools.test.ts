import { describe, expect, it, vi } from 'vitest'
import { AI_CHAT_CLIENT, type McpActivityDto, type McpHostAccess, type MetricHistoryPointDto } from '@infra/shared'
import { MCP_TOOLS, type McpExecResult } from '../../mcp/tools'
import { AI_CHAT_NOT_IN_CHAT, AI_CHAT_TOOLS, createAiChatToolRunner, isoLocal, summarizeMetricHistory, type AiChatToolBackend } from './tools'

const NOW = Date.UTC(2026, 11, 8, 7, 0) // 14:00 giờ +07:00
const MIN = 60_000

const HOSTS = [
  { id: 'h1', label: 'app-01', group: 'Production', protocol: 'ssh', hostname: 'app-01.example.com' },
  { id: 'h2', label: 'app-02', group: 'Production', protocol: 'ssh', hostname: '203.0.113.10' },
  { id: 'h9', label: 'app-09', group: null, protocol: 'ssh', hostname: 'app-09.example.com' }
]

function makeBackend(overrides: Partial<AiChatToolBackend> = {}): AiChatToolBackend & { logs: McpActivityDto[] } {
  const logs: McpActivityDto[] = []
  // Cuộc trò chuyện gồm h1 + h2; h9 là host đã lưu nhưng chưa được nhắc tới
  const access: Record<string, McpHostAccess> = { h1: 'auto', h2: 'auto' }
  return {
    logs,
    vaultUnlocked: () => true,
    hosts: () => HOSTS,
    access: () => access,
    latestSample: () => undefined,
    events: () => [],
    inventory: () => [],
    approve: async () => true,
    exec: async (): Promise<McpExecResult> => ({ ok: true, stdout: 'up 3 days\n', stderr: '', code: 0 }),
    log: (entry) => logs.push(entry),
    now: () => NOW,
    metricHistory: () => [],
    ...overrides
  }
}

const point = (minutesAgo: number, loadPct: number | null, extra: Partial<MetricHistoryPointDto> = {}): MetricHistoryPointDto => ({
  ts: NOW - minutesAgo * MIN,
  loadPct,
  cpuPct: 10,
  stealPct: null,
  memPct: 50,
  diskPct: 70,
  conns: 100,
  okRatio: 1,
  ...extra
})

describe('AI_CHAT_TOOLS', () => {
  it('đủ 5 công cụ MCP (schema lấy thẳng từ MCP) + get_metric_history', () => {
    expect(AI_CHAT_TOOLS.map((t) => t.name)).toEqual([...MCP_TOOLS.map((t) => t.name), 'get_metric_history'])
    for (const tool of MCP_TOOLS) {
      expect(AI_CHAT_TOOLS.find((t) => t.name === tool.name)!.parameters).toBe(tool.inputSchema)
    }
    // Mô tả viết cho bối cảnh trong app, không nhắc tới trang chia sẻ của MCP
    for (const tool of AI_CHAT_TOOLS) expect(tool.description).not.toMatch(/shared with MCP/i)
  })
})

describe('isoLocal', () => {
  it('giờ địa phương kèm múi', () => {
    expect(isoLocal(NOW, 420)).toBe('2026-12-08T14:00+07:00')
    expect(isoLocal(NOW, 0)).toBe('2026-12-08T07:00+00:00')
    expect(isoLocal(NOW, -330)).toBe('2026-12-08T01:30-05:30')
  })
})

describe('summarizeMetricHistory', () => {
  const opts = { hostLabel: 'app-01', from: NOW - 60 * MIN, to: NOW, res: 1 as const, tzOffsetMin: 420 }

  it('không có điểm nào → nói rõ là app không theo dõi host lúc đó', () => {
    const s = summarizeMetricHistory([], opts)
    expect(s).toMatchObject({ host: 'app-01', points: 0, from: '2026-12-08T13:00+07:00', to: '2026-12-08T14:00+07:00' })
    expect(String(s.note)).toMatch(/not monitoring/)
  })

  it('min / avg / max kèm giờ đỉnh và giá trị mới nhất; bỏ qua null', () => {
    const points = [point(4, 50), point(3, null), point(2, 300), point(1, 100)]
    const s = summarizeMetricHistory(points, opts) as { metrics: Record<string, Record<string, unknown>> }
    expect(s.metrics.load_pct).toEqual({ min: 50, avg: 150, max: 300, max_at: '2026-12-08T13:58+07:00', latest: 100 })
    // Trường toàn null thì không có mặt
    expect(s.metrics.steal_pct).toBeUndefined()
  })

  it('khoảng trống lớn hơn 3 bước được báo; tỉ lệ trả lời tính trung bình', () => {
    const points = [point(30, 10, { okRatio: 1 }), point(29, 10, { okRatio: 0.5 }), point(10, 10, { okRatio: 0 }), point(9, 10, { okRatio: 0.5 })]
    const s = summarizeMetricHistory(points, opts)
    expect(s.gaps).toEqual([{ from: '2026-12-08T13:32+07:00', to: '2026-12-08T13:50+07:00' }])
    expect(s.answered_pct).toBe(50)
  })

  it('chuỗi dài được gom nhóm, giữ ĐỈNH của nhóm chứ không phải trung bình', () => {
    const points = Array.from({ length: 120 }, (_, i) => point(120 - i, i === 61 ? 900 : 20))
    const s = summarizeMetricHistory(points, { ...opts, from: NOW - 120 * MIN, maxRows: 60 }) as { series: Array<{ load: number }>; series_note: string }
    expect(s.series).toHaveLength(60)
    expect(s.series_note).toMatch(/peak of 2/)
    expect(s.series[30]!.load).toBe(900)
    expect(s.series.filter((r) => r.load === 900)).toHaveLength(1)
  })
})

describe('createAiChatToolRunner', () => {
  const opts = { tzOffsetMin: 420 }

  it('host chưa có trong cuộc trò chuyện → câu nói đúng bối cảnh trong app, không nhắc MCP', async () => {
    const run = createAiChatToolRunner(makeBackend(), opts)
    for (const tool of ['get_monitoring', 'run_command', 'get_metric_history']) {
      const r = await run(tool, { host_id: 'h9', command: 'uptime' })
      expect(r.isError, tool).toBe(true)
      expect(r.text, tool).toBe(AI_CHAT_NOT_IN_CHAT)
    }
  })

  it('list_hosts chỉ trả host trong cuộc trò chuyện, không địa chỉ', async () => {
    const r = await createAiChatToolRunner(makeBackend(), opts)('list_hosts', {})
    const rows = JSON.parse(r.text) as Array<{ id: string }>
    expect(rows.map((h) => h.id)).toEqual(['h1', 'h2'])
    expect(r.text).not.toContain('example.com')
    expect(r.text).not.toContain('203.0.113')
  })

  it('lệnh chỉ-đọc quen thuộc chạy luôn, ghi nhật ký với tên trợ lý trong app', async () => {
    const backend = makeBackend()
    const approve = vi.spyOn(backend, 'approve')
    const r = await createAiChatToolRunner(backend, opts)('run_command', { host_id: 'h1', command: 'uptime' })
    expect(r).toMatchObject({ isError: false, outcome: 'ok' })
    expect(r.text).toContain('up 3 days')
    expect(approve).not.toHaveBeenCalled()
    expect(backend.logs[0]).toMatchObject({ client: AI_CHAT_CLIENT, tool: 'run_command', hostId: 'h1', outcome: 'ok' })
  })

  it('lệnh ghi bị chặn; lệnh lạ hỏi user và kết cục theo câu trả lời', async () => {
    const asked: string[] = []
    let answer = false
    const backend = makeBackend({
      approve: async (q) => {
        asked.push(`${q.client}|${q.command}`)
        return answer
      }
    })
    const run = createAiChatToolRunner(backend, opts)

    const blocked = await run('run_command', { host_id: 'h1', command: 'systemctl restart nginx' })
    expect(blocked).toMatchObject({ isError: true, outcome: 'blocked' })

    const denied = await run('run_command', { host_id: 'h1', command: 'python3 -c "print(1)"' })
    expect(denied).toMatchObject({ isError: true, outcome: 'denied' })
    expect(asked).toEqual([`${AI_CHAT_CLIENT}|python3 -c "print(1)"`])

    answer = true
    const approved = await run('run_command', { host_id: 'h1', command: 'python3 -c "print(2)"' })
    expect(approved).toMatchObject({ isError: false, outcome: 'ok' })
  })

  it('thời gian chờ duyệt KHÔNG trừ vào thời gian chạy lệnh', async () => {
    let clock = NOW
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const backend = makeBackend({
      now: () => clock,
      approve: async () => {
        clock += 90_000 // user đọc hộp duyệt 90 giây
        return true
      },
      exec
    })
    await createAiChatToolRunner(backend, opts)('run_command', { host_id: 'h1', command: 'printenv', timeout_seconds: 40 })
    expect(exec).toHaveBeenCalledWith('h1', 'printenv', expect.objectContaining({ timeoutMs: 40_000 }))
  })

  it('vault khoá → từ chối cả get_metric_history', async () => {
    const metricHistory = vi.fn(() => [])
    const r = await createAiChatToolRunner(makeBackend({ vaultUnlocked: () => false, metricHistory }), opts)('get_metric_history', { host_id: 'h1' })
    expect(r).toMatchObject({ isError: true, outcome: 'error' })
    expect(r.text).toMatch(/locked/)
    expect(metricHistory).not.toHaveBeenCalled()
  })

  it('get_metric_history: mặc định 6 giờ gần nhất ở độ phân giải 1 phút, ghi nhật ký', async () => {
    const metricHistory = vi.fn(() => [point(5, 120)])
    const backend = makeBackend({ metricHistory })
    const r = await createAiChatToolRunner(backend, opts)('get_metric_history', { host_id: 'h1' })
    expect(metricHistory).toHaveBeenCalledWith('h1', NOW - 6 * 3_600_000, NOW, 1)
    const body = JSON.parse(r.text) as Record<string, unknown>
    expect(body).toMatchObject({ host: 'app-01', resolution_minutes: 1, points: 1, to: '2026-12-08T14:00+07:00' })
    expect(backend.logs).toEqual([{ ts: NOW, client: AI_CHAT_CLIENT, tool: 'get_metric_history', hostId: 'h1', hostLabel: 'app-01', outcome: 'ok' }])
  })

  it('get_metric_history: khoảng dài / lùi về quá khứ dùng độ phân giải 10 phút, kẹp giới hạn', async () => {
    const metricHistory = vi.fn(() => [])
    const run = createAiChatToolRunner(makeBackend({ metricHistory }), opts)
    await run('get_metric_history', { host_id: 'h1', hours: 48 })
    expect(metricHistory).toHaveBeenLastCalledWith('h1', NOW - 48 * 3_600_000, NOW, 10)
    await run('get_metric_history', { host_id: 'h1', hours: 5000, end_hours_ago: 2 })
    expect(metricHistory).toHaveBeenLastCalledWith('h1', NOW - 722 * 3_600_000, NOW - 2 * 3_600_000, 10)
    await run('get_metric_history', { host_id: 'h1', hours: 'nonsense' })
    expect(metricHistory).toHaveBeenLastCalledWith('h1', NOW - 6 * 3_600_000, NOW, 1)
  })
})
