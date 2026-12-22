/**
 * F37 — "máy nào cần vá gì", quét cả fleet.
 *
 * Câu hỏi này hiện phải SSH vào từng máy gõ tay, nên với vài chục host thì thực tế là không
 * ai hỏi. Phần dò distro + parse để ở đây dưới dạng hàm thuần (có test); phần chạy ở main.
 *
 * ⚠️ Chỉ ĐỌC. Không có đường nào ở đây chạy `apt upgrade` — vá là việc phải có mặt mà xem,
 * và một nút "vá cả fleet" là thứ chỉ cần bấm nhầm một lần.
 */

export type PackageManager = 'apt' | 'dnf' | 'yum' | 'apk' | 'unknown'

export interface PackageUpdate {
  name: string
  /** Bản đang cài. null khi công cụ không nói (một số bản `dnf` chỉ in bản mới). */
  current: string | null
  candidate: string
  /** Bản vá bảo mật — chỉ `apt`/`dnf` nói được, và cũng chỉ khi repo có khai. */
  security: boolean
  /**
   * Ba trường dưới chỉ có ở họ RHEL (dnf/yum đọc `updateinfo`), và chỉ trên gói bảo mật.
   * apt không nói được mức độ hay mã CVE khi đọc offline → để trống, KHÔNG đoán.
   */
  severity?: PatchSeverity | null
  /** Mã advisory của nhà phân phối (RHSA-…, ALSA-…, FEDORA-…). */
  advisories?: string[]
  /** Mã CVE mà bản cập nhật này vá. */
  cves?: string[]
}

/** Mức độ theo nhà phân phối (Red Hat, Rocky, Alma, Fedora… dùng chung thang này). */
export type PatchSeverity = 'critical' | 'important' | 'moderate' | 'low'

const SEVERITY_RANK: Record<PatchSeverity, number> = { critical: 4, important: 3, moderate: 2, low: 1 }

/** Thứ hạng để sắp xếp: không rõ mức = 0, xếp sau mọi mức đã biết. */
export function severityRank(severity: PatchSeverity | null | undefined): number {
  return severity ? SEVERITY_RANK[severity] : 0
}

/** Thông tin bảo mật của MỘT gói, gộp từ mọi dòng `updateinfo` nhắc tới nó. */
export interface SecurityInfo {
  /** Mức cao nhất trong các advisory của gói; null khi repo không khai mức. */
  severity: PatchSeverity | null
  advisories: string[]
  cves: string[]
}

export interface HostUpdates {
  manager: PackageManager
  updates: PackageUpdate[]
  /** Không dò được package manager, hoặc lệnh lỗi. */
  error?: string
}

/**
 * Lệnh dò xem máy dùng gì. Thử theo thứ tự và in ra tên đầu tiên tìm thấy.
 *
 * Dùng `command -v` chứ không phải `which`: `which` không phải lệnh POSIX và trên một số
 * image tối giản thì không có. Chuỗi `||` thuần, không `$(...)` — lệnh còn phải đi qua host
 * có login script, mà mỗi hop bọc thêm một lớp quote rồi bóc mất (CLAUDE.md §4).
 */
export function detectManagerCommand(): string {
  // Dòng đầu: tên hệ điều hành (`PRETTY_NAME=…`), đọc chung vòng SSH này cho đỡ một lượt nối.
  // Không có dấu nháy nào: hop login-script bọc thêm quote và hay làm hỏng chúng.
  return (
    'grep -m1 PRETTY_NAME= /etc/os-release 2>/dev/null; ' +
    [
      'command -v apt-get >/dev/null 2>&1 && echo apt',
      'command -v dnf >/dev/null 2>&1 && echo dnf',
      'command -v yum >/dev/null 2>&1 && echo yum',
      'command -v apk >/dev/null 2>&1 && echo apk',
      // Dự phòng bằng ĐƯỜNG DẪN TUYỆT ĐỐI: kênh exec không phải login shell nên PATH có thể thiếu
      // /usr/sbin, /sbin (nhất là qua login-script, su/sudo wrapper, shell hạn chế) → `command -v`
      // báo "không có" dù máy có dnf/apt. `test -x` không cần chuyển hướng nên csh/tcsh cũng hiểu.
      'test -x /usr/bin/apt-get && echo apt',
      'test -x /usr/bin/dnf && echo dnf',
      'test -x /usr/bin/yum && echo yum',
      'test -x /sbin/apk && echo apk',
      'echo unknown'
    ].join(' || ')
  )
}

