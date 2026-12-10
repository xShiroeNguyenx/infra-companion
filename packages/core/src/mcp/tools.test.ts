import { describe, expect, it, vi } from 'vitest'
import {
  capOutputForMcp,
  mcpClientSnippets,
  normalizeMcpHosts,
  normalizeMcpPort,
  redactOutput,
  type AppEventDto,
  type InventoryRowDto,
  type McpActivityDto,
  type McpHostAccess,
  type MetricSampleDto
} from '@infra/shared'
import { MCP_TOOLS, createMcpToolRunner, scrubAddresses, type McpBackend, type McpExecResult } from './tools'

const HOSTS = [
  { id: 'h-auto', label: 'web-01', group: 'Production', protocol: 'ssh', hostname: 'app-01.example.com' },
  { id: 'h-ask', label: 'web-02', group: 'Production', protocol: 'ssh', hostname: '203.0.113.10' },
  { id: 'h-data', label: 'app-03', group: null, protocol: 'ssh', hostname: 'app-03.example.com' },
  { id: 'h-rdp', label: 'app-04', group: null, protocol: 'rdp', hostname: 'app-04.example.com' },
  { id: 'h-hidden', label: 'app-09', group: null, protocol: 'ssh', hostname: 'app-09.example.com' }
]

const ACCESS: Record<string, McpHostAccess> = { 'h-auto': 'auto', 'h-ask': 'ask', 'h-data': 'data', 'h-rdp': 'auto' }

function makeBackend(overrides: Partial<McpBackend> = {}): McpBackend & { logs: McpActivityDto[] } {
  const logs: McpActivityDto[] = []
  return {
    logs,
    vaultUnlocked: () => true,
    hosts: () => HOSTS,
    access: () => ACCESS,
    latestSample: () => undefined,
    events: () => [],
    inventory: () => [],
    approve: async () => true,
    exec: async (): Promise<McpExecResult> => ({ ok: true, stdout: 'out\n', stderr: '', code: 0 }),
    log: (entry) => logs.push(entry),
    now: () => 1_800_000_000_000,
    ...overrides
  }
}

const ctx = { client: 'test-client' }

