import { describe, expect, it } from 'vitest'
import {
  OFFICE_AI_PENDING_MS,
  OFFICE_AI_VISIT_MS,
  buildOffice,
  officeActors,
  officeAlerts,
  officeNextExpiry,
  officeRoute,
  type AppEventDto,
  type GroupDto,
  type HostDto,
  type McpActivityDto,
  type OfficeActor,
  type ScheduledJobDto
} from '@infra/shared'

const NOW = 1_800_000_000_000

function host(id: string, label: string, over: Partial<HostDto> = {}): HostDto {
  return { id, label, groupId: null, protocol: 'ssh', jumpChain: null, ...over } as HostDto
}

function group(id: string, name: string, over: Partial<GroupDto> = {}): GroupDto {
  return { id, name, parentId: null, jumpChain: null, color: null, production: false, ...over } as GroupDto
}

function call(over: Partial<McpActivityDto>): McpActivityDto {
  return { ts: NOW - 1000, client: 'claude-code', tool: 'run_command', hostId: 'h1', outcome: 'ok', ...over }
}

function job(id: string, hostIds: string[]): ScheduledJobDto {
  return { id, label: `job ${id}`, hostIds } as ScheduledJobDto
}

function event(id: number, over: Partial<AppEventDto>): AppEventDto {
  return { id, ts: NOW - 60_000 + id, kind: 'alert', source: 'monitor', severity: 'warning', hostId: 'h1', title: 't', detail: null, ackedAt: null, ...over } as AppEventDto
}

const NONE = { sessions: [], mcp: [], jobs: [], runningJobIds: new Set<string>(), sshHostIds: [], now: NOW }

describe('officeActors', () => {
  it('không có nguồn nào thì không có người nào', () => {
    expect(officeActors(NONE)).toEqual([])
  })

  it('mỗi phiên đang mở là một người; phiên đang nối thì ở trạng thái chờ', () => {
    const actors = officeActors({
      ...NONE,
      sessions: [
        { id: 'pane-1', tabId: 'tab-1', kind: 'terminal', hostId: 'h1', connected: true },
        { id: 'pane-2', tabId: 'tab-1', kind: 'terminal', hostId: 'h1', connected: false },
        { id: 'tab-3', tabId: 'tab-3', kind: 'sftp', hostId: 'h2', connected: true }
      ]
    })
    expect(actors.map((a) => [a.id, a.hostId, a.state, a.session])).toEqual([
      ['you:terminal:pane-1', 'h1', 'working', 'terminal'],
      ['you:terminal:pane-2', 'h1', 'waiting', 'terminal'],
      ['you:sftp:tab-3', 'h2', 'working', 'sftp']
    ])
    expect(actors[0]?.tabId).toBe('tab-1')
  })

  it('AI gọi dồn dập vào cùng một máy vẫn chỉ là MỘT người, mang lời gọi mới nhất', () => {
    const actors = officeActors({
      ...NONE,
      mcp: [call({ ts: NOW - 9000, command: 'df -h' }), call({ ts: NOW - 500, command: 'uptime' }), call({ ts: NOW - 4000, command: 'free -m' })]
    })
    expect(actors).toHaveLength(1)
    expect(actors[0]).toMatchObject({ id: 'ai:claude-code:h1', kind: 'ai', name: 'claude-code', command: 'uptime', state: 'working' })
  })

  it('hai client, hoặc cùng client trên hai máy, là những người khác nhau', () => {
    const actors = officeActors({ ...NONE, mcp: [call({}), call({ client: 'codex' }), call({ hostId: 'h2' })] })
    expect(actors.map((a) => a.id).sort()).toEqual(['ai:claude-code:h1', 'ai:claude-code:h2', 'ai:codex:h1'])
  })

  it('AI rời đi sau thời gian ghé; lời gọi chờ duyệt thì ở lại lâu hơn', () => {
    const old = call({ ts: NOW - OFFICE_AI_VISIT_MS - 1 })
    expect(officeActors({ ...NONE, mcp: [old] })).toEqual([])
    const pending = call({ ts: NOW - OFFICE_AI_VISIT_MS - 1, outcome: 'pending' })
    expect(officeActors({ ...NONE, mcp: [pending] })[0]?.state).toBe('waiting')
    const stale = call({ ts: NOW - OFFICE_AI_PENDING_MS - 1, outcome: 'pending' })
    expect(officeActors({ ...NONE, mcp: [stale] })).toEqual([])
  })

  it('lời gọi bị chặn / từ chối / lỗi hiện ở trạng thái lỗi; tool cấp fleet đứng ở sảnh', () => {
    for (const outcome of ['error', 'blocked', 'denied'] as const)
      expect(officeActors({ ...NONE, mcp: [call({ outcome })] })[0]?.state).toBe('error')
    const lobby = officeActors({ ...NONE, mcp: [call({ hostId: undefined, tool: 'list_hosts' })] })
    expect(lobby[0]).toMatchObject({ hostId: null, tool: 'list_hosts' })
  })

  it('job chỉ hiện khi ĐANG chạy; job không khai host thì chạy trên mọi host SSH', () => {
    const jobs = [job('a', ['h1', 'h2']), job('b', []), job('c', ['h3'])]
    const actors = officeActors({ ...NONE, jobs, runningJobIds: new Set(['a', 'b']), sshHostIds: ['h1', 'h9'] })
    expect(actors.map((a) => a.id)).toEqual(['job:a:h1', 'job:a:h2', 'job:b:h1', 'job:b:h9'])
    expect(actors[0]).toMatchObject({ kind: 'job', name: 'job a', state: 'working' })
  })
})

