import { describe, expect, it } from 'vitest'
import {
  OFFICE_ISLANDS_PER_ROW,
  officeAgents,
  officeDeskMatches,
  officeFeed,
  officeIslandBlocks,
  officeIslandLayout,
  officeJobProgress,
  officeRecentAgents,
  officeResources,
  OFFICE_AGENT_RECENT_MS,
  type AppEventDto,
  type HostDto,
  type JobRunDto,
  type McpActivityDto,
  type OfficeActor,
  type OfficeDesk,
  type ScheduledJobDto
} from '@infra/shared'

const NOW = 1_800_000_000_000
const MIN = 60_000

function desk(id: string, over: Partial<OfficeDesk> = {}): OfficeDesk {
  return { host: { id, label: id } as HostDto, actors: [], alert: null, ...over }
}

function ai(name: string, hostId: string | null, over: Partial<OfficeActor> = {}): OfficeActor {
  return { id: `ai:${name}:${hostId ?? ''}`, kind: 'ai', hostId, state: 'working', name, ...over }
}

const you: OfficeActor = { id: 'you:terminal:p1', kind: 'you', hostId: 'h1', state: 'working', name: '', session: 'terminal' }

describe('officeIslandBlocks', () => {
  it('giữ nguyên thứ tự khi nhóm vừa đủ chỗ', () => {
    const desks = ['a', 'b', 'c'].map((id) => desk(id))
    expect(officeIslandBlocks(desks, 8).map((d) => d.host.id)).toEqual(['a', 'b', 'c'])
  })

  it('nhóm lớn: máy báo động và máy đang có việc không bị cắt mất', () => {
    const desks = Array.from({ length: 12 }, (_, i) => desk(`h${i}`))
    desks[10] = desk('h10', { alert: 'critical' })
    desks[11] = desk('h11', { actors: [you] })
    const shown = officeIslandBlocks(desks, 4).map((d) => d.host.id)
    expect(shown).toHaveLength(4)
    expect(shown).toContain('h10')
    expect(shown).toContain('h11')
    // Phần còn lại lấy theo thứ tự gốc, và kết quả vẫn xếp theo thứ tự gốc
    expect(shown).toEqual(['h0', 'h1', 'h10', 'h11'])
  })

  it('báo động nghiêm trọng đứng trước cảnh báo, cảnh báo trước máy đang có việc', () => {
    const desks = [desk('busy', { actors: [you] }), desk('warn', { alert: 'warning' }), desk('crit', { alert: 'critical' }), desk('idle')]
    expect(officeIslandBlocks(desks, 1).map((d) => d.host.id)).toEqual(['crit'])
    expect(officeIslandBlocks(desks, 2).map((d) => d.host.id)).toEqual(['warn', 'crit'])
  })
})

describe('officeIslandLayout', () => {
  it('không có nhóm nào thì chỉ còn tâm', () => {
    const layout = officeIslandLayout(0)
    expect(layout.spots).toEqual([])
    expect(layout.hub.x).toBe(layout.width / 2)
  })

  it('5 nhóm chia 3 trên, 2 dưới, tâm nằm giữa hai hàng', () => {
    const layout = officeIslandLayout(5)
    const above = layout.spots.filter((s) => s.y < layout.hub.y)
    const below = layout.spots.filter((s) => s.y > layout.hub.y)
    expect(above).toHaveLength(3)
    expect(below).toHaveLength(2)
  })

  it('không hàng nào quá giới hạn, và mọi đảo nằm trong khung', () => {
    for (const n of [1, 2, 7, 11, 23, 40]) {
      const layout = officeIslandLayout(n)
      expect(layout.spots).toHaveLength(n)
      const rows = new Map<number, number>()
      for (const s of layout.spots) {
        rows.set(s.y, (rows.get(s.y) ?? 0) + 1)
        expect(s.x).toBeGreaterThan(0)
        expect(s.x).toBeLessThan(layout.width)
        expect(s.y).toBeGreaterThan(0)
        expect(s.y).toBeLessThan(layout.height)
        expect(s.y).not.toBe(layout.hub.y)
      }
      for (const inRow of rows.values()) expect(inRow).toBeLessThanOrEqual(OFFICE_ISLANDS_PER_ROW)
    }
  })

  it('các đảo cùng hàng không trùng chỗ', () => {
    const layout = officeIslandLayout(10)
    const keys = new Set(layout.spots.map((s) => `${s.x}|${s.y}`))
    expect(keys.size).toBe(10)
  })

  it('thêm một nhóm ở cuối không đảo thứ tự các nhóm trước trong cùng hàng', () => {
    const a = officeIslandLayout(4)
    // 4 nhóm: 2 trên 2 dưới; nhóm 0 luôn ở hàng trên cùng, bên trái nhất
    expect(a.spots[0]!.y).toBeLessThan(a.hub.y)
    expect(a.spots[0]!.x).toBeLessThan(a.spots[1]!.x)
    expect(a.spots[3]!.y).toBeGreaterThan(a.hub.y)
  })
})

