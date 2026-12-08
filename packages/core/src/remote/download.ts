import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { once } from 'node:events'

/**
 * Tải một file về đĩa và CHỈ giữ nó khi sha256 khớp giá trị đã ghim. Dùng cho `cloudflared`
 * (docs/PLAN-PHONE-REMOTE.md §2): một file chạy được tải từ internet mà không kiểm hash thì ai
 * chen được vào đường tải là chạy được mã trên máy user.
 *
 * Ghi vào `<dest>.part` rồi mới đổi tên: tải dở / sai hash không bao giờ để lại một file mang
 * đúng tên mà lần chạy sau tưởng là đã tải xong.
 */

export class DownloadError extends Error {
  constructor(
    readonly code: 'http' | 'too-large' | 'checksum' | 'network',
    message: string
  ) {
    super(message)
    this.name = 'DownloadError'
  }
}

export interface DownloadOptions {
  sha256: string
  /** Chặn trên số byte — server trả nhiều hơn thì dừng ngay, không đợi tải hết. */
  maxBytes: number
  /** Mặc định `globalThis.fetch`. Main truyền `net.fetch` của Electron để đi qua proxy hệ thống. */
  fetchImpl?: (url: string) => Promise<Response>
  onProgress?: (received: number, total: number | null) => void
}

export async function downloadVerified(url: string, dest: string, opts: DownloadOptions): Promise<void> {
  const fetchImpl = opts.fetchImpl ?? ((u: string) => fetch(u))
  let response: Response
  try {
    response = await fetchImpl(url)
  } catch (error) {
    throw new DownloadError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok || !response.body) throw new DownloadError('http', `HTTP ${response.status}`)
  const lengthHeader = Number(response.headers.get('content-length'))
  const total = Number.isFinite(lengthHeader) && lengthHeader > 0 ? lengthHeader : null
  if (total !== null && total > opts.maxBytes) throw new DownloadError('too-large', `${total} bytes`)

  const part = `${dest}.part`
  const hash = createHash('sha256')
  const out = createWriteStream(part)
  let received = 0
  try {
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.length
      if (received > opts.maxBytes) {
        await reader.cancel()
        throw new DownloadError('too-large', `> ${opts.maxBytes} bytes`)
      }
      hash.update(value)
      if (!out.write(value)) await once(out, 'drain')
      opts.onProgress?.(received, total)
    }
    out.end()
    await once(out, 'finish')
    const actual = hash.digest('hex')
    if (actual !== opts.sha256.toLowerCase()) throw new DownloadError('checksum', `sha256 ${actual}`)
    await rename(part, dest)
  } catch (error) {
    out.destroy()
    await rm(part, { force: true })
    if (error instanceof DownloadError) throw error
    throw new DownloadError('network', error instanceof Error ? error.message : String(error))
  }
}

/** sha256 (hex) của một file trên đĩa, đọc theo luồng. */
export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
