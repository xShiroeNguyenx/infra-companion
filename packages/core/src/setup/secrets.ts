import { randomInt } from 'node:crypto'
import { SETUP_SECRET_PLACEHOLDER } from '@infra/shared'

/**
 * Bí mật giữ chỗ của MCP Installer: agent viết `{{secret:tên}}`, người dùng điền giá trị trong app.
 *
 * Giá trị chỉ được thay vào ngay trước khi gửi xuống máy đích (qua stdin, không nằm trong lệnh), và
 * mọi output đi ngược lên đều được che lại thành chỗ giữ — nên agent, nhật ký, biên bản đều chỉ thấy
 * `{{secret:tên}}`.
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

/** Sinh mật khẩu 24 ký tự chữ + số (bỏ ký tự dễ nhầm), không lệch phân phối. */
export function generateSetupSecret(length = 24): string {
  let out = ''
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)]
  return out
}

/** Thay mọi chỗ giữ bằng giá trị thật. Thiếu giá trị nào thì ném lỗi — không bao giờ để chỗ giữ trơn đi xuống máy. */
export function fillSetupSecrets(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(new RegExp(SETUP_SECRET_PLACEHOLDER.source, 'g'), (_match, name: string) => {
    const value = values.get(name.toLowerCase())
    if (value === undefined) throw new Error(`secret "${name.toLowerCase()}" has no value`)
    return value
  })
}

/**
 * Che giá trị bí mật trong output (dòng lệnh in lại mật khẩu, file cấu hình bị `cat`…) thành chỗ
 * giữ của nó. Giá trị dài trước: giá trị này là phần của giá trị kia thì không che dở dang.
 */
export function maskSetupSecrets(text: string, values: ReadonlyMap<string, string>): string {
  if (values.size === 0 || text === '') return text
  let out = text
  const entries = [...values.entries()].sort((a, b) => b[1].length - a[1].length)
  for (const [name, value] of entries) {
    if (value.length === 0) continue
    out = out.split(value).join(`{{secret:${name}}}`)
  }
  return out
}