/** Đọc kết quả của {@link detectManagerCommand}: dòng đầu tiên là tên một package manager. */
export function parseManager(stdout: string): PackageManager {
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    if (line === 'apt' || line === 'dnf' || line === 'yum' || line === 'apk') return line
    if (line === 'unknown') return 'unknown'
  }
  return 'unknown'
}

/**
 * Tên hệ điều hành từ dòng `PRETTY_NAME="AlmaLinux 8.8 (Sapphire Caracal)"` của
 * {@link detectManagerCommand}. Bỏ phần tên mã trong ngoặc cho gọn; không có thì null.
 */
export function parseOsName(stdout: string): string | null {
  const m = stdout.match(/^\s*PRETTY_NAME=(.*)$/m)
  if (!m) return null
  const value = m[1]!.trim().replace(/^["']|["']$/g, '').replace(/\s*\([^)]*\)\s*$/, '').trim()
  return value === '' ? null : value
}

/**
 * Lệnh liệt kê bản cập nhật, KHÔNG cài gì và KHÔNG đi mạng.
 *
 * Cố ý không làm mới metadata trước: `apt update` / `dnf makecache` cần root và ghi vào máy,
 * tức biến một lệnh chẩn đoán thành một lệnh sửa. Đổi lại, kết quả cũ đúng bằng lần refresh
 * cache gần nhất của chính máy đó — đã ghi rõ trên UI.
 *
 * ⚠️ **`-C` (cacheonly) với dnf/yum là bắt buộc, không phải tối ưu.** `dnf check-update` trần
 * sẽ TỰ tải lại metadata repo khi cache hết hạn — trên máy nhiều repo hoặc mirror chậm thì mất
 * hàng phút và lệnh chết vì timeout, dù người dùng không hề yêu cầu đi mạng. Đã dính thật
 * (timeout 60s trên một máy dnf). `apt list --upgradable` thì vốn chỉ đọc cache nên không cần.
 */
export function updatesCommand(manager: PackageManager): string | null {
  switch (manager) {
    case 'apt':
      return 'apt list --upgradable 2>/dev/null'
    case 'dnf':
      return 'dnf -C --quiet check-update 2>/dev/null; true'
    case 'yum':
      return 'yum -C --quiet check-update 2>/dev/null; true'
    case 'apk':
      return 'apk version -l "<" 2>/dev/null'
    default:
      return null
  }
}

/** `nginx/jammy-updates 1.18.0-6ubuntu14.4 amd64 [upgradable from: 1.18.0-6ubuntu14.3]` */
function parseAptLine(line: string): PackageUpdate | null {
  const m = line.match(/^([^/\s]+)\/(\S+)\s+(\S+)\s+\S+(?:\s+\[upgradable from:\s*([^\]]+)\])?/)
  if (!m) return null
  return {
    name: m[1]!,
    candidate: m[3]!,
    current: m[4]?.trim() ?? null,
    // Repo bảo mật của Debian/Ubuntu đặt tên có `-security`
    security: /-security/i.test(m[2]!)
  }
}

/** `nginx.x86_64    1:1.20.1-14.el9_2    appstream` */
function parseDnfLine(line: string): PackageUpdate | null {
  const m = line.trim().match(/^(\S+?)\.(?:x86_64|noarch|i686|aarch64|armv7hl|s390x|ppc64le)\s+(\S+)\s+(\S+)$/)
  if (!m) return null
  return { name: m[1]!, candidate: m[2]!, current: null, security: /security/i.test(m[3]!) }
}

/** `nginx-1.24.0-r6 < 1.24.0-r7` */
function parseApkLine(line: string): PackageUpdate | null {
  const m = line.trim().match(/^(\S+)-(\d\S*)\s+<\s+(\S+)$/)
  if (!m) return null
  return { name: m[1]!, current: m[2]!, candidate: m[3]!, security: false }
}

/**
 * Parse output theo đúng công cụ. Dòng không khớp bị bỏ IM LẶNG — mỗi distro chèn thêm dòng
 * tiêu đề/cảnh báo riêng, và cố parse hết sẽ tạo ra gói ma tên "Listing..." hay "Obsoleting".
 */
export function parseUpdates(manager: PackageManager, stdout: string): PackageUpdate[] {
  const parse =
    manager === 'apt'
      ? parseAptLine
      : manager === 'dnf' || manager === 'yum'
        ? parseDnfLine
        : manager === 'apk'
          ? parseApkLine
          : null
  if (!parse) return []

  const seen = new Set<string>()
  const out: PackageUpdate[] = []
  for (const line of stdout.split('\n')) {
    const entry = parse(line)
    // Cùng một gói có thể hiện ở nhiều repo → chỉ giữ lần đầu
    if (entry && !seen.has(entry.name)) {
      seen.add(entry.name)
      out.push(entry)
    }
  }
  return out.sort((a, b) => Number(b.security) - Number(a.security) || a.name.localeCompare(b.name))
}

/** Số bản vá bảo mật trong một kết quả — con số đáng nhìn trước tiên. */
export function securityCount(updates: PackageUpdate[]): number {
  return updates.filter((u) => u.security).length
}

/**
 * Lệnh hỏi RIÊNG danh sách bản vá bảo mật cho dnf/yum.
 *
 * Cần bước riêng vì với họ RHEL, **tên repo không nói được gói nào là bản vá bảo mật**: repo
 * chỉ là `baseos`/`appstream`, còn thông tin an ninh nằm ở metadata `updateinfo`. Dò theo tên
 * repo như bên Debian sẽ cho ra "435 gói, 0 bảo mật" — con số vô hại một cách sai lệch.
 * Vẫn `-C`: chỉ đọc cache, không đi mạng.
 */
export function securityListCommand(manager: PackageManager): string | null {
  if (manager !== 'dnf' && manager !== 'yum') return null
  // Hai lần đọc trong MỘT lệnh (một vòng SSH): lần đầu cho mã advisory + mức độ, lần sau cho mã
  // CVE. Hai dạng dòng giống hệt nhau, chỉ khác cột đầu, nên chung một parser và không cần dấu
  // ngăn. Máy quá cũ không hiểu cú pháp CVE thì lần sau in lỗi ra stderr (đã bỏ) → vẫn còn
  // advisory + mức độ. Không `$(...)`, không heredoc: lệnh còn phải qua host có login script.
  const cves = manager === 'dnf' ? 'dnf -C --quiet updateinfo list --security --with-cve' : 'yum -C --quiet updateinfo list cves'
  // Phần cuối: danh sách gói ĐANG CÀI (sau dòng mốc), vì `check-update` của họ RHEL chỉ in bản
  // mới — không có nó thì không trả lời được "bản đang chạy là bản nào". `rpm -qa` chỉ đọc.
  return `${manager} -C --quiet updateinfo list --security 2>/dev/null; ${cves} 2>/dev/null; echo ${INSTALLED_MARK}; rpm -qa 2>/dev/null; true`
}

/** Dòng mốc tách phần `updateinfo` với phần `rpm -qa` trong output của {@link securityListCommand}. */
const INSTALLED_MARK = 'INFRA_RPM_QA'

const ARCH_RE = /\.(?:x86_64|noarch|i686|i386|aarch64|armv7hl|s390x|ppc64le|src)$/

/**
 * Tách NEVRA (`openssl-1:3.0.7-24.el9.x86_64`, `kernel-core-5.14.0-427.el9.x86_64`) thành tên
 * gói và phiên bản `version-release` (bỏ epoch và arch cho khớp với cách `rpm -qa` in).
 */
export function splitNevra(nevra: string): { name: string; version: string } | null {
  const m = nevra.replace(ARCH_RE, '').match(/^(.+?)-((?:\d+:)?\d[^-]*-[^-]*)$/)
  if (!m) return null
  return { name: m[1]!, version: m[2]!.replace(/^\d+:/, '') }
}

/** So phiên bản kiểu "đủ dùng để chọn bản lớn nhất": theo từng cụm số. */
function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true })
}

