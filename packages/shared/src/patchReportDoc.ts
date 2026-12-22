import type { HostUpdatesDto, PackageUpdateDto, PatchSeverityDto } from './types'
import { patchTone, type PatchTone } from './charts'
import { patchItems, type PatchItem } from './patchReport'
import { fleetRisk, keyPackages, needsReboot, summarizeFleet, type FleetRisk, type FleetSummary } from './pkgSummary'
import { xmlEscape } from './clusterSvg'

/**
 * Báo cáo bản vá HOÀN CHỈNH để gửi đi (Markdown hoặc HTML đứng riêng), khác `scanToCsv` là dữ liệu
 * thô cho team kỹ thuật. Dựng một MÔ HÌNH (`buildReportModel`, hàm thuần, có test) rồi hai bộ vẽ
 * (`reportToHtml`, `reportToMarkdown`) cùng đọc nó — con số trong hai bản không thể lệch nhau.
 *
 * Chữ hiển thị đi qua `tr` do nơi gọi truyền vào (theo ngôn ngữ đang dùng); module này không biết
 * ngôn ngữ nào. File HTML KHÔNG có script và không tải gì từ ngoài: mọi chuỗi đến từ máy remote
 * (tên gói, mô tả CVE) đều bị escape, vì file này được mở bằng trình duyệt của người nhận.
 */

export type ReportTr = (key: string, params?: Record<string, string | number>) => string

type Sev = PatchSeverityDto | null
export type ReportOverall = 'critical' | 'attention' | 'clean' | 'failed'

export interface ReportVuln {
  id: string
  kind: 'cve' | 'package'
  severity: Sev
  package: string
  /** Số gói khác cùng được vá bởi mã này (hiện "+n"). */
  extra: number
  installed: string
  fixed: string
  description: string | null
}

export interface ReportHost {
  hostId: string
  label: string
  os: string | null
  manager: string
  error: string | null
  tone: PatchTone
  packages: number
  security: number
  cves: number
  criticalCves: number
  reboot: boolean
  scannedAt: number | null
  core: PackageUpdateDto[]
  top: ReportVuln[]
  /** Phần còn lại sau `top` (HTML gói vào `<details>` để bấm mở, không cần script). */
  rest: ReportVuln[]
  /** Tổng số mục cần vá của máy (top chỉ là phần đầu). */
  topTotal: number
}

export interface PackageBuckets {
  critical: number
  important: number
  moderate: number
  low: number
  /** Gói không có mức độ bảo mật: cập nhật thường + gói bảo mật chưa rõ mức. */
  others: number
}

export interface ReportModel {
  reportId: string
  generatedAt: number
  /** Lần quét sớm nhất / muộn nhất trong các máy (0 = không rõ). */
  scannedFrom: number
  scannedTo: number
  overall: ReportOverall
  fleet: FleetSummary
  risk: FleetRisk
  pkgBuckets: PackageBuckets
  hosts: ReportHost[]
  single: boolean
  osNames: string[]
}

export interface ReportInput {
  rows: readonly HostUpdatesDto[]
  labelOf: (hostId: string) => string
  generatedAt: number
  /** Mô tả CVE đã đọc được: hostId → (mã CVE → mô tả). Thiếu thì cột mô tả để trống. */
  descriptions?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** Số dòng lỗ hổng tối đa mỗi máy. */
  topPerHost?: number
}

const SEV_RANK: Record<PatchSeverityDto, number> = { critical: 4, important: 3, moderate: 2, low: 1 }
const rank = (s: Sev): number => (s ? SEV_RANK[s] : 0)

export const REPORT_TOP_DEFAULT = 10

const pad = (n: number): string => String(n).padStart(2, '0')

/** `RPT-20261222-0942` theo giờ UTC lúc tạo: không cần bộ đếm lưu ở đâu, hai báo cáo cùng phút là chuyện không xảy ra khi bấm tay. */
export function reportIdOf(at: number): string {
  const d = new Date(at)
  return `RPT-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`
}

const toVuln = (i: PatchItem, desc: Readonly<Record<string, string>> | undefined): ReportVuln => ({
  id: i.id,
  kind: i.kind,
  severity: i.severity,
  package: i.packages[0] ?? '',
  extra: Math.max(0, i.packages.length - 1),
  installed: i.installed,
  fixed: i.fixed,
  description: i.kind === 'cve' ? (desc?.[i.id] ?? null) : null
})

