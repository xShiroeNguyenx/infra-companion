import type { SetupOsDto } from './setup'

/**
 * Chụp hiện trạng một server trước và sau phiên cài đặt, rồi so sánh — phần "app tự đo" của biên
 * bản: agent không sửa được nó, nên đây là phần đáng tin.
 *
 * Lệnh chụp KHÔNG dùng `$` (không biến, không `$(…)`): nó đi qua host có login script, mỗi hop
 * bọc thêm một lớp nháy. `rpm --qf` dùng `%{…}`, còn `dpkg-query -W` không cần định dạng riêng
 * (mặc định đã là "tên<TAB>phiên bản").
 */
export const SETUP_SNAPSHOT_COMMAND = [
  'echo @@OS',
  'cat /etc/os-release 2>/dev/null',
  'echo @@RPM',
  "rpm -qa --qf '%{NAME}\\t%{EPOCH}:%{VERSION}-%{RELEASE}\\n' 2>/dev/null",
  'echo @@DPKG',
  "dpkg-query -W 2>/dev/null",
  'echo @@SVC',
  'systemctl list-unit-files --type=service --state=enabled --no-legend --no-pager 2>/dev/null',
  'echo @@PORTS',
  'ss -ltunH 2>/dev/null',
  'echo @@USERS',
  'getent passwd',
  'echo @@END'
].join('; ')

export interface SetupSnapshot {
  os: SetupOsDto | null
  packageManager: 'rpm' | 'dpkg' | null
  /** tên gói → phiên bản. */
  packages: Map<string, string>
  /** unit dịch vụ đang enabled. */
  services: Set<string>
  /** "tcp 0.0.0.0:80" — giao thức + địa chỉ nghe. */
  ports: Set<string>
  /** tên user → uid. */
  users: Map<string, number>
}

function sections(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  let current: string | null = null
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const marker = /^@@([A-Z]+)\s*$/.exec(raw)
    if (marker) {
      current = marker[1] === 'END' ? null : marker[1]
      if (current && !out.has(current)) out.set(current, [])
      continue
    }
    if (current) out.get(current)?.push(raw)
  }
  return out
}

function unquote(value: string): string {
  const trimmed = value.trim()
  const match = /^(["'])(.*)\1$/.exec(trimmed)
  return match ? match[2] : trimmed
}

export function parseOsRelease(lines: readonly string[]): SetupOsDto | null {
  const fields = new Map<string, string>()
  for (const line of lines) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim())
    if (match) fields.set(match[1], unquote(match[2]))
  }
  const id = fields.get('ID')
  if (!id) return null
  return {
    id,
    name: fields.get('PRETTY_NAME') ?? fields.get('NAME') ?? id,
    version: fields.get('VERSION_ID') ?? ''
  }
}

export function parseSetupSnapshot(text: string): SetupSnapshot {
  const parts = sections(text)
  const packages = new Map<string, string>()
  let packageManager: SetupSnapshot['packageManager'] = null

  for (const line of parts.get('RPM') ?? []) {
    const match = /^([^\t]+)\t(.+)$/.exec(line.trim())
    if (!match) continue
    packageManager = 'rpm'
    // `%{EPOCH}` in "(none)" khi gói không có epoch → bỏ, như cách dnf hiển thị
    const version = match[2].replace(/^\(none\):/, '').replace(/^0:/, '')
    const name = match[1]
    const previous = packages.get(name)
    // Cùng tên nhiều kiến trúc (i686 + x86_64) → giữ cả hai phiên bản, sắp xếp cho ổn định
    packages.set(name, previous && previous !== version ? [previous, version].sort().join(', ') : version)
  }
  if (packageManager === null) {
    for (const line of parts.get('DPKG') ?? []) {
      const match = /^([^\t]+)\t(.*)$/.exec(line.trim())
      // dpkg-query -W liệt kê cả gói đã gỡ còn cấu hình (phiên bản rỗng) → bỏ
      if (!match || match[2] === '') continue
      packageManager = 'dpkg'
      packages.set(match[1].replace(/:(amd64|arm64|i386|all)$/, ''), match[2])
    }
  }

  const services = new Set<string>()
  for (const line of parts.get('SVC') ?? []) {
    const unit = line.trim().split(/\s+/)[0]
    if (unit && /\.service$/.test(unit)) services.add(unit)
  }

  const ports = new Set<string>()
  for (const line of parts.get('PORTS') ?? []) {
    const cols = line.trim().split(/\s+/)
    if (cols.length < 5) continue
    const proto = cols[0].toLowerCase()
    if (proto !== 'tcp' && proto !== 'udp') continue
    if (proto === 'udp' && isEphemeralUdp(cols[4])) continue
    ports.add(`${proto} ${cols[4]}`)
  }

  const users = new Map<string, number>()
  for (const line of parts.get('USERS') ?? []) {
    const cols = line.split(':')
    if (cols.length < 3 || !cols[0]) continue
    const uid = Number(cols[2])
    if (Number.isInteger(uid)) users.set(cols[0], uid)
  }

  return { os: parseOsRelease(parts.get('OS') ?? []), packageManager, packages, services, ports, users }
}

