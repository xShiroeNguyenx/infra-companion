import { SETUP_MAX_DIFF_LINES, SETUP_MAX_FILE_BYTES, type SetupDiffLineDto, type SetupHazard } from '@infra/shared'

/**
 * `setup_write_file` của MCP Installer: agent đưa nội dung file cấu hình, app đọc file đang có trên
 * máy, cho người dùng duyệt phần khác nhau, rồi mới ghi.
 *
 * Mọi thứ ở đây là hàm thuần (dựng lệnh, đọc kết quả, so khác nhau) để test được không cần máy.
 * Lệnh dựng ra KHÔNG có `$`: chúng còn đi qua các lớp bọc của login script (xem `setupJobScript`).
 * Đường dẫn được kiểm theo bộ ký tự an toàn trước, nên chèn thẳng vào lệnh trong nháy đơn được.
 */

const SAFE_PATH = /^\/[A-Za-z0-9._@+,=~:/-]+$/
const FORBIDDEN_ROOTS = ['/proc', '/sys', '/dev']

/** Lý do không ghi được vào đường dẫn này (tiếng Anh, trả cho agent); null = được. */
export function checkSetupPath(path: unknown): string | null {
  if (typeof path !== 'string' || path === '') return 'The "path" argument is required.'
  if (!path.startsWith('/')) return 'The path must be absolute (start with /).'
  if (path.length > 512) return 'The path is too long.'
  if (!SAFE_PATH.test(path)) return 'The path may only contain letters, digits and . _ @ + , = ~ : / -'
  if (path.endsWith('/')) return 'The path must name a file, not a directory.'
  const parts = path.split('/').slice(1)
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return 'The path must not contain empty, "." or ".." parts.'
  if (FORBIDDEN_ROOTS.some((root) => path === root || path.startsWith(`${root}/`))) return 'Files under /proc, /sys and /dev cannot be written.'
  return null
}

/** Quyền dạng bát phân `644` / `0640`; trả về dạng 4 chữ số, hoặc null nếu không hợp lệ. */
export function normalizeSetupMode(mode: unknown): string | null {
  if (typeof mode !== 'string') return null
  const m = mode.trim()
  if (!/^0?[0-7]{3}$/.test(m)) return null
  return m.length === 3 ? `0${m}` : m
}

export function dirnameOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut <= 0 ? '/' : path.slice(0, cut)
}

/**
 * Đọc hiện trạng file: thư mục cha có không, file có không, loại gì, quyền, chủ, và nội dung (base64,
 * tối đa trần + 1 byte để biết là vượt trần).
 */
export function setupFileProbeCommand(path: string): string {
  const p = `'${path}'`
  const dir = `'${dirnameOf(path)}'`
  return [
    `if ! test -d ${dir}; then echo INFRA_NO_DIR;`,
    `elif test -e ${p} || test -L ${p}; then stat -c '%s %a %U:%G %F' -- ${p}; if test -f ${p} && ! test -L ${p}; then head -c ${SETUP_MAX_FILE_BYTES + 1} -- ${p} | base64 -w0; echo; fi;`,
    'else echo INFRA_NEW_FILE; fi'
  ].join(' ')
}

export type SetupFileProbe =
  | { state: 'no-dir' }
  | { state: 'new' }
  | { state: 'not-regular'; kind: string }
  | { state: 'too-large'; size: number }
  | { state: 'file'; size: number; mode: string; owner: string; content: Buffer }

export function parseSetupFileProbe(stdout: string): SetupFileProbe | null {
  const lines = stdout.replace(/\r/g, '').split('\n')
  const head = (lines[0] ?? '').trim()
  if (head === 'INFRA_NO_DIR') return { state: 'no-dir' }
  if (head === 'INFRA_NEW_FILE') return { state: 'new' }
  const m = /^(\d+) ([0-7]{3,4}) (\S+) (.+)$/.exec(head)
  if (!m) return null
  const size = Number(m[1])
  const kind = m[4].trim()
  if (kind !== 'regular file' && kind !== 'regular empty file') return { state: 'not-regular', kind }
  if (size > SETUP_MAX_FILE_BYTES) return { state: 'too-large', size }
  const content = Buffer.from((lines[1] ?? '').trim(), 'base64')
  // Đọc thiếu (file đổi giữa stat và head) thì coi như không đọc được, đừng so với nửa file
  if (content.length !== size) return null
  return { state: 'file', size, mode: m[2].padStart(4, '0'), owner: m[3], content }
}

/** Nội dung có đọc được như văn bản UTF-8 không (file cấu hình), để so theo dòng. */
export function isTextContent(buf: Buffer): boolean {
  if (buf.includes(0)) return false
  return Buffer.from(buf.toString('utf8'), 'utf8').equals(buf)
}