export function buildReportModel(input: ReportInput): ReportModel {
  const rows = input.rows
  const topN = input.topPerHost ?? REPORT_TOP_DEFAULT
  const fleet = summarizeFleet(rows)
  const risk = fleetRisk(rows)

  const hosts: ReportHost[] = rows.map((row) => {
    const items = row.error ? [] : patchItems(row).sort((a, b) => rank(b.severity) - rank(a.severity) || a.id.localeCompare(b.id))
    const cveIds = new Set((row.vulns ?? []).map((v) => v.id))
    return {
      hostId: row.hostId,
      label: input.labelOf(row.hostId),
      os: row.os ?? null,
      manager: row.manager,
      error: row.error ?? null,
      tone: patchTone(row),
      packages: row.error ? 0 : row.updates.length,
      security: row.error ? 0 : row.updates.filter((u) => u.security).length,
      cves: row.error ? 0 : cveIds.size,
      criticalCves: row.error ? 0 : (row.vulns ?? []).filter((v) => v.severity === 'critical').length,
      reboot: row.error ? false : needsReboot(row.updates),
      scannedAt: row.scannedAt ?? null,
      core: row.error ? [] : keyPackages(row.updates, 6),
      top: items.slice(0, topN).map((i) => toVuln(i, input.descriptions?.[row.hostId])),
      rest: items.slice(topN).map((i) => toVuln(i, input.descriptions?.[row.hostId])),
      topTotal: items.length
    }
  })
  // Máy đáng lo nhất lên đầu: Critical, rồi bảo mật, rồi nhiều gói nhất; máy lỗi sau máy cần vá, máy sạch cuối
  const weight = (h: ReportHost): number => (h.error ? 1 : h.packages === 0 ? 0 : 2)
  hosts.sort((a, b) => weight(b) - weight(a) || b.criticalCves - a.criticalCves || b.security - a.security || b.packages - a.packages || a.label.localeCompare(b.label))

  const buckets: PackageBuckets = { critical: 0, important: 0, moderate: 0, low: 0, others: 0 }
  for (const r of rows) {
    if (r.error) continue
    for (const u of r.updates) {
      if (u.security && u.severity) buckets[u.severity] += 1
      else buckets.others += 1
    }
  }

  const stamps = rows.map((r) => r.scannedAt ?? 0).filter((x) => x > 0)
  const overall: ReportOverall =
    fleet.scanned > 0 && fleet.failed === fleet.scanned ? 'failed' : fleet.criticalHosts > 0 ? 'critical' : fleet.needPatch > 0 ? 'attention' : 'clean'
  const osNames = [...new Set(hosts.map((h) => h.os).filter((x): x is string => !!x))]

  return {
    reportId: reportIdOf(input.generatedAt),
    generatedAt: input.generatedAt,
    scannedFrom: stamps.length > 0 ? Math.min(...stamps) : 0,
    scannedTo: stamps.length > 0 ? Math.max(...stamps) : 0,
    overall,
    fleet,
    risk,
    pkgBuckets: buckets,
    hosts,
    single: rows.length === 1,
    osNames
  }
}

// ───────────────────────── Dùng chung cho hai bộ vẽ ─────────────────────────

const stamp = (ms: number): string => (ms > 0 ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '—')
const scanRange = (m: ReportModel): string => (m.scannedFrom === 0 ? '—' : m.scannedFrom === m.scannedTo || Math.abs(m.scannedTo - m.scannedFrom) < 60_000 ? stamp(m.scannedTo) : `${stamp(m.scannedFrom)} → ${stamp(m.scannedTo)}`)
const statusKey = (o: ReportOverall): string => `pkg.rpt.status.${o}`
const SEVS = ['critical', 'important', 'moderate', 'low'] as const
const pct = (n: number, total: number): string => (total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '0.0%')

