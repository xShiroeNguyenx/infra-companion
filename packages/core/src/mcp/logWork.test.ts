import { describe, expect, it, vi } from 'vitest'
import type { McpActivityDto, McpHostAccess } from '@infra/shared'
import { McpHttpServer } from './httpServer'
import { MCP_TOOLS, createMcpToolRunner, mcpLogWorkTool, mcpToolList, type McpBackend, type McpWorkNote, type McpWorkResult } from './tools'

/** `log_work`: trợ lý AI ghi một đầu việc vào Báo cáo hằng ngày. Chỉ ghi kho của app, không chạm server. */

const HOSTS = [
  { id: 'h1', label: 'db-01', group: null, protocol: 'ssh', hostname: 'db-01.example.com' },
  { id: 'h-hidden', label: 'app-09', group: null, protocol: 'ssh', hostname: 'app-09.example.com' }
]
const ACCESS: Record<string, McpHostAccess> = { h1: 'auto' }
const ctx = { client: 'claude-code 2.1.0' }

function setup(reply: McpWorkResult = { ok: true, line: 'Investigate and fix table locks', updated: false }, over: Partial<McpBackend> = {}) {
  const logs: McpActivityDto[] = []
  const logWork = vi.fn((_note: McpWorkNote) => reply)
  const exec = vi.fn()
  const backend: McpBackend = {
    vaultUnlocked: () => true,
    hosts: () => HOSTS,
    access: () => ACCESS,
    latestSample: () => undefined,
    events: () => [],
    inventory: () => [],
    approve: async () => true,
    exec,
    log: (entry) => logs.push(entry),
    now: () => 1,
    logWork,
    ...over
  }
  return { run: createMcpToolRunner(backend), logWork, logs, exec }
}

describe('log_work', () => {
  it('ghi tiêu đề đã làm sạch, tên host thay cho id; trả lại câu sẽ hiện trong báo cáo', async () => {
    const { run, logWork, exec } = setup()
    const res = await run('log_work', { title: 'Fix table locks on db-01.', status: 'fixed', result: ' a query held the lock ', host_ids: ['h1', 'h1'] }, ctx)
    expect(res).toEqual({ text: 'Added in the daily report: Investigate and fix table locks' })
    expect(logWork).toHaveBeenCalledWith({
      title: 'table locks on db-01',
      status: 'fixed',
      result: 'a query held the lock',
      hostLabels: ['db-01'],
      client: 'claude-code 2.1.0'
    })
    expect(exec).not.toHaveBeenCalled()
  })

  it('địa chỉ và mật khẩu không vào báo cáo; nhật ký hoạt động (không mã hoá) không có nội dung việc', async () => {
    const { run, logWork, logs } = setup()
    await run('log_work', { title: 'errors on db-01.example.com', status: 'investigated', result: 'login from 203.0.113.10 with password=MARKER-PASS' }, ctx)
    const sent = JSON.stringify(logWork.mock.calls[0]![0])
    expect(sent).not.toMatch(/203\.0\.113|MARKER|example\.com/)
    expect(JSON.stringify(logs)).not.toMatch(/errors|login/)
    expect(logs[0]).toMatchObject({ tool: 'log_work', outcome: 'ok', detail: 'investigated' })
  })

  it('từ chối đầu vào sai mà không ghi gì; host chưa chia sẻ trả cùng câu với host không tồn tại', async () => {
    const { run, logWork } = setup()
    const bad = [
      { title: 'x y z', status: 'finished' },
      { title: '  ', status: 'fixed' },
      { status: 'fixed' },
      { title: 'a'.repeat(141), status: 'fixed' },
      { title: 'ok title', status: 'fixed', result: 'b'.repeat(301) }
    ]
    for (const args of bad) expect((await run('log_work', args, ctx)).isError, JSON.stringify(args).slice(0, 60)).toBe(true)
    const hidden = await run('log_work', { title: 'ok title', status: 'fixed', host_ids: ['h-hidden'] }, ctx)
    const missing = await run('log_work', { title: 'ok title', status: 'fixed', host_ids: ['nope'] }, ctx)
    expect(hidden).toEqual(missing)
    expect(hidden.isError).toBe(true)
    expect(logWork).not.toHaveBeenCalled()
  })

  it('người dùng tắt / đã xoá việc này / đủ trần → nói rõ lý do', async () => {
    const args = { title: 'table locks', status: 'fixed' }
    expect((await setup({ ok: false, reason: 'disabled' }).run('log_work', args, ctx)).text).toContain('turned off')
    expect((await setup({ ok: false, reason: 'removed' }).run('log_work', args, ctx)).text).toContain('removed this item')
    expect((await setup({ ok: false, reason: 'full' }).run('log_work', args, ctx)).text).toContain('maximum number')
    expect((await setup({ ok: true, line: 'L', updated: true }).run('log_work', args, ctx)).text).toBe('Updated in the daily report: L')
  })

  it('vault khoá thì từ chối; backend không có logWork thì như công cụ lạ', async () => {
    const locked = setup(undefined, { vaultUnlocked: () => false })
    expect((await locked.run('log_work', { title: 'table locks', status: 'fixed' }, ctx)).text).toContain('locked')
    expect(locked.logWork).not.toHaveBeenCalled()
    const off = setup(undefined, { logWork: undefined })
    expect((await off.run('log_work', { title: 'table locks', status: 'fixed' }, ctx)).text).toBe('Unknown tool: log_work')
  })

  it('server đọc lại danh sách công cụ và hướng dẫn mỗi lần hỏi: bật / tắt không phải mở lại cổng', async () => {
    let on = false
    const server = new McpHttpServer({
      serverInfo: { name: 'test', version: '1' },
      get instructions() {
        return on ? 'with log_work' : 'plain'
      },
      get tools() {
        return on ? [...MCP_TOOLS, mcpLogWorkTool('en')] : MCP_TOOLS
      },
      callTool: async () => ({ text: '' }),
      verifyToken: () => true
    })
    const port = await server.start(0)
    try {
      const names = async (): Promise<string[]> => {
        const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer x' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        })
        return ((await res.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name)
      }
      expect(await names()).not.toContain('log_work')
      on = true
      expect(await names()).toContain('log_work')
    } finally {
      await server.stop()
    }
  })

  it('không nằm trong danh sách công cụ mặc định; mô tả nói đúng ngôn ngữ báo cáo', () => {
    expect([...MCP_TOOLS, ...mcpToolList({ infraMap: true })].some((t) => t.name === 'log_work')).toBe(false)
    expect(mcpLogWorkTool('ja').description).toContain('Japanese')
    expect(mcpLogWorkTool('en').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
  })
})