describe('officeNextExpiry', () => {
  it('không có AI nào đang ghé thì không cần timer', () => {
    expect(officeNextExpiry([], NOW)).toBeNull()
    expect(officeNextExpiry([call({ ts: NOW - OFFICE_AI_VISIT_MS - 5 })], NOW)).toBeNull()
  })

  it('trả về lúc người rời đi SỚM NHẤT (cộng một chút để chắc đã hết hạn)', () => {
    const ms = officeNextExpiry([call({ ts: NOW - 5000 }), call({ client: 'codex', ts: NOW - 15_000 })], NOW)
    expect(ms).toBe(OFFICE_AI_VISIT_MS - 15_000 + 50)
  })

  it('chỉ tính lời gọi mới nhất của mỗi (client, host)', () => {
    const ms = officeNextExpiry([call({ ts: NOW - 19_000 }), call({ ts: NOW - 1000 })], NOW)
    expect(ms).toBe(OFFICE_AI_VISIT_MS - 1000 + 50)
  })
})

describe('officeAlerts', () => {
  it('cảnh báo chưa xác nhận làm bàn báo động, theo mức', () => {
    const alerts = officeAlerts([event(1, {}), event(2, { hostId: 'h2', severity: 'critical' })])
    expect([...alerts]).toEqual([
      ['h1', 'warning'],
      ['h2', 'critical']
    ])
  })

  it('recover đến sau, hoặc đã xác nhận, thì hết báo động', () => {
    expect(officeAlerts([event(1, {}), event(2, { kind: 'recover' })]).size).toBe(0)
    expect(officeAlerts([event(1, { ackedAt: NOW })]).size).toBe(0)
    // cảnh báo lại nổ SAU khi đã recover
    expect(officeAlerts([event(1, {}), event(2, { kind: 'recover' }), event(3, { severity: 'critical' })]).get('h1')).toBe('critical')
  })

  it('không phụ thuộc thứ tự mảng (store giữ mới → cũ); info/marker và sự kiện không có host bị bỏ qua', () => {
    expect(officeAlerts([event(2, { kind: 'recover' }), event(1, {})]).size).toBe(0)
    expect(officeAlerts([event(1, {}), event(2, { kind: 'info' }), event(3, { kind: 'marker' })]).get('h1')).toBe('warning')
    expect(officeAlerts([event(1, { hostId: null })]).size).toBe(0)
  })
})

