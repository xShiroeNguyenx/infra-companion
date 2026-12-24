import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Token của API cho công cụ ngoài. Cùng kiểu với token MCP (256 bit ngẫu nhiên, chỉ lưu SHA-256)
 * nhưng tiền tố khác, để người dùng và công cụ quét bí mật nhận ra nó mở cửa nào.
 */

const TOKEN_PREFIX = 'icapi_'

export function generateLocalApiToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url')
}

/** Token 256 bit ngẫu nhiên nên không cần KDF chậm. */
export function hashLocalApiToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/**
 * Tìm bản ghi khớp token. So hết mọi bản ghi bằng `timingSafeEqual` (không dừng ở bản đầu tiên
 * khớp), để thời gian trả lời không lộ token nằm ở vị trí nào hay có tồn tại không.
 */
export function findLocalApiToken<T extends { hash: string }>(token: string, records: readonly T[]): T | null {
  if (!token || !token.startsWith(TOKEN_PREFIX) || token.length > 200) return null
  const presented = Buffer.from(hashLocalApiToken(token), 'hex')
  let found: T | null = null
  for (const record of records) {
    if (!/^[0-9a-f]{64}$/.test(record.hash)) continue
    if (timingSafeEqual(presented, Buffer.from(record.hash, 'hex')) && !found) found = record
  }
  return found
}

/** Cửa sổ trượt: tối đa `limit` lần trong `windowMs` cho mỗi khoá. */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number
  ) {}

  /** true = được phép (và đã tính lần này); false = vượt giới hạn. */
  hit(key: string, now: number): boolean {
    const since = now - this.windowMs
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > since)
    if (list.length >= this.limit) {
      this.hits.set(key, list)
      return false
    }
    list.push(now)
    this.hits.set(key, list)
    return true
  }

  /** Giây còn phải chờ tới khi được gọi lại (cho header `Retry-After`). */
  retryAfterSec(key: string, now: number): number {
    const oldest = this.hits.get(key)?.[0]
    return oldest === undefined ? 1 : Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000))
  }

  clear(): void {
    this.hits.clear()
  }
}
