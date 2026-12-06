import { describe, expect, it } from 'vitest'
import {
  OFFICE_BULK_LINGER_MS,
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
  type AppEventDto,
  type BulkRunEvent,
  type CommandHistoryEntry,
  type HistoryEntry,
  type JobRunDto,
  type McpActivityDto,
  type OfficeBulkEntry,
  type OfficeHistoryItem,
  type ScheduledJobDto
} from '@infra/shared'

const NOW = 1_800_000_000_000
const MIN = 60_000
const NONE = { sessions: [], mcp: [], jobs: [], runningJobIds: new Set<string>(), sshHostIds: [], now: NOW }

function bulkEvent(over: Partial<BulkRunEvent>): BulkRunEvent {
  return { runId: 'r1', hostId: 'h1', phase: 'running', ...over }
}

function event(id: number, over: Partial<AppEventDto>): AppEventDto {
  return { id, ts: NOW - 60 * MIN, kind: 'alert', source: 'monitor', severity: 'warning', hostId: 'h1', title: 't', detail: null, ackedAt: null, ...over } as AppEventDto
}

function command(id: string, over: Partial<CommandHistoryEntry>): CommandHistoryEntry {
  return { id, hostId: 'h1', hostLabel: 'app-01', command: 'uptime', exitCode: 0, durationMs: 100, startedAt: NOW - 30 * MIN, redacted: false, ...over }
}

function item(over: Partial<OfficeHistoryItem>): OfficeHistoryItem {
  return { id: 'x', source: 'command', kind: 'you', ts: 0, endTs: 0, hostId: 'h1', name: '', text: 'uptime', ok: true, ...over }
}

describe('Bulk trong văn phòng', () => {
  it('host đang chạy là một người đang làm; host còn xếp hàng thì đang chờ', () => {
    let list: OfficeBulkEntry[] = []
    list = officeBulkReduce(list, bulkEvent({ hostId: 'h1', phase: 'running' }), NOW)
    list = officeBulkReduce(list, bulkEvent({ hostId: 'h2', phase: 'pending' }), NOW)
    const actors = officeActors({ ...NONE, bulk: list })
    expect(actors).toEqual([
      { id: 'you:bulk:r1:h1', kind: 'you', hostId: 'h1', state: 'working', name: '', session: 'bulk' },
      { id: 'you:bulk:r1:h2', kind: 'you', hostId: 'h2', state: 'waiting', name: '', session: 'bulk' }
    ])
  })

  it('xong thì nán lại vài giây rồi mới rời bàn; lỗi mang dấu lỗi kèm lý do', () => {
    let list: OfficeBulkEntry[] = []
    list = officeBulkReduce(list, bulkEvent({ hostId: 'h1', phase: 'running' }), NOW)
    list = officeBulkReduce(list, bulkEvent({ hostId: 'h1', phase: 'done', code: 0 }), NOW + 200)
    list = officeBulkReduce(list, bulkEvent({ hostId: 'h2', phase: 'error', error: 'Connection refused' }), NOW + 200)
    const soon = officeActors({ ...NONE, bulk: list, now: NOW + 1000 })
    expect(soon.map((a) => [a.hostId, a.state, a.finished, a.detail])).toEqual([
      ['h1', 'working', true, undefined],
      ['h2', 'error', true, 'Connection refused']
    ])
    expect(officeActors({ ...NONE, bulk: list, now: NOW + 200 + OFFICE_BULK_LINGER_MS + 1 })).toEqual([])
  })

  it('lệnh thoát mã khác 0 cũng là lỗi dù phase là done', () => {
    const list = officeBulkReduce([], bulkEvent({ phase: 'done', code: 2 }), NOW)
    expect(list[0]).toMatchObject({ ok: false, endedAt: NOW })
    expect(officeActors({ ...NONE, bulk: list })[0]?.state).toBe('error')
  })

  it('sự kiện đến trễ không hồi sinh một host đã kết thúc', () => {
    let list = officeBulkReduce([], bulkEvent({ phase: 'done', code: 0 }), NOW)
    list = officeBulkReduce(list, bulkEvent({ phase: 'running' }), NOW + 50)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ phase: 'done', endedAt: NOW })
  })

  it('hai lượt khác nhau trên cùng host là hai người; cùng lượt thì cập nhật tại chỗ', () => {
    let list = officeBulkReduce([], bulkEvent({ runId: 'r1' }), NOW)
    list = officeBulkReduce(list, bulkEvent({ runId: 'r2' }), NOW)
    list = officeBulkReduce(list, bulkEvent({ runId: 'r1' }), NOW + 10)
    expect(list.map((e) => e.runId).sort()).toEqual(['r1', 'r2'])
  })

  it('mỗi sự kiện mới dọn luôn các mục đã hết thời gian nán lại', () => {
    const old = officeBulkReduce([], bulkEvent({ runId: 'old', phase: 'done', code: 0 }), NOW)
    const next = officeBulkReduce(old, bulkEvent({ runId: 'new' }), NOW + OFFICE_BULK_LINGER_MS + 1)
    expect(next.map((e) => e.runId)).toEqual(['new'])
  })

  it('timer hẹn đúng lúc người Bulk rời đi; lượt còn đang chạy thì không cần timer', () => {
    const running = officeBulkReduce([], bulkEvent({ phase: 'running' }), NOW)
    expect(officeNextExpiry([], NOW, running)).toBeNull()
    const done = officeBulkReduce(running, bulkEvent({ phase: 'done', code: 0 }), NOW)
    expect(officeNextExpiry([], NOW + 1000, done)).toBe(OFFICE_BULK_LINGER_MS - 1000 + 50)
    // Sớm hơn cả AI đang ghé thì lấy mốc của Bulk
    const mcp: McpActivityDto[] = [{ ts: NOW, client: 'codex', tool: 'run_command', hostId: 'h1', outcome: 'ok' }]
    expect(officeNextExpiry(mcp, NOW + 1000, done)).toBe(OFFICE_BULK_LINGER_MS - 1000 + 50)
  })
})