/** Khuyến nghị theo đúng thứ tự phải làm; mỗi dòng có mức để HTML tô màu. */
export function reportRecommendations(m: ReportModel, tr: ReportTr): Array<{ level: 'danger' | 'warn' | 'ok'; text: string }> {
  const out: Array<{ level: 'danger' | 'warn' | 'ok'; text: string }> = []
  const f = m.fleet
  if (f.criticalHosts > 0) out.push({ level: 'danger', text: tr('pkg.rpt.rec.critical', { n: f.criticalHosts }) })
  if (f.securityHosts > 0) out.push({ level: 'danger', text: tr('pkg.rpt.rec.security', { hosts: f.securityHosts, pkgs: f.securityPackages }) })
  if (f.rebootHosts > 0) out.push({ level: 'warn', text: tr('pkg.rpt.rec.reboot', { n: f.rebootHosts }) })
  if (f.failed > 0) out.push({ level: 'warn', text: tr('pkg.rpt.rec.failed', { n: f.failed }) })
  if (out.length === 0) out.push({ level: 'ok', text: tr(f.needPatch > 0 ? 'pkg.rpt.rec.ordinary' : 'pkg.rpt.rec.none') })
  return out
}

/** "Việc tiếp theo" — câu mệnh lệnh ngắn, chỉ những việc thật sự áp dụng. */
export function reportNextActions(m: ReportModel, tr: ReportTr): string[] {
  const f = m.fleet
  const out: string[] = []
  if (f.needPatch > 0) out.push(tr('pkg.rpt.next.patch', { n: f.packages }))
  if (f.rebootHosts > 0) out.push(tr('pkg.rpt.next.reboot', { n: f.rebootHosts }))
  if (f.failed > 0) out.push(tr('pkg.rpt.next.failed', { n: f.failed }))
  if (f.needPatch > 0) out.push(tr('pkg.rpt.next.verify'))
  if (out.length === 0) out.push(tr('pkg.rpt.next.none'))
  return out
}

const hostStatusText = (h: ReportHost, tr: ReportTr): string =>
  h.error ? tr('pkg.rpt.hostStatus.error') : h.packages === 0 ? tr('pkg.rpt.hostStatus.ok') : h.criticalCves > 0 ? tr('pkg.rpt.hostStatus.critical') : h.security > 0 ? tr('pkg.rpt.hostStatus.security') : tr('pkg.rpt.hostStatus.pending')

const SEV_COLOR: Record<PatchSeverityDto | 'unknown', string> = { critical: '#ff4d6d', important: '#ff8a4c', moderate: '#ffd23f', low: '#7b8cff', unknown: '#8b8fb5' }
const OVERALL_COLOR: Record<ReportOverall, string> = { critical: '#ff4d6d', attention: '#ffb020', clean: '#3ddc97', failed: '#ff4d6d' }

// ───────────────────────── Markdown ─────────────────────────

const mdCell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

