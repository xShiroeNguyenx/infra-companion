import type { DailyActivityKind, DailyReportLang, DailyWorkStep } from '@infra/shared'

/**
 * Suy ra VIỆC CỤ THỂ từ lệnh đã gõ hoặc công cụ đã mở: `tail -f /var/log/httpd/error_log` → xem log
 * `httpd/error_log`; `systemctl restart httpd` → khởi động lại `httpd`. Báo cáo kể việc, không kể
 * "đã mở SSH".
 *
 * Lệnh vào đây đã qua bộ che mật khẩu. Mục tiêu (file, dịch vụ, gói) chỉ lấy khi trông giống tên
 * thật — chuỗi lạ thì bỏ mục tiêu, giữ việc.
 */

export type WorkVerb =
  | 'logs'
  | 'restart'
  | 'start'
  | 'stop'
  | 'reload'
  | 'service-status'
  | 'services'
  | 'load'
  | 'processes'
  | 'memory'
  | 'disk'
  | 'network'
  | 'ports'
  | 'http'
  | 'edit'
  | 'view'
  | 'search'
  | 'db'
  | 'db-sessions'
  | 'db-query'
  | 'db-change'
  | 'db-replica'
  | 'db-dump'
  | 'db-locks'
  | 'install'
  | 'update'
  | 'deploy'
  | 'docker'
  | 'kill'
  | 'files'
  | 'delete'
  | 'archive'
  | 'perms'
  | 'cron'
  | 'reboot'
  | 'config-test'
  | 'users'
  | 'firewall'
  | 'run'
  | 'sftp'
  | 'remote-desktop'
  | 'patches'
  | 'inventory'
  | 'security'
  | 'ssh-key'
  | 'folder-sync'
  | 'replication'
  | 'setup'
  | 'add-hosts'
  | 'job'
  | 'plugin'
  | 'session'

/** Lệnh không nói lên việc gì (di chuyển, liệt kê, thoát…) — bỏ qua. */
const NOISE = new Set([
  'cd', 'ls', 'll', 'la', 'l', 'pwd', 'clear', 'cls', 'exit', 'logout', 'history', 'echo', 'printf', 'whoami', 'id', 'hostname',
  'date', 'su', 'export', 'alias', 'unalias', 'source', '.', 'which', 'whereis', 'type', 'man', 'help', 'true', 'false', 'set',
  'unset', 'bash', 'sh', 'zsh', 'screen', 'tmux', 'tree', 'wc', 'sleep', 'watch', 'stat', 'file', 'uname', 'env', 'printenv'
])

const LOAD = new Set(['top', 'htop', 'atop', 'uptime', 'w', 'vmstat', 'sar', 'mpstat', 'iostat', 'iotop', 'nmon', 'dstat', 'glances', 'pidstat'])
const DISK = new Set(['df', 'du', 'ncdu', 'lsblk', 'fdisk', 'blkid', 'mount', 'umount'])
const NETWORK = new Set(['ping', 'ping6', 'traceroute', 'tracepath', 'mtr', 'dig', 'nslookup', 'host', 'telnet', 'nc', 'ncat', 'arp', 'ip', 'ifconfig', 'route', 'tcpdump'])
const PORTS = new Set(['netstat', 'ss', 'lsof'])
const EDIT = new Set(['vi', 'vim', 'nvim', 'nano', 'emacs', 'pico', 'joe', 'mcedit'])
const VIEW = new Set(['cat', 'less', 'more', 'head', 'tail', 'view', 'bat', 'zcat', 'zless', 'zgrep', 'grep', 'egrep', 'fgrep', 'awk', 'sed', 'diff', 'strings'])
const SEARCH = new Set(['find', 'locate'])
const DB = new Map([
  ['mysql', 'MySQL'], ['mariadb', 'MySQL'], ['psql', 'PostgreSQL'], ['mongo', 'MongoDB'], ['mongosh', 'MongoDB'],
  ['redis-cli', 'Redis'], ['sqlite3', 'SQLite'], ['sqlplus', 'Oracle'], ['mysqladmin', 'MySQL'], ['mysqlcheck', 'MySQL']
])
const DUMP = new Set(['mysqldump', 'mariadb-dump', 'pg_dump', 'pg_dumpall', 'mongodump'])
const PKG = new Set(['yum', 'dnf', 'apt', 'apt-get', 'zypper', 'apk', 'pip', 'pip3', 'npm', 'yarn', 'pnpm', 'gem', 'composer', 'brew', 'rpm', 'dpkg'])
const FILES = new Set(['cp', 'mv', 'rsync', 'scp', 'ln', 'mkdir', 'touch'])
const ARCHIVE = new Set(['tar', 'zip', 'unzip', 'gzip', 'gunzip', 'bzip2', 'bunzip2', 'xz', 'unxz', '7z'])
const PERMS = new Set(['chmod', 'chown', 'chgrp', 'setfacl', 'chattr'])
const USERS = new Set(['useradd', 'userdel', 'usermod', 'passwd', 'groupadd', 'gpasswd', 'adduser', 'deluser'])
const FIREWALL = new Set(['iptables', 'ip6tables', 'firewall-cmd', 'ufw', 'nft'])
const KILL = new Set(['kill', 'pkill', 'killall'])
const REBOOT = new Set(['reboot', 'shutdown', 'poweroff', 'halt'])

