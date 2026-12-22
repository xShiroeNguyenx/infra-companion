import type { PackageUpdateDto, PatchSeverityDto, VulnDto } from './types'

/**
 * F37 — tóm tắt một đợt cập nhật thành thứ đọc được.
 *
 * Ở `packages/shared` vì **renderer vẽ phần tóm tắt** mà renderer KHÔNG import được
 * `@infra/core` (CLAUDE.md §5). Test nằm ở `packages/core` vì vitest chỉ quét ở đó.
 *
 * Vì sao cần: một danh sách 435 cái tên gói không trả lời được câu hỏi người ta thật sự có —
 * *có gấp không* (mấy bản vá bảo mật), *có phải khởi động lại không*, *đợt này đụng vào cái gì*.
 */

/** Nhóm gói theo "thứ đang đổi là gì". */
export type UpdateGroup = 'kernel' | 'core' | 'web' | 'db' | 'runtime' | 'other'

/**
 * Xếp gói vào nhóm theo TÊN. Cố ý thô: mục tiêu là trả lời "đợt này đụng vào cái gì", không
 * phải phân loại chính xác từng gói. Nhận cả tên Debian lẫn RHEL cho cùng phần mềm.
 */
export function groupOf(name: string): UpdateGroup {
  const n = name.toLowerCase()
  if (/^(kernel|linux-image|linux-headers|linux-modules)/.test(n)) return 'kernel'
  if (/^(glibc|libc6|systemd|dbus|openssl|libssl|openssh|sudo|pam_|libpam|ca-certificates)/.test(n)) return 'core'
  if (/^(nginx|httpd|apache2|php|tomcat|haproxy|varnish)/.test(n)) return 'web'
  if (/^(mysql|mariadb|postgresql|postgres|redis|memcached|mongodb)/.test(n)) return 'db'
  if (/^(python|nodejs|openjdk|java-|perl|ruby|golang|dotnet)/.test(n)) return 'runtime'
  return 'other'
}

/**
 * Gói nào mà cập nhật xong phải KHỞI ĐỘNG LẠI mới thật sự chạy bản mới.
 *
 * Đây là câu hỏi vận hành quan trọng nhất sau "có bản vá bảo mật không": vá kernel/glibc mà
 * không reboot thì máy vẫn đang chạy bản cũ — tức đã "vá" nhưng chưa hết lỗ hổng.
 */
export function needsReboot(updates: readonly PackageUpdateDto[]): boolean {
  return updates.some(
    (u) => groupOf(u.name) === 'kernel' || /^(glibc|libc6|systemd|dbus)/.test(u.name.toLowerCase())
  )
}

/** Thứ tự mức độ, cao trước. `unknown` = gói bảo mật mà nhà phân phối không khai mức (hoặc apt). */
export const SEVERITY_LEVELS: readonly (PatchSeverityDto | 'unknown')[] = ['critical', 'important', 'moderate', 'low', 'unknown']

/** Đếm gói BẢO MẬT theo mức độ. Gói không phải bản vá bảo mật không được tính. */
export function countBySeverity(updates: readonly PackageUpdateDto[]): Record<PatchSeverityDto | 'unknown', number> {
  const out: Record<PatchSeverityDto | 'unknown', number> = { critical: 0, important: 0, moderate: 0, low: 0, unknown: 0 }
  for (const u of updates) if (u.security) out[u.severity ?? 'unknown']++
  return out
}

/** Số mã CVE KHÁC NHAU mà đợt cập nhật này vá (một CVE thường nằm ở nhiều gói con). */
export function distinctCves(updates: readonly PackageUpdateDto[]): number {
  const all = new Set<string>()
  for (const u of updates) for (const c of u.cves ?? []) all.add(c)
  return all.size
}

