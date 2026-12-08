import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DownloadError,
  cloudflaredAsset,
  cloudflaredDownloadUrl,
  cloudflaredInstallName,
  cloudflaredQuickArgs,
  cloudflaredTokenArgs,
  downloadVerified,
  isRateLimitedLine,
  isTunnelRegisteredLine,
  lastErrorLine,
  parseQuickTunnelUrl,
  pushLogLine,
  sha256File
} from '@infra/core'
import { REMOTE_HEALTH_PATH, type RemoteErrorCode } from '@infra/shared'

/**
 * Tải (đúng bản ghim, kiểm sha256) và chạy `cloudflared` (docs/PLAN-PHONE-REMOTE.md §2).
 * Không import `electron`: `fetchImpl` do nơi gọi truyền vào (main dùng `net.fetch` để đi qua
 * proxy hệ thống), nhờ vậy script thử end-to-end chạy được bằng Node thường.
 */

export class RemoteStartError extends Error {
  constructor(
    readonly code: RemoteErrorCode,
    readonly detail: string | null = null
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'RemoteStartError'
  }
}

type FetchImpl = (url: string) => Promise<Response>

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited with ${String(code)}`))))
  })
}

/**
 * Đường dẫn tới `cloudflared` đã kiểm hash. Có sẵn mà hash khớp → dùng luôn; thiếu hoặc lệch
 * (file hỏng, bị thay) → tải lại. Hash được kiểm MỖI lần bật, không chỉ lần tải đầu.
 */
export async function ensureCloudflared(
  binDir: string,
  fetchImpl: FetchImpl,
  onProgress?: (fraction: number) => void
): Promise<string> {
  const asset = cloudflaredAsset(process.platform, process.arch)
  if (!asset) throw new RemoteStartError('unsupported-platform', `${process.platform}-${process.arch}`)
  const target = join(binDir, cloudflaredInstallName(process.platform))
  if (existsSync(target) && (await sha256File(target)) === asset.sha256) return target

  await mkdir(binDir, { recursive: true })
  await rm(target, { force: true })
  const progress = (received: number, total: number | null): void => onProgress?.(Math.min(1, received / (total ?? asset.size)))
  const url = cloudflaredDownloadUrl(asset)
  try {
    if (asset.kind === 'binary') {
      await downloadVerified(url, target, { sha256: asset.sha256, maxBytes: asset.size + 1_000_000, fetchImpl, onProgress: progress })
    } else {
      const tmp = await mkdtemp(join(binDir, 'dl-'))
      try {
        const archive = join(tmp, asset.file)
        await downloadVerified(url, archive, {
          sha256: asset.archiveSha256 ?? '',
          maxBytes: asset.size + 1_000_000,
          fetchImpl,
          onProgress: progress
        })
        await run('tar', ['-xzf', archive, '-C', tmp])
        const extracted = join(tmp, 'cloudflared')
        if (!existsSync(extracted) || (await sha256File(extracted)) !== asset.sha256) throw new RemoteStartError('checksum', 'cloudflared')
        await rename(extracted, target)
      } finally {
        await rm(tmp, { recursive: true, force: true })
      }
    }
  } catch (error) {
    if (error instanceof RemoteStartError) throw error
    if (error instanceof DownloadError) throw new RemoteStartError(error.code === 'checksum' ? 'checksum' : 'download', error.message)
    throw new RemoteStartError('download', error instanceof Error ? error.message : String(error))
  }
  if (process.platform !== 'win32') await chmod(target, 0o755)
  return target
}

export interface CloudflaredRun {
  /** Chế độ nhanh: địa chỉ trycloudflare.com đọc từ log. Chế độ cố định: không bao giờ resolve. */
  readonly url: Promise<string>
  /** Đã có ít nhất một kết nối tới Cloudflare. */
  readonly registered: Promise<void>
  readonly logs: string[]
  /** Gọi khi tiến trình thoát mà KHÔNG phải do `stop()`. */
  onUnexpectedExit(cb: (detail: string | null) => void): void
  stop(): void
}

export interface CloudflaredStartOptions {
  binary: string
  emptyConfigPath: string
  mode: 'quick' | 'fixed'
  port: number
  /** Chế độ cố định: đi qua biến môi trường, không bao giờ qua đối số. */
  token?: string
}

export function startCloudflared(opts: CloudflaredStartOptions): CloudflaredRun {
  const args = opts.mode === 'quick' ? cloudflaredQuickArgs(opts.port, opts.emptyConfigPath) : cloudflaredTokenArgs(opts.emptyConfigPath)
  // Bỏ mọi TUNNEL_* thừa hưởng từ môi trường của user: chỉ đúng thứ app muốn mới đến tay cloudflared
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) if (!key.toUpperCase().startsWith('TUNNEL_')) env[key] = value
  if (opts.mode === 'fixed' && opts.token) env.TUNNEL_TOKEN = opts.token

  const logs: string[] = []
  let stopped = false
  let exitHandler: ((detail: string | null) => void) | null = null
  let resolveUrl: (url: string) => void = () => undefined
  let rejectUrl: (error: Error) => void = () => undefined
  let resolveRegistered: () => void = () => undefined
  let rejectRegistered: (error: Error) => void = () => undefined
  const url = new Promise<string>((resolve, reject) => {
    resolveUrl = resolve
    rejectUrl = reject
  })
  const registered = new Promise<void>((resolve, reject) => {
    resolveRegistered = resolve
    rejectRegistered = reject
  })
  // Không ai chờ thì đừng để thành "unhandled rejection"
  url.catch(() => undefined)
  registered.catch(() => undefined)

  let child: ChildProcess
  try {
    child = spawn(opts.binary, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  } catch (error) {
    throw new RemoteStartError('spawn', error instanceof Error ? error.message : String(error))
  }

  const onLine = (line: string): void => {
    pushLogLine(logs, line)
    if (opts.mode === 'quick') {
      const found = parseQuickTunnelUrl(line)
      if (found) resolveUrl(found)
    }
    if (isTunnelRegisteredLine(line)) resolveRegistered()
  }
  for (const stream of [child.stdout, child.stderr]) {
    let buffer = ''
    stream?.setEncoding('utf8')
    stream?.on('data', (chunk: string) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) onLine(line)
      if (buffer.length > 8192) buffer = buffer.slice(-8192)
    })
  }

  const failAll = (error: RemoteStartError): void => {
    rejectUrl(error)
    rejectRegistered(error)
  }
  child.once('error', (error) => failAll(new RemoteStartError('spawn', error.message)))
  child.once('exit', (code) => {
    const detail = lastErrorLine(logs) ?? `exit code ${String(code)}`
    failAll(new RemoteStartError(isRateLimitedLine(detail) ? 'rate-limited' : 'exited', detail))
    if (!stopped) exitHandler?.(detail)
  })

  return {
    url,
    registered,
    logs,
    onUnexpectedExit: (cb) => {
      exitHandler = cb
    },
    stop: () => {
      if (stopped) return
      stopped = true
      failAll(new RemoteStartError('exited', 'stopped'))
      if (child.exitCode === null && !child.killed) child.kill()
    }
  }
}

/**
 * Tự gọi `<url>/healthz` QUA tunnel và chờ đúng chuỗi mình vừa đặt (§8 "API im lặng"): tiến
 * trình sống và đã in địa chỉ chưa có nghĩa là điện thoại vào được. DNS của địa chỉ trycloudflare
 * mới tạo thường cần vài giây — nên thử lại tới hạn.
 */
export async function probeHealth(url: string, expected: string, fetchImpl: FetchImpl, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let last = 'no answer'
  while (Date.now() < deadline) {
    try {
      const res = await fetchImpl(`${url}${REMOTE_HEALTH_PATH}`)
      const body = (await res.text()).trim()
      if (res.ok && body === expected) return
      last = `HTTP ${res.status}`
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  throw new RemoteStartError('health', last)
}

/** Chờ một promise có hạn; quá hạn thì ném `RemoteStartError(code)`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, code: RemoteErrorCode, detail: () => string | null): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RemoteStartError(code, detail())), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}
