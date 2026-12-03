import { isReadOnlyCommand } from '../ai/readonlyGuard'

/**
 * Chính sách lệnh cho MCP — quyết định một lệnh do AI gửi tới được **tự chạy**, phải **hỏi**
 * người dùng, hay **bị chặn**.
 *
 * Vì sao không dùng thẳng `isReadOnlyCommand` của AI chẩn đoán (F48): bộ đó là DENYLIST và được
 * viết làm hàng rào PHỤ, đứng sau một người duyệt từng lệnh. Ở MCP, lệnh có thể chạy mà không ai
 * nhìn, nên denylist không đủ — `bash -c '…'`, `python -c`, `awk 'BEGIN{system(…)}'`,
 * `mysql -e 'DROP …'`, `ip link set … down` đều lọt qua nó. Ở đây đảo lại thành ALLOWLIST:
 *
 *  · `blocked`  — bộ lọc cũ đã thấy dấu hiệu ghi → không chạy, không hỏi;
 *  · `auto`     — MỌI lệnh trong dòng đều nằm trong danh sách lệnh đọc đã biết, với tham số
 *                 không đổi trạng thái, không dùng phép mở rộng nào của shell mà ở đây không
 *                 theo được, và không đụng tới file nhạy cảm → được tự chạy;
 *  · `approval` — còn lại (lệnh lạ, trình thông dịch, client DB, đọc file bí mật, `$VAR`,
 *                 `$(…)`, wildcard ngoài /var/log…) → chỉ chạy khi người dùng bấm duyệt trong app.
 *
 * Nghi ngờ thì rơi về `approval`, không bao giờ về `auto`.
 */

export type McpCommandLevel = 'auto' | 'approval' | 'blocked'

export interface McpCommandVerdict {
  level: McpCommandLevel
  /** Vì sao không phải `auto` — hiện cho người dùng trong hộp duyệt / trả cho AI khi bị chặn. */
  reason?: string
}

interface Word {
  /** Nội dung đã bóc nháy. */
  text: string
  /** Có ký tự wildcard (`*`, `?`, `[`) nằm NGOÀI nháy — tức shell sẽ mở rộng nó. */
  glob: boolean
}

/** Lệnh chỉ đọc, chạy với tham số nào cũng không đổi trạng thái máy. */
const READ_ONLY = new Set([
  'cat', 'tac', 'head', 'tail', 'nl', 'wc', 'cut', 'tr', 'column', 'rev', 'fold', 'expand',
  'zcat', 'bzcat', 'xzcat', 'strings', 'od', 'hexdump',
  'ls', 'll', 'dir', 'stat', 'du', 'df', 'pwd', 'cd', 'realpath', 'readlink', 'basename', 'dirname',
  'which', 'whereis', 'type', 'locate',
  'md5sum', 'sha1sum', 'sha256sum', 'sha512sum', 'cksum', 'diff', 'cmp', 'comm',
  'echo', 'printf', 'true', 'false', 'seq', 'sleep',
  'free', 'uptime', 'uname', 'arch', 'nproc', 'whoami', 'id', 'groups', 'who', 'w', 'users', 'last', 'lastlog', 'lastb',
  'cal', 'tty', 'locale',
  'pgrep', 'pstree', 'pidof', 'pmap', 'lsof',
  'vmstat', 'iostat', 'mpstat', 'pidstat', 'numastat', 'slabtop',
  'lscpu', 'lsblk', 'lsmem', 'lspci', 'lsusb', 'lsmod', 'lsns', 'lsipc', 'blkid', 'findmnt',
  'netstat', 'ping', 'ping6', 'traceroute', 'tracepath', 'mtr', 'dig', 'nslookup', 'host', 'getent',
  // các lệnh dưới đây đã được bộ lọc gốc giới hạn ở lệnh con đọc (status…)
  'service', 'supervisorctl',
  'getenforce', 'sestatus', 'aa-status', 'ulimit', 'umask', 'getconf', 'runlevel',
  'dpkg-query', 'apt-cache'
])