describe('tool dữ liệu', () => {
  it('list_hosts chỉ trả host được chia sẻ, và chỉ nhãn + id — không địa chỉ', async () => {
    const backend = makeBackend()
    const result = await createMcpToolRunner(backend)('list_hosts', {}, ctx)
    expect(JSON.parse(result.text)).toEqual([
      { id: 'h-auto', label: 'web-01', group: 'Production', protocol: 'ssh', commands: 'auto' },
      { id: 'h-ask', label: 'web-02', group: 'Production', protocol: 'ssh', commands: 'ask' },
      { id: 'h-data', label: 'app-03', group: null, protocol: 'ssh', commands: 'none' },
      { id: 'h-rdp', label: 'app-04', group: null, protocol: 'rdp', commands: 'auto' }
    ])
    expect(result.text).not.toContain('example.com')
    expect(result.text).not.toContain('203.0.113')
    expect(backend.logs).toEqual([{ ts: 1_800_000_000_000, client: 'test-client', tool: 'list_hosts', outcome: 'ok' }])
  })

  it('vault khoá → mọi tool từ chối, không đụng dữ liệu', async () => {
    const hosts = vi.fn(() => HOSTS)
    const backend = makeBackend({ vaultUnlocked: () => false, hosts })
    const run = createMcpToolRunner(backend)
    for (const tool of MCP_TOOLS) {
      const result = await run(tool.name, { host_id: 'h-auto', command: 'uptime' }, ctx)
      expect(result.isError, tool.name).toBe(true)
      expect(result.text).toContain('locked')
    }
    expect(hosts).not.toHaveBeenCalled()
  })

  it('host ẩn và host không tồn tại trả cùng một thông báo', async () => {
    const run = createMcpToolRunner(makeBackend())
    for (const tool of ['get_monitoring', 'list_events', 'get_inventory', 'run_command']) {
      const hidden = await run(tool, { host_id: 'h-hidden', command: 'uptime' }, ctx)
      const missing = await run(tool, { host_id: 'nope', command: 'uptime' }, ctx)
      expect(hidden.isError, tool).toBe(true)
      expect(hidden.text, tool).toBe(missing.text)
    }
  })

  it('get_monitoring bỏ thông báo lỗi thô của sample', async () => {
    const sample = { hostId: 'h-auto', ts: 5, ok: false, cpuPct: 12, error: 'connect ECONNREFUSED 203.0.113.10:22' } as unknown as MetricSampleDto
    const run = createMcpToolRunner(makeBackend({ latestSample: (id) => (id === 'h-auto' ? sample : undefined) }))
    const rows = JSON.parse((await run('get_monitoring', {}, ctx)).text) as Array<Record<string, unknown>>
    expect(rows[0]).toEqual({ id: 'h-auto', label: 'web-01', monitored: true, ts: 5, ok: false, cpuPct: 12 })
    expect(rows[1]).toEqual({ id: 'h-ask', label: 'web-02', monitored: false })
  })

  it('list_events chỉ lấy sự kiện của host được chia sẻ, xoá địa chỉ trong nội dung', async () => {
    const event = (id: number, hostId: string | null, title: string): AppEventDto =>
      ({ id, ts: 1_799_999_000_000, kind: 'alert', source: 'monitor', severity: 'warning', hostId, title, detail: null, ackedAt: null }) as AppEventDto
    const events = vi.fn(() => [
      event(1, 'h-auto', 'web-01 offline (app-01.example.com, 203.0.113.11)'),
      event(2, 'h-hidden', 'hidden host alert'),
      event(3, null, 'fleet-wide marker')
    ])
    const run = createMcpToolRunner(makeBackend({ events }))
    const rows = JSON.parse((await run('list_events', { since_hours: 2 }, ctx)).text) as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ host_id: 'h-auto', host: 'web-01', title: 'web-01 offline ([address], [address])', acknowledged: false })
    expect(events).toHaveBeenCalledWith({ since: 1_800_000_000_000 - 2 * 3_600_000, limit: 2000 })
  })

  it('get_inventory bỏ hostname và ipv4', async () => {
    const row = {
      hostId: 'h-data',
      collectedAt: 1_700_000_000_000,
      facts: { hostname: 'app-03.example.com', os: 'Linux', ipv4: ['10.20.30.40'], listenPorts: [22, 443], versions: { nginx: '1.24' } },
      previous: null,
      previousAt: null
    } as unknown as InventoryRowDto
    const run = createMcpToolRunner(makeBackend({ inventory: () => [row] }))
    const result = await run('get_inventory', { host_id: 'h-data' }, ctx)
    expect(JSON.parse(result.text)).toEqual([
      { id: 'h-data', label: 'app-03', collected: true, collected_at: '2023-11-14T22:13:20.000Z', os: 'Linux', listenPorts: [22, 443], versions: { nginx: '1.24' } }
    ])
  })
})