export interface SetupPackageChange {
  name: string
  version: string
}

export interface SetupPackageUpgrade {
  name: string
  from: string
  to: string
}

export interface SetupSnapshotDiff {
  installed: SetupPackageChange[]
  upgraded: SetupPackageUpgrade[]
  removed: SetupPackageChange[]
  servicesEnabled: string[]
  servicesDisabled: string[]
  portsOpened: string[]
  portsClosed: string[]
  usersAdded: { name: string; uid: number }[]
  usersRemoved: string[]
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)
const sorted = (items: Iterable<string>): string[] => [...items].sort((a, b) => a.localeCompare(b))

export function diffSetupSnapshots(before: SetupSnapshot, after: SetupSnapshot): SetupSnapshotDiff {
  const installed: SetupPackageChange[] = []
  const upgraded: SetupPackageUpgrade[] = []
  const removed: SetupPackageChange[] = []
  for (const [name, version] of after.packages) {
    const previous = before.packages.get(name)
    if (previous === undefined) installed.push({ name, version })
    else if (previous !== version) upgraded.push({ name, from: previous, to: version })
  }
  for (const [name, version] of before.packages) {
    if (!after.packages.has(name)) removed.push({ name, version })
  }
  const usersAdded: { name: string; uid: number }[] = []
  for (const [name, uid] of after.users) if (!before.users.has(name)) usersAdded.push({ name, uid })
  return {
    installed: installed.sort(byName),
    upgraded: upgraded.sort(byName),
    removed: removed.sort(byName),
    servicesEnabled: sorted([...after.services].filter((unit) => !before.services.has(unit))),
    servicesDisabled: sorted([...before.services].filter((unit) => !after.services.has(unit))),
    portsOpened: sorted([...after.ports].filter((port) => !before.ports.has(port))),
    portsClosed: sorted([...before.ports].filter((port) => !after.ports.has(port))),
    usersAdded: usersAdded.sort(byName),
    usersRemoved: sorted([...before.users.keys()].filter((name) => !after.users.has(name)))
  }
}

/** Đường dẫn tệp mốc thời gian của phiên — chỉ chữ số/chữ thường, không cần nháy. */
export function setupMarkerPath(sessionId: string): string {
  return `/var/tmp/infra-companion-setup-${sessionId.replace(/[^a-z0-9]/gi, '').slice(0, 24).toLowerCase()}.mark`
}

/** Thư mục tìm file cấu hình bị sửa. `-xdev` để không lội sang ổ mạng / /proc. */
const CHANGED_ROOTS = ['/etc', '/opt', '/srv', '/usr/local', '/var/www', '/root', '/home']

export function setupChangedFilesCommand(markerPath: string): string {
  return `find ${CHANGED_ROOTS.join(' ')} -xdev -type f -newer ${markerPath} 2>/dev/null | head -n 2000`
}