export function reportToMarkdown(m: ReportModel, tr: ReportTr): string {
  const L: string[] = []
  const f = m.fleet
  L.push(`# ${tr('pkg.rpt.title')}`, '', `_${tr('pkg.rpt.subtitle')}_`, '')
  L.push(`| ${tr('pkg.rpt.machine')} | ${tr('pkg.rpt.os')} | ${tr('pkg.rpt.scanTime')} | ${tr('pkg.rpt.reportTime')} | ${tr('pkg.rpt.reportId')} | ${tr('pkg.rpt.statusLabel')} |`, '|---|---|---|---|---|---|')
  const machine = m.single ? mdCell(m.hosts[0]!.label) : tr('pkg.rpt.machinesN', { n: f.scanned })
  const os = m.osNames.length === 0 ? '—' : mdCell(m.osNames.slice(0, 3).join(', ') + (m.osNames.length > 3 ? '…' : ''))
  L.push(`| ${machine} | ${os} | ${scanRange(m)} | ${stamp(m.generatedAt)} | ${m.reportId} | **${tr(statusKey(m.overall))}** |`, '')

  L.push(`## ${tr('pkg.rpt.exec')}`, '')
  L.push(f.needPatch > 0 ? `**${tr('pkg.rpt.attention', { n: f.needPatch })}**` : `**${tr('pkg.rpt.allGood')}**`, '')
  L.push(`- ${tr('pkg.rpt.kpi.packages')}: **${f.packages}**`)
  L.push(`- ${tr(m.risk.basis === 'cve' ? 'pkg.rpt.kpi.cves' : 'pkg.rpt.kpi.secItems')}: **${m.risk.total}**`)
  L.push(`- ${tr('pkg.rpt.kpi.security')}: **${f.securityPackages}**`, '')

  L.push(`## ${tr('pkg.rpt.recs')}`, '')
  for (const r of reportRecommendations(m, tr)) L.push(`- ${r.level === 'danger' ? '🔴' : r.level === 'warn' ? '🟠' : '🟢'} ${r.text}`)
  L.push('')

  L.push(`## ${tr(m.risk.basis === 'cve' ? 'pkg.rpt.risk.byCve' : 'pkg.rpt.risk.byPkg')}`, '', `| ${tr('pkg.col.severity')} | # | % |`, '|---|---:|---:|')
  for (const s of SEVS) L.push(`| ${tr(`pkg.sev.${s}`)} | ${m.risk.bySeverity[s]} | ${pct(m.risk.bySeverity[s], m.risk.total)} |`)
  if (m.risk.bySeverity.unknown > 0) L.push(`| ${tr('pkg.sev.unknown')} | ${m.risk.bySeverity.unknown} | ${pct(m.risk.bySeverity.unknown, m.risk.total)} |`)
  L.push('')

  const b = m.pkgBuckets
  const btotal = b.critical + b.important + b.moderate + b.low + b.others
  L.push(`## ${tr('pkg.rpt.pkgs')} (${btotal})`, '', `| ${tr('pkg.col.severity')} | # | % |`, '|---|---:|---:|')
  for (const s of SEVS) L.push(`| ${tr(`pkg.sev.${s}`)} | ${b[s]} | ${pct(b[s], btotal)} |`)
  L.push(`| ${tr('pkg.rpt.others')} | ${b.others} | ${pct(b.others, btotal)} |`, '')

  if (!m.single) {
    L.push(`## ${tr('pkg.rpt.overview')}`, '', `| ${tr('pkg.rpt.machine')} | ${tr('pkg.rpt.os')} | ${tr('pkg.rpt.statusLabel')} | ${tr('pkg.rpt.kpi.packages')} | ${tr('pkg.rpt.kpi.security')} | ${tr('pkg.sev.critical')} CVE | ${tr('pkg.rpt.reboot')} |`, '|---|---|---|---:|---:|---:|---|')
    for (const h of m.hosts) {
      L.push(`| ${mdCell(h.label)} | ${mdCell(h.os ?? '—')} | ${hostStatusText(h, tr)} | ${h.packages} | ${h.security} | ${h.criticalCves} | ${h.reboot ? tr('pkg.rpt.yes') : '—'} |`)
    }
    L.push('')
  }

  for (const h of m.hosts) {
    L.push(`## ${mdCell(h.label)}${h.os ? ` — ${mdCell(h.os)}` : ''}`, '')
    if (h.error) {
      L.push(`**${tr('pkg.rpt.hostStatus.error')}:** ${mdCell(h.error)}`, '')
      continue
    }
    if (h.packages === 0) {
      L.push(tr('pkg.upToDate').replace(/^✓\s*/, ''), '')
      continue
    }
    L.push(`${tr('pkg.rpt.hostLine', { pkgs: h.packages, sec: h.security, cves: h.cves })}${h.reboot ? ` **${tr('pkg.rebootWhy')}**` : ''}`, '')
    if (h.core.length > 0) {
      L.push(`**${tr('pkg.rpt.core')}**`, '')
      for (const u of h.core) L.push(`- \`${u.name}\`: ${u.current ? `${u.current} → ` : '→ '}${u.candidate}`)
      L.push('')
    }
    if (h.top.length > 0) {
      L.push(`**${tr('pkg.rpt.top', { n: h.topTotal })}**`, '', `| ${tr('pkg.col.cve')} | ${tr('pkg.col.severity')} | ${tr('pkg.col.package')} | ${tr('pkg.col.current')} | ${tr('pkg.col.fixed')} | ${tr('pkg.col.desc')} |`, '|---|---|---|---|---|---|')
      for (const v of h.top) {
        L.push(`| ${mdCell(v.id)} | ${v.severity ? tr(`pkg.sev.${v.severity}`) : '—'} | ${mdCell(v.package)}${v.extra > 0 ? ` +${v.extra}` : ''} | ${mdCell(v.installed) || '—'} | ${mdCell(v.fixed) || '—'} | ${mdCell(v.description ?? '') || '—'} |`)
      }
      if (h.topTotal > h.top.length) L.push('', `_${tr('pkg.rpt.moreItems', { n: h.topTotal - h.top.length })}_`)
      L.push('')
    }
  }

  L.push(`## ${tr('pkg.rpt.nextTitle')}`, '')
  for (const a of reportNextActions(m, tr)) L.push(`- [ ] ${a}`)
  L.push('', `---`, `_${tr('pkg.rpt.note')}_`, '')
  return L.join('\n')
}