describe('officeAgents', () => {
  it('một agent gọi vào nhiều máy là một thẻ', () => {
    const agents = officeAgents([ai('codex', 'h1', { ts: 1 }), ai('codex', 'h2', { ts: 2, tool: 'run_command', command: 'df -h' }), you])
    expect(agents).toHaveLength(1)
    expect(agents[0]).toMatchObject({ name: 'codex', hostIds: ['h1', 'h2'], count: 2, tool: 'run_command', command: 'df -h' })
  })

  it('trạng thái xấu nhất thắng: lỗi > chờ duyệt > đang làm', () => {
    expect(officeAgents([ai('a', 'h1'), ai('a', 'h2', { state: 'waiting' })])[0]!.state).toBe('waiting')
    expect(officeAgents([ai('a', 'h1', { state: 'waiting' }), ai('a', 'h2', { state: 'error' }), ai('a', 'h3')])[0]!.state).toBe('error')
  })

  it('lời gọi cấp fleet không thêm host nào, nhưng agent vẫn có thẻ', () => {
    const agents = officeAgents([ai('claude-code', null, { tool: 'list_hosts' })])
    expect(agents).toEqual([{ name: 'claude-code', hostIds: [], state: 'working', count: 1, tool: 'list_hosts', command: undefined, detail: undefined }])
  })

  it('xem lại: cộng số lời gọi mà mỗi người đại diện', () => {
    expect(officeAgents([ai('a', 'h1', { count: 6 }), ai('a', 'h2', { count: 3 })])[0]!.count).toBe(9)
  })
})

describe('officeRecentAgents', () => {
  const call = (over: Partial<McpActivityDto>): McpActivityDto => ({ ts: NOW - 3 * MIN, client: 'claude-code', tool: 'run_command', outcome: 'ok', ...over })

  it('agent gọi 3 phút trước vẫn còn thẻ, nhưng không còn "đang ghé"', () => {
    const agents = officeRecentAgents([call({ hostId: 'h1', command: 'ls /etc' })], NOW)
    expect(agents).toHaveLength(1)
    expect(agents[0]).toMatchObject({ name: 'claude-code', hostIds: ['h1'], state: 'working', live: false, lastTs: NOW - 3 * MIN, count: 1, command: 'ls /etc' })
  })

  it('quá cửa sổ 10 phút thì thẻ biến mất; đúng mốc thì còn', () => {
    expect(officeRecentAgents([call({ ts: NOW - OFFICE_AGENT_RECENT_MS - 1 })], NOW)).toEqual([])
    expect(officeRecentAgents([call({ ts: NOW - OFFICE_AGENT_RECENT_MS })], NOW)).toHaveLength(1)
  })

  it('vừa gọi xong thì đang ghé; chờ duyệt còn hạn thì đang ghé ở trạng thái chờ', () => {
    expect(officeRecentAgents([call({ ts: NOW - 5_000 })], NOW)[0]).toMatchObject({ live: true, state: 'working' })
    expect(officeRecentAgents([call({ ts: NOW - 60_000, outcome: 'pending' })], NOW)[0]).toMatchObject({ live: true, state: 'waiting' })
  })

  it('đã rời đi: trạng thái là của lời gọi CUỐI, lỗi cũ đã được che thì không báo nữa', () => {
    const recovered = [call({ ts: NOW - 6 * MIN, outcome: 'denied', hostId: 'h2' }), call({ ts: NOW - 2 * MIN, hostId: 'h1' })]
    expect(officeRecentAgents(recovered, NOW)[0]).toMatchObject({ live: false, state: 'working', hostIds: ['h1', 'h2'], count: 2 })
    const failedLast = [call({ ts: NOW - 6 * MIN }), call({ ts: NOW - 2 * MIN, outcome: 'blocked', detail: 'writes' })]
    expect(officeRecentAgents(failedLast, NOW)[0]).toMatchObject({ live: false, state: 'error', detail: 'writes' })
  })

  it('lời chờ duyệt quá hạn tính là lỗi (main đã tự từ chối, lệnh không chạy)', () => {
    expect(officeRecentAgents([call({ ts: NOW - 4 * MIN, outcome: 'pending' })], NOW)[0]).toMatchObject({ live: false, state: 'error' })
  })

  it('đang ghé: trạng thái xấu nhất trong các máy đang ghé, không bị lời gọi cũ kéo theo', () => {
    const calls = [
      call({ ts: NOW - 5 * MIN, outcome: 'error', hostId: 'h3' }),
      call({ ts: NOW - 10_000, outcome: 'pending', hostId: 'h1' }),
      call({ ts: NOW - 5_000, hostId: 'h2' })
    ]
    expect(officeRecentAgents(calls, NOW)[0]).toMatchObject({ live: true, state: 'waiting', hostIds: ['h2', 'h1', 'h3'] })
  })

  it('mỗi client một thẻ; đang ghé lên trước, rồi tới mới nhất', () => {
    const agents = officeRecentAgents(
      [call({ client: 'a', ts: NOW - 1 * MIN }), call({ client: 'b', ts: NOW - 8 * MIN }), call({ client: 'c', ts: NOW - 3_000 }), call({ client: 'a', ts: NOW - 4 * MIN })],
      NOW
    )
    expect(agents.map((a) => [a.name, a.live, a.count])).toEqual([
      ['c', true, 1],
      ['a', false, 2],
      ['b', false, 1]
    ])
  })

  it('lời gọi cấp fleet vẫn có thẻ, không thêm host', () => {
    expect(officeRecentAgents([call({ tool: 'list_hosts' })], NOW)[0]).toMatchObject({ hostIds: [], tool: 'list_hosts' })
  })
})