/**
 * Cổng UDP trong dải cổng tạm của Linux (32768–60999): socket phía client của tiến trình khác (tra DNS,
 * NTP…) mở rồi đóng trong lúc phiên chạy, không phải dịch vụ mới. Trừ 51820 (WireGuard mặc định).
 */
function isEphemeralUdp(local: string): boolean {
  const port = Number(/:(\d+)$/.exec(local)?.[1])
  return Number.isInteger(port) && port >= 32768 && port <= 60999 && port !== 51820
}

/** File tự sinh / lịch sử shell — đổi liên tục, không phải "cấu hình đã sửa". */
const CHANGED_NOISE = [
  /\/\.[\w-]*_history$/,
  /\/\.lesshst$/,
  /\/\.npm\//,
  /\.log(\.\d+)?$/,
  /\.(pid|sock|swp)$/,
  /\/\.viminfo$/,
  /\/\.cache\//,
  /\/\.local\/share\//,
  /^\/etc\/ld\.so\.cache$/,
  /^\/etc\/aliases\.db$/,
  /^\/etc\/mtab$/,
  /^\/etc\/adjtime$/,
  /^\/etc\/resolv\.conf$/,
  /^\/etc\/selinux\/.*\/(policy|contexts)\//,
  /^\/etc\/pki\/ca-trust\/extracted\//,
  /^\/etc\/ssl\/certs\/(ca-certificates\.crt|java\/cacerts)$/,
  /\.rpmnew$|\.rpmsave$|\.dpkg-(old|new|dist)$/
]

/**
 * Thư mục dữ liệu ứng dụng. Trên server đang chạy, ứng dụng ghi vào đây liên tục (session, log, cache,
 * upload) bất kể agent làm gì, và tên file có thể là bí mật: file session của Laravel mang đúng session
 * id. Nên ở đây chỉ lấy file trông như cấu hình, và bỏ hẳn các thư mục dữ liệu chạy.
 */
const DATA_ROOT = /^\/(home|var\/www|srv|opt)\//
const RUNTIME_DIR = /\/(storage|logs?|cache|caches|sessions?|tmp|temp|run|uploads?|node_modules|vendor|\.git)\//i
const CONFIG_FILE =
  /(\.(conf|cnf|ini|ya?ml|json|xml|properties|toml|cfg|env|service|timer|socket|htaccess|htpasswd)|\/(\.env(\.[\w-]+)?|authorized_keys|crontab|Dockerfile|Caddyfile|Procfile))$/
const CONFIG_DIR = /\/(etc|conf|config|conf\.d|sites-available|sites-enabled|\.ssh)\//

/** Đọc output của `find` thành danh sách file đã sửa (bỏ tệp mốc và file tự sinh), sắp xếp. */
export function parseChangedFiles(text: string, markerPath: string): string[] {
  const files = new Set<string>()
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const path = raw.trim()
    if (!path.startsWith('/') || path === markerPath) continue
    if (CHANGED_NOISE.some((pattern) => pattern.test(path))) continue
    if (DATA_ROOT.test(path) && (RUNTIME_DIR.test(path) || !(CONFIG_FILE.test(path) || CONFIG_DIR.test(path)))) continue
    files.add(path)
  }
  return [...files].sort((a, b) => a.localeCompare(b))
}

/** Lệnh dò quyền root: in `id -u`, và với user thường thì thử `sudo -n` (không mật khẩu). */
export const SETUP_ROOT_PROBE = 'id -u; sudo -n true 2>/dev/null && echo sudo-nopasswd-ok'

export interface SetupRootProbe {
  uid: number | null
  sudoNoPassword: boolean
}

export function parseRootProbe(stdout: string): SetupRootProbe {
  const lines = stdout.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim())
  const uidLine = lines.find((line) => /^\d+$/.test(line))
  return { uid: uidLine === undefined ? null : Number(uidLine), sudoNoPassword: lines.includes('sudo-nopasswd-ok') }
}