describe('officeCarrying', () => {
  const idle = { queued: 0, running: 0, waiting: 0, bytesDone: 0, bytesTotal: 0 }

  it('hàng đợi không còn việc thì không bê gì', () => {
    expect(officeCarrying(undefined)).toBeUndefined()
    expect(officeCarrying(idle)).toBeUndefined()
    // Việc đã xong / đã lỗi không tính là đang bê
    expect(officeCarrying({ ...idle, bytesDone: 500, bytesTotal: 500 })).toBeUndefined()
  })

  it('đếm việc chưa xong và tính phần trăm theo byte', () => {
    expect(officeCarrying({ queued: 2, running: 1, waiting: 1, bytesDone: 250, bytesTotal: 1000 })).toEqual({ files: 4, pct: 25 })
    expect(officeCarrying({ ...idle, running: 1 })).toEqual({ files: 1, pct: null })
    expect(officeCarrying({ ...idle, running: 1, bytesDone: 2000, bytesTotal: 1000 })).toEqual({ files: 1, pct: 100 })
  })

  it('phiên SFTP đang truyền mang thông tin đó sang người ngồi ở bàn', () => {
    const actors = officeActors({ ...NONE, sessions: [{ id: 't1', tabId: 't1', kind: 'sftp', hostId: 'h1', connected: true, carrying: { files: 3, pct: 40 } }] })
    expect(actors[0]).toMatchObject({ id: 'you:sftp:t1', carrying: { files: 3, pct: 40 } })
    const quiet = officeActors({ ...NONE, sessions: [{ id: 't1', tabId: 't1', kind: 'sftp', hostId: 'h1', connected: true }] })
    expect(quiet[0]).not.toHaveProperty('carrying')
  })
})

describe('officeAlertsAt', () => {
  it('chỉ xét sự kiện đã xảy ra tới thời điểm đang xem', () => {
    const events = [event(1, { ts: NOW - 60 * MIN, severity: 'critical' }), event(2, { ts: NOW - 20 * MIN, kind: 'recover' })]
    expect(officeAlertsAt(events, NOW - 90 * MIN).size).toBe(0)
    expect(officeAlertsAt(events, NOW - 30 * MIN).get('h1')).toBe('critical')
    expect(officeAlertsAt(events, NOW - 10 * MIN).size).toBe(0)
  })

  it('xác nhận chỉ có hiệu lực từ lúc nó diễn ra', () => {
    const events = [event(1, { ts: NOW - 60 * MIN, ackedAt: NOW - 20 * MIN })]
    expect(officeAlertsAt(events, NOW - 30 * MIN).get('h1')).toBe('warning')
    expect(officeAlertsAt(events, NOW - 10 * MIN).size).toBe(0)
  })

  it('hiện tại vẫn cho đúng kết quả cũ', () => {
    const events = [event(1, { hostId: 'h1' }), event(2, { hostId: 'h2', ackedAt: NOW - MIN })]
    expect([...officeAlerts(events).keys()]).toEqual(['h1'])
  })
})

