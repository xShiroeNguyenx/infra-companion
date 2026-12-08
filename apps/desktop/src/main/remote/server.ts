import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, relative, sep } from 'node:path'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { REMOTE_CLOSE, REMOTE_HEALTH_PATH, REMOTE_MAX_FRAME_CHARS, REMOTE_WS_PATH } from '@infra/shared'
import type { RemoteGateway } from '@infra/core'

/**
 * HTTP + WebSocket của tính năng điều khiển từ điện thoại (docs/PLAN-PHONE-REMOTE.md §2).
 *
 * CHỈ nghe trên 127.0.0.1 — đường duy nhất từ ngoài vào là `cloudflared` (tiến trình con nối RA
 * Cloudflare). Không import `electron` để chạy được trong script thử end-to-end ngoài app.
 *
 * Lớp chặn ở đây là phụ (lớp chính là chữ ký + PIN trong `RemoteGateway`):
 *  · `Host` phải là loopback hoặc đúng host công khai hiện tại → chặn DNS rebinding;
 *  · WebSocket phải có `Origin` đúng trang của mình → trang web khác không mở kết nối được;
 *  · số kết nối có trần, tin nhị phân bị từ chối, khung có giới hạn kích thước.
 */

export interface RemoteHttpOptions {
  /** 0 = cổng ngẫu nhiên (dùng trong script thử). */
  port: number
  gateway: RemoteGateway
  /** Host công khai hiện tại (vd `abc.trycloudflare.com`); `null` khi chưa biết. */
  publicHost(): string | null
  /** Chuỗi trả ở `/healthz` — main đặt giá trị mới trước mỗi lần tự kiểm qua tunnel. */
  healthToken(): string
  /** Thư mục trang điện thoại đã build (`out/remote-web`); thiếu thì phục vụ trang tạm. */
  webRoot?: string | null
  maxConnections?: number
}

export interface RemoteHttpServer {
  port: number
  close(): Promise<void>
}

