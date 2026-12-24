import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import type { AppEventDto, HostProposalRecord, MetricSampleDto } from '@infra/shared'
import { SlidingWindowLimiter, findLocalApiToken, generateLocalApiToken, hashLocalApiToken } from './auth'
import { LocalApiHttpServer, type LocalApiLogEntry } from './httpServer'
import { createProposalRecord } from './proposals'
import { routeLocalApi, type LocalApiBackend, type LocalApiCaller } from './router'

const FULL = generateLocalApiToken()
const READ_ONLY = generateLocalApiToken()
const TOKENS = [
  { id: 't-full', name: 'cmdb', hash: hashLocalApiToken(FULL), scopes: ['hosts.read', 'hosts.propose', 'monitor.read', 'events.read'] as const },
  { id: 't-read', name: 'dashboard', hash: hashLocalApiToken(READ_ONLY), scopes: ['hosts.read'] as const }
]

interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  json: () => any // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Request thô bằng node:http — fetch không cho đặt header `Host`, mà đó là thứ cần test. */
function send(port: number, opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path ?? '/api/v1/ping', headers: opts.headers ?? {} }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({ status: res.statusCode ?? 0, headers: res.headers, json: () => JSON.parse(text) })
      })
    })
    req.on('error', reject)
    if (opts.body !== undefined) req.write(opts.body)
    req.end()
  })
}

function makeBackend(state: { unlocked: boolean; proposals: HostProposalRecord[] }): LocalApiBackend {
  const sample = { hostId: 'h1', ts: 0, ok: true, cpuPct: 10, load1: 0.5, memUsedPct: 40, diskUsedPct: 50, diskMount: '/', uptimeSec: 10, netRxKbps: 1, netTxKbps: 2 } as MetricSampleDto
  return {
    appVersion: '9.9.9',
    vaultUnlocked: () => state.unlocked,
    hosts: () => [{ id: 'h1', label: 'app-01', group: 'Production', protocol: 'ssh', tags: ['production'] }],
    groups: () => [{ id: 'g1', name: 'Production', parentId: null }],
    samples: () => [{ label: 'app-01', sample }],
    events: ({ limit }) => [{ id: 1, ts: 0, kind: 'alert', source: 'monitor', severity: 'warning', hostId: 'h1', title: 'CPU', detail: null, ackedAt: null } satisfies AppEventDto].slice(0, limit),
    submitProposal: (caller, input) => {
      if (state.proposals.filter((p) => p.tokenId === caller.tokenId && p.status === 'pending').length >= 1) return { ok: false, code: 'too_many_pending' }
      const record = createProposalRecord({ tokenId: caller.tokenId, tokenName: caller.tokenName, ...input, now: 0 })
      state.proposals.push(record)
      return { ok: true, record }
    },
    getProposal: (caller, id) => state.proposals.find((p) => p.id === id && p.tokenId === caller.tokenId) ?? null
  }
}

let server: LocalApiHttpServer | null = null

afterEach(async () => {
  await server?.stop()
  server = null
})

async function start(state = { unlocked: true, proposals: [] as HostProposalRecord[] }, log: LocalApiLogEntry[] = [], ratePerMinute = 60): Promise<number> {
  const backend = makeBackend(state)
  server = new LocalApiHttpServer({
    authenticate: (token) => {
      const found = findLocalApiToken(token, TOKENS)
      return found ? ({ tokenId: found.id, tokenName: found.name, scopes: found.scopes } satisfies LocalApiCaller) : null
    },
    handle: (req) => routeLocalApi(req, backend),
    onRequest: (entry) => log.push(entry),
    ratePerMinute
  })
  return server.start(0)
}

