import { request } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpHttpServer, generateMcpToken, hashMcpToken, verifyMcpToken } from './httpServer'
import type { McpServerDeps } from './protocol'

const TOKEN = generateMcpToken()
const HASH = hashMcpToken(TOKEN)

interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  text: string
  json: () => { result?: Record<string, unknown>; error?: { code: number } }
}

/** Gửi request thô bằng node:http — fetch không cho đặt header `Host`, mà đó là thứ cần test. */
function send(port: number, opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, method: opts.method ?? 'POST', path: opts.path ?? '/mcp', headers: opts.headers ?? {} },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) })
        })
      }
    )
    req.on('error', reject)
    if (opts.body !== undefined) req.write(opts.body)
    req.end()
  })
}

const authed = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }
const rpc = (method: string, params?: unknown, id: number | undefined = 1): string => JSON.stringify({ jsonrpc: '2.0', id, method, params })

let server: McpHttpServer | null = null

async function start(callTool: McpServerDeps['callTool'] = async () => ({ text: 'ok' })): Promise<number> {
  server = new McpHttpServer({
    serverInfo: { name: 'infra-companion', version: '0.0.0' },
    instructions: 'i',
    tools: [{ name: 'echo', title: 'Echo', description: 'd', inputSchema: { type: 'object' } }],
    callTool,
    verifyToken: (token) => verifyMcpToken(token, HASH)
  })
  // Cổng 0 = hệ điều hành chọn — không khẳng định gì ở một cổng cố định
  return server.start(0)
}

afterEach(async () => {
  await server?.stop()
  server = null
})

describe('token', () => {
  it('sinh ngẫu nhiên, kiểm bằng bản băm', () => {
    expect(TOKEN).toMatch(/^icmcp_[\w-]{43}$/)
    expect(generateMcpToken()).not.toBe(TOKEN)
    expect(HASH).toMatch(/^[0-9a-f]{64}$/)
    expect(verifyMcpToken(TOKEN, HASH)).toBe(true)
    expect(verifyMcpToken(`${TOKEN}x`, HASH)).toBe(false)
    expect(verifyMcpToken('', HASH)).toBe(false)
    expect(verifyMcpToken(TOKEN, null)).toBe(false)
    expect(verifyMcpToken(TOKEN, 'not-a-hash')).toBe(false)
  })
})