describe('officeHistoryItems', () => {
  const jobs = [{ id: 'j1', label: 'Backup DB', hostIds: [] } as unknown as ScheduledJobDto]
  const run = (over: Partial<JobRunDto>): JobRunDto => ({ id: 7, jobId: 'j1', startedAt: NOW - 10 * MIN, durationMs: 5000, status: 'ok', skipReason: null, hosts: [], ...over })
  const hostRun = (hostId: string, ok: boolean, durationMs = 4000) => ({ hostId, ok, code: ok ? 0 : 1, stdout: '', stderr: '', error: ok ? null : 'exit 1', durationMs })

  it('quy mọi nguồn về một dạng, cũ trước', () => {
    const connections: HistoryEntry[] = [{ id: 'c1', target: 'deploy@app-01', hostId: 'h1', connectedAt: NOW - 40 * MIN }]
    const mcp: McpActivityDto[] = [{ ts: NOW - 20 * MIN, client: 'claude-code', tool: 'run_command', hostId: 'h2', command: 'df -h', outcome: 'ok' }]
    const items = officeHistoryItems({
      commands: [command('k1', { startedAt: NOW - 30 * MIN, durationMs: 2000, exitCode: 1, command: 'systemctl restart nginx' })],
      connections,
      mcp,
      jobs,
      jobRuns: [run({ hosts: [hostRun('h1', true), hostRun('h3', false)] })]
    })
    expect(items.map((i) => [i.source, i.kind, i.hostId, i.ok])).toEqual([
      ['connect', 'you', 'h1', null],
      ['command', 'you', 'h1', false],
      ['ai', 'ai', 'h2', true],
      ['job', 'job', 'h1', true],
      ['job', 'job', 'h3', false]
    ])
    expect(items[1]).toMatchObject({ ts: NOW - 30 * MIN, endTs: NOW - 30 * MIN + 2000, text: 'systemctl restart nginx' })
    expect(items[2]).toMatchObject({ name: 'claude-code', text: 'df -h' })
    expect(items[4]).toMatchObject({ name: 'Backup DB', detail: 'exit 1', endTs: NOW - 10 * MIN + 4000 })
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length)
  })

  it('bỏ việc không gắn host đã lưu, lời gọi còn chờ duyệt và lượt job bị bỏ qua', () => {
    const items = officeHistoryItems({
      commands: [command('local', { hostId: null })],
      connections: [{ id: 'q', target: 'deploy@gate.example.com', hostId: null, connectedAt: NOW }],
      mcp: [{ ts: NOW, client: 'codex', tool: 'run_command', hostId: 'h1', outcome: 'pending' }],
      jobs,
      jobRuns: [run({ status: 'skipped', skipReason: 'vault locked', hosts: [] })]
    })
    expect(items).toEqual([])
  })

  it('lệnh không đọc được mã thoát thì kết quả là "không biết", không phải lỗi', () => {
    const items = officeHistoryItems({ commands: [command('k', { exitCode: null })], connections: [], mcp: [], jobs: [], jobRuns: [] })
    expect(items[0]?.ok).toBeNull()
  })

  it('AI gọi tool cấp fleet thì không gắn host; tool không có lệnh thì hiện tên tool', () => {
    const items = officeHistoryItems({ commands: [], connections: [], mcp: [{ ts: NOW, client: 'codex', tool: 'list_hosts', outcome: 'denied', detail: 'từ chối' }], jobs: [], jobRuns: [] })
    expect(items[0]).toMatchObject({ hostId: null, text: 'list_hosts', ok: false, detail: 'từ chối' })
  })

  it('job đã bị xoá vẫn còn lượt chạy', () => {
    const items = officeHistoryItems({ commands: [], connections: [], mcp: [], jobs: [], jobRuns: [run({ jobId: 'gone', hosts: [hostRun('h1', true)] })] })
    expect(items[0]).toMatchObject({ name: '', text: 'gone', hostId: 'h1' })
  })
})