/** Được tự chạy khi KHÔNG có tham số nào khớp mẫu (mẫu = tham số làm lệnh đổi trạng thái). */
const READ_ONLY_UNLESS: Record<string, RegExp> = {
  // date -s / --set / date MMDDhhmm đặt giờ hệ thống; chỉ cho cờ và +FORMAT
  date: /^[^-+]|^(-s|--set)/,
  // dmesg -c/-C xoá bộ đệm kernel, -n/-D/-E đổi mức log console
  dmesg: /^(-[a-zA-Z]*[cCnDE]|--clear|--read-clear|--console-(level|on|off))/,
  journalctl: /^--(vacuum|rotate|flush|sync|relinquish|setup-keys|update-catalog)/,
  find: /^-(delete|exec|execdir|ok|okdir|fprint|fprintf|fprint0|fls)$/,
  'apt-mark': /^(hold|unhold|auto|manual|minimize-manual)$/,
  // hostname <tên> đặt lại tên máy
  hostname: /^[^-]/,
  ip: /^(add|del|delete|set|flush|replace|change|append|prepend|save|restore|exec|netns)$/,
  ifconfig: /^(up|down|add|del|netmask|mtu|hw|promisc|-promisc)$/,
  // các cờ ghi ra file / đổi trạng thái của lệnh vốn là lệnh đọc
  sort: /^(-[a-zA-Z]*o|--output)/,
  tree: /^-o/,
  file: /^(-C|--compile)/,
  sar: /^-o/,
  // ss -K đóng cưỡng bức socket
  ss: /^(-[a-zA-Z]*K|--kill)/
}

/** Lệnh con được tự chạy — hẹp hơn bộ của F48 (bỏ các lệnh con có nhánh ghi hoặc in bí mật). */
const STRICT_SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  systemctl: new Set(['status', 'is-active', 'is-enabled', 'is-failed', 'is-system-running', 'list-units', 'list-unit-files', 'list-dependencies', 'list-timers', 'list-sockets', 'list-jobs', 'show', 'cat', 'get-default']),
  docker: new Set(['ps', 'images', 'logs', 'inspect', 'stats', 'top', 'version', 'info', 'port', 'diff', 'history', 'events']),
  podman: new Set(['ps', 'images', 'logs', 'inspect', 'stats', 'top', 'version', 'info', 'port', 'diff', 'history']),
  kubectl: new Set(['get', 'describe', 'logs', 'top', 'explain', 'version', 'api-resources', 'api-versions', 'cluster-info', 'events']),
  git: new Set(['status', 'log', 'show', 'diff', 'rev-parse', 'describe', 'blame', 'shortlog', 'ls-files', 'ls-tree', 'cat-file']),
  virsh: new Set(['list', 'dominfo', 'domstate', 'nodeinfo', 'version'])
}

/**
 * Chương trình mà tên lệnh không nói được nó sẽ làm gì (chạy mã tuỳ ý, hoặc là server) — chỉ
 * được tự chạy với ĐÚNG các cờ kiểm cấu hình / hỏi phiên bản liệt kê ở đây.
 */
const ONLY_WITH_FLAGS: Record<string, ReadonlySet<string>> = {
  nginx: new Set(['-t', '-T', '-v', '-V']),
  httpd: new Set(['-t', '-S', '-M', '-v', '-V', '-l', '-L']),
  apache2: new Set(['-t', '-S', '-M', '-v', '-V', '-l', '-L']),
  apachectl: new Set(['-t', '-S', '-M', '-v', '-V', 'configtest']),
  apache2ctl: new Set(['-t', '-S', '-M', '-v', '-V', 'configtest']),
  'php-fpm': new Set(['-t', '-tt', '-v', '-m']),
  sshd: new Set(['-t', '-T', '-V']),
  named: new Set(['-v', '-V']),
  postfix: new Set(['check']),
  php: new Set(['-v', '-m', '--ini', '--version']),
  node: new Set(['-v', '--version']),
  nodejs: new Set(['-v', '--version']),
  java: new Set(['-version', '--version']),
  python: new Set(['-V', '--version']),
  python2: new Set(['-V', '--version']),
  python3: new Set(['-V', '--version']),
  perl: new Set(['-v', '--version']),
  ruby: new Set(['-v', '--version'])
}

/** Chạy được mã / lệnh tuỳ ý: chỉ `--version` là tự chạy. */
const INTERPRETERS = new Set([
  'bash', 'sh', 'zsh', 'dash', 'ksh', 'csh', 'tcsh', 'fish', 'ash', 'busybox',
  'lua', 'tclsh', 'expect', 'eval', 'source', '.', 'awk', 'gawk', 'mawk', 'nawk', 'sed',
  'xargs', 'env', 'exec', 'command', 'builtin', 'watch', 'nohup', 'setsid', 'stdbuf', 'parallel', 'su', 'ssh', 'scp'
])