export class RemoteListenError extends Error {
  constructor(
    readonly code: 'port-busy' | 'listen',
    message: string
  ) {
    super(message)
    this.name = 'RemoteListenError'
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
const KEEPALIVE_MS = 25_000

const HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin'
}

/** Trang tạm khi bản build thiếu trang điện thoại (chạy dev chưa build). Không script, không tài nguyên ngoài. */
const PLACEHOLDER = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Infra Companion</title></head><body style="font:16px system-ui;margin:2rem;background:#0b0b14;color:#e6e6f0"><h1 style="font-size:1.2rem">Infra Companion</h1><p>Remote control is on, but the phone page is missing from this build.</p></body></html>`

/** Kết nối nào ứ quá chừng này byte chưa gửi được (điện thoại mạng yếu) thì cắt — nối lại sẽ phát lại backlog. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json'
}

interface StaticFile {
  body: Buffer
  type: string
  /** Tên có mã băm (`assets/index-AbC123.js`) → cache lâu được. */
  immutable: boolean
}

/**
 * Nạp MỘT LẦN cả thư mục trang vào bộ nhớ (vài trăm KB). Đường dẫn được phục vụ là đúng tập file có
 * trong bản build — tra bảng chứ không ghép đường dẫn từ URL, nên không có chuyện `../` thoát ra ngoài.
 */
export function loadWebRoot(dir: string | null | undefined): Map<string, StaticFile> | null {
  if (!dir || !existsSync(join(dir, 'index.html'))) return null
  const files = new Map<string, StaticFile>()
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const full = join(current, name)
      if (statSync(full).isDirectory()) {
        walk(full)
        continue
      }
      const type = TYPES[extname(name).toLowerCase()]
      if (!type) continue
      const path = '/' + relative(dir, full).split(sep).join('/')
      files.set(path, { body: readFileSync(full), type, immutable: path.startsWith('/assets/') })
    }
  }
  walk(dir)
  return files
}

/** CSP của trang điện thoại: chỉ mã của chính nó, chỉ nối WebSocket về đúng chỗ nó được tải. */
function pageCsp(req: IncomingMessage): string {
  const host = (req.headers.host ?? '').trim()
  const loopback = LOOPBACK.has(hostOnly(host))
  const ws = loopback ? `ws://${host}` : `wss://${host}`
  return [
    "default-src 'none'",
    "script-src 'self'",
    // xterm chèn thẻ <style> lúc chạy để đo/tô màu ô chữ
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${ws}`,
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
}

function hostOnly(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/:\d+$/, '')
}

function hostAllowed(req: IncomingMessage, publicHost: string | null): boolean {
  const host = hostOnly(req.headers.host)
  return LOOPBACK.has(host) || (publicHost !== null && host === publicHost.toLowerCase())
}

function originAllowed(origin: string | undefined, publicHost: string | null): boolean {
  if (!origin) return false
  try {
    const url = new URL(origin)
    if (publicHost && url.protocol === 'https:' && url.host.toLowerCase() === publicHost.toLowerCase()) return true
    // Mở thẳng trên máy (thử nghiệm) — trình duyệt trên chính máy này, không đi qua tunnel
    return url.protocol === 'http:' && LOOPBACK.has(url.hostname.toLowerCase())
  } catch {
    return false
  }
}

function reply(res: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { ...HEADERS, 'content-type': type, 'content-length': Buffer.byteLength(body), ...extra })
  res.end(body)
}

function refuseUpgrade(socket: Duplex, status: string): void {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

function textOf(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return Buffer.from(data).toString('utf8')
}

export function startRemoteHttpServer(opts: RemoteHttpOptions): Promise<RemoteHttpServer> {
  const maxConnections = opts.maxConnections ?? 8
  const sockets = new Set<WebSocket>()
  const alive = new WeakMap<WebSocket, boolean>()
  const wss = new WebSocketServer({ noServer: true, maxPayload: REMOTE_MAX_FRAME_CHARS + 1024, perMessageDeflate: false })
  const site = loadWebRoot(opts.webRoot)

  const server = createServer((req, res) => {
    if (!hostAllowed(req, opts.publicHost())) return reply(res, 421, 'text/plain; charset=utf-8', 'Misdirected Request')
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed')
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (path === REMOTE_HEALTH_PATH) return reply(res, 200, 'text/plain; charset=utf-8', opts.healthToken())
    if (!site) {
      if (path === '/' || path === '/index.html') {
        return reply(res, 200, 'text/html; charset=utf-8', PLACEHOLDER, {
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
        })
      }
      return reply(res, 404, 'text/plain; charset=utf-8', 'Not Found')
    }
    const file = site.get(path === '/' ? '/index.html' : path)
    if (!file) return reply(res, 404, 'text/plain; charset=utf-8', 'Not Found')
    res.writeHead(200, {
      ...HEADERS,
      'content-type': file.type,
      'content-length': file.body.length,
      ...(file.immutable ? { 'cache-control': 'public, max-age=31536000, immutable' } : {}),
      ...(file.type.startsWith('text/html') ? { 'content-security-policy': pageCsp(req) } : {})
    })
    res.end(req.method === 'HEAD' ? undefined : file.body)
  })

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    const publicHost = opts.publicHost()
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    if (path !== REMOTE_WS_PATH || !hostAllowed(req, publicHost) || !originAllowed(origin, publicHost)) {
      return refuseUpgrade(socket, '403 Forbidden')
    }
    if (sockets.size >= maxConnections) return refuseUpgrade(socket, '503 Service Unavailable')
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws)
      alive.set(ws, true)
      const handle = opts.gateway.connect({
        origin: origin ?? '',
        send: (text) => {
          if (ws.readyState !== ws.OPEN) return
          // Bỏ một khung là vỡ số thứ tự của kênh mã hoá → cắt hẳn để điện thoại nối lại sạch sẽ
          if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
            ws.terminate()
            return
          }
          ws.send(text)
        },
        close: (code) => {
          if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code)
        }
      })
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          ws.close(REMOTE_CLOSE.protocol)
          return
        }
        handle.onMessage(textOf(data))
      })
      ws.on('pong', () => alive.set(ws, true))
      ws.on('error', () => undefined)
      ws.on('close', () => {
        sockets.delete(ws)
        handle.onClose()
      })
    })
  })

  // Cloudflare cắt WebSocket im lặng sau ~100 giây; ping cũng dọn kết nối chết (điện thoại tắt màn hình)
  const keepalive = setInterval(() => {
    for (const ws of sockets) {
      if (!alive.get(ws)) {
        ws.terminate()
        continue
      }
      alive.set(ws, false)
      ws.ping()
    }
  }, KEEPALIVE_MS)
  keepalive.unref()

  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      clearInterval(keepalive)
      wss.close()
      reject(new RemoteListenError(error.code === 'EADDRINUSE' ? 'port-busy' : 'listen', error.message))
    }
    server.once('error', onError)
    server.listen(opts.port, '127.0.0.1', () => {
      server.off('error', onError)
      server.on('error', () => undefined)
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(keepalive)
            for (const ws of sockets) ws.terminate()
            sockets.clear()
            wss.close()
            server.close(() => done())
            server.closeAllConnections()
          })
      })
    })
  })
}