const NAME_RE = /^[A-Za-z0-9@_.:+-]{1,60}$/

function cleanName(raw: string | undefined): string | null {
  if (!raw) return null
  const v = raw.replace(/^['"]|['"]$/g, '').replace(/\.service$/, '')
  if (!NAME_RE.test(v) || v.includes('__')) return null
  return v
}

/** Đường dẫn → hai đoạn cuối (`/var/log/httpd/error_log` → `httpd/error_log`). */
function shortPath(raw: string | undefined): string | null {
  if (!raw) return null
  const v = raw.replace(/^['"]|['"]$/g, '')
  if (!/^[\w./~*@+-]{1,200}$/.test(v) || v.includes('__')) return null
  const parts = v.split('/').filter(Boolean)
  if (parts.length === 0) return v === '/' ? '/' : null
  return parts.slice(-2).join('/')
}

function isLogPath(p: string): boolean {
  return /(^|\/)(var\/log|logs?)(\/|$)|\.log(\.\d+)?$|_log$|\.err$|\.out$|catalina/.test(p)
}

/** Tách lệnh thành các từ, bỏ tiền tố `sudo`, gán biến. Chỉ lấy câu lệnh đầu của chuỗi `;`/`&&`/`|`. */
function words(command: string): string[] {
  const first = command.split(/\s*(?:;|&&|\|\||\|)\s*/)[0] ?? ''
  const w = first.trim().split(/\s+/).filter(Boolean)
  let i = 0
  while (i < w.length) {
    const x = w[i]!
    if (['sudo', 'time', 'nohup', 'exec', 'command', 'nice', 'ionice', 'stdbuf', 'timeout'].includes(x)) i++
    else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(x)) i++
    else if (i > 0 && x.startsWith('-') && ['sudo', 'timeout', 'nice', 'stdbuf'].includes(w[i - 1] ?? '')) i += /^-[ugCgh]$/.test(x) ? 2 : 1
    else if (i > 0 && /^\d+[smh]?$/.test(x) && w[i - 1] === 'timeout') i++
    else break
  }
  return w.slice(i).map((x, j) => (j === 0 ? x.replace(/^.*\//, '') : x))
}

const args = (w: string[]): string[] => w.slice(1).filter((x) => !x.startsWith('-'))
const lastPath = (w: string[]): string | undefined => [...args(w)].reverse().find((x) => x.includes('/') || x.includes('.'))

/**
 * Câu truy vấn đưa thẳng vào client DB (`mysql -e "..."`, `psql -c "..."`) cho biết việc cụ thể:
 * xem tiến trình, xem replication, đọc bảng nào hay sửa dữ liệu. Chỉ lấy loại câu lệnh và tên bảng,
 * không giữ điều kiện WHERE hay giá trị.
 */
function dbStep(command: string, engine: string | null): DailyWorkStep {
  const m = /(?:^|\s)(?:-e|--execute|-c|--command|--eval)(?:=|\s+)(["'])([\s\S]*?)\1/.exec(command)
  const sql = (m?.[2] ?? '').trim()
  if (!sql) return { verb: 'db', target: engine }
  const up = sql.toUpperCase()
  if (/PROCESSLIST|PG_STAT_ACTIVITY|INNODB\s+STATUS|INNODB_TRX|INNODB_LOCK|DATA_LOCKS|PG_LOCKS|CURRENTOP/.test(up)) {
    return { verb: 'db-sessions', target: engine }
  }
  if (/(SLAVE|REPLICA|MASTER|BINARY\s+LOG)\S*\s+STATUS|PG_STAT_REPLICATION|SHOW\s+(BINARY|MASTER)\s+LOGS|RS\.STATUS/.test(up)) {
    return { verb: 'db-replica', target: engine }
  }
  const table = (re: RegExp): string | null => cleanName(re.exec(sql)?.[1]?.replace(/[`"]/g, ''))
  const kw = up.split(/\s+/)[0] ?? ''
  if (['UPDATE', 'INSERT', 'DELETE', 'REPLACE', 'ALTER', 'CREATE', 'DROP', 'TRUNCATE', 'RENAME', 'GRANT', 'REVOKE'].includes(kw)) {
    const t = table(/^\s*(?:UPDATE|INSERT\s+(?:IGNORE\s+)?INTO|DELETE\s+FROM|REPLACE\s+INTO|ALTER\s+TABLE|TRUNCATE\s+(?:TABLE\s+)?|DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?|CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?)\s*([`"\w.]+)/i)
    return { verb: 'db-change', target: t ?? engine }
  }
  if (['SELECT', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN', 'WITH', 'TABLE'].includes(kw)) {
    const t = table(/\bFROM\s+([`"\w.]+)/i) ?? table(/^\s*(?:DESCRIBE|DESC|EXPLAIN)\s+([`"\w.]+)/i)
    return { verb: 'db-query', target: t ?? engine }
  }
  return { verb: 'db', target: engine }
}

function systemctlStep(action: string | undefined, unit: string | undefined): DailyWorkStep | null {
  const name = cleanName(unit)
  switch (action) {
    case 'restart':
    case 'try-restart':
    case 'condrestart':
      return { verb: 'restart', target: name }
    case 'start':
      return { verb: 'start', target: name }
    case 'stop':
      return { verb: 'stop', target: name }
    case 'reload':
    case 'reload-or-restart':
      return { verb: 'reload', target: name }
    case 'status':
    case 'is-active':
    case 'is-failed':
      return { verb: 'service-status', target: name }
    case 'list-units':
    case 'list-unit-files':
    case '--failed':
      return { verb: 'services', target: null }
    case 'enable':
    case 'disable':
      return { verb: 'service-status', target: name }
    default:
      return null
  }
}

/** Một lệnh → một việc (hoặc null nếu lệnh không nói lên việc gì). */
export function commandWork(command: string): DailyWorkStep | null {
  const w = words(command)
  const tool = (w[0] ?? '').toLowerCase()
  if (!tool || NOISE.has(tool)) return null
  if (tool === 'systemctl') {
    const a = args(w)
    return systemctlStep(a[0], a[1]) ?? (a[0] ? null : { verb: 'services', target: null })
  }
  if (tool === 'service') {
    const a = args(w)
    return a[0] === '--status-all' ? { verb: 'services', target: null } : systemctlStep(a[1], a[0])
  }
  if (tool === 'journalctl') {
    const i = w.findIndex((x) => x === '-u' || x.startsWith('--unit'))
    const unit = i >= 0 ? (w[i].includes('=') ? w[i].split('=')[1] : w[i + 1]) : undefined
    return { verb: 'logs', target: cleanName(unit) }
  }
  if ((tool === 'nginx' || tool === 'httpd' || tool === 'apache2') && w.includes('-t')) return { verb: 'config-test', target: tool }
  if ((tool === 'apachectl' || tool === 'apache2ctl') && w.some((x) => x === 'configtest' || x === '-t')) return { verb: 'config-test', target: 'apache' }
  if (tool === 'apachectl' || tool === 'apache2ctl') {
    const a = args(w)[0]
    return a === 'graceful' || a === 'restart' ? { verb: 'restart', target: 'apache' } : a === 'stop' ? { verb: 'stop', target: 'apache' } : a === 'start' ? { verb: 'start', target: 'apache' } : null
  }
  if (LOAD.has(tool) || (tool === 'ps' && !w.includes('-p'))) return tool === 'ps' ? { verb: 'processes', target: null } : { verb: 'load', target: null }
  if (tool === 'free') return { verb: 'memory', target: null }
  if (DISK.has(tool)) {
    const p = tool === 'du' || tool === 'ncdu' ? shortPath(lastPath(w) ?? args(w)[0]) : null
    return { verb: 'disk', target: p }
  }
  if (PORTS.has(tool)) return { verb: 'ports', target: null }
  if (NETWORK.has(tool)) {
    const target = cleanName(args(w).find((x) => /[a-z0-9]/i.test(x) && !/^\d+$/.test(x)))
    return { verb: 'network', target: tool === 'ip' || tool === 'ifconfig' || tool === 'route' || tool === 'arp' || tool === 'tcpdump' ? null : target }
  }
  if (tool === 'curl' || tool === 'wget' || tool === 'http' || tool === 'ab') {
    const url = args(w).find((x) => /^(https?:\/\/)?[\w.-]+\.[a-z]{2,}|^https?:\/\//i.test(x.replace(/^['"]/, '')))
    let host: string | null = null
    if (url) {
      try {
        host = new URL(/^https?:\/\//i.test(url.replace(/^['"]/, '')) ? url.replace(/^['"]|['"]$/g, '') : `http://${url.replace(/^['"]|['"]$/g, '')}`).host
      } catch {
        host = null
      }
    }
    return { verb: 'http', target: cleanName(host ?? undefined) }
  }
  if (EDIT.has(tool) || (tool === 'sed' && w.some((x) => x === '-i' || x.startsWith('-i')))) {
    return { verb: 'edit', target: shortPath(lastPath(w) ?? args(w).at(-1)) }
  }
  if (VIEW.has(tool)) {
    const p = lastPath(w)
    const sp = shortPath(p)
    if (p && (isLogPath(p) || w.includes('-f') || w.includes('-F'))) return { verb: 'logs', target: sp }
    if (tool === 'grep' || tool === 'egrep' || tool === 'fgrep' || tool === 'zgrep') return { verb: 'search', target: sp }
    return { verb: 'view', target: sp }
  }
  if (SEARCH.has(tool)) return { verb: 'search', target: shortPath(args(w)[0]) }
  if (DB.has(tool)) return dbStep(command, DB.get(tool) ?? null)
  if (DUMP.has(tool)) return { verb: 'db-dump', target: null }
  if (PKG.has(tool)) {
    const a = args(w)
    const sub = a[0]
    if (sub === 'install' || sub === 'add' || sub === 'require' || (tool === 'rpm' && w.some((x) => /^-[iU]/.test(x)))) {
      return { verb: 'install', target: cleanName(a[1]) }
    }
    if (sub === 'update' || sub === 'upgrade' || sub === 'dist-upgrade' || sub === 'full-upgrade') return { verb: 'update', target: null }
    if (tool === 'npm' || tool === 'yarn' || tool === 'pnpm' || tool === 'composer') return { verb: 'deploy', target: null }
    return { verb: 'install', target: null }
  }
  if (tool === 'git') {
    const sub = args(w)[0]
    if (sub === 'pull' || sub === 'checkout' || sub === 'fetch' || sub === 'clone' || sub === 'merge' || sub === 'reset' || sub === 'switch') return { verb: 'deploy', target: null }
    return null
  }
  if (tool === 'make' || tool === 'artisan' || (tool === 'php' && w[1] === 'artisan')) return { verb: 'deploy', target: null }
  if (tool === 'docker' || tool === 'docker-compose' || tool === 'podman' || tool === 'kubectl' || tool === 'crictl') {
    return { verb: 'docker', target: tool === 'kubectl' ? 'Kubernetes' : 'Docker' }
  }
  if (KILL.has(tool)) return { verb: 'kill', target: tool === 'kill' ? null : cleanName(args(w)[0]) }
  if (tool === 'rm' || tool === 'unlink' || tool === 'rmdir' || tool === 'shred') return { verb: 'delete', target: shortPath(args(w)[0]) }
  if (FILES.has(tool)) return { verb: 'files', target: null }
  if (ARCHIVE.has(tool)) return { verb: 'archive', target: null }
  if (PERMS.has(tool)) return { verb: 'perms', target: null }
  if (tool === 'crontab') return { verb: 'cron', target: null }
  if (REBOOT.has(tool)) return { verb: 'reboot', target: null }
  if (USERS.has(tool)) return { verb: 'users', target: null }
  if (FIREWALL.has(tool)) return { verb: 'firewall', target: null }
  // Lệnh khác: ít ra cũng nói được đã chạy gì (`php`, `java -jar`, script riêng)
  const name = cleanName(tool)
  return name && !/\d{4,}/.test(name) ? { verb: 'run', target: name } : null
}

/** Việc mặc định khi mở một công cụ của app (không có lệnh). */
export function kindWork(kind: DailyActivityKind, detail: string | null): DailyWorkStep | null {
  switch (kind) {
    case 'processes':
      return { verb: 'processes', target: null }
    case 'services':
      return { verb: 'services', target: null }
    case 'logs':
      return { verb: 'logs', target: cleanName(detail ?? undefined) }
    case 'docker':
      return { verb: 'docker', target: 'Docker' }
    case 'db-locks':
      return { verb: 'db-locks', target: null }
    case 'disk':
      return { verb: 'disk', target: null }
    case 'cron':
      return { verb: 'cron', target: null }
    case 'updates':
      return { verb: 'patches', target: null }
    case 'sftp':
      return { verb: 'sftp', target: null }
    case 'remote-desktop':
      return { verb: 'remote-desktop', target: detail }
    case 'inventory':
      return { verb: 'inventory', target: null }
    case 'security':
      return { verb: 'security', target: null }
    case 'key-rotate':
      return { verb: 'ssh-key', target: null }
    case 'folder-sync':
      return { verb: 'folder-sync', target: detail }
    case 'replication':
      return { verb: 'replication', target: detail }
    case 'setup':
      return { verb: 'setup', target: null }
    case 'hosts':
      return { verb: 'add-hosts', target: null }
    case 'job':
      return { verb: 'job', target: detail }
    case 'plugin':
      return { verb: 'plugin', target: detail }
    default:
      return null
  }
}

type Phrase = (t: string | null) => string
const opt = (t: string | null, pre = ' '): string => (t ? `${pre}${t}` : '')

const PHRASES: Record<DailyReportLang, Record<WorkVerb, Phrase>> = {
  vi: {
    logs: (t) => `xem log${opt(t)}`,
    restart: (t) => `khởi động lại${opt(t) || ' dịch vụ'}`,
    start: (t) => `bật${opt(t) || ' dịch vụ'}`,
    stop: (t) => `dừng${opt(t) || ' dịch vụ'}`,
    reload: (t) => `nạp lại cấu hình${opt(t)}`,
    'service-status': (t) => `kiểm tra trạng thái${opt(t) || ' dịch vụ'}`,
    services: () => 'rà danh sách dịch vụ',
    load: () => 'kiểm tra tải / CPU',
    processes: () => 'xem tiến trình',
    memory: () => 'kiểm tra RAM',
    disk: (t) => `kiểm tra dung lượng đĩa${opt(t)}`,
    network: (t) => `kiểm tra mạng${opt(t, ' tới ')}`,
    ports: () => 'kiểm tra cổng / kết nối',
    http: (t) => `gọi thử${opt(t) || ' HTTP'}`,
    edit: (t) => `sửa${opt(t) || ' file cấu hình'}`,
    view: (t) => `xem${opt(t) || ' file'}`,
    search: (t) => `tìm kiếm${opt(t, ' trong ')}`,
    db: (t) => `làm việc với ${t ?? 'database'}`,
    'db-sessions': (t) => `xem tiến trình / khoá đang chạy trong ${t ?? 'DB'}`,
    'db-query': (t) => `truy vấn ${t ?? 'DB'}`,
    'db-change': (t) => `sửa dữ liệu / cấu trúc ${t ?? 'DB'}`,
    'db-replica': (t) => `kiểm tra replication ${t ?? 'DB'}`,
    'db-dump': () => 'dump database',
    'db-locks': () => 'kiểm tra khoá DB',
    install: (t) => `cài${opt(t) || ' gói'}`,
    update: () => 'cập nhật gói hệ thống',
    deploy: () => 'cập nhật mã nguồn / deploy',
    docker: (t) => `thao tác ${t ?? 'Docker'}`,
    kill: (t) => `dừng tiến trình${opt(t)}`,
    files: () => 'chép / chuyển file',
    delete: (t) => `xoá${opt(t) || ' file'}`,
    archive: () => 'nén / giải nén file',
    perms: () => 'phân quyền file',
    cron: () => 'xem / sửa cron',
    reboot: () => 'khởi động lại máy',
    'config-test': (t) => `kiểm tra cấu hình${opt(t)}`,
    users: () => 'quản lý user',
    firewall: () => 'chỉnh tường lửa',
    run: (t) => `chạy ${t ?? 'lệnh'}`,
    sftp: () => 'chuyển file qua SFTP',
    'remote-desktop': (t) => `điều khiển màn hình từ xa${opt(t, ' qua ')}`,
    patches: () => 'kiểm tra bản vá',
    inventory: () => 'kiểm kê cấu hình máy',
    security: () => 'quét bảo mật',
    'ssh-key': () => 'cập nhật SSH key',
    'folder-sync': (t) => `đồng bộ thư mục${opt(t)}`,
    replication: (t) => `so lệch replication${opt(t)}`,
    setup: () => 'cài đặt server (MCP Installer)',
    'add-hosts': () => 'thêm host mới',
    job: (t) => `chạy job${opt(t)}`,
    plugin: (t) => `chạy plugin${opt(t)}`,
    session: () => 'mở phiên SSH'
  },
  en: {
    logs: (t) => `read logs${opt(t)}`,
    restart: (t) => `restarted${opt(t) || ' a service'}`,
    start: (t) => `started${opt(t) || ' a service'}`,
    stop: (t) => `stopped${opt(t) || ' a service'}`,
    reload: (t) => `reloaded${opt(t) || ' a config'}`,
    'service-status': (t) => `checked${opt(t) || ' service'} status`,
    services: () => 'reviewed services',
    load: () => 'checked load / CPU',
    processes: () => 'checked processes',
    memory: () => 'checked memory',
    disk: (t) => `checked disk usage${opt(t, ' of ')}`,
    network: (t) => `checked the network${opt(t, ' to ')}`,
    ports: () => 'checked ports / connections',
    http: (t) => `tested${opt(t) || ' HTTP'}`,
    edit: (t) => `edited${opt(t) || ' a config file'}`,
    view: (t) => `viewed${opt(t) || ' a file'}`,
    search: (t) => `searched${opt(t, ' in ')}`,
    db: (t) => `worked in ${t ?? 'the database'}`,
    'db-sessions': (t) => `checked running queries / locks in ${t ?? 'the DB'}`,
    'db-query': (t) => `queried ${t ?? 'the DB'}`,
    'db-change': (t) => `changed data / schema in ${t ?? 'the DB'}`,
    'db-replica': (t) => `checked ${t ?? 'DB'} replication`,
    'db-dump': () => 'dumped a database',
    'db-locks': () => 'checked DB locks',
    install: (t) => `installed${opt(t) || ' packages'}`,
    update: () => 'updated system packages',
    deploy: () => 'updated code / deployed',
    docker: (t) => `worked with ${t ?? 'Docker'}`,
    kill: (t) => `killed${opt(t) || ' a process'}`,
    files: () => 'copied / moved files',
    delete: (t) => `deleted${opt(t) || ' files'}`,
    archive: () => 'packed / unpacked files',
    perms: () => 'changed file permissions',
    cron: () => 'reviewed cron',
    reboot: () => 'rebooted the server',
    'config-test': (t) => `tested the${opt(t)} config`,
    users: () => 'managed users',
    firewall: () => 'changed firewall rules',
    run: (t) => `ran ${t ?? 'commands'}`,
    sftp: () => 'transferred files over SFTP',
    'remote-desktop': (t) => `used remote desktop${opt(t, ' via ')}`,
    patches: () => 'checked patches',
    inventory: () => 'took inventory',
    security: () => 'ran a security scan',
    'ssh-key': () => 'updated SSH keys',
    'folder-sync': (t) => `synced folder${opt(t)}`,
    replication: (t) => `compared replication${opt(t)}`,
    setup: () => 'set up the server (MCP Installer)',
    'add-hosts': () => 'added hosts',
    job: (t) => `ran job${opt(t)}`,
    plugin: (t) => `ran plugin${opt(t)}`,
    session: () => 'opened an SSH session'
  },
  ja: {
    logs: (t) => `${t ? `${t} の` : ''}ログ確認`,
    restart: (t) => `${t ?? 'サービス'} を再起動`,
    start: (t) => `${t ?? 'サービス'} を起動`,
    stop: (t) => `${t ?? 'サービス'} を停止`,
    reload: (t) => `${t ?? '設定'} をリロード`,
    'service-status': (t) => `${t ?? 'サービス'} の状態確認`,
    services: () => 'サービス一覧の確認',
    load: () => '負荷・CPU 確認',
    processes: () => 'プロセス確認',
    memory: () => 'メモリ確認',
    disk: (t) => `${t ? `${t} の` : ''}ディスク使用量確認`,
    network: (t) => `${t ? `${t} への` : ''}ネットワーク確認`,
    ports: () => 'ポート・接続確認',
    http: (t) => `${t ?? 'HTTP'} の疎通確認`,
    edit: (t) => `${t ?? '設定ファイル'} を編集`,
    view: (t) => `${t ?? 'ファイル'} を確認`,
    search: (t) => `${t ? `${t} を` : ''}検索`,
    db: (t) => `${t ?? 'DB'} 操作`,
    'db-sessions': (t) => `${t ?? 'DB'} の実行中クエリ・ロック確認`,
    'db-query': (t) => `${t ?? 'DB'} を照会`,
    'db-change': (t) => `${t ?? 'DB'} のデータ・構造を変更`,
    'db-replica': (t) => `${t ?? 'DB'} レプリケーション確認`,
    'db-dump': () => 'DB ダンプ',
    'db-locks': () => 'DB ロック確認',
    install: (t) => `${t ?? 'パッケージ'} をインストール`,
    update: () => 'パッケージ更新',
    deploy: () => 'コード更新・デプロイ',
    docker: (t) => `${t ?? 'Docker'} 操作`,
    kill: (t) => `${t ?? 'プロセス'} を停止`,
    files: () => 'ファイルのコピー・移動',
    delete: (t) => `${t ?? 'ファイル'} を削除`,
    archive: () => 'ファイルの圧縮・展開',
    perms: () => '権限変更',
    cron: () => 'cron の確認・編集',
    reboot: () => 'サーバー再起動',
    'config-test': (t) => `${t ? `${t} の` : ''}設定チェック`,
    users: () => 'ユーザー管理',
    firewall: () => 'ファイアウォール変更',
    run: (t) => `${t ?? 'コマンド'} を実行`,
    sftp: () => 'SFTP でファイル転送',
    'remote-desktop': (t) => `${t ? `${t} で` : ''}リモートデスクトップ操作`,
    patches: () => 'パッチ確認',
    inventory: () => 'インベントリ取得',
    security: () => 'セキュリティスキャン',
    'ssh-key': () => 'SSH 鍵更新',
    'folder-sync': (t) => `フォルダ同期${opt(t)}`,
    replication: (t) => `レプリケーション比較${opt(t)}`,
    setup: () => 'サーバー構築（MCP Installer）',
    'add-hosts': () => 'ホスト追加',
    job: (t) => `ジョブ実行${opt(t)}`,
    plugin: (t) => `プラグイン実行${opt(t)}`,
    session: () => 'SSH 接続'
  }
}

export function workPhrase(step: DailyWorkStep, lang: DailyReportLang): string {
  const phrase = PHRASES[lang][step.verb as WorkVerb]
  return phrase ? phrase(step.target) : step.target ? `${step.verb} ${step.target}` : step.verb
}

/**
 * Thêm việc vào danh sách, bỏ trùng. Cùng động từ khác mục tiêu thì gộp mục tiêu
 * (`xem log httpd/error_log, httpd/access_log`) thay vì lặp động từ.
 */
export function addWork(list: DailyWorkStep[], step: DailyWorkStep | null, max = 24): void {
  if (!step) return
  const same = list.find((s) => s.verb === step.verb)
  if (!same) {
    if (list.length < max) list.push({ verb: step.verb, target: step.target })
    return
  }
  if (!step.target) return
  const targets = same.target ? same.target.split(', ') : []
  if (targets.includes(step.target) || targets.length >= 3) return
  same.target = [...targets, step.target].join(', ')
}

/** Việc "chạy X" chỉ có ý nghĩa khi không còn việc nào rõ hơn — đẩy xuống cuối. */
export function orderWork(list: readonly DailyWorkStep[]): DailyWorkStep[] {
  return [...list.filter((s) => s.verb !== 'run'), ...list.filter((s) => s.verb === 'run')]
}
