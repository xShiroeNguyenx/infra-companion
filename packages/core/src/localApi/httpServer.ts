import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { LOCAL_API_BASE_PATH, LOCAL_API_LIMITS, type LocalApiErrorName } from '@infra/shared'
import { SlidingWindowLimiter } from './auth'
import { apiError, type LocalApiCaller, type LocalApiRequest, type LocalApiResponse } from './router'

/**
 * Tầng HTTP của API cho công cụ ngoài, chỉ nghe trên 127.0.0.1.
 *
 * Thứ tự kiểm như MCP server (mỗi lớp chặn một kiểu tấn công khác):
 *  1. `Host` phải là loopback → chặn DNS rebinding;
 *  2. `Origin` (nếu có) phải là loopback → chặn trang web trong trình duyệt gọi sang;
 *  3. token `Authorization: Bearer` → chặn tiến trình khác trên máy không được cấp;
 *  4. giới hạn tốc độ theo token;
 *  5. POST phải `Content-Type: application/json` → form HTML không tự gửi được kiểu này.
 * Không trả header CORS nào, nên trình duyệt cũng không đọc được câu trả lời.
 */

const MAX_BODY_BYTES = 1_000_000
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export interface LocalApiLogEntry {
  method: string
  path: string
  status: number
  tokenName: string | null
  error?: string
}

export interface LocalApiHttpServerOptions {
  /** Token → người gọi, hoặc null. Gọi mỗi request nên thu hồi token có hiệu lực ngay. */
  authenticate(token: string): LocalApiCaller | null
  handle(req: LocalApiRequest): LocalApiResponse | Promise<LocalApiResponse>
  onRequest?(entry: LocalApiLogEntry): void
  now?(): number
  /** Mặc định `LOCAL_API_LIMITS.ratePerMinute`. */
  ratePerMinute?: number
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

function hostOnly(value: string): string {
  return value.replace(/:\d+$/, '').toLowerCase()
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin)
    return LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) || url.hostname === '::1'
  } catch {
    return false
  }
}

function send(res: ServerResponse, reply: LocalApiResponse): void {
  const text = JSON.stringify(reply.body)
  res.writeHead(reply.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(reply.headers ?? {})
  })
  res.end(text)
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (chunk: Buffer) => {
      if (over) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        over = true
        resolve(null)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!over) resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', () => resolve(null))
  })
}

function errorCode(reply: LocalApiResponse): string | undefined {
  if (reply.status < 400) return undefined
  const body = reply.body as { error?: { code?: unknown } } | null
  return typeof body?.error?.code === 'string' ? body.error.code : undefined
}

export class LocalApiHttpServer {
  private server: Server | null = null
  private readonly limiter: SlidingWindowLimiter

  constructor(private readonly options: LocalApiHttpServerOptions) {
    this.limiter = new SlidingWindowLimiter(options.ratePerMinute ?? LOCAL_API_LIMITS.ratePerMinute, 60_000)
  }

  get port(): number | null {
    const address = this.server?.address() as AddressInfo | null | undefined
    return address ? address.port : null
  }

  /** Mở cổng trên 127.0.0.1. `port = 0` → hệ điều hành chọn (dùng cho test). Cổng bận thì NÉM. */
  async start(port: number): Promise<number> {
    await this.stop()
    const server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) send(res, apiError(500, 'internal', 'Internal error'))
        else res.end()
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    this.server = server
    return (server.address() as AddressInfo).port
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.limiter.clear()
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase()
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const fullPath = url.pathname
    let tokenName: string | null = null
    const reply = (response: LocalApiResponse): void => {
      send(res, response)
      const error = errorCode(response)
      this.options.onRequest?.({ method, path: fullPath.slice(0, 200), status: response.status, tokenName, ...(error ? { error } : {}) })
    }
    const fail = (status: number, code: LocalApiErrorName, message: string, headers?: Record<string, string>): void => reply(apiError(status, code, message, {}, headers))

    if (!LOOPBACK_HOSTS.has(hostOnly(header(req, 'host') ?? ''))) return fail(403, 'forbidden', 'Forbidden host')
    const origin = header(req, 'origin')
    if (origin !== undefined && !isLoopbackOrigin(origin)) return fail(403, 'forbidden', 'Forbidden origin')

    if (fullPath !== LOCAL_API_BASE_PATH && !fullPath.startsWith(`${LOCAL_API_BASE_PATH}/`)) return fail(404, 'not_found', `The API lives under ${LOCAL_API_BASE_PATH}`)

    const auth = /^Bearer\s+(\S+)\s*$/i.exec(header(req, 'authorization') ?? '')
    const caller = auth ? this.options.authenticate(auth[1] ?? '') : null
    if (!caller) return fail(401, 'unauthorized', 'Missing or invalid token', { 'WWW-Authenticate': 'Bearer' })
    tokenName = caller.tokenName

    const now = this.options.now?.() ?? Date.now()
    if (!this.limiter.hit(caller.tokenId, now)) {
      return fail(429, 'rate_limited', 'Too many requests for this token', { 'Retry-After': String(this.limiter.retryAfterSec(caller.tokenId, now)) })
    }

    let body: unknown
    if (method === 'POST') {
      if (!/^application\/json\b/i.test(header(req, 'content-type') ?? '')) return fail(415, 'unsupported_media_type', 'Content-Type must be application/json')
      const raw = await readBody(req)
      if (raw === null) return fail(413, 'payload_too_large', 'Request body too large')
      try {
        body = JSON.parse(raw)
      } catch {
        return fail(400, 'invalid_json', 'Body is not valid JSON')
      }
    }

    const path = fullPath.slice(LOCAL_API_BASE_PATH.length) || '/'
    reply(await this.options.handle({ method, path, query: url.searchParams, body, caller }))
  }
}
