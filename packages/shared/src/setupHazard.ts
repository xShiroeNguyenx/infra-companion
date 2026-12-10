import { redactCommand } from './commandHistory'
import type { SetupHazard } from './setup'

/**
 * Gắn nhãn cảnh báo cho lệnh agent muốn chạy bằng root ở MCP Installer, và chặn cứng vài lệnh.
 *
 * Đây là lớp NHẮC người duyệt, không phải hàng rào: người duyệt mới là hàng rào. Nên chỉ chặn
 * cứng những lệnh không có lý do chính đáng nào để chạy trên một server vừa dựng (xoá cả `/`,
 * đổi quyền đệ quy cả `/`, fork bomb); còn lại — `mkfs` một ổ dữ liệu mới, bật tường lửa — là
 * việc cài đặt bình thường, chỉ cần người duyệt nhìn kỹ.
 */
export interface SetupCommandVerdict {
  /** Lý do chặn cứng (tiếng Anh, trả cho agent); null = không chặn. */
  blocked: string | null
  hazards: SetupHazard[]
}

/** Ký tự điều khiển, ký tự vô hình, ký tự đảo chiều chữ — thứ hiện ra khác thứ shell chạy. */
const HIDDEN = /[\u0000-\u0008\u000A-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/

/** Chữ cái ngoài ASCII trong TÊN lệnh (ví dụ chữ "а" Cyrillic trong `rm`) — giả mạo lệnh. */
const NON_ASCII_LETTER = /[^\u0000-\u007F]/

const SYSTEM_DIRS = '(?:/|/\\*|/(?:bin|boot|dev|etc|home|lib|lib64|opt|proc|root|run|sbin|srv|sys|usr|var)(?:/\\*?)?)'

/** `rm` có cả -r và -f (bất kể viết gộp hay tách, ngắn hay dài). */
function rmRecursiveForce(words: string[]): boolean {
  let recursive = false
  let force = false
  for (const word of words.slice(1)) {
    if (word === '--recursive') recursive = true
    else if (word === '--force') force = true
    else if (/^-[a-zA-Z]+$/.test(word)) {
      if (/[rR]/.test(word)) recursive = true
      if (/f/.test(word)) force = true
    }
  }
  return recursive && force
}

/** Tách dòng lệnh thành các lệnh con (theo ; && || | và xuống dòng) rồi thành từ — đủ cho việc gắn nhãn. */
export function splitSetupCommand(command: string): string[][] {
  const commands: string[][] = []
  let words: string[] = []
  let word = ''
  let quote: '"' | "'" | null = null
  const pushWord = (): void => {
    if (word !== '') words.push(word)
    word = ''
  }
  const pushCommand = (): void => {
    pushWord()
    if (words.length > 0) commands.push(words)
    words = []
  }
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      if (ch === quote) quote = null
      else if (ch === '\\' && quote === '"' && i + 1 < command.length) word += command[++i]
      else word += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '\\' && i + 1 < command.length) {
      word += command[++i]
      continue
    }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '\n' || ch === '\r' || ch === '(' || ch === ')') {
      pushCommand()
      continue
    }
    if (ch === ' ' || ch === '\t') {
      pushWord()
      continue
    }
    word += ch
  }
  pushCommand()
  return commands
}

/** Bỏ tiền tố không đổi ý nghĩa: sudo, env VAR=…, nohup, time, nice… */
function unwrap(words: string[]): string[] {
  let rest = words
  for (let guard = 0; guard < 8 && rest.length > 0; guard++) {
    const head = rest[0]
    if (head === 'sudo') {
      rest = rest.slice(1)
      while (rest.length > 0 && rest[0].startsWith('-')) rest = rest.slice(rest[0] === '-u' || rest[0] === '-g' ? 2 : 1)
    } else if (head === 'env' || head === 'nohup' || head === 'time' || head === 'nice' || head === 'ionice' || head === 'stdbuf') {
      rest = rest.slice(1)
      while (rest.length > 0 && (rest[0].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0]))) rest = rest.slice(1)
    } else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(head)) {
      rest = rest.slice(1)
    } else {
      break
    }
  }
  return rest
}

