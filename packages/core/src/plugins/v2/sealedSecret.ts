import { constants, generateKeyPair, privateDecrypt, randomBytes, type KeyObject } from 'node:crypto'

/**
 * Mật khẩu plugin gửi kèm đề xuất host được mã hoá NGAY TRONG IFRAME PLUGIN (WebCrypto RSA-OAEP,
 * SHA-256) bằng khoá công khai của main, rồi mới rời trang plugin. Renderer chính chỉ chuyển tiếp
 * bản mã, không bao giờ thấy chữ thường; main giải ra rồi mã hoá lại ngay bằng DEK của vault.
 *
 * - Cặp khoá sinh lúc cần, chỉ nằm trong bộ nhớ của một lần chạy app (không ghi đĩa).
 * - Nhãn OAEP gắn bản mã với plugin + khoá: bản mã của plugin này không dùng được cho plugin khác.
 * - Chỉ có chiều vào. Không có hàm nào trả mật khẩu cho plugin.
 */

/** Độ dài tối đa của mật khẩu (byte UTF-8). RSA-3072 OAEP-SHA256 chứa được 318 byte. */
export const SEALED_PASSWORD_MAX_BYTES = 256
const KEY_BITS = 3072
const LABEL_PREFIX = 'infra-host-password:v1'
/** `<keyId>.<base64 bản mã>` — bản mã RSA-3072 là 384 byte → 512 ký tự base64. */
export const SEALED_PASSWORD_RE = /^[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9+/]{500,520}={0,2}$/

export interface SealKeyPair {
  keyId: string
  /** SPKI DER, base64 — iframe nạp bằng `crypto.subtle.importKey('spki', …)`. */
  publicKey: string
  privateKey: KeyObject
}

export function createSealKeyPair(): Promise<SealKeyPair> {
  return new Promise((resolve, reject) => {
    generateKeyPair('rsa', { modulusLength: KEY_BITS, publicExponent: 0x10001 }, (error, publicKey, privateKey) => {
      if (error) return reject(error)
      resolve({
        keyId: randomBytes(12).toString('base64url'),
        publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
        privateKey
      })
    })
  })
}

/** Nhãn OAEP — SDK dùng nguyên chuỗi main trả về, main kiểm lại khi giải. */
export function sealLabel(pluginId: string, keyId: string): string {
  return `${LABEL_PREFIX}:${pluginId}:${keyId}`
}

/** Mật khẩu hợp lệ: 1–256 byte UTF-8, không ký tự điều khiển (dòng mới, NUL…). */
export function isAcceptablePassword(password: string): boolean {
  if (password.length === 0 || Buffer.byteLength(password, 'utf8') > SEALED_PASSWORD_MAX_BYTES) return false
  return !/[\u0000-\u001f\u007f]/.test(password)
}

export type OpenSealedResult = { ok: true; password: string } | { ok: false; reason: 'stale-key' | 'invalid' }

/**
 * Giải một mật khẩu đã niêm phong. Không ném lỗi và không đưa bản mã hay chi tiết lỗi crypto vào kết
 * quả (lời lỗi có thể đi vào log).
 */
export function openSealedPassword(pair: SealKeyPair, pluginId: string, sealed: string): OpenSealedResult {
  if (!SEALED_PASSWORD_RE.test(sealed)) return { ok: false, reason: 'invalid' }
  const dot = sealed.indexOf('.')
  const keyId = sealed.slice(0, dot)
  if (keyId !== pair.keyId) return { ok: false, reason: 'stale-key' }
  let plain: Buffer
  try {
    plain = privateDecrypt(
      { key: pair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: Buffer.from(sealLabel(pluginId, keyId), 'utf8') },
      Buffer.from(sealed.slice(dot + 1), 'base64')
    )
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  const password = new TextDecoder('utf-8', { fatal: false }).decode(plain)
  plain.fill(0)
  return isAcceptablePassword(password) ? { ok: true, password } : { ok: false, reason: 'invalid' }
}