/**
 * Bản ĐANG CÀI theo tên gói, đọc từ phần sau dòng mốc của {@link securityListCommand}.
 * Gói cài nhiều bản song song (kernel) → lấy bản lớn nhất.
 */
export function parseInstalledVersions(stdout: string): Map<string, string> {
  const out = new Map<string, string>()
  const at = stdout.indexOf(INSTALLED_MARK)
  if (at < 0) return out
  for (const line of stdout.slice(at + INSTALLED_MARK.length).split('\n')) {
    const p = splitNevra(line.trim())
    if (!p) continue
    const prev = out.get(p.name)
    if (!prev || compareVersions(p.version, prev) > 0) out.set(p.name, p.version)
  }
  return out
}

/** Điền bản đang cài cho những gói mà công cụ liệt kê không nói (dnf/yum). Không đè giá trị có sẵn. */
export function applyInstalledVersions(updates: PackageUpdate[], installed: Map<string, string>): PackageUpdate[] {
  if (installed.size === 0) return updates
  return updates.map((u) => (u.current === null && installed.has(u.name) ? { ...u, current: installed.get(u.name)! } : u))
}

/** Một lỗ hổng (một mã CVE) và các gói vá nó. */
export interface VulnRow {
  id: string
  /** Mức cao nhất mà các advisory chứa CVE này khai; null khi không khai. */
  severity: PatchSeverity | null
  /** Gói bị ảnh hưởng, kèm bản vá (`version-release`, không epoch/arch). */
  packages: Array<{ name: string; fixed: string }>
}

