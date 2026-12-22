import type { HostUpdatesDto, PatchSeverityDto } from './types'
import { keyPackages, needsReboot, scanCounts } from './pkgSummary'

/**
 * So sánh hai lần quét bản vá và dựng báo cáo (CSV / Markdown). Toàn hàm thuần — logic ở đây,
 * UI chỉ hiển thị.
 */

type Sev = PatchSeverityDto | null
const SEV_RANK: Record<PatchSeverityDto, number> = { critical: 4, important: 3, moderate: 2, low: 1 }
const rank = (s: Sev): number => (s ? SEV_RANK[s] : 0)

/** Một mục "đang cần vá" trên một máy: một CVE (dnf/yum) hoặc, khi máy không cho biết CVE (apt), một gói bảo mật. */
export interface PatchItem {
  hostId: string
  /** Mã CVE, hoặc tên gói khi `kind = 'package'`. */
  id: string
  kind: 'cve' | 'package'
  severity: Sev
  packages: string[]
  /** Bản vá (gói đầu tiên của CVE); rỗng khi không biết. */
  fixed: string
  /** Bản đang cài của gói đầu tiên; rỗng khi không biết. */
  installed: string
}

/** Các mục cần vá của MỘT máy. Máy lỗi → không có mục nào. */
export function patchItems(row: HostUpdatesDto): PatchItem[] {
  if (row.error) return []
  const current = new Map(row.updates.map((u) => [u.name, u.current ?? '']))
  if (row.vulns && row.vulns.length > 0) {
    return row.vulns.map((v) => ({
      hostId: row.hostId,
      id: v.id,
      kind: 'cve' as const,
      severity: v.severity,
      packages: v.packages.map((p) => p.name),
      fixed: v.packages[0]?.fixed ?? '',
      installed: current.get(v.packages[0]?.name ?? '') ?? ''
    }))
  }
  return row.updates
    .filter((u) => u.security)
    .map((u) => ({
      hostId: row.hostId,
      id: u.name,
      kind: 'package' as const,
      severity: u.severity ?? null,
      packages: [u.name],
      fixed: u.candidate,
      installed: u.current ?? ''
    }))
}

const byUrgency = (a: PatchItem, b: PatchItem): number => rank(b.severity) - rank(a.severity) || a.id.localeCompare(b.id) || a.hostId.localeCompare(b.hostId)

export interface ScanDiff {
  /** Máy có kết quả hợp lệ ở CẢ hai lần quét — chỉ những máy này được so, nếu không "máy lỗi" sẽ thành "đã vá hết". */
  compared: string[]
  /** Máy bị bỏ qua và lý do: chỉ có ở một lần quét, hoặc lỗi ở một trong hai lần. */
  skipped: { hostId: string; reason: 'only-old' | 'only-new' | 'error-old' | 'error-new' }[]
  /** Mới xuất hiện (có ở lần sau, không có ở lần trước). */
  added: PatchItem[]
  /** Đã vá (có ở lần trước, hết ở lần sau). */
  fixed: PatchItem[]
  /** Còn nguyên ở cả hai lần. */
  remaining: number
}

const key = (i: PatchItem): string => `${i.hostId}\u0000${i.kind}\u0000${i.id}`

export function diffScans(oldRows: readonly HostUpdatesDto[], newRows: readonly HostUpdatesDto[]): ScanDiff {
  const oldBy = new Map(oldRows.map((r) => [r.hostId, r]))
  const newBy = new Map(newRows.map((r) => [r.hostId, r]))
  const compared: string[] = []
  const skipped: ScanDiff['skipped'] = []
  const added: PatchItem[] = []
  const fixed: PatchItem[] = []
  let remaining = 0

  for (const [hostId, o] of oldBy) {
    const n = newBy.get(hostId)
    if (!n) skipped.push({ hostId, reason: 'only-old' })
    else if (o.error) skipped.push({ hostId, reason: 'error-old' })
    else if (n.error) skipped.push({ hostId, reason: 'error-new' })
    else {
      compared.push(hostId)
      const oi = patchItems(o)
      const ni = patchItems(n)
      const oKeys = new Set(oi.map(key))
      const nKeys = new Set(ni.map(key))
      for (const i of ni) (oKeys.has(key(i)) ? (remaining += 1) : added.push(i))
      for (const i of oi) if (!nKeys.has(key(i))) fixed.push(i)
    }
  }
  for (const hostId of newBy.keys()) if (!oldBy.has(hostId)) skipped.push({ hostId, reason: 'only-new' })
  return { compared, skipped, added: added.sort(byUrgency), fixed: fixed.sort(byUrgency), remaining }
}

