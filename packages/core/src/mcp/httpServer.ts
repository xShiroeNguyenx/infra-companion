import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { MCP_PATH } from '@infra/shared'
import { handleMcpMessage, mcpParseError, type McpServerDeps } from './protocol'

/**
 * Tầng HTTP của MCP server: một endpoint POST duy nhất, chỉ nghe trên loopback.
 *
 * Thứ tự kiểm cố ý — mỗi lớp chặn một kiểu tấn công khác, và lớp sau không thay được lớp trước:
 *  1. `Host` phải là loopback   → chặn DNS rebinding (trang web trỏ tên miền của nó về 127.0.0.1);
 *  2. `Origin` (nếu có) phải là loopback → chặn trang web bất kỳ trong trình duyệt gọi sang;
 *  3. token `Authorization: Bearer` → chặn tiến trình khác trên máy không được cấp quyền;
 *  4. `Content-Type: application/json` → một form HTML không tự gửi được kiểu này.
 * Không có header CORS nào được trả, nên trình duyệt cũng không đọc được câu trả lời.
 */

const TOKEN_PREFIX = 'icmcp_'
const MAX_BODY_BYTES = 1_000_000
const MAX_SESSIONS = 64
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Token mới: 256 bit ngẫu nhiên. Tiền tố để người dùng (và công cụ quét bí mật) nhận ra nó là gì. */
export function generateMcpToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url')
}

/** Chỉ bản băm này được lưu xuống đĩa. Token 256 bit ngẫu nhiên nên không cần KDF chậm. */
export function hashMcpToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** So token client gửi với bản băm đã lưu, thời gian không phụ thuộc nội dung. */
export function verifyMcpToken(token: string, expectedHash: string | null | undefined): boolean {
  if (!token || !expectedHash || !/^[0-9a-f]{64}$/.test(expectedHash)) return false
  return timingSafeEqual(Buffer.from(hashMcpToken(token), 'hex'), Buffer.from(expectedHash, 'hex'))
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

function hostOnly(value: string): string {
  // "127.0.0.1:47821" → "127.0.0.1"; "[::1]:47821" → "[::1]"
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

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  if (body === undefined) {
    res.writeHead(status, headers)
    res.end()
    return
  }
  const text = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), ...headers })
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

export interface McpHttpServerOptions extends McpServerDeps {
  /** Token client gửi có đúng không. Gọi mỗi request, nên đổi token có hiệu lực ngay. */
  verifyToken(token: string): boolean
}

export class McpHttpServer {
  private server: Server | null = null
  /** Mcp-Session-Id → tên client khai ở `initialize`. Chỉ để ghi nhật ký; không phải cơ chế xác thực. */
  private readonly sessions = new Map<string, string>()

  constructor(private readonly options: McpHttpServerOptions) {}

  get port(): number | null {
    const address = this.server?.address() as AddressInfo | null | undefined
    return address ? address.port : null
  }

  /** Mở cổng trên 127.0.0.1. `port = 0` → hệ điều hành chọn (dùng cho test). Cổng bận thì NÉM. */
  async start(port: number): Promise<number> {
    await this.stop()
    const server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) send(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } })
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
    this.sessions.clear()
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      // keep-alive của client giữ `close` treo vô hạn → cắt hẳn
      server.closeAllConnections()
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!LOOPBACK_HOSTS.has(hostOnly(header(req, 'host') ?? ''))) return send(res, 403, { error: 'Forbidden host' })
    const origin = header(req, 'origin')
    if (origin !== undefined && !isLoopbackOrigin(origin)) return send(res, 403, { error: 'Forbidden origin' })

    const path = (req.url ?? '').split('?')[0]
    if (path !== MCP_PATH) return send(res, 404, { error: 'Not found' })
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' })

    const auth = /^Bearer\s+(\S+)\s*$/i.exec(header(req, 'authorization') ?? '')
    if (!auth || !this.options.verifyToken(auth[1] ?? '')) {
      return send(res, 401, { error: 'Missing or invalid token' }, { 'WWW-Authenticate': 'Bearer' })
    }
    if (!/^application\/json\b/i.test(header(req, 'content-type') ?? '')) {
      return send(res, 415, { error: 'Content-Type must be application/json' })
    }

    const raw = await readBody(req)
    if (raw === null) return send(res, 413, { error: 'Request body too large' })
    let message: unknown
    try {
      message = JSON.parse(raw)
    } catch {
      const reply = mcpParseError()
      return send(res, reply.status, reply.body)
    }

    const sessionId = header(req, 'mcp-session-id')
    const userAgent = (header(req, 'user-agent') ?? '').split(/[\s/]/)[0]?.slice(0, 40)
    const reply = await handleMcpMessage(
      message,
      {
        protocolVersion: header(req, 'mcp-protocol-version'),
        method: header(req, 'mcp-method'),
        name: header(req, 'mcp-name'),
        client: (sessionId ? this.sessions.get(sessionId) : undefined) ?? (userAgent || undefined)
      },
      this.options
    )

    const headers: Record<string, string> = {}
    if (reply.initializedClient !== undefined) {
      if (this.sessions.size >= MAX_SESSIONS) {
        const oldest = this.sessions.keys().next().value
        if (oldest !== undefined) this.sessions.delete(oldest)
      }
      const id = randomUUID()
      this.sessions.set(id, reply.initializedClient)
      headers['Mcp-Session-Id'] = id
    }
    send(res, reply.status, reply.body, headers)
  }
}