/**
 * Danh sách lỗ hổng THEO MÃ CVE, đọc từ phần `--with-cve` / `list cves` của
 * {@link securityListCommand}. Một CVE hay nằm ở nhiều gói con (openssl + openssl-libs) → một
 * dòng, nhiều gói. Xếp mức cao trước, rồi mã mới trước.
 */
export function parseVulns(stdout: string): VulnRow[] {
  const end = stdout.indexOf(INSTALLED_MARK)
  const text = end < 0 ? stdout : stdout.slice(0, end)
  const acc = new Map<string, { severity: PatchSeverity | null; packages: Map<string, string> }>()
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 3 || !CVE_RE.test(parts[0]!)) continue
    const p = splitNevra(parts[parts.length - 1]!)
    if (!p) continue
    const id = parts[0]!.toUpperCase()
    const severity = parts.slice(1, -1).map(severityOf).find((x) => x !== null) ?? null
    const cur = acc.get(id) ?? { severity: null, packages: new Map<string, string>() }
    if (severityRank(severity) > severityRank(cur.severity)) cur.severity = severity
    const prev = cur.packages.get(p.name)
    if (!prev || compareVersions(p.version, prev) > 0) cur.packages.set(p.name, p.version)
    acc.set(id, cur)
  }
  return [...acc]
    .map(([id, v]) => ({
      id,
      severity: v.severity,
      packages: [...v.packages].map(([name, fixed]) => ({ name, fixed })).sort((a, b) => a.name.localeCompare(b.name))
    }))
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || compareVersions(b.id, a.id))
}

/**
 * Lệnh đọc MÔ TẢ các advisory bảo mật (offline, `-C`). Tách riêng khỏi lần quét vì output dài
 * (vài KB mỗi advisory) — chỉ chạy khi người dùng mở bảng lỗ hổng của một máy.
 * yum (EL7) dùng cú pháp `updateinfo info security` — CHƯA kiểm trên máy thật.
 */