function base(word: string): string {
  const slash = word.lastIndexOf('/')
  return slash >= 0 ? word.slice(slash + 1) : word
}

const LOCKOUT_SERVICES = /^(sshd?|ssh\.service|sshd\.service|network|networking|NetworkManager|systemd-networkd|firewalld|ufw|iptables|nftables)(\.service)?$/

function lockout(words: string[], text: string): boolean {
  const cmd = base(words[0] ?? '')
  const args = words.slice(1)
  if (['reboot', 'shutdown', 'poweroff', 'halt'].includes(cmd)) return true
  if (cmd === 'init' && /^[06]$/.test(args[0] ?? '')) return true
  if (cmd === 'systemctl') {
    const verb = args.find((arg) => !arg.startsWith('-')) ?? ''
    if (['reboot', 'poweroff', 'halt', 'kexec', 'isolate', 'rescue', 'emergency'].includes(verb)) return true
    if (['stop', 'restart', 'disable', 'mask', 'start', 'enable', 'reload', 'try-restart', 'reload-or-restart'].includes(verb)) {
      return args.some((arg) => LOCKOUT_SERVICES.test(arg))
    }
    return false
  }
  if (cmd === 'ufw') return args.some((arg) => ['enable', 'reset', 'deny', 'reject', 'default', 'delete'].includes(arg))
  if (cmd === 'firewall-cmd') {
    return /--(remove-|panic-on|set-default-zone|zone=(drop|block)|change-interface)/.test(text)
  }
  if (cmd === 'iptables-restore' || cmd === 'ip6tables-restore') return true
  if (cmd === 'iptables' || cmd === 'ip6tables') {
    return args.some((arg) => /^-[a-zA-Z]*[PFXDAIRN]$/.test(arg) || ['--policy', '--flush', '--delete', '--append', '--insert', '--replace', '--delete-chain'].includes(arg))
  }
  if (cmd === 'nft') return args.some((arg) => ['flush', 'delete', 'add', 'insert', 'replace', '-f'].includes(arg))
  if (cmd === 'nmcli') return args.some((arg) => ['down', 'modify', 'delete', 'off', 'disconnect', 'reload'].includes(arg))
  if (cmd === 'ip') return args.includes('down') || (args.includes('addr') && (args.includes('del') || args.includes('flush'))) || args.includes('flush')
  if (['ifdown', 'ifconfig'].includes(cmd)) return cmd === 'ifdown' || args.includes('down')
  if (cmd === 'netplan') return args.includes('apply')
  if (['passwd', 'chpasswd', 'userdel', 'usermod', 'chage', 'deluser', 'pkill', 'killall'].includes(cmd)) {
    if (cmd === 'pkill' || cmd === 'killall') return args.some((arg) => /^sshd?$/.test(arg))
    if (cmd === 'usermod') return args.some((arg) => /^-(L|e|s|-lock|-expiredate|-shell)$/.test(arg))
    return true
  }
  if (cmd === 'setenforce') return false
  return false
}