describe('officeJobProgress', () => {
  it('không biết lúc bắt đầu thì không có gì để nói', () => {
    expect(officeJobProgress(null, 60_000, NOW)).toEqual({ elapsedMs: null, pct: null, remainingMs: null })
  })

  it('không có lượt trước thì chỉ có thời gian đã chạy', () => {
    expect(officeJobProgress(NOW - 30_000, null, NOW)).toEqual({ elapsedMs: 30_000, pct: null, remainingMs: null })
    expect(officeJobProgress(NOW - 30_000, 0, NOW).pct).toBeNull()
  })

  it('ước lượng theo lượt trước', () => {
    expect(officeJobProgress(NOW - 30_000, 120_000, NOW)).toEqual({ elapsedMs: 30_000, pct: 25, remainingMs: 90_000 })
  })

  it('chạy lâu hơn lượt trước: dừng ở 95%, không báo thời gian còn lại', () => {
    expect(officeJobProgress(NOW - 300_000, 120_000, NOW)).toEqual({ elapsedMs: 300_000, pct: 95, remainingMs: null })
    expect(officeJobProgress(NOW - 119_000, 120_000, NOW).pct).toBe(95)
  })
})

describe('officeResources', () => {
  const sample = (over: Partial<Parameters<typeof officeResources>[0][number] & object>) => ({ ok: true, cpuPct: null, memUsedPct: null, diskUsedPct: null, netRxKbps: null, netTxKbps: null, ...over })

  it('không có mẫu nào thì mọi thứ là null, không phải 0', () => {
    expect(officeResources([null, sample({ ok: false, cpuPct: 90 })])).toEqual({ hosts: 0, cpuPct: null, memPct: null, diskMaxPct: null, rxKbps: null, txKbps: null })
  })

  it('CPU và RAM lấy trung bình, đĩa lấy máy đầy nhất, mạng lấy tổng', () => {
    const r = officeResources([
      sample({ cpuPct: 20, memUsedPct: 40, diskUsedPct: 30, netRxKbps: 100, netTxKbps: 10 }),
      sample({ cpuPct: 60, memUsedPct: 80, diskUsedPct: 91, netRxKbps: 300, netTxKbps: 30 })
    ])
    expect(r).toEqual({ hosts: 2, cpuPct: 40, memPct: 60, diskMaxPct: 91, rxKbps: 400, txKbps: 40 })
  })

  it('lần đo đầu chưa có CPU: máy vẫn được đếm, CPU tính trên các máy đã có số', () => {
    const r = officeResources([sample({ cpuPct: null, memUsedPct: 50 }), sample({ cpuPct: 30, memUsedPct: 70 })])
    expect(r.hosts).toBe(2)
    expect(r.cpuPct).toBe(30)
    expect(r.memPct).toBe(60)
  })
})

