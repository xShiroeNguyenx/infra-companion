/**
 * Giải thích một lỗi chạy lệnh qua login-script bằng lời người vận hành làm được.
 *
 * Host có hop SSH dùng mật khẩu thì lệnh không-phải-terminal được bọc `sshpass -p … ssh …` và chạy
 * TRÊN MÁY GATE (xem `loginScript.ts`); gate chưa cài `sshpass` thì shell báo `env: ‘sshpass’: No such
 * file or directory` và không có output nào. Terminal tương tác vẫn chạy bình thường vì nó trả mật
 * khẩu qua PTY — nên người dùng thấy "terminal OK mà quét lỗi" và không có manh mối nào để lần ra.
 */
export function describeExecFailure(message: string | null | undefined): string | null {
  const text = (message ?? '').trim()
  if (text === '') return null
  if (/sshpass/i.test(text) && /(no such file|not found|không tìm thấy)/i.test(text)) {
    return 'Máy gate/bastion chưa cài `sshpass`. Host này có bước SSH dùng mật khẩu trong login-script: terminal vẫn mở được, nhưng các tính năng quét/chạy lệnh cần `sshpass` trên máy gate. Cài nó (vd `yum install sshpass` hoặc `apt install sshpass`) hoặc đổi bước đó sang SSH key.'
  }
  return null
}