/** Lệnh ghi vào file cấu hình SSH (sửa tay sshd_config, thả file vào sshd_config.d, authorized_keys…). */
function touchesSshConfig(text: string): boolean {
  if (!/sshd_config|authorized_keys|\/etc\/ssh\//.test(text)) return false
  return /(\bsed\b[^|;&]*\s-i|\btee\b|>{1,2}|\bcp\b|\bmv\b|\brm\b|\bchmod\b|\bchown\b|\bperl\b[^|;&]*\s-[a-z]*i|\btruncate\b|\binstall\b|\bln\b)/.test(text)
}

function destructive(words: string[], text: string): boolean {
  const cmd = base(words[0] ?? '')
  const args = words.slice(1)
  if (cmd === 'rm' && rmRecursiveForce(words)) {
    return args.some((arg) => new RegExp(`^${SYSTEM_DIRS}$`).test(arg) || arg === '*' || arg.startsWith('/'))
  }
  if (cmd === 'dd') return args.some((arg) => /^of=\/dev\//.test(arg))
  if (/^mkfs(\..+)?$/.test(cmd) || ['wipefs', 'fdisk', 'sfdisk', 'sgdisk', 'parted', 'shred', 'blkdiscard', 'mkswap', 'pvremove', 'vgremove', 'lvremove'].includes(cmd)) return true
  if (cmd === 'truncate') return true
  if (/>\s*\/dev\/(sd|vd|xvd|hd|nvme|mmcblk)/.test(text)) return true
  if (/\bdrop\s+(database|schema|table|user)\b/i.test(text)) return true
  if ((cmd === 'chmod' || cmd === 'chown' || cmd === 'chgrp') && args.some((arg) => /^-[a-zA-Z]*R/.test(arg) || arg === '--recursive')) {
    return args.some((arg) => new RegExp(`^${SYSTEM_DIRS}$`).test(arg))
  }
  return false
}

/** Chặn cứng: không có lý do chính đáng trên một server đang dựng. */
function hardBlock(words: string[], text: string): string | null {
  const cmd = base(words[0] ?? '')
  const args = words.slice(1)
  if (args.includes('--no-preserve-root')) return '--no-preserve-root is never allowed'
  if (cmd === 'rm' && rmRecursiveForce(words) && args.some((arg) => arg === '/' || arg === '/*')) return 'recursive delete of the whole filesystem'
  if ((cmd === 'chmod' || cmd === 'chown' || cmd === 'chgrp') && args.some((arg) => /^-[a-zA-Z]*R/.test(arg) || arg === '--recursive') && args.some((arg) => arg === '/' || arg === '/*')) {
    return 'recursive permission change of the whole filesystem'
  }
  if (/:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:/.test(text)) return 'fork bomb'
  return null
}

/** `curl … | sh`, `bash <(curl …)`, `sh -c "$(wget -O- …)"`… */
function remoteScript(text: string): boolean {
  if (/\b(curl|wget|fetch)\b[^;&]*\|\s*(sudo\s+(-\S+\s+)*)?(env\s+\S+\s+)*(ba|z|k|da|fi)?sh\b/.test(text)) return true
  if (/\b(curl|wget|fetch)\b[^;&]*\|\s*(sudo\s+(-\S+\s+)*)?(python[0-9.]*|perl|ruby|node|php)\b/.test(text)) return true
  if (/\b(ba|z|k|da)?sh\s+(-\S+\s+)*<\s*\(\s*(curl|wget)\b/.test(text)) return true
  if (/\b(ba|z|k|da)?sh\s+-c\s+["']?\$\(\s*(curl|wget)\b/.test(text)) return true
  return false
}

export function classifySetupCommand(command: string): SetupCommandVerdict {
  const hazards = new Set<SetupHazard>()
  const text = command
  const parts = splitSetupCommand(command).map(unwrap).filter((words) => words.length > 0)

  for (const words of parts) {
    const blocked = hardBlock(words, text)
    if (blocked) return { blocked, hazards: ['destructive'] }
  }

  if (HIDDEN.test(command) || parts.some((words) => NON_ASCII_LETTER.test(words[0]))) hazards.add('hidden-chars')
  if (remoteScript(text)) hazards.add('remote-script')
  if (touchesSshConfig(text)) hazards.add('lockout')
  for (const words of parts) {
    if (lockout(words, text)) hazards.add('lockout')
    if (destructive(words, text)) hazards.add('destructive')
  }
  if (redactCommand(command).redacted) hazards.add('secret')

  const order: SetupHazard[] = ['hidden-chars', 'destructive', 'lockout', 'remote-script', 'secret']
  return { blocked: null, hazards: order.filter((hazard) => hazards.has(hazard)) }
}