describe('McpHttpServer', () => {
  it('đời cũ: initialize → notification → tools/list → tools/call, nhớ tên client theo phiên', async () => {
    const callTool = vi.fn(async () => ({ text: 'pong' }))
    const port = await start(callTool)

    const init = await send(port, { headers: authed, body: rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code', version: '1' } }) })
    expect(init.status).toBe(200)
    expect(init.json().result?.protocolVersion).toBe('2025-06-18')
    const session = String(init.headers['mcp-session-id'])
    expect(session).toMatch(/^[0-9a-f-]{36}$/)

    const notified = await send(port, { headers: authed, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
    expect(notified.status).toBe(202)
    expect(notified.text).toBe('')

    const list = await send(port, { headers: { ...authed, 'MCP-Protocol-Version': '2025-06-18' }, body: rpc('tools/list') })
    expect((list.json().result?.tools as unknown[]).length).toBe(1)

    const call = await send(port, { headers: { ...authed, 'Mcp-Session-Id': session }, body: rpc('tools/call', { name: 'echo', arguments: { a: 1 } }) })
    expect(call.json().result).toEqual({ content: [{ type: 'text', text: 'pong' }], isError: false })
    expect(callTool).toHaveBeenCalledWith('echo', { a: 1 }, { client: 'claude-code 1' })
  })

  it('đời mới: server/discover + tools/call không cần bắt tay', async () => {
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'modern' } }
    const callTool = vi.fn(async () => ({ text: 'pong' }))
    const port = await start(callTool)
    const headers = { ...authed, 'MCP-Protocol-Version': '2026-07-28' }

    const discover = await send(port, { headers: { ...headers, 'Mcp-Method': 'server/discover' }, body: rpc('server/discover', { _meta: meta }) })
    expect(discover.status).toBe(200)
    expect(discover.json().result).toMatchObject({ resultType: 'complete', supportedVersions: ['2026-07-28'] })
    expect(discover.headers['mcp-session-id']).toBeUndefined()

    const call = await send(port, {
      headers: { ...headers, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'echo' },
      body: rpc('tools/call', { name: 'echo', arguments: {}, _meta: meta })
    })
    expect(call.json().result).toMatchObject({ resultType: 'complete', isError: false })
    expect(callTool).toHaveBeenCalledWith('echo', {}, { client: 'modern' })

    const mismatch = await send(port, { headers: { ...headers, 'Mcp-Name': 'other' }, body: rpc('tools/call', { name: 'echo', _meta: meta }) })
    expect(mismatch.status).toBe(400)
    expect(mismatch.json().error?.code).toBe(-32020)
  })

  it('thiếu / sai token → 401, tool không bị gọi', async () => {
    const callTool = vi.fn(async () => ({ text: 'x' }))
    const port = await start(callTool)
    const body = rpc('tools/call', { name: 'echo' })
    const attempts: Array<Record<string, string>> = [
      { 'Content-Type': 'application/json' },
      { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
      { 'Content-Type': 'application/json', Authorization: `Basic ${TOKEN}` }
    ]
    for (const headers of attempts) {
      const reply = await send(port, { headers, body })
      expect(reply.status).toBe(401)
      expect(reply.headers['www-authenticate']).toBe('Bearer')
    }
    expect(callTool).not.toHaveBeenCalled()
  })

  it('Host / Origin không phải loopback → 403 dù token đúng (DNS rebinding, trang web lạ)', async () => {
    const callTool = vi.fn(async () => ({ text: 'x' }))
    const port = await start(callTool)
    const body = rpc('tools/call', { name: 'echo' })
    expect((await send(port, { headers: { ...authed, Host: `example.com:${port}` }, body })).status).toBe(403)
    expect((await send(port, { headers: { ...authed, Origin: 'https://example.com' }, body })).status).toBe(403)
    expect((await send(port, { headers: { ...authed, Origin: 'null' }, body })).status).toBe(403)
    expect(callTool).not.toHaveBeenCalled()
    // loopback thì qua
    expect((await send(port, { headers: { ...authed, Host: `localhost:${port}`, Origin: 'http://localhost:3000' }, body })).status).toBe(200)
  })

  it('sai đường dẫn / method / content-type / JSON hỏng / body quá lớn', async () => {
    const port = await start()
    expect((await send(port, { path: '/', headers: authed, body: rpc('ping') })).status).toBe(404)
    const get = await send(port, { method: 'GET', headers: authed })
    expect(get.status).toBe(405)
    expect(get.headers.allow).toBe('POST')
    expect((await send(port, { method: 'DELETE', headers: authed })).status).toBe(405)
    expect((await send(port, { headers: { ...authed, 'Content-Type': 'text/plain' }, body: rpc('ping') })).status).toBe(415)
    const broken = await send(port, { headers: authed, body: '{not json' })
    expect(broken.status).toBe(400)
    expect(broken.json().error?.code).toBe(-32700)
    expect((await send(port, { headers: authed, body: JSON.stringify([JSON.parse(rpc('ping'))]) })).status).toBe(400)
    expect((await send(port, { headers: authed, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(1_100_000) } }) })).status).toBe(413)
    // không có header CORS nào → trình duyệt không đọc được câu trả lời
    expect((await send(port, { headers: authed, body: rpc('ping') })).headers['access-control-allow-origin']).toBeUndefined()
  })

  it('chỉ nghe trên 127.0.0.1; cổng đang bị chiếm thì start() ném; stop() trả cổng lại', async () => {
    const port = await start()
    expect(server?.port).toBe(port)
    const second = new McpHttpServer({ serverInfo: { name: 'x', version: '0' }, instructions: '', tools: [], callTool: async () => ({ text: '' }), verifyToken: () => true })
    await expect(second.start(port)).rejects.toMatchObject({ code: 'EADDRINUSE' })
    expect(second.port).toBeNull()

    await server?.stop()
    expect(server?.port).toBeNull()
    await expect(send(port, { headers: authed, body: rpc('ping') })).rejects.toThrow()
    // cổng đã được trả → server khác mở lại được đúng cổng đó
    expect(await second.start(port)).toBe(port)
    await second.stop()
  })
})
