import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

/**
 * PIN của từng thiết bị đã ghép (docs/PLAN-PHONE-REMOTE.md §3 bước 5). DESKTOP kiểm PIN, không
 * phải JS trên điện thoại: mất điện thoại vẫn cần PIN, và desktop đếm số lần sai.
 *
 * PIN 6 số chỉ có 10^6 khả năng nên KDF chậm không cứu được nó khỏi dò offline — thứ chặn dò là
 * (1) bản băm nằm trong meta MÃ HOÁ DEK, không đọc được từ file vault khi chưa mở khoá, và
 * (2) khoá/thu hồi sau vài lần sai ở phía online. scrypt ở đây là lớp thêm, không phải lớp chính.
 *
 * Định dạng: `scrypt$<log2 N>$<r>$<p>$<salt b64url>$<hash b64url>` — tham số nằm trong chuỗi để
 * sau này tăng được mà bản băm cũ vẫn kiểm được.
 */

const LOG_N = 15
const R = 8
const P = 1
const KEY_LEN = 32
/** 128·N·r = 32 MiB đúng bằng mặc định của Node, cộng phần phụ là vượt — nên phải nới. */
const MAX_MEM = 64 * 1024 * 1024

function derive(pin: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, KEY_LEN, { N: 2 ** logN, r, p, maxmem: MAX_MEM }, (error, key) => (error ? reject(error) : resolve(key)))
  })
}

export async function hashRemotePin(pin: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await derive(pin, salt, LOG_N, R, P)
  return `scrypt$${LOG_N}$${R}$${P}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

/** Chuỗi lưu hỏng hay tham số ngoài khoảng cho phép → `false`, không ném. */
export async function verifyRemotePin(pin: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [logN, r, p] = parts.slice(1, 4).map(Number)
  // Chặn tham số khổng lồ trong dữ liệu hỏng: mỗi lần kiểm không được ăn quá MAX_MEM
  if (!Number.isInteger(logN) || logN < 10 || logN > 16 || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4) {
    return false
  }
  const salt = Buffer.from(parts[4], 'base64url')
  const expected = Buffer.from(parts[5], 'base64url')
  if (salt.length < 8 || expected.length !== KEY_LEN) return false
  try {
    const actual = await derive(pin, salt, logN, r, p)
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}
