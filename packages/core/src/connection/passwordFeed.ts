import { StringDecoder } from 'node:string_decoder'
import { PasswordResponder, type LoginPassword } from './loginScript'

/**
 * Sau mật khẩu cuối, chờ chừng này rồi mới cho dữ liệu của lệnh (gói SFTP, byte tunnel) đi tiếp.
 * su đọc stdin bằng một lần `read()`: dữ liệu tới sát mật khẩu có thể bị nó nuốt chung rồi vứt đi.
 * Lúc dấu nhắc hiện thì su đã đứng chờ ở `read()`, nên mật khẩu tới một mình; khoảng nghỉ này chỉ
 * để chắc nó đã đọc xong trước khi gói tiếp theo tới.
 */
export const PASSWORD_SETTLE_MS = 250

/** Phần của kênh exec mà việc nạp mật khẩu cần — kiểu tối thiểu để test bằng kênh giả. */
export interface PasswordChannel {
  stderr: { on(event: 'data', cb: (chunk: Buffer) => void): unknown; off(event: 'data', cb: (chunk: Buffer) => void): unknown }
  on(event: 'close', cb: () => void): unknown
  off(event: 'close', cb: () => void): unknown
  readonly writable: boolean
  write(data: string): unknown
  end(): unknown
}

export interface FeedPasswordOptions {
  /**
   * Lệnh một phát: đóng stdin ngay sau mật khẩu cuối để lệnh bên trong nhận EOF (đúng như
   * `echo PASS | cmd` trước đây). SFTP / tunnel thì KHÔNG: stdin còn phải chở dữ liệu.
   */
  endStdin: boolean
}

/**
 * Nạp mật khẩu ssh/su/sudo của login script qua stdin của kênh exec: chờ dấu nhắc trên stderr rồi
 * mới ghi (xem `PasswordResponder`). Mật khẩu vì thế không bao giờ nằm trong lệnh — tức không
 * hiện trong `ps` của gate hay máy đích.
 *
 * Xong khi đã nạp hết (cộng khoảng nghỉ `PASSWORD_SETTLE_MS` nếu stdin còn dùng tiếp), hoặc khi
 * kênh đóng. Không có mật khẩu nào thì xong ngay và không đụng tới stdin.
 */
export function feedLoginPasswords(
  stream: PasswordChannel,
  passwords: readonly LoginPassword[],
  opts: FeedPasswordOptions
): Promise<void> {
  if (passwords.length === 0) return Promise.resolve()
  return new Promise((resolve) => {
    const responder = new PasswordResponder(passwords)
    const decoder = new StringDecoder('utf8')
    let finished = false
    const finish = (): void => {
      if (finished) return
      finished = true
      stream.stderr.off('data', onData)
      stream.off('close', finish)
      resolve()
    }
    const onData = (chunk: Buffer): void => {
      for (const answer of responder.push(decoder.write(chunk))) {
        if (stream.writable) stream.write(answer)
      }
      if (!responder.done) return
      stream.stderr.off('data', onData)
      if (opts.endStdin) {
        stream.end()
        finish()
        return
      }
      setTimeout(finish, PASSWORD_SETTLE_MS)
    }
    stream.stderr.on('data', onData)
    stream.on('close', finish)
  })
}