export function cveInfoCommand(manager: PackageManager): string | null {
  if (manager === 'dnf') return 'dnf -C --quiet updateinfo info --security 2>/dev/null; true'
  if (manager === 'yum') return 'yum -C --quiet updateinfo info security 2>/dev/null; true'
  return null
}

const CVE_ANY = /CVE-\d{4}-\d{4,}/gi

/**
 * Mô tả ngắn cho từng CVE, đọc từ `updateinfo info`. Mỗi advisory là một khối:
 *
 * ```
 * ==========================================
 *   Important: openssl security update
 * ==========================================
 *   Update ID: RHSA-2024:1234
 *        Bugs: 2257571 - CVE-2024-0727 openssl: denial of service via null dereference
 *        CVEs: CVE-2024-0727
 * Description: OpenSSL is a toolkit …
 *            : * openssl: denial of service via null dereference (CVE-2024-0727)
 * ```
 *
 * Ưu tiên dòng `* gói: mô tả (CVE-…)` trong phần Description (Red Hat và các bản dựng lại đều
 * viết vậy), rồi tới dòng Bugs, cuối cùng là tiêu đề advisory. dnf viết `Khoá: giá trị`, yum
 * viết `Khoá : giá trị` — cùng một parser.
 */
export function parseCveDescriptions(stdout: string): Map<string, string> {
  const out = new Map<string, string>()
  const weak = new Set<string>()
  const put = (id: string, text: string, strong: boolean): void => {
    const key = id.toUpperCase()
    const clean = text.replace(/\s+/g, ' ').trim()
    if (clean === '') return
    if (!out.has(key) || (strong && weak.has(key))) {
      out.set(key, clean)
      if (strong) weak.delete(key)
      else weak.add(key)
    }
  }

  let title = ''
  let blockCves: string[] = []
  let key = ''
  let bullet: string | null = null
  let afterRule = false

  const flushBullet = (): void => {
    if (bullet === null) return
    const ids = bullet.match(CVE_ANY) ?? []
    const text = bullet.replace(/^\*\s*/, '').replace(/\s*\((?:CVE-\d{4}-\d{4,}[\s,]*)+\)\s*$/i, '')
    for (const id of ids) put(id, text, true)
    bullet = null
  }
  const flushBlock = (): void => {
    flushBullet()
    for (const id of blockCves) put(id, title, false)
    blockCves = []
  }

  for (const raw of stdout.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (/^\s*={5,}\s*$/.test(line)) {
      if (!afterRule) flushBlock()
      afterRule = !afterRule
      continue
    }
    if (afterRule) {
      // Dòng giữa hai vạch là tiêu đề advisory; bỏ tiền tố mức độ (`Important: …`)
      if (line.trim() !== '') title = line.trim().replace(/^(?:Critical|Important|Moderate|Low|None)\s*:\s*/i, '')
      continue
    }
    const m = line.match(/^\s*([A-Za-z][A-Za-z ]*?)?\s*:\s?(.*)$/)
    if (!m) continue
    if (m[1]) {
      flushBullet()
      key = m[1].toLowerCase()
    }
    const value = m[2] ?? ''
    if (key === 'cves') {
      for (const id of value.match(CVE_ANY) ?? []) blockCves.push(id.toUpperCase())
    } else if (key === 'bugs') {
      const b = value.match(/(CVE-\d{4}-\d{4,})\s*:?\s*(.+)$/i)
      if (b) put(b[1]!, b[2]!, false)
    } else if (key === 'description') {
      const v = value.trim()
      if (v.startsWith('*')) {
        flushBullet()
        bullet = v
      } else if (v === '') flushBullet()
      else if (bullet !== null) bullet += ` ${v}`
    }
  }
  flushBlock()
  return out
}

