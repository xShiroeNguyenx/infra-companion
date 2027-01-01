import { ASKPASS_NO_DIR, ASKPASS_REJECTED } from './loginScript'

/**
 * Giải thích một lỗi chạy lệnh qua login-script bằng lời người vận hành làm được.
 *
 * Host có hop SSH dùng mật khẩu thì lệnh không-phải-terminal hỏi mật khẩu qua askpass chạy TRÊN MÁY
 * TRUNG GIAN (xem `askpassWrapper`). Hai lỗi dưới đây là của chính bước đó: terminal tương tác vẫn mở
 * được vì nó trả mật khẩu qua PTY, nên không giải thích thì người dùng chỉ thấy "terminal OK mà SFTP lỗi".
 */
export function describeExecFailure(message: string | null | undefined): string | null {
  const text = message ?? ''
  const rejected = text.indexOf(ASKPASS_REJECTED)
  if (rejected >= 0) {
    // Phần sau là câu ssh vừa hỏi, vd "deploy@web-02's password:" — cho biết hop nào từ chối
    const asked = text.slice(rejected + ASKPASS_REJECTED.length).split(/\r?\n/, 1)[0].trim()
    return `Máy đích không nhận mật khẩu của một bước SSH trong login script (lúc hỏi: "${asked}"). Kiểm tra lại mật khẩu của bước đó; nếu máy còn đòi mã xác thực thứ hai thì bước này phải dùng SSH key.`
  }
  if (text.includes(ASKPASS_NO_DIR)) {
    return 'Không tạo được file tạm chạy được trên máy trung gian (đã thử thư mục home, /tmp và /var/tmp: không ghi được, hoặc bị mount noexec), nên app không trả lời được mật khẩu của bước SSH. Mở quyền một trong ba chỗ đó hoặc đổi bước này sang SSH key.'
  }
  return null
}
