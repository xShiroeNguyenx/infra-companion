import { describe, expect, it, vi } from 'vitest'
import { handleMcpMessage, type McpServerDeps } from './protocol'

const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_CLIENT = 'io.modelcontextprotocol/clientInfo'

function makeDeps(callTool: McpServerDeps['callTool'] = async () => ({ text: 'ok' })): McpServerDeps {
  return {
    serverInfo: { name: 'infra-companion', version: '1.2.3' },
    instructions: 'hello',
    tools: [{ name: 'echo', title: 'Echo', description: 'd', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }],
    callTool
  }
}

type Body = { id: unknown; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } }
const body = (reply: { body?: unknown }): Body => reply.body as Body

describe('handleMcpMessage — đời cũ (có initialize)', () => {
  it('initialize giữ phiên bản client xin nếu hiểu được, và báo tên client', async () => {
    const reply = await handleMcpMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code', version: '9' } } },
      {},
      makeDeps()
    )
    expect(reply.status).toBe(200)
    expect(body(reply).result).toEqual({
      protocolVersion: '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'infra-companion', version: '1.2.3' },
      instructions: 'hello'
    })
    expect(reply.initializedClient).toBe('claude-code 9')
  })

  it('phiên bản lạ → đề nghị bản mới nhất mình hiểu', async () => {
    const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, {}, makeDeps())
    expect(body(reply).result?.protocolVersion).toBe('2025-11-25')
  })

  it('notification và response của client → 202, không body', async () => {
    expect(await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, {}, makeDeps())).toEqual({ status: 202 })
    expect(await handleMcpMessage({ jsonrpc: '2.0', id: 5, result: {} }, {}, makeDeps())).toEqual({ status: 202 })
  })

  it('tools/list trả đủ trường, không có trường của đời mới', async () => {
    const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 'a', method: 'tools/list' }, { protocolVersion: '2025-11-25' }, makeDeps())
    expect(body(reply).result).toEqual({
      tools: [{ name: 'echo', title: 'Echo', description: 'd', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }]
    })
  })

  it('tools/call chuyển tham số + tên client của phiên, bọc kết quả thành content', async () => {
    const callTool = vi.fn(async () => ({ text: 'hi', isError: true }))
    const reply = await handleMcpMessage(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { a: 1 } } },
      { client: 'codex' },
      makeDeps(callTool)
    )
    expect(callTool).toHaveBeenCalledWith('echo', { a: 1 }, { client: 'codex' })
    expect(body(reply).result).toEqual({ content: [{ type: 'text', text: 'hi' }], isError: true })
  })

  it('tool ném lỗi → kết quả isError chứ không phải lỗi giao thức', async () => {
    const reply = await handleMcpMessage(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo' } },
      {},
      makeDeps(async () => {
        throw new Error('boom')
      })
    )
    expect(reply.status).toBe(200)
    expect(body(reply).result).toEqual({ content: [{ type: 'text', text: 'Tool failed: boom' }], isError: true })
  })

  it('tool không tồn tại / tham số sai kiểu → -32602, không gọi tool', async () => {
    const callTool = vi.fn(async () => ({ text: 'x' }))
    const unknown = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'nope' } }, {}, makeDeps(callTool))
    expect(body(unknown).error).toEqual({ code: -32602, message: 'Unknown tool: nope' })
    const badArgs = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: [1] } }, {}, makeDeps(callTool))
    expect(body(badArgs).error?.code).toBe(-32602)
    expect(callTool).not.toHaveBeenCalled()
  })

  it('ping → {}; method lạ → -32601 với HTTP 200', async () => {
    expect(body(await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, makeDeps())).result).toEqual({})
    const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'resources/list' }, {}, makeDeps())
    expect(reply.status).toBe(200)
    expect(body(reply).error?.code).toBe(-32601)
  })

  it('header phiên bản không hỗ trợ → 400', async () => {
    const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { protocolVersion: '1999-01-01' }, makeDeps())
    expect(reply.status).toBe(400)
  })
})

describe('handleMcpMessage — đời mới (không bắt tay)', () => {
  const meta = { [META_VERSION]: '2026-07-28', [META_CLIENT]: { name: 'new-client', version: '2' } }

  it('server/discover khai phiên bản + năng lực + serverInfo trong _meta', async () => {
    const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } }, {}, makeDeps())
    expect(reply.status).toBe(200)
    expect(body(reply).result).toMatchObject({
      resultType: 'complete',
      supportedVersions: ['2026-07-28'],
      capabilities: { tools: {} },
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'infra-companion', version: '1.2.3' } }
    })
    expect(reply.initializedClient).toBeUndefined()
  })

  it('tools/list và tools/call mang resultType; tên client lấy từ _meta', async () => {
    const callTool = vi.fn(async () => ({ text: 'hi' }))
    const list = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: meta } }, {}, makeDeps(callTool))
    expect(body(list).result).toMatchObject({ resultType: 'complete', cacheScope: 'private' })
    const call = await handleMcpMessage(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: {}, _meta: meta } },
      { protocolVersion: '2026-07-28', method: 'tools/call', name: 'echo', client: 'from-header' },
      makeDeps(callTool)
    )
    expect(callTool).toHaveBeenCalledWith('echo', {}, { client: 'new-client 2' })
    expect(body(call).result).toEqual({ resultType: 'complete', content: [{ type: 'text', text: 'hi' }], isError: false })
  })

  it('header lệch body → 400 -32020, không gọi tool', async () => {
    const callTool = vi.fn(async () => ({ text: 'hi' }))
    const message = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', _meta: meta } }
    for (const ctx of [{ protocolVersion: '2025-11-25' }, { method: 'tools/list' }, { name: 'other' }]) {
      const reply = await handleMcpMessage(message, ctx, makeDeps(callTool))
      expect(reply.status).toBe(400)
      expect(body(reply).error?.code).toBe(-32020)
    }
    expect(callTool).not.toHaveBeenCalled()
  })

  it('phiên bản không hỗ trợ → 400 -32022 kèm danh sách hỗ trợ', async () => {
    const reply = await handleMcpMessage(
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [META_VERSION]: '2030-01-01' } } },
      {},
      makeDeps()
    )
    expect(reply.status).toBe(400)
    expect(body(reply).error).toMatchObject({ code: -32022, data: { supported: ['2026-07-28'] } })
  })

  it('method lạ → 404 -32601', async () => {
    const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'resources/list', params: { _meta: meta } }, {}, makeDeps())
    expect(reply.status).toBe(404)
    expect(body(reply).error?.code).toBe(-32601)
  })
})

describe('handleMcpMessage — message hỏng', () => {
  it.each([[[{ jsonrpc: '2.0', id: 1, method: 'ping' }]], ['text'], [null], [{ id: 1, method: 'ping' }], [{ jsonrpc: '2.0', id: {}, method: 'ping' }]])(
    '%j → 400 -32600',
    async (message) => {
      const reply = await handleMcpMessage(message, {}, makeDeps())
      expect(reply.status).toBe(400)
      expect(body(reply).error?.code).toBe(-32600)
    }
  )

  it('tên client tự khai bị cắt ngắn và bỏ ký tự điều khiển', async () => {
    const reply = await handleMcpMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: `evil\n${'x'.repeat(200)}` } } },
      {},
      makeDeps()
    )
    expect(reply.initializedClient).toHaveLength(80)
    expect(reply.initializedClient).not.toContain('\n')
  })
})