describe('run_command', () => {
  it('host auto + lệnh đọc quen thuộc → chạy ngay, không hỏi', async () => {
    const approve = vi.fn(async () => true)
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: 'load 0.1\n', stderr: 'warn\n', code: 0 }))
    const backend = makeBackend({ approve, exec })
    const result = await createMcpToolRunner(backend)('run_command', { host_id: 'h-auto', command: ' uptime ', timeout_seconds: 5 }, ctx)
    expect(result).toEqual({ text: 'exit code: 0\n--- stdout ---\nload 0.1\n--- stderr ---\nwarn' })
    expect(approve).not.toHaveBeenCalled()
    expect(exec).toHaveBeenCalledWith('h-auto', 'uptime', { timeoutMs: 5000, maxOutputBytes: 2_000_000 })
    expect(backend.logs[0]).toMatchObject({ tool: 'run_command', hostId: 'h-auto', hostLabel: 'web-01', command: 'uptime', outcome: 'ok', detail: 'exit 0' })
  })

  it('timeout bị kẹp vào 1–50 giây (dưới mốc client bỏ cuộc), mặc định 30', async () => {
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const run = createMcpToolRunner(makeBackend({ exec }))
    await run('run_command', { host_id: 'h-auto', command: 'uptime' }, ctx)
    await run('run_command', { host_id: 'h-auto', command: 'uptime', timeout_seconds: 99999 }, ctx)
    await run('run_command', { host_id: 'h-auto', command: 'uptime', timeout_seconds: -3 }, ctx)
    expect(exec.mock.calls.map((call) => (call as unknown as [string, string, { timeoutMs: number }])[2].timeoutMs)).toEqual([30_000, 50_000, 1000])
  })

  it('host auto + lệnh lạ → hỏi, kèm lý do; từ chối thì không chạy', async () => {
    const approve = vi.fn(async () => false)
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const backend = makeBackend({ approve, exec })
    const result = await createMcpToolRunner(backend)('run_command', { host_id: 'h-auto', command: 'cat /etc/shadow' }, ctx)
    expect(result.isError).toBe(true)
    // Lý do sang app ở dạng mã (hộp duyệt tự dịch); nhật ký giữ câu tiếng Việt như trước
    expect(approve).toHaveBeenCalledWith({
      client: 'test-client',
      hostId: 'h-auto',
      hostLabel: 'web-01',
      command: 'cat /etc/shadow',
      reason: { code: 'sensitive', what: 'system-passwords' }
    })
    expect(exec).not.toHaveBeenCalled()
    expect(backend.logs[0]).toMatchObject({ outcome: 'denied', detail: 'lệnh đụng tới file mật khẩu / sudoers của hệ thống' })
  })

  it('host "luôn hỏi" → lệnh đọc quen thuộc cũng hỏi; đồng ý thì chạy', async () => {
    const approve = vi.fn(async () => true)
    const backend = makeBackend({ approve })
    const result = await createMcpToolRunner(backend)('run_command', { host_id: 'h-ask', command: 'uptime' }, ctx)
    expect(result.isError).toBeUndefined()
    expect(approve).toHaveBeenCalledTimes(1)
    expect(approve).toHaveBeenCalledWith(expect.objectContaining({ reason: { code: 'host-ask' } }))
    expect(backend.logs[0]).toMatchObject({ outcome: 'ok', detail: 'exit 0 · đã duyệt' })
  })

  it('lệnh ghi bị chặn thẳng — không hỏi, không chạy, kể cả trên host auto', async () => {
    const approve = vi.fn(async () => true)
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const backend = makeBackend({ approve, exec })
    const result = await createMcpToolRunner(backend)('run_command', { host_id: 'h-auto', command: 'systemctl restart nginx' }, ctx)
    expect(result.isError).toBe(true)
    expect(result.text).toContain('not a read-only command')
    expect(approve).not.toHaveBeenCalled()
    expect(exec).not.toHaveBeenCalled()
    expect(backend.logs[0]).toMatchObject({ outcome: 'blocked' })
  })

  it('host chỉ-dữ-liệu, host không phải SSH, lệnh quá dài → từ chối trước khi chạy', async () => {
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const backend = makeBackend({ exec })
    const run = createMcpToolRunner(backend)
    expect((await run('run_command', { host_id: 'h-data', command: 'uptime' }, ctx)).text).toContain('data only')
    expect((await run('run_command', { host_id: 'h-rdp', command: 'uptime' }, ctx)).text).toContain('SSH')
    expect((await run('run_command', { host_id: 'h-auto', command: `echo ${'x'.repeat(2100)}` }, ctx)).text).toContain('too long')
    expect((await run('run_command', { host_id: 'h-auto', command: '   ' }, ctx)).isError).toBe(true)
    expect(exec).not.toHaveBeenCalled()
    expect(backend.logs.map((entry) => entry.outcome)).toEqual(['blocked', 'blocked', 'blocked', 'error'])
  })

  it('che bí mật trong output và trong nhật ký; báo cho AI biết đã che', async () => {
    const exec = async (): Promise<McpExecResult> => ({ ok: true, stdout: 'DB_PASSWORD=hunter2value\nok\n', stderr: '', code: 0 })
    const backend = makeBackend({ exec })
    const result = await createMcpToolRunner(backend)('run_command', { host_id: 'h-ask', command: 'mysql -u admin --password=hunter2value -e "select 1"' }, ctx)
    expect(result.text).not.toContain('hunter2value')
    expect(result.text).toContain('masked')
    expect(JSON.stringify(backend.logs)).not.toContain('hunter2value')
  })

  it('lỗi kết nối: xoá địa chỉ khỏi thông báo trả cho AI', async () => {
    const run = createMcpToolRunner(
      makeBackend({ exec: async () => ({ ok: false, stdout: '', stderr: '', code: null, error: 'connect ECONNREFUSED 203.0.113.10:22 (app-01.example.com)' }) })
    )
    const result = await run('run_command', { host_id: 'h-auto', command: 'uptime' }, ctx)
    expect(result).toEqual({ text: 'Could not run the command: connect ECONNREFUSED [address]:22 ([address])', isError: true })
    const thrown = createMcpToolRunner(
      makeBackend({
        exec: async () => {
          throw new Error('no route to app-01.example.com')
        }
      })
    )
    expect((await thrown('run_command', { host_id: 'h-auto', command: 'uptime' }, ctx)).text).toBe('Tool failed: no route to [address]')
  })

  it('output bị cắt ở server → nói rõ; tối đa 3 lệnh cùng lúc', async () => {
    const truncated = createMcpToolRunner(makeBackend({ exec: async () => ({ ok: true, stdout: 'x'.repeat(50_000), stderr: '', code: null, truncated: true }) }))
    const text = (await truncated('run_command', { host_id: 'h-auto', command: 'cat /var/log/big.log' }, ctx)).text
    expect(text).toContain('output exceeded the size limit')
    expect(text).toContain('characters omitted')
    expect(text.length).toBeLessThan(21_000)

    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const run = createMcpToolRunner(
      makeBackend({
        exec: async () => {
          await gate
          return { ok: true, stdout: '', stderr: '', code: 0 }
        }
      })
    )
    const slow = [1, 2, 3].map(() => run('run_command', { host_id: 'h-auto', command: 'uptime' }, ctx))
    const fourth = await run('run_command', { host_id: 'h-auto', command: 'uptime' }, ctx)
    expect(fourth.text).toContain('Too many commands')
    release()
    expect((await Promise.all(slow)).every((result) => !result.isError)).toBe(true)
    expect((await run('run_command', { host_id: 'h-auto', command: 'uptime' }, ctx)).isError).toBeUndefined()
  })
})