export interface UpdateSummary {
  total: number
  security: number
  /** Gói bảo mật theo mức độ — toàn 0 trừ `unknown` nghĩa là máy không cho biết mức (apt). */
  bySeverity: Record<PatchSeverityDto | 'unknown', number>
  /** Số mã CVE khác nhau; 0 khi máy không cho biết (apt, hoặc dnf quá cũ). */
  cves: number
  needsReboot: boolean
  /** Chỉ các nhóm CÓ gói, xếp theo mức đáng chú ý (kernel → core → web → db → runtime → other). */
  groups: Array<{ group: UpdateGroup; names: string[] }>
}

const GROUP_ORDER: readonly UpdateGroup[] = ['kernel', 'core', 'web', 'db', 'runtime', 'other']

export function summarizeUpdates(updates: readonly PackageUpdateDto[]): UpdateSummary {
  const byGroup = new Map<UpdateGroup, string[]>()
  for (const u of updates) {
    const g = groupOf(u.name)
    byGroup.set(g, [...(byGroup.get(g) ?? []), u.name])
  }
  return {
    total: updates.length,
    security: updates.filter((u) => u.security).length,
    bySeverity: countBySeverity(updates),
    cves: distinctCves(updates),
    needsReboot: needsReboot(updates),
    groups: GROUP_ORDER.filter((g) => byGroup.has(g)).map((group) => ({
      group,
      names: (byGroup.get(group) ?? []).sort((a, b) => a.localeCompare(b))
    }))
  }
}

export interface FleetSummary {
  /** Số máy có kết quả (kể cả máy lỗi) — tức số máy đã thử quét. */
  scanned: number
  /** Có ít nhất một gói cần cập nhật. */
  needPatch: number
  /** Quét được và không còn gì để cập nhật. */
  clean: number
  /** Không quét được (không dò ra package manager, lệnh lỗi, mất kết nối…). */
  failed: number
  securityHosts: number
  /** Tổng số gói cần cập nhật trên mọi máy quét được (một gói trên hai máy đếm hai lần). */
  packages: number
  securityPackages: number
  /** Máy có ít nhất một bản vá mức Critical — nhóm phải vá trước tiên. */
  criticalHosts: number
  rebootHosts: number
}

/**
 * Gộp kết quả cả fleet thành mấy con số đứng đầu màn hình.
 *
 * Không có bước này thì kết quả quét là một danh sách máy, mỗi máy một danh sách gói — người
 * đọc phải tự cộng để biết "có phải vá gấp không". Đó chính là chỗ khiến kết quả quét khó hiểu.
 */
export function summarizeFleet(
  rows: readonly { updates: readonly PackageUpdateDto[]; error?: string }[]
): FleetSummary {
  const ok = rows.filter((r) => !r.error)
  return {
    scanned: rows.length,
    failed: rows.length - ok.length,
    needPatch: ok.filter((r) => r.updates.length > 0).length,
    clean: ok.filter((r) => r.updates.length === 0).length,
    securityHosts: ok.filter((r) => r.updates.some((u) => u.security)).length,
    packages: ok.reduce((n, r) => n + r.updates.length, 0),
    securityPackages: ok.reduce((n, r) => n + r.updates.filter((u) => u.security).length, 0),
    criticalHosts: ok.filter((r) => r.updates.some((u) => u.security && u.severity === 'critical')).length,
    rebootHosts: ok.filter((r) => needsReboot(r.updates)).length
  }
}

const SEV_ORDER: Record<PatchSeverityDto, number> = { critical: 4, important: 3, moderate: 2, low: 1 }
const sevRank = (s: PatchSeverityDto | null | undefined): number => (s ? SEV_ORDER[s] : 0)

export interface FleetRisk {
  /**
   * Đơn vị đếm: `cve` khi ít nhất một máy cho biết mã CVE (dnf/yum) — mỗi lỗ hổng đếm một lần
   * dù nằm trên nhiều máy; `package` khi không máy nào cho biết (apt) — đếm gói bảo mật.
   */
  basis: 'cve' | 'package'
  total: number
  bySeverity: Record<PatchSeverityDto | 'unknown', number>
}