// ───────────────────────── Báo cáo ─────────────────────────

/** Ô CSV: bọc nháy khi cần, và chặn "công thức" (=, +, -, @) để mở bằng Excel không chạy được nội dung do máy remote đặt tên. */
export function csvCell(value: string): string {
  const v = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

const SEV_LABEL: Record<PatchSeverityDto, string> = { critical: 'Critical', important: 'Important', moderate: 'Moderate', low: 'Low' }
const sevText = (s: Sev): string => (s ? SEV_LABEL[s] : '')

/** CSV phẳng: mỗi dòng một mục cần vá trên một máy. Máy sạch / máy lỗi vẫn có một dòng để bảng đủ máy. */
export function scanToCsv(rows: readonly HostUpdatesDto[], labelOf: (hostId: string) => string): string {
  const out = [['host', 'status', 'severity', 'id', 'kind', 'package', 'installed', 'fixed'].join(',')]
  for (const row of rows) {
    const host = labelOf(row.hostId)
    if (row.error) {
      out.push([host, 'error', '', '', '', '', '', row.error].map(csvCell).join(','))
      continue
    }
    const items = patchItems(row).sort(byUrgency)
    if (items.length === 0) {
      out.push([host, row.updates.length === 0 ? 'up-to-date' : 'updates-pending', '', '', '', '', '', ''].map(csvCell).join(','))
      continue
    }
    for (const i of items) out.push([host, 'vulnerable', sevText(i.severity), i.id, i.kind, i.packages.join(' '), i.installed, i.fixed].map(csvCell).join(','))
  }
  return out.join('\r\n') + '\r\n'
}

/** Ô Markdown: không để ký tự `|` hay xuống dòng phá bảng. */
const md = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

const MD_ROWS_PER_HOST = 15

/** Báo cáo Markdown để dán vào ticket / chat: số tổng, rồi từng máy với các mục gấp nhất. */
export function scanToMarkdown(rows: readonly HostUpdatesDto[], labelOf: (hostId: string) => string, at: number): string {
  const c = scanCounts(rows)
  const L: string[] = []
  L.push(`# Patch report — ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`, '')
  L.push(`- Machines scanned: **${c.hosts}** (${c.failed} failed) · need patching: **${c.needPatch}**`)
  L.push(`- Pending packages: **${c.packages}** (security: ${c.securityPackages})`)
  L.push(`- Risk (distinct CVEs): Critical **${c.critical}** · Important **${c.important}** · Moderate **${c.moderate}** · Low **${c.low}**`, '')
  const ordered = [...rows].sort((a, b) => {
    const ca = patchItems(a).filter((i) => i.severity === 'critical').length
    const cb = patchItems(b).filter((i) => i.severity === 'critical').length
    return cb - ca || b.updates.length - a.updates.length || labelOf(a.hostId).localeCompare(labelOf(b.hostId))
  })
  for (const row of ordered) {
    L.push(`## ${md(labelOf(row.hostId))}${row.os ? ` — ${md(row.os)}` : ''}`, '')
    if (row.error) {
      L.push(`**Scan failed:** ${md(row.error)}`, '')
      continue
    }
    if (row.updates.length === 0) {
      L.push('Up to date.', '')
      continue
    }
    const sec = row.updates.filter((u) => u.security).length
    L.push(`${row.updates.length} packages pending, ${sec} security.${needsReboot(row.updates) ? ' **Reboot required** after patching (kernel/glibc/systemd).' : ''}`, '')
    const keys = keyPackages(row.updates)
    if (keys.length > 0) L.push(`Core packages: ${keys.map((u) => `\`${u.name}\`${u.current ? ` ${u.current} → ${u.candidate}` : ` → ${u.candidate}`}`).join(', ')}`, '')
    const items = patchItems(row).sort(byUrgency)
    if (items.length > 0) {
      L.push('| Severity | ID | Package | Installed | Fixed |', '|---|---|---|---|---|')
      for (const i of items.slice(0, MD_ROWS_PER_HOST)) L.push(`| ${sevText(i.severity) || '—'} | ${md(i.id)} | ${md(i.packages[0] ?? '')}${i.packages.length > 1 ? ` +${i.packages.length - 1}` : ''} | ${md(i.installed) || '—'} | ${md(i.fixed) || '—'} |`)
      if (items.length > MD_ROWS_PER_HOST) L.push('', `_…and ${items.length - MD_ROWS_PER_HOST} more (see the CSV export)._`)
      L.push('')
    }
  }
  return L.join('\n')
}