describe('run_command — chờ duyệt không giữ lời gọi', () => {
  /** Câu hỏi duyệt do test tự trả lời, để dựng đúng cảnh "người dùng bấm muộn". */
  function manualApproval(): { approve: ReturnType<typeof vi.fn>; answer: (approved: boolean) => void } {
    const resolvers: Array<(approved: boolean) => void> = []
    const approve = vi.fn(() => new Promise<boolean>((resolve) => resolvers.push(resolve)))
    return { approve, answer: (approved) => resolvers.splice(0).forEach((resolve) => resolve(approved)) }
  }
  const call = { host_id: 'h-auto', command: 'cat /etc/shadow' }
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  it('chưa ai bấm → trả "waiting for approval" sớm, lệnh CHƯA chạy; gọi lại không hỏi lần hai', async () => {
    const { approve, answer } = manualApproval()
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: 'root:x\n', stderr: '', code: 0 }))
    const backend = makeBackend({ approve: approve as unknown as McpBackend['approve'], exec })
    const run = createMcpToolRunner(backend, { approvalWaitMs: 15 })

    const first = await run('run_command', call, ctx)
    expect(first.isError).toBe(true)
    expect(first.text).toContain('Waiting for approval')
    expect(first.text).toContain('exactly the same host_id and command')
    expect(exec).not.toHaveBeenCalled()
    expect(backend.logs.at(-1)).toMatchObject({ outcome: 'pending', command: 'cat /etc/shadow' })

    // gọi lại trong lúc hộp hỏi còn mở → nối vào câu hỏi cũ
    const second = await run('run_command', call, ctx)
    expect(second.text).toContain('Waiting for approval')
    expect(approve).toHaveBeenCalledTimes(1)

    // người dùng bấm duyệt SAU khi lời gọi đã trả về → lần gọi kế chạy luôn
    answer(true)
    await flush()
    const third = await run('run_command', call, ctx)
    expect(third.isError).toBeFalsy()
    expect(third.text).toContain('root:x')
    expect(approve).toHaveBeenCalledTimes(1)
    expect(exec).toHaveBeenCalledTimes(1)
    expect(backend.logs.at(-1)).toMatchObject({ outcome: 'ok' })
  })

  it('lần duyệt dùng MỘT lần và chỉ cho đúng cặp host + lệnh', async () => {
    const { approve, answer } = manualApproval()
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const run = createMcpToolRunner(makeBackend({ approve: approve as unknown as McpBackend['approve'], exec }), { approvalWaitMs: 15 })

    await run('run_command', call, ctx)
    answer(true)
    await flush()
    // lệnh khác (dù chỉ thêm một cờ) và host khác đều phải hỏi riêng
    expect((await run('run_command', { ...call, command: 'cat -n /etc/shadow' }, ctx)).text).toContain('Waiting for approval')
    expect((await run('run_command', { ...call, host_id: 'h-ask' }, ctx)).text).toContain('Waiting for approval')
    expect(exec).not.toHaveBeenCalled()
    expect(approve).toHaveBeenCalledTimes(3)

    expect((await run('run_command', call, ctx)).isError).toBeFalsy()
    expect(exec).toHaveBeenCalledTimes(1)
    // đã tiêu → chạy lần nữa là hỏi lại
    expect((await run('run_command', call, ctx)).text).toContain('Waiting for approval')
    expect(approve).toHaveBeenCalledTimes(4)
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('từ chối muộn cũng được nhớ: gọi lại nhận "declined", hộp hỏi không bật lại', async () => {
    const { approve, answer } = manualApproval()
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const backend = makeBackend({ approve: approve as unknown as McpBackend['approve'], exec })
    const run = createMcpToolRunner(backend, { approvalWaitMs: 15 })

    await run('run_command', call, ctx)
    answer(false)
    await flush()
    const again = await run('run_command', call, ctx)
    expect(again.text).toContain('declined')
    expect(backend.logs.at(-1)).toMatchObject({ outcome: 'denied' })
    expect(approve).toHaveBeenCalledTimes(1)
    expect(exec).not.toHaveBeenCalled()
  })

  it('lần duyệt hết hạn sau TTL → phải hỏi lại', async () => {
    let clock = 1_800_000_000_000
    const { approve, answer } = manualApproval()
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const run = createMcpToolRunner(makeBackend({ approve: approve as unknown as McpBackend['approve'], exec, now: () => clock }), {
      approvalWaitMs: 15,
      approvalTtlMs: 60_000
    })

    await run('run_command', call, ctx)
    answer(true)
    await flush()
    clock += 60_001
    expect((await run('run_command', call, ctx)).text).toContain('Waiting for approval')
    expect(approve).toHaveBeenCalledTimes(2)
    expect(exec).not.toHaveBeenCalled()
  })

  it('tối đa 5 câu hỏi treo cùng lúc; chờ duyệt không chiếm suất chạy lệnh', async () => {
    const { approve } = manualApproval()
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const run = createMcpToolRunner(makeBackend({ approve: approve as unknown as McpBackend['approve'], exec }), { approvalWaitMs: 15 })

    for (let i = 0; i < 5; i += 1) {
      expect((await run('run_command', { host_id: 'h-auto', command: `cat /etc/shadow /tmp/f${i}` }, ctx)).text).toContain('Waiting for approval')
    }
    const sixth = await run('run_command', { host_id: 'h-auto', command: 'cat /etc/shadow /tmp/f9' }, ctx)
    expect(sixth.text).toContain('Too many commands are waiting for approval')
    expect(approve).toHaveBeenCalledTimes(5)
    // 5 câu hỏi đang treo nhưng lệnh tự-chạy vẫn chạy được
    expect((await run('run_command', { host_id: 'h-auto', command: 'uptime' }, ctx)).isError).toBeFalsy()
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('thời gian đã chờ duyệt trừ vào thời gian chạy, để cả lời gọi xong trước khi client bỏ cuộc', async () => {
    let clock = 1_800_000_000_000
    const approve = vi.fn(async () => {
      clock += 18_000 // người dùng mất 18 giây mới bấm
      return true
    })
    const exec = vi.fn(async (): Promise<McpExecResult> => ({ ok: true, stdout: '', stderr: '', code: 0 }))
    const run = createMcpToolRunner(makeBackend({ approve, exec, now: () => clock }))
    await run('run_command', { ...call, timeout_seconds: 50 }, ctx)
    expect((exec.mock.calls[0] as unknown as [string, string, { timeoutMs: number }])[2].timeoutMs).toBe(32_000)
  })
})

describe('hàm thuần dùng chung (shared/mcp)', () => {
  it('scrubAddresses xoá hostname dài trước, rồi mọi IPv4', () => {
    expect(scrubAddresses('ssh app-01.example.com (10.20.30.40) via app-01', ['app-01', 'app-01.example.com'])).toBe('ssh [address] ([address]) via [address]')
  })

  it('normalizeMcpPort / normalizeMcpHosts rơi về mặc định an toàn', () => {
    expect(normalizeMcpPort(8080)).toBe(8080)
    for (const bad of [80, 70000, '8080', null, 1.5 + Number.NaN]) expect(normalizeMcpPort(bad)).toBe(47821)
    expect(normalizeMcpHosts({ a: 'auto', b: 'hidden', c: 'root', d: 5, e: 'data' })).toEqual({ a: 'auto', e: 'data' })
    expect(normalizeMcpHosts(['auto'])).toEqual({})
    expect(normalizeMcpHosts(null)).toEqual({})
  })

  it('mcpClientSnippets: có token thì chèn, không thì để chỗ giữ', () => {
    const [claudeCode, codex, desktop] = mcpClientSnippets(47821, 'icmcp_abc')
    expect(claudeCode?.text).toBe('claude mcp add --transport http -s user infra-companion http://127.0.0.1:47821/mcp --header "Authorization: Bearer icmcp_abc"')
    expect(codex?.text).toContain('bearer_token_env_var = "INFRA_COMPANION_MCP_TOKEN"')
    expect(JSON.parse(desktop?.text ?? '{}').mcpServers['infra-companion'].env).toEqual({ INFRA_MCP_AUTH: 'Bearer icmcp_abc' })
    expect(mcpClientSnippets(5000, '')[0]?.text).toContain('Bearer <token>')
  })

  it('redactOutput che khoá riêng và bí mật kiểu file cấu hình', () => {
    // Dựng dấu PEM lúc chạy — không nhúng khối key mẫu vào repo
    const begin = `-----BEGIN ${'OPENSSH PRIVATE'} KEY-----`
    const end = `-----END ${'OPENSSH PRIVATE'} KEY-----`
    const input = [`before`, begin, 'AAAAfakebody', end, 'db_password: s3cretvalue', `'DB_PASSWORD' => 's3cretvalue',`, '"api_key": "s3cretvalue"', 'port: 5432'].join('\n')
    const { text, redacted } = redactOutput(input)
    expect(redacted).toBe(true)
    expect(text).not.toContain('AAAAfakebody')
    expect(text).not.toContain('s3cretvalue')
    expect(text).toContain('port: 5432')
    expect(redactOutput('load average: 0.10')).toEqual({ text: 'load average: 0.10', redacted: false })
  })

  it('chỗ giữ bí mật {{secret:…}} của MCP Installer giữ nguyên, bí mật thật bên cạnh vẫn bị che', () => {
    const line = "mysql -uroot -p'{{secret:db_root}}' -e x; db_password: {{secret:app_db}}; api_key: s3cretvalue"
    const { text } = redactOutput(line)
    expect(text).toContain("-p'{{secret:db_root}}'")
    expect(text).toContain('db_password: {{secret:app_db}}')
    expect(text).not.toContain('s3cretvalue')
    // Ai đó chèn sẵn ký tự đánh dấu để né bộ che: không bọc gì, bí mật vẫn bị che
    expect(redactOutput('\u0001 password=hunter2xyz {{secret:a}}').text).not.toContain('hunter2xyz')
  })

  it('capOutputForMcp giữ đầu + đuôi và nói đã cắt bao nhiêu', () => {
    expect(capOutputForMcp('short', 100)).toBe('short')
    const capped = capOutputForMcp('a'.repeat(60) + 'b'.repeat(60), 100)
    expect(capped.startsWith('a'.repeat(60))).toBe(true)
    expect(capped.endsWith('b'.repeat(40))).toBe(true)
    expect(capped).toContain('[20 characters omitted]')
  })
})