/** Client cơ sở dữ liệu: câu lệnh bên trong mới là thứ quyết định, mà ở đây không phân tích SQL. */
const DB_CLIENTS = new Set([
  'mysql', 'mariadb', 'mysqladmin', 'mysqldump', 'mysqlcheck', 'psql', 'pg_dump', 'mongo', 'mongosh',
  'redis-cli', 'sqlite3', 'sqlcmd', 'clickhouse-client', 'cqlsh', 'influx'
])

/** Lệnh in ra bí mật mà không cần đường dẫn nào. */
const PRINTS_SECRETS = new Set(['printenv', 'set', 'export', 'declare', 'typeset', 'history', 'compgen'])

/**
 * Đường dẫn / lệnh mà output của nó LÀ bí mật. Đọc chúng không đổi gì trên server, nhưng nội
 * dung đi thẳng tới nhà cung cấp AI — nên phải có người đồng ý từng lần.
 */
const SENSITIVE: ReadonlyArray<readonly [pattern: RegExp, what: string]> = [
  [/\b(shadow|gshadow|sudoers|opasswd)\b/, 'file mật khẩu / sudoers của hệ thống'],
  [/(^|[\s/'"=])\.ssh(\/|\b)|\bid_(rsa|dsa|ecdsa|ed25519)\b|ssh_host_\w+_key\b|authorized_keys/, 'khoá SSH'],
  [/\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|asc)\b/i, 'file khoá / chứng chỉ riêng'],
  [/(^|[\s/'"=])\.env(\.[\w-]+)?\b|\.pgpass\b|\.my\.cnf\b|\.netrc\b|\.htpasswd\b|\.git-credentials\b|\.npmrc\b|\.dockercfg\b/, 'file cấu hình chứa mật khẩu'],
  [/\.aws\b|\.kube\b|\.docker\b|\.gnupg\b|\.config\/gcloud|\.azure\b/, 'thông tin đăng nhập cloud'],
  [/wp-config|\bsettings\.py\b|database\.yml|\bsecrets?\b|\bcredentials?\b|\bkubeconfig\b/i, 'cấu hình ứng dụng chứa bí mật'],
  [/\/proc\/[^\s/]+\/environ|_history\b|\.lesshst\b|\.viminfo\b/, 'biến môi trường / lịch sử lệnh'],
  [/\/var\/lib\/(mysql|postgresql|pgsql|mongodb|redis)\b|\/etc\/(letsencrypt|ssl\/private|pki\/tls\/private)/, 'dữ liệu DB / khoá TLS'],
  [/\b(vault|token|passw(or)?d|passwd)s?\b.*\.(txt|json|ya?ml|conf|cfg|ini|php|xml|properties)\b/i, 'file có vẻ chứa mật khẩu'],
  [/\bshow-environment\b/, 'biến môi trường của systemd']
]

/** Biến môi trường đặt trước lệnh mà không đổi được việc lệnh làm. */
const HARMLESS_ENV = /^(LC_[A-Z]+|LANG|LANGUAGE|TZ|COLUMNS|LINES|TERM|NO_COLOR)=/

const SUDO_FLAGS_WITH_VALUE = new Set(['-u', '-g'])
const SUDO_FLAGS = new Set(['-n', '-H', '-E'])
const GREP_NAMES = new Set(['grep', 'egrep', 'fgrep', 'zgrep'])
const PS_FLAGS_WITH_VALUE = /^(-[oOuUCpqgGtsk]|--(ppid|pid|user|sort|format|tty|sid|group))$/

function baseName(word: string): string {
  return word.replace(/^.*\//, '').toLowerCase()
}

/**
 * Tách một dòng shell thành các lệnh đơn, HIỂU NHÁY (bản tách của bộ lọc gốc cắt cả `|` trong
 * `grep 'a|b'`, dùng cho denylist thì ổn, dùng cho allowlist thì mọi lệnh grep thành "lệnh lạ").
 * Trả `hazard` khi gặp cú pháp mà shell sẽ mở rộng/thực thi còn ở đây không theo được.
 */
export function splitShellCommands(text: string): { commands: Word[][]; hazard?: string } {
  const commands: Word[][] = []
  let words: Word[] = []
  let current = ''
  let glob = false
  let started = false
  let quote: "'" | '"' | null = null
  let hazard: string | undefined

  const endWord = (): void => {
    if (started) words.push({ text: current, glob })
    current = ''
    glob = false
    started = false
  }
  const endCommand = (): void => {
    endWord()
    if (words.length > 0) commands.push(words)
    words = []
  }

  for (const ch of text) {
    if (quote === "'") {
      if (ch === "'") quote = null
      else current += ch
      continue
    }
    if (ch === '$' || ch === '`' || ch === '\\') hazard ??= 'lệnh dùng biến / lệnh lồng / ký tự thoát của shell'
    if (quote === '"') {
      if (ch === '"') quote = null
      else current += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      started = true
      continue
    }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '\n') {
      endCommand()
      continue
    }
    if (/\s/.test(ch)) {
      endWord()
      continue
    }
    if (ch === '(' || ch === ')' || ch === '{' || ch === '}' || ch === '<' || ch === '>' || ch === '#' || ch === '!') {
      hazard ??= 'lệnh dùng subshell / chuyển hướng / mở rộng ngoặc của shell'
    }
    if (ch === '*' || ch === '?' || ch === '[') glob = true
    current += ch
    started = true
  }
  if (quote) hazard ??= 'dấu nháy không đóng'
  endCommand()
  return { commands, hazard }
}

/** Bóc `sudo`, `timeout N`, `nice`, `ionice`, `time` và biến môi trường vô hại; null = không bóc an toàn được. */
function unwrap(words: Word[]): Word[] | null {
  let rest = words
  for (;;) {
    while (rest.length > 0 && /^[A-Za-z_]\w*=/.test(rest[0]!.text)) {
      if (!HARMLESS_ENV.test(rest[0]!.text)) return null
      rest = rest.slice(1)
    }
    if (rest.length === 0) return null
    const head = baseName(rest[0]!.text)
    if (head === 'sudo') {
      rest = rest.slice(1)
      while (rest.length > 0 && rest[0]!.text.startsWith('-')) {
        const flag = rest[0]!.text
        if (SUDO_FLAGS_WITH_VALUE.has(flag)) rest = rest.slice(2)
        else if (SUDO_FLAGS.has(flag)) rest = rest.slice(1)
        else return null // -e (sudoedit), -i/-s (shell)… → để người quyết
      }
    } else if (head === 'timeout') {
      rest = rest.slice(1)
      while (rest.length > 0 && rest[0]!.text.startsWith('-')) {
        rest = rest.slice(rest[0]!.text === '-s' || rest[0]!.text === '-k' ? 2 : 1)
      }
      if (rest.length === 0 || !/^[\d.]+[smhd]?$/.test(rest[0]!.text)) return null
      rest = rest.slice(1)
    } else if (head === 'nice' || head === 'ionice') {
      rest = rest.slice(1)
      while (rest.length > 0 && rest[0]!.text.startsWith('-')) {
        rest = rest.slice(/^-[nc]$/.test(rest[0]!.text) ? 2 : 1)
      }
    } else if (head === 'time') {
      rest = rest.slice(1)
    } else {
      return rest
    }
  }
}

function subcommandAllowed(args: readonly string[], allowed: ReadonlySet<string>): boolean {
  const sub = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
  return sub !== undefined && allowed.has(sub)
}

function isUnderVarLog(path: string): boolean {
  return path.startsWith('/var/log/') && !path.includes('..')
}

/** Lý do một lệnh ĐƠN không được tự chạy; null = được. */
function whyNotAuto(command: Word[]): string | null {
  const words = unwrap(command)
  if (!words || words.length === 0) return 'tiền tố lệnh (biến môi trường / sudo với cờ lạ) không kiểm được'

  const head = words[0]!.text
  const name = baseName(head)
  const args = words.slice(1).map((word) => word.text)

  // Wildcard ngoài /var/log: không biết nó sẽ mở ra file nào (`cat /etc/shad*`)
  const wild = words.find((word) => word.glob && !isUnderVarLog(word.text))
  if (wild) return `wildcard \`${wild.text}\` nằm ngoài /var/log`

  const onlyFlags = ONLY_WITH_FLAGS[name]
  if (onlyFlags) {
    return args.length > 0 && args.every((arg) => onlyFlags.has(arg))
      ? null
      : `\`${name}\` chỉ được tự chạy với cờ kiểm cấu hình / hỏi phiên bản`
  }
  if (name === 'haproxy') {
    // haproxy -c -f <file>: kiểm cấu hình, không khởi động
    return args.includes('-c') && args.every((arg) => arg === '-c' || arg === '-f' || arg === '-V' || !arg.startsWith('-'))
      ? null
      : '`haproxy` chỉ được tự chạy ở chế độ kiểm cấu hình (-c)'
  }

  const onlyVersion = args.length === 1 && (args[0] === '--version' || args[0] === '-V')
  if (INTERPRETERS.has(name)) return onlyVersion ? null : `\`${name}\` chạy được mã / lệnh tuỳ ý`
  if (DB_CLIENTS.has(name)) {
    return onlyVersion ? null : `\`${name}\` là client cơ sở dữ liệu — câu lệnh bên trong không kiểm được`
  }
  if (PRINTS_SECRETS.has(name)) return `\`${name}\` có thể in ra biến môi trường / lịch sử chứa bí mật`

  const strict = STRICT_SUBCOMMANDS[name]
  if (strict) {
    if (!subcommandAllowed(args, strict)) return `lệnh con của \`${name}\` không nằm trong danh sách chỉ-đọc`
    if (name === 'git' && args.some((arg) => arg.startsWith('--output'))) return '`git --output` ghi ra file'
    return null
  }

  const unless = READ_ONLY_UNLESS[name]
  if (unless) {
    const bad = args.find((arg) => unless.test(arg))
    return bad === undefined ? null : `\`${name} ${bad}\` có thể đổi trạng thái máy`
  }

  if (GREP_NAMES.has(name)) {
    const recursive = args.some((arg) => /^-[a-zA-Z]*[rR]/.test(arg) || arg === '--recursive' || arg === '--dereference-recursive')
    if (!recursive) return null
    // grep -r đọc NỘI DUNG mọi file bên dưới: chỉ tự chạy khi phạm vi là log
    const paths = args.filter((arg) => arg.startsWith('/') || arg.startsWith('~') || arg.startsWith('.'))
    return paths.length > 0 && paths.every(isUnderVarLog) ? null : '`grep -r` ngoài /var/log đọc nội dung cả cây thư mục'
  }
  if (name === 'ps') {
    // ps e / ps auxe (kiểu BSD) in kèm biến môi trường của tiến trình
    const printsEnv = args.some(
      (arg, index) => /^[a-zA-Z]*e[a-zA-Z]*$/.test(arg) && !PS_FLAGS_WITH_VALUE.test(args[index - 1] ?? '')
    )
    return printsEnv ? '`ps e` in kèm biến môi trường của tiến trình' : null
  }
  if (name === 'uniq') {
    // uniq <vào> <ra>: tham số thứ hai là file GHI
    const positional = args.filter((arg) => !arg.startsWith('-'))
    return positional.length >= 2 ? '`uniq <vào> <ra>` ghi ra file' : null
  }
  if (name === 'top' || name === 'htop') {
    return args.some((arg) => /^-[a-zA-Z]*b/.test(arg)) ? null : `\`${name}\` cần chạy ở chế độ batch (-b)`
  }

  if (READ_ONLY.has(name)) return null
  // chương trình bất kỳ có sẵn trong PATH (không phải đường dẫn tự chọn) hỏi phiên bản
  if (args.length === 1 && args[0] === '--version' && !head.includes('/')) return null
  return `\`${name}\` không nằm trong danh sách lệnh đọc đã biết`
}

/** Xếp loại một dòng lệnh do AI gửi tới. */
export function classifyMcpCommand(command: string): McpCommandVerdict {
  const text = command.trim()
  if (!text) return { level: 'blocked', reason: 'Lệnh rỗng' }

  const base = isReadOnlyCommand(text)
  if (!base.ok) return { level: 'blocked', reason: base.reason }

  if (/[\r\n]/.test(text)) return { level: 'approval', reason: 'lệnh nhiều dòng' }

  // Bỏ các chuyển hướng vô hại (2>&1, >/dev/null) — bộ lọc gốc đã chặn mọi chuyển hướng ra file thật
  const cleaned = text
    .replaceAll(/(?:\d|&)?>>?\s*\/dev\/(?:null|stdout|stderr)/g, ' ')
    .replaceAll(/\d?>&\d/g, ' ')

  const { commands, hazard } = splitShellCommands(cleaned)
  if (hazard) return { level: 'approval', reason: hazard }
  if (commands.length === 0) return { level: 'approval', reason: 'không nhận ra lệnh nào' }

  // Soát cả bản gốc lẫn bản đã bóc nháy: `cat /etc/sha"dow"` phải bị bắt như `cat /etc/shadow`
  const dequoted = commands.map((words) => words.map((word) => word.text).join(' ')).join(' ; ')
  for (const [pattern, what] of SENSITIVE) {
    if (pattern.test(text) || pattern.test(dequoted)) return { level: 'approval', reason: `lệnh đụng tới ${what}` }
  }

  for (const words of commands) {
    const reason = whyNotAuto(words)
    if (reason) return { level: 'approval', reason }
  }
  return { level: 'auto' }
}