describe('officeFeed', () => {
  const job = { id: 'j1', label: 'Nightly backup' } as ScheduledJobDto
  const run = (id: number, over: Partial<JobRunDto>): JobRunDto => ({
    id,
    jobId: 'j1',
    startedAt: NOW - 10 * MIN,
    durationMs: 60_000,
    status: 'ok',
    skipReason: null,
    hosts: [
      { hostId: 'h1', ok: true, durationMs: 1 },
      { hostId: 'h2', ok: true, durationMs: 1 }
    ] as JobRunDto['hosts'],
    ...over
  })
  const call = (over: Partial<McpActivityDto>): McpActivityDto => ({ ts: NOW - 5 * MIN, client: 'codex', tool: 'run_command', outcome: 'ok', ...over })
  const event = (id: number, over: Partial<AppEventDto>): AppEventDto =>
    ({ id, ts: NOW - 2 * MIN, kind: 'alert', source: 'monitor', severity: 'critical', hostId: 'h1', title: 'Disk 95%', detail: '/var', ackedAt: null, ...over }) as AppEventDto

  it('mới nhất trước, gộp cả ba nguồn', () => {
    const feed = officeFeed({ mcp: [call({ command: 'df -h', hostId: 'h1' })], jobs: [job], jobRuns: [run(1, {})], events: [event(1, {})], limit: 10 })
    expect(feed.map((f) => f.kind)).toEqual(['alert', 'ai', 'job'])
    expect(feed[1]).toMatchObject({ name: 'codex', text: 'df -h', ok: true, hostId: 'h1' })
    expect(feed[2]).toMatchObject({ name: 'Nightly backup', text: '2/2', ok: true, hostId: null, ts: NOW - 9 * MIN })
  })

  it('lượt job lỗi nêu số máy thành công trên tổng; lượt bị bỏ qua không hiện', () => {
    const failed = run(2, { status: 'failed', hosts: [{ hostId: 'h1', ok: false, durationMs: 1 }] as JobRunDto['hosts'] })
    const feed = officeFeed({ mcp: [], jobs: [job], jobRuns: [failed, run(3, { status: 'skipped', hosts: [] })], events: [], limit: 10 })
    expect(feed).toHaveLength(1)
    expect(feed[0]).toMatchObject({ text: '0/1', ok: false, hostId: 'h1' })
  })

  it('lời gọi chờ duyệt vẫn hiện với kết quả chưa biết; phục hồi là tin tốt; info và marker bị bỏ', () => {
    const feed = officeFeed({
      mcp: [call({ outcome: 'pending' })],
      jobs: [],
      jobRuns: [],
      events: [event(1, { kind: 'recover' }), event(2, { kind: 'info' as AppEventDto['kind'] }), event(3, { kind: 'marker' as AppEventDto['kind'] })],
      limit: 10
    })
    expect(feed.map((f) => [f.kind, f.ok])).toEqual([
      ['recover', true],
      ['ai', null]
    ])
  })

  it('cắt theo giới hạn sau khi đã sắp xếp', () => {
    const calls = Array.from({ length: 5 }, (_, i) => call({ ts: NOW - i * MIN, tool: `t${i}` }))
    const feed = officeFeed({ mcp: calls, jobs: [], jobRuns: [], events: [], limit: 2 })
    expect(feed.map((f) => f.text)).toEqual(['t0', 't1'])
  })
})

describe('officeDeskMatches', () => {
  const busy = desk('h1', { actors: [you, ai('codex', 'h1')], alert: 'warning' })
  const idle = desk('h2')

  it('lọc theo loại người và báo động', () => {
    expect(officeDeskMatches(busy, 'you')).toBe(true)
    expect(officeDeskMatches(busy, 'ai')).toBe(true)
    expect(officeDeskMatches(busy, 'job')).toBe(false)
    expect(officeDeskMatches(busy, 'alert')).toBe(true)
    expect(officeDeskMatches(idle, 'alert')).toBe(false)
    expect(officeDeskMatches(idle, 'all')).toBe(true)
  })

  it('"online" chỉ đúng khi theo dõi uptime nói vậy; không biết thì không tính là online', () => {
    expect(officeDeskMatches(idle, 'online', true)).toBe(true)
    expect(officeDeskMatches(idle, 'online', false)).toBe(false)
    expect(officeDeskMatches(idle, 'online')).toBe(false)
  })
})