// ───────────────────────── HTML ─────────────────────────

const e = xmlEscape

const CSS = `
:root{--bg:#0e1024;--panel:#171a38;--panel2:#1d2147;--line:#2d3262;--text:#eef0ff;--muted:#9ba1d3;--accent:#8b7bff}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(1200px 600px at 80% -10%,#2a1d5e 0%,transparent 60%),var(--bg);color:var(--text);font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans','Hiragino Sans',sans-serif}
.wrap{max-width:1280px;margin:0 auto;padding:28px 24px 48px}
header.top{display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin-bottom:18px}
.brand{font-weight:700;font-size:15px}.brand small{display:block;color:var(--muted);font-weight:400;font-size:12px}
h1{margin:0;font-size:30px;letter-spacing:-.3px}.sub{color:var(--muted);margin-top:2px}
.tag{display:inline-block;border:1px solid var(--accent);color:var(--accent);border-radius:8px;padding:1px 10px;font-size:11px;font-weight:700;letter-spacing:.8px;vertical-align:middle;margin-left:8px}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:14px;overflow:hidden;margin-bottom:16px}
.meta>div{background:var(--panel);padding:10px 14px}.meta .k{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.6px}.meta .v{font-weight:600;word-break:break-word}
.badge{display:inline-block;border-radius:999px;padding:3px 14px;font-weight:700;border:1px solid currentColor}
.grid{display:grid;gap:16px;margin-bottom:16px}.g2{grid-template-columns:1fr 1fr}
@media(max-width:820px){.g2{grid-template-columns:1fr}}
.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
.card h2{margin:0 0 12px;font-size:16px}
.kpis{display:flex;gap:22px;flex-wrap:wrap;align-items:center}
.attn{border:1px solid;border-radius:12px;padding:10px 16px;font-weight:700;font-size:16px}
.kpi b{display:block;font-size:26px;line-height:1.1}.kpi span{color:var(--muted);font-size:12px}
ul.recs{list-style:none;margin:0;padding:0}ul.recs li{display:flex;gap:10px;align-items:flex-start;padding:3px 0}
.dot{width:10px;height:10px;border-radius:50%;margin-top:6px;flex:none}
.risk{display:flex;gap:22px;align-items:center;flex-wrap:wrap}
table{width:100%;border-collapse:collapse;font-size:13px}th{color:var(--muted);text-align:left;font-weight:600;padding:7px 10px;border-bottom:1px solid var(--line)}
td{padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top;word-break:break-word}tr:last-child td{border-bottom:0}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.sev{display:inline-block;border-radius:6px;padding:1px 9px;font-size:12px;font-weight:700;color:#14142b}
.tw{overflow-x:auto}table.vt{table-layout:fixed;min-width:900px}table.vt td,table.vt th{white-space:nowrap}table.vt td.d,table.vt th.d{white-space:normal}
details.more{margin-top:10px}details.more>summary{cursor:pointer;color:var(--accent);font-size:13px;padding:6px 0}details.more>summary:hover{text-decoration:underline}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.bad{color:#ff7a8e}.good{color:#4ade9a}
.bar{display:flex;height:34px;border-radius:8px;overflow:hidden;margin:8px 0}.bar div{display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#14142b;min-width:0;overflow:hidden}
.legend{display:flex;gap:16px;flex-wrap:wrap;color:var(--muted);font-size:12px}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
.chips{display:flex;gap:8px;flex-wrap:wrap}.chip{border:1px solid var(--line);border-radius:8px;padding:4px 10px;background:var(--panel2);font-size:12px}
.chip b{font-size:13px}
.host h2 small{color:var(--muted);font-weight:400;font-size:13px;margin-left:6px}
.actions{list-style:none;margin:0;padding:0}.actions li{padding:4px 0}.actions li:before{content:'\\2611';color:var(--accent);margin-right:10px}
.note{color:var(--muted);font-size:12px;margin-top:18px;border-top:1px solid var(--line);padding-top:12px}
.warn{color:#ffb020}
@media print{body{background:#fff;color:#111}.card,.meta>div{background:#fff}.card,.meta{border-color:#ccc}:root{--text:#111;--muted:#555;--line:#ddd;--panel:#fff;--panel2:#f4f4fa}.wrap{padding:0}.card{break-inside:avoid}}
`