const auth = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` })

describe('auth helpers', () => {
  it('token có tiền tố icapi_, tìm đúng bản ghi, từ chối token lạ / sai tiền tố', () => {
    expect(FULL.startsWith('icapi_')).toBe(true)
    expect(findLocalApiToken(FULL, TOKENS)?.id).toBe('t-full')
    expect(findLocalApiToken(READ_ONLY, TOKENS)?.id).toBe('t-read')
    expect(findLocalApiToken(generateLocalApiToken(), TOKENS)).toBeNull()
    expect(findLocalApiToken(`icmcp_${FULL.slice(6)}`, TOKENS)).toBeNull()
    expect(findLocalApiToken('', TOKENS)).toBeNull()
  })

  it('SlidingWindowLimiter chặn khi vượt và mở lại khi cửa sổ trôi qua', () => {
    const limiter = new SlidingWindowLimiter(2, 1000)
    expect(limiter.hit('a', 0)).toBe(true)
    expect(limiter.hit('a', 10)).toBe(true)
    expect(limiter.hit('a', 20)).toBe(false)
    expect(limiter.hit('b', 20)).toBe(true)
    expect(limiter.retryAfterSec('a', 20)).toBe(1)
    expect(limiter.hit('a', 1001)).toBe(true)
  })
})

describe('LocalApiHttpServer', () => {
  it('ping trả tên token + quyền; ghi nhật ký không có token', async () => {
    const log: LocalApiLogEntry[] = []
    const port = await start(undefined, log)
    const res = await send(port, { headers: auth(FULL) })
    expect(res.status).toBe(200)
    expect(res.json()).toMatchObject({ app: 'Infra Companion', version: '9.9.9', token: 'cmdb', vaultUnlocked: true })
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
    expect(log).toEqual([{ method: 'GET', path: '/api/v1/ping', status: 200, tokenName: 'cmdb' }])
  })

  it('chặn Host lạ (DNS rebinding), Origin lạ, thiếu / sai token, đường ngoài /api/v1', async () => {
    const port = await start()
    expect((await send(port, { headers: { ...auth(FULL), Host: 'evil.example.com' } })).status).toBe(403)
    expect((await send(port, { headers: { ...auth(FULL), Origin: 'https://example.com' } })).status).toBe(403)
    expect((await send(port, { headers: { ...auth(FULL), Origin: 'http://localhost:3000' } })).status).toBe(200)
    const noToken = await send(port, {})
    expect(noToken.status).toBe(401)
    expect(noToken.json().error.code).toBe('unauthorized')
    expect((await send(port, { headers: auth(generateLocalApiToken()) })).status).toBe(401)
    expect((await send(port, { path: '/mcp', headers: auth(FULL) })).status).toBe(404)
  })

  it('kiểm quyền theo token: thiếu quyền → 403 forbidden_scope kèm quyền cần', async () => {
    const port = await start()
    expect((await send(port, { path: '/api/v1/hosts', headers: auth(READ_ONLY) })).json()).toEqual({
      hosts: [{ id: 'h1', label: 'app-01', group: 'Production', protocol: 'ssh', tags: ['production'] }]
    })
    const denied = await send(port, { path: '/api/v1/monitor', headers: auth(READ_ONLY) })
    expect(denied.status).toBe(403)
    expect(denied.json().error).toMatchObject({ code: 'forbidden_scope', required: 'monitor.read' })
  })

  it('vault khoá → 423 cho dữ liệu, nhưng vẫn nhận đề xuất', async () => {
    const port = await start({ unlocked: false, proposals: [] })
    expect((await send(port, { path: '/api/v1/hosts', headers: auth(FULL) })).status).toBe(423)
    const created = await send(port, {
      method: 'POST',
      path: '/api/v1/host-proposals',
      headers: { ...auth(FULL), 'Content-Type': 'application/json' },
      body: JSON.stringify({ hosts: [{ hostname: '203.0.113.10' }] })
    })
    expect(created.status).toBe(202)
    expect(created.json()).toMatchObject({ status: 'pending', total: 1 })
  })

  it('đề xuất: 415 khi không phải JSON, 400 invalid_json, 400 secret_field, hỏi trạng thái chỉ thấy của chính token', async () => {
    const state = { unlocked: true, proposals: [] as HostProposalRecord[] }
    const port = await start(state)
    const post = (body: string, token = FULL, type = 'application/json'): Promise<Reply> =>
      send(port, { method: 'POST', path: '/api/v1/host-proposals', headers: { ...auth(token), 'Content-Type': type }, body })

    expect((await post('{}', FULL, 'text/plain')).status).toBe(415)
    expect((await post('{nope')).json().error.code).toBe('invalid_json')
    const secret = await post(JSON.stringify({ hosts: [{ hostname: '203.0.113.10', password: 'x' }] }))
    expect(secret.status).toBe(400)
    expect(secret.json().error).toMatchObject({ code: 'secret_field', issues: [{ row: 0, field: 'password', problem: 'secret_field' }] })
    // Token chỉ-đọc không gửi đề xuất được
    expect((await post(JSON.stringify({ hosts: [{ hostname: '203.0.113.10' }] }), READ_ONLY)).status).toBe(403)

    const ok = await post(JSON.stringify({ source: 'cmdb', hosts: [{ hostname: '203.0.113.10' }] }))
    expect(ok.status).toBe(202)
    const id = ok.json().id as string
    const status = await send(port, { path: `/api/v1/host-proposals/${id}`, headers: auth(FULL) })
    expect(status.json()).toMatchObject({ id, status: 'pending', source: 'cmdb', total: 1, added: [], skipped: 0 })

    // Backend giả cho tối đa 1 đề xuất chờ / token
    expect((await post(JSON.stringify({ hosts: [{ hostname: '203.0.113.11' }] }))).json().error.code).toBe('too_many_pending')
    expect((await send(port, { path: '/api/v1/host-proposals/p_none', headers: auth(FULL) })).status).toBe(404)
  })

  it('405 kèm Allow khi sai phương thức; 400 khi tham số events sai', async () => {
    const port = await start()
    const wrong = await send(port, { method: 'DELETE', path: '/api/v1/hosts', headers: auth(FULL) })
    expect(wrong.status).toBe(405)
    expect(wrong.headers.allow).toBe('GET')
    expect((await send(port, { path: '/api/v1/events?limit=0', headers: auth(FULL) })).status).toBe(400)
    expect((await send(port, { path: '/api/v1/events?since=yesterday', headers: auth(FULL) })).status).toBe(400)
    const events = await send(port, { path: '/api/v1/events?since=2026-01-01T00:00:00Z&limit=5', headers: auth(FULL) })
    expect(events.json().events[0]).toMatchObject({ id: 1, ts: '1970-01-01T00:00:00.000Z', title: 'CPU' })
  })

  it('giới hạn tốc độ theo token → 429 kèm Retry-After', async () => {
    const port = await start(undefined, [], 2)
    expect((await send(port, { headers: auth(FULL) })).status).toBe(200)
    expect((await send(port, { headers: auth(FULL) })).status).toBe(200)
    const limited = await send(port, { headers: auth(FULL) })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
    // Token khác không bị ảnh hưởng
    expect((await send(port, { headers: auth(READ_ONLY) })).status).toBe(200)
  })
})