// ── So khác nhau theo dòng (Myers) ─────────────────────────────────────────

type Op = { kind: ' ' | '+' | '-'; text: string; oldNo: number; newNo: number }

/**
 * Quá chừng này bước thì thôi tìm đường ngắn nhất, coi như thay cả file. Mỗi bước giữ một bản sao
 * mảng v (~2×trần phần tử) để lần ngược, nên trần này cũng là trần bộ nhớ (~8 MB).
 */
const MAX_EDIT_DISTANCE = 1_000

function myers(a: string[], b: string[]): Op[] | null {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, MAX_EDIT_DISTANCE)
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(a, b, trace, d, offset)
    }
  }
  return null
}

function backtrack(a: string[], b: string[], trace: Int32Array[], dEnd: number, offset: number): Op[] {
  const ops: Op[] = []
  let x = a.length
  let y = b.length
  for (let d = dEnd; d > 0; d--) {
    const v = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? k + 1 : k - 1
    const prevX = v[offset + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      x--
      y--
      ops.push({ kind: ' ', text: a[x], oldNo: x, newNo: y })
    }
    if (x === prevX) {
      y--
      ops.push({ kind: '+', text: b[y], oldNo: x, newNo: y })
    } else {
      x--
      ops.push({ kind: '-', text: a[x], oldNo: x, newNo: y })
    }
  }
  while (x > 0 && y > 0) {
    x--
    y--
    ops.push({ kind: ' ', text: a[x], oldNo: x, newNo: y })
  }
  return ops.reverse()
}

function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

export interface SetupTextDiff {
  lines: SetupDiffLineDto[]
  added: number
  removed: number
  truncated: boolean
}

/** Phần khác nhau dạng unified (3 dòng ngữ cảnh), có trần số dòng. Hai bên giống hệt → không dòng nào. */
export function diffSetupText(before: string, after: string, context = 3, maxLines = SETUP_MAX_DIFF_LINES): SetupTextDiff {
  const a = splitLines(before)
  const b = splitLines(after)
  const ops: Op[] = myers(a, b) ?? [
    ...a.map((text, i) => ({ kind: '-' as const, text, oldNo: i, newNo: 0 })),
    ...b.map((text, i) => ({ kind: '+' as const, text, oldNo: a.length, newNo: i }))
  ]
  const added = ops.filter((op) => op.kind === '+').length
  const removed = ops.filter((op) => op.kind === '-').length
  const out: SetupDiffLineDto[] = []
  let truncated = false
  let i = 0
  while (i < ops.length) {
    if (ops[i].kind === ' ') {
      i++
      continue
    }
    // Một đoạn: lùi `context` dòng, đi tới khi gặp quãng giữ-nguyên dài hơn 2×context
    const start = Math.max(0, i - context)
    let end = i
    let lastChange = i
    while (end < ops.length) {
      if (ops[end].kind !== ' ') lastChange = end
      else if (end - lastChange > context * 2) break
      end++
    }
    end = Math.min(ops.length, lastChange + context + 1)
    const chunk = ops.slice(start, end)
    const oldStart = chunk[0].oldNo + 1
    const newStart = chunk[0].newNo + 1
    const oldCount = chunk.filter((op) => op.kind !== '+').length
    const newCount = chunk.filter((op) => op.kind !== '-').length
    if (out.length + chunk.length + 1 > maxLines) {
      truncated = true
      break
    }
    out.push({ kind: '@', text: `-${oldStart},${oldCount} +${newStart},${newCount}` })
    for (const op of chunk) out.push({ kind: op.kind, text: op.text })
    i = end
  }
  return { lines: out, added, removed, truncated }
}

// ── Nhãn cảnh báo theo đường dẫn ───────────────────────────────────────────

/** File mà ghi sai là mất đường vào máy (SSH, đăng nhập, sudo, mạng, tường lửa, khởi động). */
const LOCKOUT_PATHS = [
  /^\/etc\/ssh\//,
  /^\/root\/\.ssh\//,
  /^\/home\/[^/]+\/\.ssh\//,
  /^\/etc\/sudoers(\.d\/.*)?$/,
  /^\/etc\/pam\.d\//,
  /^\/etc\/security\//,
  /^\/etc\/(passwd|shadow|group|gshadow|nsswitch\.conf|hosts\.allow|hosts\.deny|fstab|crypttab|resolv\.conf)$/,
  /^\/etc\/selinux\/config$/,
  /^\/etc\/sysconfig\/(network-scripts\/|network$|iptables|ip6tables|nftables)/,
  /^\/etc\/NetworkManager\//,
  /^\/etc\/netplan\//,
  /^\/etc\/network\/interfaces/,
  /^\/etc\/systemd\/network\//,
  /^\/etc\/firewalld\//,
  /^\/etc\/ufw\//,
  /^\/etc\/nftables/,
  /^\/etc\/default\/grub$/,
  /^\/boot\//
]