/**
 * "Tóm tắt rủi ro" của cả đợt quét: bao nhiêu lỗ hổng ở mỗi mức.
 *
 * Đếm theo MÃ CVE khác nhau chứ không theo gói: một CVE của openssl vá ở cả `openssl` lẫn
 * `openssl-libs`, và cùng CVE đó trên 10 máy vẫn là MỘT lỗ hổng phải hiểu. Mức của một CVE là
 * mức cao nhất mà bất kỳ máy nào khai cho nó.
 */
export function fleetRisk(rows: readonly { updates: readonly PackageUpdateDto[]; vulns?: readonly VulnDto[]; error?: string }[]): FleetRisk {
  const ok = rows.filter((r) => !r.error)
  const bySeverity: Record<PatchSeverityDto | 'unknown', number> = { critical: 0, important: 0, moderate: 0, low: 0, unknown: 0 }
  const cves = new Map<string, PatchSeverityDto | null>()
  for (const r of ok) {
    for (const v of r.vulns ?? []) {
      const prev = cves.get(v.id)
      if (prev === undefined || sevRank(v.severity) > sevRank(prev)) cves.set(v.id, v.severity)
    }
  }
  if (cves.size > 0) {
    for (const s of cves.values()) bySeverity[s ?? 'unknown']++
    return { basis: 'cve', total: cves.size, bySeverity }
  }
  for (const r of ok) for (const u of r.updates) if (u.security) bySeverity[u.severity ?? 'unknown']++
  return { basis: 'package', total: Object.values(bySeverity).reduce((a, b) => a + b, 0), bySeverity }
}

/** Họ gói "cốt lõi" mà người vận hành nhìn trước tiên, theo thứ tự đáng lo. */
const KEY_FAMILIES: readonly RegExp[] = [
  /^(kernel|linux-image)/,
  /^(glibc|libc6)$/,
  /^(openssl|openssl-libs|libssl\d)/,
  /^(openssh|openssh-server)/,
  /^sudo$/,
  /^systemd$/,
  /^(httpd|apache2|nginx)$/,
  /^(curl|libcurl)/
]

/**
 * Tối đa `max` gói BẢO MẬT đáng nêu tên trên thẻ một máy: trước hết là các họ cốt lõi (kernel,
 * glibc, openssl…; mỗi họ một gói, ưu tiên mức cao), rồi lấp chỗ trống bằng gói mức cao nhất.
 */
export function keyPackages(updates: readonly PackageUpdateDto[], max = 4): PackageUpdateDto[] {
  const security = updates
    .filter((u) => u.security)
    .sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || a.name.length - b.name.length || a.name.localeCompare(b.name))
  const out: PackageUpdateDto[] = []
  for (const family of KEY_FAMILIES) {
    if (out.length >= max) break
    const hit = security.find((u) => family.test(u.name.toLowerCase()))
    if (hit) out.push(hit)
  }
  for (const u of security) {
    if (out.length >= max) break
    if (!out.includes(u)) out.push(u)
  }
  return out
}

/** Các con số của một lần quét để lưu vào lịch sử — tính MỘT chỗ để danh sách và màn kết quả không lệch nhau. */
export interface ScanCounts {
  hosts: number
  failed: number
  needPatch: number
  packages: number
  securityPackages: number
  critical: number
  important: number
  moderate: number
  low: number
}

export function scanCounts(rows: readonly { updates: readonly PackageUpdateDto[]; vulns?: readonly VulnDto[]; error?: string }[]): ScanCounts {
  const fleet = summarizeFleet(rows)
  const risk = fleetRisk(rows)
  return {
    hosts: fleet.scanned,
    failed: fleet.failed,
    needPatch: fleet.needPatch,
    packages: fleet.packages,
    securityPackages: fleet.securityPackages,
    critical: risk.bySeverity.critical,
    important: risk.bySeverity.important,
    moderate: risk.bySeverity.moderate,
    low: risk.bySeverity.low
  }
}
