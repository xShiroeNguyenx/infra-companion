import type { SetupRootMode } from '@infra/shared'
import type { LoginPassword } from '../connection/loginScript'

/**
 * Bọc một lệnh của agent để chạy bằng root trên máy đích (MCP Installer).
 *
 *  · `bash -lc`: shell đăng nhập của root, nên PATH có `/usr/local/bin` — sudo trên RHEL/Alma
 *    dùng `secure_path` không có thư mục đó, công cụ cài vào đây sẽ "command not found";
 *  · `DEBIAN_FRONTEND=noninteractive`: apt/debconf không dừng lại hỏi (không có ai trả lời);
 *  · mật khẩu sudo KHÔNG nằm trong lệnh: `sudo -S` với dấu nhắc riêng, mật khẩu đi kèm để tầng
 *    kết nối nạp qua stdin khi thấy đúng dấu nhắc đó.
 */
export const SETUP_SUDO_PROMPT = '[sudo] password setup: '

function shq(s: string): string {
  return `'${s.replaceAll("'", String.raw`'\''`)}'`
}

export interface RootCommand {
  command: string
  passwords: LoginPassword[]
}

export function wrapAsRoot(command: string, mode: SetupRootMode, sudoPassword: string | null): RootCommand {
  const inner = `env DEBIAN_FRONTEND=noninteractive bash -lc ${shq(command)}`
  if (mode === 'root') return { command: inner, passwords: [] }
  if (mode === 'sudo-nopasswd') return { command: `sudo -H -n ${inner}`, passwords: [] }
  if (!sudoPassword) throw new Error('No sudo password is stored for this host.')
  return {
    // -k: bỏ qua phiên sudo còn nhớ, để LẦN NÀO cũng có dấu nhắc. Không có dấu nhắc thì app không bao
    // giờ biết lúc nào nạp xong mật khẩu — dữ liệu stdin (nội dung file, script có bí mật) kẹt lại.
    command: `sudo -k -H -S -p ${shq(SETUP_SUDO_PROMPT)} ${inner}`,
    passwords: [{ prompt: SETUP_SUDO_PROMPT, password: sudoPassword }]
  }
}

/**
 * Lệnh của một bước cài, kèm ghi lại nhóm tiến trình (process group) của nó vào `pgidFile` để
 * dừng được thật sự.
 *
 * Đóng kết nối SSH KHÔNG giết lệnh trên máy đích: không có pty thì sshd chỉ đóng ống, `dnf` vẫn
 * chạy tiếp cho tới khi nó ghi ra và gặp SIGPIPE — tức app báo "đã dừng" trong khi máy vẫn đang
 * cài. Nên trước lệnh của agent, shell root ghi pgid của chính nó (đọc qua `cut` — tiến trình con
 * của shell không bật job control thì cùng nhóm); `setupKillCommand` gửi tín hiệu cho CẢ nhóm đó.
 *
 * Không dùng `$`: lệnh còn đi qua các lớp bọc của login script. `trap … EXIT` dọn tệp và giữ
 * nguyên mã thoát của lệnh cuối.
 */
export function setupJobScript(command: string, pgidFile: string): string {
  return [`cut -d' ' -f5 /proc/self/stat > ${pgidFile}`, `trap 'rm -f ${pgidFile}' EXIT`, command].join('\n')
}

/** Gửi `signal` cho nhóm tiến trình đã ghi trong `pgidFile`. Chỉ nhận số ≥ 10 (không bao giờ nhóm 0/1). */
export function setupKillCommand(pgidFile: string, signal: 'TERM' | 'KILL'): string {
  return `grep -xE '[0-9]{2,}' ${pgidFile} 2>/dev/null | sed 's/^/-/' | xargs -r kill -${signal} -- 2>/dev/null; true`
}

/** Tệp pgid của một lệnh — cùng thư mục, cùng tiền tố với tệp mốc của phiên để dọn một lượt. */
export function setupPgidPath(markerPath: string, token: string): string {
  return markerPath.replace(/\.mark$/, '') + `-${token.replace(/[^a-z0-9]/gi, '').slice(0, 16).toLowerCase()}.pgid`
}