function donut(values: Array<{ color: string; n: number }>, total: number, centre: string, label: string): string {
  const R = 54
  const C = 2 * Math.PI * R
  let offset = 0
  const segs = values
    .filter((v) => v.n > 0)
    .map((v) => {
      const len = (v.n / Math.max(1, total)) * C
      const s = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${v.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)"/>`
      offset += len
      return s
    })
    .join('')
  return `<svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="${e(label)}"><circle r="${R}" cx="70" cy="70" fill="none" stroke="#2d3262" stroke-width="18"/>${segs}<text x="70" y="68" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor">${e(centre)}</text><text x="70" y="86" text-anchor="middle" font-size="11" fill="#9ba1d3">${e(label)}</text></svg>`
}

const sevBadge = (s: Sev, tr: ReportTr): string => {
  const k = s ?? 'unknown'
  return `<span class="sev" style="background:${SEV_COLOR[k]}">${e(tr(`pkg.sev.${k}`))}</span>`
}

export function reportToHtml(m: ReportModel, tr: ReportTr, lang = 'en'): string {
  const f = m.fleet
  const oc = OVERALL_COLOR[m.overall]
  const machine = m.single ? e(m.hosts[0]!.label) : e(tr('pkg.rpt.machinesN', { n: f.scanned }))
  const os = m.osNames.length === 0 ? '—' : e(m.osNames.slice(0, 3).join(', ') + (m.osNames.length > 3 ? '…' : ''))
  const H: string[] = []
  H.push(`<!DOCTYPE html><html lang="${e(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(tr('pkg.rpt.title'))} — ${e(m.reportId)}</title><style>${CSS}</style></head><body><div class="wrap">`)
  H.push(`<header class="top"><div class="brand">Infra Companion<small>${e(tr('pkg.rpt.brandSub'))}</small></div><div><h1>${e(tr('pkg.rpt.title'))}<span class="tag">${e(tr('pkg.rpt.tag'))}</span></h1><div class="sub">${e(tr('pkg.rpt.subtitle'))}</div></div></header>`)
  H.push(`<section class="meta"><div><div class="k">${e(tr('pkg.rpt.machine'))}</div><div class="v">${machine}</div></div><div><div class="k">${e(tr('pkg.rpt.os'))}</div><div class="v">${os}</div></div><div><div class="k">${e(tr('pkg.rpt.scanTime'))}</div><div class="v">${e(scanRange(m))}</div></div><div><div class="k">${e(tr('pkg.rpt.reportTime'))}</div><div class="v">${e(stamp(m.generatedAt))}</div></div><div><div class="k">${e(tr('pkg.rpt.reportId'))}</div><div class="v mono">${e(m.reportId)}</div></div><div><div class="k">${e(tr('pkg.rpt.statusLabel'))}</div><div class="v"><span class="badge" style="color:${oc}">${e(tr(statusKey(m.overall)))}</span></div></div></section>`)

  // Tóm tắt điều hành + khuyến nghị
  H.push('<div class="grid g2"><section class="card"><h2>' + e(tr('pkg.rpt.exec')) + '</h2><div class="kpis">')
  H.push(`<div class="attn" style="color:${oc}">${e(f.needPatch > 0 ? tr('pkg.rpt.attention', { n: f.needPatch }) : tr('pkg.rpt.allGood'))}</div>`)
  H.push(`<div class="kpi"><b>${f.packages}</b><span>${e(tr('pkg.rpt.kpi.packages'))}</span></div><div class="kpi"><b>${m.risk.total}</b><span>${e(tr(m.risk.basis === 'cve' ? 'pkg.rpt.kpi.cves' : 'pkg.rpt.kpi.secItems'))}</span></div><div class="kpi"><b>${f.securityPackages}</b><span>${e(tr('pkg.rpt.kpi.security'))}</span></div></div></section>`)
  H.push(`<section class="card"><h2>${e(tr('pkg.rpt.recs'))}</h2><ul class="recs">`)
  for (const r of reportRecommendations(m, tr)) {
    const c = r.level === 'danger' ? '#ff4d6d' : r.level === 'warn' ? '#ffb020' : '#3ddc97'
    H.push(`<li><span class="dot" style="background:${c}"></span><span>${e(r.text)}</span></li>`)
  }
  H.push('</ul></section></div>')

  // Rủi ro + gói
  const r = m.risk
  const b = m.pkgBuckets
  const btotal = b.critical + b.important + b.moderate + b.low + b.others
  H.push(`<div class="grid g2"><section class="card"><h2>${e(tr(r.basis === 'cve' ? 'pkg.rpt.risk.byCve' : 'pkg.rpt.risk.byPkg'))}</h2><div class="risk">`)
  H.push(donut([...SEVS.map((s) => ({ color: SEV_COLOR[s], n: r.bySeverity[s] })), { color: SEV_COLOR.unknown, n: r.bySeverity.unknown }], r.total, String(r.total), tr(r.basis === 'cve' ? 'pkg.rpt.kpi.cves' : 'pkg.rpt.kpi.secItems')))
  H.push('<table style="width:auto"><tbody>')
  for (const s of SEVS) H.push(`<tr><td><span class="dot" style="display:inline-block;background:${SEV_COLOR[s]};margin:0 8px 0 0"></span>${e(tr(`pkg.sev.${s}`))}</td><td class="n"><b>${r.bySeverity[s]}</b></td><td class="n" style="color:var(--muted)">${pct(r.bySeverity[s], r.total)}</td></tr>`)
  if (r.bySeverity.unknown > 0) H.push(`<tr><td><span class="dot" style="display:inline-block;background:${SEV_COLOR.unknown};margin:0 8px 0 0"></span>${e(tr('pkg.sev.unknown'))}</td><td class="n"><b>${r.bySeverity.unknown}</b></td><td class="n" style="color:var(--muted)">${pct(r.bySeverity.unknown, r.total)}</td></tr>`)
  H.push('</tbody></table></div></section>')

  H.push(`<section class="card"><h2>${e(tr('pkg.rpt.pkgs'))} (${btotal})</h2><div class="bar" role="img" aria-label="${e(tr('pkg.rpt.pkgs'))}">`)
  const seg = (n: number, color: string): string => (n > 0 ? `<div style="width:${((n / Math.max(1, btotal)) * 100).toFixed(2)}%;background:${color}"><span>${n}</span></div>` : '')
  for (const s of SEVS) H.push(seg(b[s], SEV_COLOR[s]))
  H.push(seg(b.others, SEV_COLOR.unknown))
  H.push('</div><div class="legend">')
  for (const s of SEVS) H.push(`<span><i style="background:${SEV_COLOR[s]}"></i>${e(tr(`pkg.sev.${s}`))} (${b[s]})</span>`)
  H.push(`<span><i style="background:${SEV_COLOR.unknown}"></i>${e(tr('pkg.rpt.others'))} (${b.others})</span></div></section></div>`)

  // Tổng quan từng máy (nhiều máy)
  if (!m.single) {
    H.push(`<section class="card" style="margin-bottom:16px"><h2>${e(tr('pkg.rpt.overview'))}</h2><table><thead><tr><th>${e(tr('pkg.rpt.machine'))}</th><th>${e(tr('pkg.rpt.os'))}</th><th>${e(tr('pkg.rpt.statusLabel'))}</th><th class="n">${e(tr('pkg.rpt.kpi.packages'))}</th><th class="n">${e(tr('pkg.rpt.kpi.security'))}</th><th class="n">${e(tr('pkg.sev.critical'))} CVE</th><th>${e(tr('pkg.rpt.reboot'))}</th></tr></thead><tbody>`)
    for (const h of m.hosts) {
      const c = h.error ? '#ff4d6d' : h.packages === 0 ? '#3ddc97' : h.criticalCves > 0 ? '#ff4d6d' : h.security > 0 ? '#ff8a4c' : '#ffb020'
      H.push(`<tr><td><b>${e(h.label)}</b></td><td>${e(h.os ?? '—')}</td><td style="color:${c};font-weight:600">${e(hostStatusText(h, tr))}</td><td class="n">${h.packages}</td><td class="n">${h.security}</td><td class="n">${h.criticalCves}</td><td>${h.reboot ? `<span class="warn">${e(tr('pkg.rpt.yes'))}</span>` : '—'}</td></tr>`)
    }
    H.push('</tbody></table></section>')
  }

  // Từng máy
  for (const h of m.hosts) {
    H.push(`<section class="card host" style="margin-bottom:16px"><h2>${e(h.label)}${h.os ? `<small>${e(h.os)}</small>` : ''}</h2>`)
    if (h.error) {
      H.push(`<p class="bad"><b>${e(tr('pkg.rpt.hostStatus.error'))}:</b> ${e(h.error)}</p></section>`)
      continue
    }
    if (h.packages === 0) {
      H.push(`<p class="good">${e(tr('pkg.upToDate').replace(/^✓\s*/, ''))}</p></section>`)
      continue
    }
    H.push(`<p>${e(tr('pkg.rpt.hostLine', { pkgs: h.packages, sec: h.security, cves: h.cves }))}${h.reboot ? ` <b class="warn">${e(tr('pkg.rebootWhy'))}</b>` : ''}</p>`)
    if (h.core.length > 0) {
      H.push(`<h3 style="margin:12px 0 6px;font-size:13px;color:var(--muted)">${e(tr('pkg.rpt.core'))}</h3><div class="chips">`)
      for (const u of h.core) H.push(`<span class="chip"><b>${e(u.name)}</b> <span class="mono ${u.current ? 'bad' : ''}">${e(u.current ?? '')}</span> → <span class="mono good">${e(u.candidate)}</span></span>`)
      H.push('</div>')
    }
    if (h.top.length > 0) {
      const head = `<colgroup><col style="width:140px"><col style="width:125px"><col style="width:210px"><col style="width:200px"><col style="width:200px"><col></colgroup><thead><tr><th>${e(tr('pkg.col.cve'))}</th><th>${e(tr('pkg.col.severity'))}</th><th>${e(tr('pkg.col.package'))}</th><th>${e(tr('pkg.col.current'))}</th><th>${e(tr('pkg.col.fixed'))}</th><th class="d">${e(tr('pkg.col.desc'))}</th></tr></thead>`
      const vrow = (v: ReportVuln): string =>
        `<tr><td class="mono">${e(v.id)}</td><td>${sevBadge(v.severity, tr)}</td><td class="mono">${e(v.package)}${v.extra > 0 ? ` <span style="color:var(--muted)">+${v.extra}</span>` : ''}</td><td class="mono bad">${e(v.installed) || '—'}</td><td class="mono good">${e(v.fixed) || '—'}</td><td class="d">${e(v.description ?? '') || '—'}</td></tr>`
      H.push(`<h3 style="margin:14px 0 6px;font-size:13px;color:var(--muted)">${e(tr('pkg.rpt.top', { n: h.topTotal }))}</h3><div class="tw"><table class="vt">${head}<tbody>${h.top.map(vrow).join('')}</tbody></table></div>`)
      if (h.rest.length > 0) {
        H.push(`<details class="more"><summary>${e(tr('pkg.rpt.showMore', { n: h.rest.length }))}</summary><div class="tw"><table class="vt">${head}<tbody>${h.rest.map(vrow).join('')}</tbody></table></div></details>`)
      }
    }
    H.push('</section>')
  }

  H.push(`<section class="card"><h2>${e(tr('pkg.rpt.nextTitle'))}</h2><ul class="actions">`)
  for (const a of reportNextActions(m, tr)) H.push(`<li>${e(a)}</li>`)
  H.push(`</ul></section><p class="note">${e(tr('pkg.rpt.note'))}</p></div></body></html>`)
  return H.join('\n')
}