export function setupFileHazards(path: string): SetupHazard[] {
  return LOCKOUT_PATHS.some((re) => re.test(path)) ? ['lockout'] : []
}

// ── Script ghi file ────────────────────────────────────────────────────────

export interface SetupWriteScriptInput {
  path: string
  /** File tạm CÙNG thư mục với file đích: `mv` trong cùng hệ thống file là nguyên tử. */
  tmpPath: string
  /** Bản sao file cũ (chỉ khi file đã có). */
  backupPath: string
  /** Số byte nội dung mới, gửi qua stdin. */
  size: number
  sha256: string
  /** Hiện trạng lúc người dùng duyệt: ghi đè chỉ khi file vẫn y như vậy. */
  expect: { kind: 'new' } | { kind: 'same'; sha256: string }
  /** Quyền xin riêng (`0640`); null = giữ quyền file cũ, file mới 0644. */
  mode: string | null
  pgidFile: string
}

/**
 * Script ghi file bằng root. Nội dung đi qua stdin (`head -c` đúng số byte), nên không nằm trong
 * lệnh — mật khẩu đã thay vào file không lộ qua `ps`, và file dài không đụng trần độ dài dòng lệnh.
 *
 * Thứ tự để không bao giờ để file đích dở dang: kiểm file chưa bị đổi từ lúc duyệt → nhận nội dung
 * vào file tạm (umask 077, `set -C` để không đi theo symlink cài sẵn) → kiểm sha256 → sao lưu file
 * cũ → chép quyền/chủ → `mv` → `restorecon` (SELinux trên Alma/RHEL).
 */
export function setupWriteFileScript(input: SetupWriteScriptInput): string {
  const p = `'${input.path}'`
  const tmp = `'${input.tmpPath}'`
  const bak = `'${input.backupPath}'`
  const lines = [
    `cut -d' ' -f5 /proc/self/stat > ${input.pgidFile}`,
    `trap 'rm -f ${input.pgidFile} ${input.tmpPath}' EXIT`,
    'set -e',
    'umask 077',
    'set -C'
  ]
  if (input.expect.kind === 'new') {
    lines.push(`if test -e ${p} || test -L ${p}; then echo 'The file was created by something else after it was reviewed. Nothing was written.' >&2; exit 3; fi`)
  } else {
    lines.push(
      `if test -L ${p} || ! sha256sum -- ${p} | cut -c1-64 | grep -qx ${input.expect.sha256}; then echo 'The file changed after it was reviewed. Nothing was written.' >&2; exit 3; fi`
    )
  }
  lines.push(
    `head -c ${input.size} > ${tmp}`,
    `if ! sha256sum -- ${tmp} | cut -c1-64 | grep -qx ${input.sha256}; then echo 'The new content did not arrive intact. Nothing was written.' >&2; exit 4; fi`
  )
  if (input.expect.kind === 'same') {
    lines.push(`cp -p -- ${p} ${bak}`, `echo 'backup: ${input.backupPath}'`, `chmod --reference=${p} ${tmp}`, `chown --reference=${p} ${tmp}`)
  }
  if (input.mode) lines.push(`chmod ${input.mode} ${tmp}`)
  else if (input.expect.kind === 'new') lines.push(`chmod 0644 ${tmp}`)
  lines.push(
    `mv -f -- ${tmp} ${p}`,
    `if command -v restorecon >/dev/null 2>&1; then restorecon -- ${p} || true; fi`,
    `echo 'wrote ${input.path} (${input.size} bytes)'`
  )
  return lines.join('\n')
}

/**
 * Lệnh có bí mật: cả lệnh (đã thay giá trị) đi qua stdin vào một script tạm 0600 rồi chạy, nên giá
 * trị không bao giờ nằm trên dòng lệnh. Mã thoát là của script đó; `trap` xoá script dù thành hay bại.
 */
export function setupStdinCommandScript(pgidFile: string, scriptFile: string, size: number): string {
  return [
    `cut -d' ' -f5 /proc/self/stat > ${pgidFile}`,
    `trap 'rm -f ${pgidFile} ${scriptFile}' EXIT`,
    'umask 077',
    'set -C',
    `head -c ${size} > ${scriptFile}`,
    'set +C',
    'umask 022',
    `bash ${scriptFile} < /dev/null`
  ].join('\n')
}