const CVE_RE = /^CVE-\d{4}-\d{4,}$/i
/** RHSA-2024:1234, ALSA-2024:1234, ELSA-2024-1234, RLSA-…, FEDORA-2024-1a2b3c… */
const ADVISORY_RE = /^[A-Z][A-Z0-9]*-[0-9]{4}[-:]\S+$/i

/** Cột mức độ: `Important/Sec.`, `Critical/Sec.`… Không khai mức (`None/Sec.`, `security`) → null. */
function severityOf(token: string): PatchSeverity | null {
  const word = token.split('/')[0]!.toLowerCase()
  return word === 'critical' || word === 'important' || word === 'moderate' || word === 'low' ? word : null
}

/**
 * Đọc output `updateinfo list --security` (cột đầu là mã advisory) và `--with-cve` /
 * `list cves` (cột đầu là mã CVE), trả về thông tin bảo mật theo TÊN gói.
 *
 * Mỗi dòng dạng `RHSA-2024:1234 Important/Sec. openssl-1:3.0.7-24.el9.x86_64` hoặc
 * `CVE-2024-0727 Important/Sec. openssl-1:3.0.7-24.el9.x86_64`. Dòng nào không có mã hợp lệ ở
 * cột đầu VÀ NEVRA hợp lệ ở cột cuối thì bỏ (dòng "Last metadata expiration check…", lỗi lẫn vào).
 */
export function parseSecurityInfo(stdout: string): Map<string, SecurityInfo> {
  const acc = new Map<string, { severity: PatchSeverity | null; advisories: Set<string>; cves: Set<string> }>()
  for (const line of stdout.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 3) continue
    const id = parts[0]!
    const isCve = CVE_RE.test(id)
    if (!isCve && !ADVISORY_RE.test(id)) continue
    const nevra = parts[parts.length - 1]!
    // Bóc `-version-release.arch` ở đuôi: cắt từ dấu `-` đứng trước cụm bắt đầu bằng chữ số
    const m = nevra.match(/^(.+?)-\d[^-]*-[^-]*$/)
    if (!m) continue
    const name = m[1]!
    const severity = parts.slice(1, -1).map(severityOf).find((x) => x !== null) ?? null
    const cur = acc.get(name) ?? { severity: null, advisories: new Set<string>(), cves: new Set<string>() }
    if (severityRank(severity) > severityRank(cur.severity)) cur.severity = severity
    ;(isCve ? cur.cves : cur.advisories).add(isCve ? id.toUpperCase() : id)
    acc.set(name, cur)
  }
  const byId = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true })
  const out = new Map<string, SecurityInfo>()
  for (const [name, v] of acc) out.set(name, { severity: v.severity, advisories: [...v.advisories].sort(byId), cves: [...v.cves].sort(byId) })
  return out
}

/** Chỉ TÊN các gói có bản vá bảo mật (dùng khi chỉ cần biết gói nào). */
export function parseSecurityNames(stdout: string): Set<string> {
  return new Set(parseSecurityInfo(stdout).keys())
}

/** Gán cờ security cho các gói có tên nằm trong danh sách `updateinfo`. */
export function applySecurityNames(updates: PackageUpdate[], names: Set<string>): PackageUpdate[] {
  if (names.size === 0) return updates
  return updates.map((u) => (names.has(u.name) ? { ...u, security: true } : u))
}

/**
 * Gán cờ security + mức độ + advisory + CVE từ `updateinfo`, rồi xếp lại: gói bảo mật lên đầu,
 * mức cao trước (Critical → Important → Moderate → Low → chưa rõ mức), rồi theo tên.
 */
export function applySecurityInfo(updates: PackageUpdate[], info: Map<string, SecurityInfo>): PackageUpdate[] {
  if (info.size === 0) return updates
  return updates
    .map((u) => {
      const sec = info.get(u.name)
      return sec ? { ...u, security: true, severity: sec.severity, advisories: sec.advisories, cves: sec.cves } : u
    })
    .sort(
      (a, b) =>
        Number(b.security) - Number(a.security) || severityRank(b.severity) - severityRank(a.severity) || a.name.localeCompare(b.name)
    )
}