describe('officeRoute', () => {
  const hosts = [host('gate', 'gate-01'), host('h1', 'app-01', { jumpChain: ['gate'] }), host('h2', 'app-02', { groupId: 'g-child' }), host('h3', 'app-03')]
  const groups = [group('g-root', 'Production', { jumpChain: ['gate'] }), group('g-child', 'Prod cluster', { parentId: 'g-root' })]

  it('lấy jump chain của host, không có thì thừa kế nhóm gần nhất có khai', () => {
    expect(officeRoute('h1', hosts, groups)).toEqual(['gate'])
    expect(officeRoute('h2', hosts, groups)).toEqual(['gate'])
    expect(officeRoute('h3', hosts, groups)).toEqual([])
    expect(officeRoute('missing', hosts, groups)).toEqual([])
  })

  it('bỏ gate không còn tồn tại và chính host đó; không lặp vô hạn khi nhóm trỏ vòng', () => {
    const odd = [host('h1', 'app-01', { jumpChain: ['ghost', 'h1', 'gate'] }), host('gate', 'gate-01'), host('h4', 'app-04', { groupId: 'a' })]
    expect(officeRoute('h1', odd, [])).toEqual(['gate'])
    const loop = [group('a', 'A', { parentId: 'b' }), group('b', 'B', { parentId: 'a' })]
    expect(officeRoute('h4', odd, loop)).toEqual([])
  })
})

describe('buildOffice', () => {
  const groups = [group('g2', 'Staging'), group('g1', 'Production', { production: true, color: '#ff0000' })]
  const hosts = [host('h10', 'app-10', { groupId: 'g1' }), host('h2', 'app-2', { groupId: 'g1' }), host('s1', 'web-01', { groupId: 'g2' }), host('x', 'gate-01')]
  const actor = (id: string, kind: OfficeActor['kind'], hostId: string | null): OfficeActor => ({ id, kind, hostId, state: 'working', name: '' })

  it('phòng theo tên nhóm, host chưa có nhóm đứng cuối; bàn theo tên tự nhiên (app-2 trước app-10)', () => {
    const floor = buildOffice(hosts, groups, [], new Map())
    expect(floor.rooms.map((r) => r.name)).toEqual(['Production', 'Staging', ''])
    expect(floor.rooms[0]?.desks.map((d) => d.host.label)).toEqual(['app-2', 'app-10'])
    expect(floor.rooms[0]).toMatchObject({ production: true, color: '#ff0000', people: 0 })
    expect(floor.rooms[2]?.groupId).toBeNull()
  })

  it('thứ tự phòng và bàn KHÔNG đổi khi có người đến', () => {
    const empty = buildOffice(hosts, groups, [], new Map())
    const busy = buildOffice(hosts, groups, [actor('a', 'you', 's1'), actor('b', 'ai', 'h10')], new Map([['x', 'critical' as const]]))
    const order = (f: typeof empty): string[] => f.rooms.flatMap((r) => r.desks.map((d) => d.host.id))
    expect(order(busy)).toEqual(order(empty))
  })

  it('xếp người vào bàn, đếm theo loại, người không gắn host ra sảnh, host đã xoá thì bỏ', () => {
    const floor = buildOffice(
      hosts,
      groups,
      [actor('a', 'you', 'h2'), actor('b', 'ai', 'h2'), actor('c', 'job', 's1'), actor('d', 'ai', null), actor('e', 'you', 'deleted')],
      new Map([['h2', 'warning' as const]])
    )
    const desk = floor.rooms[0]?.desks.find((d) => d.host.id === 'h2')
    expect(desk?.actors.map((a) => a.id)).toEqual(['a', 'b'])
    expect(desk?.alert).toBe('warning')
    expect(floor.rooms[0]?.people).toBe(2)
    expect(floor.lobby.map((a) => a.id)).toEqual(['d'])
    expect(floor.counts).toEqual({ you: 1, ai: 2, job: 1 })
    expect(floor.alerts).toBe(1)
  })

  it('không có host nào thì không có phòng nào', () => {
    expect(buildOffice([], [], [], new Map())).toEqual({ rooms: [], lobby: [], counts: { you: 0, ai: 0, job: 0 }, alerts: 0 })
  })
})