describe('officeHistoryBuckets', () => {
  const FROM = 1_000_000
  const TO = FROM + 60 * MIN

  it('chia đều và đếm theo loại, kèm số việc lỗi', () => {
    const buckets = officeHistoryBuckets(
      [
        item({ id: 'a', ts: FROM + 1 * MIN, endTs: FROM + 1 * MIN }),
        item({ id: 'b', ts: FROM + 2 * MIN, endTs: FROM + 2 * MIN, ok: false }),
        item({ id: 'c', kind: 'ai', ts: FROM + 31 * MIN, endTs: FROM + 31 * MIN }),
        item({ id: 'd', kind: 'job', ts: FROM + 59 * MIN, endTs: FROM + 59 * MIN })
      ],
      FROM,
      TO,
      6
    )
    expect(buckets).toHaveLength(6)
    expect(buckets[0]).toMatchObject({ from: FROM, to: FROM + 10 * MIN, counts: { you: 2, ai: 0, job: 0 }, errors: 1 })
    expect(buckets[3]?.counts).toEqual({ you: 0, ai: 1, job: 0 })
    expect(buckets[5]?.counts).toEqual({ you: 0, ai: 0, job: 1 })
    expect(buckets[5]?.to).toBe(TO)
  })

  it('việc kéo dài được đếm ở mọi ô nó phủ qua', () => {
    const buckets = officeHistoryBuckets([item({ kind: 'job', ts: FROM + 5 * MIN, endTs: FROM + 25 * MIN })], FROM, TO, 6)
    expect(buckets.map((b) => b.counts.job)).toEqual([1, 1, 1, 0, 0, 0])
  })

  it('việc nằm ngoài khoảng thì không đếm; việc bắt đầu trước khoảng nhưng còn chạy thì có', () => {
    const buckets = officeHistoryBuckets(
      [item({ id: 'before', ts: FROM - 10 * MIN, endTs: FROM - 5 * MIN }), item({ id: 'after', ts: TO, endTs: TO }), item({ id: 'span', ts: FROM - 5 * MIN, endTs: FROM + 5 * MIN })],
      FROM,
      TO,
      6
    )
    expect(buckets.map((b) => b.counts.you)).toEqual([1, 0, 0, 0, 0, 0])
  })

  it('số ô vô lý không làm vỡ', () => {
    expect(officeHistoryBuckets([], FROM, TO, 0)).toHaveLength(1)
    expect(officeHistoryBuckets([], FROM, FROM, 4)).toHaveLength(4)
  })

  it('ô gần nhất có việc là chỗ thanh thời gian nên đứng', () => {
    const buckets = officeHistoryBuckets([item({ ts: FROM + 15 * MIN, endTs: FROM + 15 * MIN })], FROM, TO, 6)
    expect(officeHistoryLatestBucket(buckets)).toBe(1)
    expect(officeHistoryLatestBucket(officeHistoryBuckets([], FROM, TO, 6))).toBe(5)
    expect(officeHistoryLatestBucket([])).toBe(0)
  })
})

describe('officeHistoryWindow / officeHistoryActors', () => {
  it('lấy việc phủ qua khoảng đang xem', () => {
    const items = [item({ id: 'a', ts: 100, endTs: 100 }), item({ id: 'b', ts: 50, endTs: 150 }), item({ id: 'c', ts: 300, endTs: 300 })]
    expect(officeHistoryWindow(items, 100, 200).map((i) => i.id)).toEqual(['a', 'b'])
    expect(officeHistoryWindow(items, 200, 300)).toEqual([])
  })

  it('40 lệnh trên một máy vẫn là MỘT người, kèm số việc và lệnh mới nhất', () => {
    const items = Array.from({ length: 40 }, (_, i) => item({ id: `k${i}`, ts: i, endTs: i, text: `cmd ${i}` }))
    const actors = officeHistoryActors(items)
    expect(actors).toHaveLength(1)
    expect(actors[0]).toMatchObject({ kind: 'you', hostId: 'h1', count: 40, command: 'cmd 39', state: 'working', session: 'terminal' })
  })

  it('chỉ cần một việc lỗi là người đó mang dấu lỗi', () => {
    const actors = officeHistoryActors([item({ id: 'a', ts: 1 }), item({ id: 'b', ts: 2, ok: false }), item({ id: 'c', ts: 3 })])
    expect(actors[0]).toMatchObject({ state: 'error', count: 3, command: 'uptime' })
  })

  it('tách theo loại, theo tên và theo host', () => {
    const actors = officeHistoryActors([
      item({ id: 'a' }),
      item({ id: 'b', hostId: 'h2' }),
      item({ id: 'c', kind: 'ai', name: 'codex', text: 'df -h' }),
      item({ id: 'd', kind: 'ai', name: 'claude-code', text: 'uptime' }),
      item({ id: 'e', kind: 'job', name: 'Backup DB', text: 'Backup DB' }),
      item({ id: 'f', kind: 'ai', name: 'codex', hostId: null, text: 'list_hosts' })
    ])
    expect(actors).toHaveLength(6)
    expect(new Set(actors.map((a) => a.id)).size).toBe(6)
    expect(actors.find((a) => a.name === 'codex' && a.hostId === 'h1')).toMatchObject({ tool: 'df -h' })
    expect(actors.find((a) => a.hostId === null)).toMatchObject({ kind: 'ai', tool: 'list_hosts' })
    expect(actors.find((a) => a.kind === 'job')).toMatchObject({ name: 'Backup DB', command: 'Backup DB' })
  })

  it('không có việc nào thì không có người nào', () => {
    expect(officeHistoryActors([])).toEqual([])
  })
})
