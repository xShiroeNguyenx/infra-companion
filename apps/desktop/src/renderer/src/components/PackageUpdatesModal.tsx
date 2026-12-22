import { useEffect, useRef, useState, type ReactElement } from 'react'
import {
  SEVERITY_LEVELS,
  fleetRisk,
  diffScans,
  keyPackages,
  scanToCsv,
  buildReportModel,
  reportToHtml,
  reportToMarkdown,
  needsReboot,
  patchTone,
  summarizeFleet,
  summarizeUpdates,
  type CveInfoDto,
  type GroupDto,
  type HostDto,
  type HostUpdatesDto,
  type PackageUpdateDto,
  type PatchScanDetailDto,
  type PatchScanDto,
  type ScanDiff,
  type PatchItem,
  type PatchSeverityDto,
  type PatchTone,
  type UpdateGroup
} from '@infra/shared'
import { Button, ModalOrPanel, Select } from './ui'
import { useDataStore } from '../stores/data'
import { useSettingsStore } from '../stores/settings'
import { translate, useT, type I18nKey } from '../i18n'

/** Quét mấy host cùng lúc. Quá nhiều kết nối song song thì gate/bastion nghẹt. */
const CONCURRENCY = 4

type TFunc = ReturnType<typeof useT>

/** Bảng tra tường minh thay vì ghép chuỗi khoá: ghép thì đổi tên nhóm là mất dịch mà build vẫn xanh. */
const GROUP_KEY: Record<UpdateGroup, I18nKey> = {
  kernel: 'pkg.group.kernel',
  core: 'pkg.group.core',
  web: 'pkg.group.web',
  db: 'pkg.group.db',
  runtime: 'pkg.group.runtime',
  other: 'pkg.group.other'
}

/** Nhóm nào đáng lo thì tô theo mức đó — mắt tìm màu trước khi đọc chữ. */
const GROUP_TINT: Record<UpdateGroup, string> = {
  kernel: 'border-danger/40 bg-danger/10 text-danger',
  core: 'border-warning/40 bg-warning/10 text-warning',
  web: 'border-edge bg-hover text-content',
  db: 'border-edge bg-hover text-content',
  runtime: 'border-edge bg-hover text-content',
  other: 'border-edge bg-hover text-subtle'
}

type SeverityLevel = PatchSeverityDto | 'unknown'

const SEVERITY_KEY: Record<SeverityLevel, I18nKey> = {
  critical: 'pkg.sev.critical',
  important: 'pkg.sev.important',
  moderate: 'pkg.sev.moderate',
  low: 'pkg.sev.low',
  unknown: 'pkg.sev.unknown'
}

/** Mức độ đi kèm CHỮ (không chỉ màu): Critical đặc đỏ, Important viền đỏ, Moderate vàng, Low/chưa rõ xám. */
const SEVERITY_TINT: Record<SeverityLevel, string> = {
  critical: 'border-danger bg-danger text-white font-semibold',
  important: 'border-danger/50 bg-danger/10 text-danger',
  moderate: 'border-warning/50 bg-warning/10 text-warning',
  low: 'border-edge bg-hover text-muted',
  unknown: 'border-edge bg-hover text-subtle'
}

/** Hiện tối đa bấy nhiêu mã CVE trên một dòng gói; phần còn lại gói vào "+n CVE" (tooltip có đủ). */
const CVES_INLINE = 6

/** Một dòng gói bảo mật: tên, bản mới, các mã CVE. Tooltip trên tên có mã advisory. */
function SecurityRow({ u, t }: { u: PackageUpdateDto; t: TFunc }) {
  const cves = u.cves ?? []
  const shown = cves.slice(0, CVES_INLINE)
  return (
    <div className="flex gap-2 py-px font-mono text-[10px] leading-relaxed" data-pkg={u.name}>
      <span className="text-content w-44 shrink-0 truncate" title={[u.name, u.candidate, ...(u.advisories ?? [])].join('\n')}>
        {u.name}
      </span>
      <span className="text-subtle min-w-0 flex-1 break-all" title={cves.length > CVES_INLINE ? cves.join(' ') : undefined}>
        {shown.join('  ')}
        {cves.length > CVES_INLINE && <span className="text-muted">{'  '}{t('pkg.moreCves', { n: cves.length - CVES_INLINE })}</span>}
        {cves.length === 0 && (u.advisories ?? []).join('  ')}
      </span>
    </div>
  )
}

/** Ô đếm của "Tóm tắt rủi ro": nhẹ hơn nhãn mức độ vì chữ số to đã đủ nổi. */
const RISK_BOX: Record<SeverityLevel, string> = {
  critical: 'border-danger bg-danger/15 text-danger',
  important: 'border-danger/50 bg-danger/5 text-danger',
  moderate: 'border-warning/50 bg-warning/5 text-warning',
  low: 'border-edge bg-hover text-muted',
  unknown: 'border-edge bg-hover text-subtle'
}

/** Bản vá của dnf có epoch (`1:3.0.7-27.el9`), bản đang cài của `rpm -qa` thì không — bỏ cho dễ so. */
const noEpoch = (v: string): string => v.replace(/^\d+:/, '')

/** Bảng lỗ hổng mặc định hiện bấy nhiêu dòng; phần còn lại sau nút "Xem tất cả". */
const VULNS_INLINE = 5

function SeverityBadge({ level, t }: { level: SeverityLevel; t: TFunc }) {
  return <span className={`inline-block rounded border px-1.5 py-px text-[10px] whitespace-nowrap ${SEVERITY_TINT[level]}`}>{t(SEVERITY_KEY[level])}</span>
}

/**
 * Gói cốt lõi đang có lỗ hổng: tên · bản đang cài (đỏ) → bản vá (xanh). Đây là câu "máy này
 * đang chạy cái gì dễ bị tấn công" — bản đang cài chỉ có khi máy cho biết (`rpm -qa` / apt).
 */
function KeyPackageChip({ u, t }: { u: PackageUpdateDto; t: TFunc }) {
  return (
    <span
      className="border-edge bg-hover inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px]"
      title={[u.name, u.current ? `${u.current} (${t('pkg.vulnerable')})` : null, `→ ${noEpoch(u.candidate)}`, ...(u.cves ?? [])].filter(Boolean).join('\n')}
      data-key-pkg={u.name}
    >
      <span className="text-content font-sans font-medium">{u.name}</span>
      {u.current && <span className="text-danger truncate">{u.current}</span>}
      <span className="text-subtle">→</span>
      <span className="text-success truncate">{noEpoch(u.candidate)}</span>
    </span>
  )
}

/**
 * Bảng lỗ hổng của một máy, mỗi dòng một mã CVE: mức độ, gói, bản đang cài, bản vá, mô tả.
 *
 * Mô tả đọc RIÊNG (`updateinfo info`, dài vài KB mỗi advisory) và chỉ khi được yêu cầu — quét
 * cả fleet mà kéo theo thì chậm. Quét một máy thì tự đọc luôn (`autoLoad`). Mã CVE mở NVD trong
 * trình duyệt (main chặn cửa sổ mới, chuyển link ra trình duyệt mặc định).
 */
function VulnTable({ row, t, autoLoad }: { row: HostUpdatesDto; t: TFunc; autoLoad: boolean }) {
  const vulns = row.vulns ?? []
  const [all, setAll] = useState(false)
  const [info, setInfo] = useState<CveInfoDto | null>(null)
  const [loading, setLoading] = useState(false)
  const current = new Map(row.updates.map((u) => [u.name, u.current]))

  const load = async (): Promise<void> => {
    if (loading || info) return
    setLoading(true)
    try {
      // Preload cũ (pnpm dev chưa khởi động lại) chưa có hàm này — báo rõ thay vì ném lỗi trắng
      if (typeof window.infra.diag.cveInfo !== 'function') throw new Error('restart the app to load the new preload')
      setInfo(await window.infra.diag.cveInfo(row.hostId, row.manager))
    } catch (err) {
      setInfo({ descriptions: {}, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    if (autoLoad) void load()
    // Chỉ một lần lúc hiện bảng; `load` tự chặn lặp
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad])

  if (vulns.length === 0) return null
  const shown = all ? vulns : vulns.slice(0, VULNS_INLINE)
  const cell = 'overflow-hidden px-1.5 py-1 text-ellipsis whitespace-nowrap'
  return (
    <div className="border-edge mt-2 rounded border" data-vuln-table>
      <div className="border-edge flex flex-wrap items-center gap-2 border-b px-2 py-1.5">
        <span className="text-content text-[11px] font-semibold">{t('pkg.vulnTitle', { n: vulns.length })}</span>
        <span className="flex-1" />
        {loading ? (
          <span className="text-subtle animate-pulse text-[10px]">{t('pkg.loadingDesc')}</span>
        ) : info?.error ? (
          <span className="text-danger max-w-72 truncate text-[10px]" title={info.error}>
            {t('pkg.descError', { msg: info.error })}
          </span>
        ) : info?.truncated ? (
          <span className="text-warning text-[10px]">{t('pkg.descTruncated')}</span>
        ) : (
          !info && (
            <button type="button" className="text-accent hover:text-content text-[10px]" title={t('pkg.descHint')} onClick={() => void load()}>
              {t('pkg.loadDesc')}
            </button>
          )
        )}
      </div>
      <table className="w-full table-fixed text-[10px]">
        <colgroup>
          <col className="w-[15%]" />
          <col className="w-[11%]" />
          <col className="w-[13%]" />
          <col className="w-[12%]" />
          <col className="w-[12%]" />
          <col />
        </colgroup>
        <thead>
          <tr className="text-subtle text-left">
            <th className={`${cell} font-medium`}>{t('pkg.col.cve')}</th>
            <th className={`${cell} font-medium`}>{t('pkg.col.severity')}</th>
            <th className={`${cell} font-medium`}>{t('pkg.col.package')}</th>
            <th className={`${cell} font-medium`}>{t('pkg.col.current')}</th>
            <th className={`${cell} font-medium`}>{t('pkg.col.fixed')}</th>
            <th className={`${cell} font-medium`}>{t('pkg.col.desc')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((v) => {
            const first = v.packages[0]
            const cur = first ? current.get(first.name) : null
            const desc = info?.descriptions[v.id]
            return (
              <tr key={v.id} className="border-edge border-t" data-cve={v.id}>
                <td className={cell}>
                  <a
                    href={`https://nvd.nist.gov/vuln/detail/${encodeURIComponent(v.id)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent font-mono hover:underline"
                    title={t('pkg.openCve', { id: v.id })}
                  >
                    {v.id} ↗
                  </a>
                </td>
                <td className={cell}>
                  <SeverityBadge level={v.severity ?? 'unknown'} t={t} />
                </td>
                <td className={`${cell} text-content font-mono`} title={v.packages.map((p) => p.name).join('\n')}>
                  {first?.name ?? '—'}
                  {v.packages.length > 1 && <span className="text-subtle"> +{v.packages.length - 1}</span>}
                </td>
                <td className={`${cell} text-danger font-mono`} title={cur ?? undefined}>
                  {cur ?? '—'}
                </td>
                <td className={`${cell} text-success font-mono`} title={first?.fixed}>
                  {first?.fixed ?? '—'}
                </td>
                <td className={`${cell} text-muted`} title={desc}>
                  {desc ?? (loading ? '…' : '—')}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {vulns.length > VULNS_INLINE && (
        <button type="button" className="text-accent hover:text-content border-edge w-full border-t px-2 py-1 text-left text-[10px]" onClick={() => setAll((x) => !x)}>
          {all ? t('pkg.fewerCves') : t('pkg.viewAllCves', { n: vulns.length })}
        </button>
      )}
    </div>
  )
}

/** Ô của một máy trên lưới fleet: màu đi theo mức đáng lo, cùng thang với thẻ chi tiết. */
const TILE_CLASS: Record<PatchTone, string> = {
  error: 'border-danger/70 border-dashed bg-danger/5',
  security: 'border-danger bg-danger/15',
  reboot: 'border-warning/70 bg-warning/10',
  pending: 'border-edge-strong bg-hover',
  clean: 'border-success/50 bg-success/10'
}
const TILE_NUMBER: Record<PatchTone, string> = {
  error: 'text-danger',
  security: 'text-danger',
  reboot: 'text-warning',
  pending: 'text-content',
  clean: 'text-success'
}

/**
 * Một máy trong kết quả quét, trả lời theo thứ tự: *có gấp không*, *có phải khởi động lại
 * không*, *đợt này đụng vào cái gì* — rồi mới tới danh sách tên gói, và danh sách đó **mặc
 * định gấp lại**.
 *
 * Trước đây thẻ này in thẳng 12 tên gói đầu tiên rồi "+423". Với một máy 435 gói thì đó là một
 * bức tường tên không trả lời được câu hỏi nào cả — người đọc vẫn phải tự SSH vào để hiểu.
 */
function HostResultCard({
  row,
  label,
  t,
  focused,
  cardRef,
  autoLoadInfo
}: {
  row: HostUpdatesDto
  label: string
  t: TFunc
  focused: boolean
  cardRef: (el: HTMLDivElement | null) => void
  /** Quét đúng một máy → tự đọc mô tả CVE (một lượt SSH); nhiều máy thì để người dùng bấm. */
  autoLoadInfo: boolean
}) {
  const [open, setOpen] = useState(false)
  const s = summarizeUpdates(row.updates)
  const securityUpdates = row.updates.filter((u) => u.security)
  const security = securityUpdates.map((u) => u.name)
  // Có mức độ / CVE thật (dnf/yum) hay máy chỉ nói "gói bảo mật" (apt)
  const rated = securityUpdates.some((u) => u.severity || (u.cves?.length ?? 0) > 0 || (u.advisories?.length ?? 0) > 0)
  const levels = SEVERITY_LEVELS.filter((l) => s.bySeverity[l] > 0)
  const keys = keyPackages(row.updates)

  return (
    <div ref={cardRef} className={`bg-input mb-1.5 rounded border px-3 py-2 ${focused ? 'border-accent' : 'border-edge'}`} data-host-card>
      <div className="flex items-center gap-2">
        <span className="text-content min-w-0 flex-1 truncate text-xs font-medium">{label}</span>
        {row.os && (
          <span className="border-edge bg-hover text-muted max-w-48 shrink-0 truncate rounded border px-1.5 py-0.5 text-[10px]" title={row.os}>
            {row.os}
          </span>
        )}
        <span className="text-subtle shrink-0 font-mono text-[10px]">{row.manager}</span>
        {s.security > 0 && (
          <span className="border-danger/50 bg-danger/10 text-danger shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium">
            {t('pkg.security', { n: s.security })}
          </span>
        )}
        {s.cves > 0 && <span className="text-subtle shrink-0 text-[10px]">{t('pkg.cves', { n: s.cves })}</span>}
        <span className="text-subtle shrink-0 text-[11px]">{t('pkg.count', { n: s.total })}</span>
      </div>

      {row.error ? (
        <div className="text-danger mt-1 text-[11px] leading-relaxed">{row.error}</div>
      ) : s.total === 0 ? (
        <div className="text-success mt-1 text-[11px]">{t('pkg.upToDate')}</div>
      ) : (
        <>
          {/* Câu kết luận bằng lời — thứ duy nhất phải đọc nếu chỉ có hai giây */}
          <div className={`mt-1 text-[11px] leading-relaxed ${s.security > 0 ? 'text-danger' : 'text-muted'}`}>
            {s.bySeverity.critical > 0 ? (
              <span className="font-semibold">{t('pkg.verdictCritical', { n: s.bySeverity.critical, total: s.security })}</span>
            ) : s.security > 0 ? (
              t('pkg.verdictSecurity', { n: s.security })
            ) : (
              t('pkg.verdictNormal')
            )}
          </div>
          {/* Gói bảo mật theo mức độ của nhà phân phối — câu hỏi "gấp tới đâu" trước câu "đụng vào gì" */}
          {s.security > 0 &&
            (rated ? (
              <div className="mt-1.5 flex flex-wrap gap-1" data-severity-row>
                {levels.map((l) => (
                  <span key={l} className={`rounded border px-1.5 py-0.5 text-[10px] ${SEVERITY_TINT[l]}`}>
                    {t(SEVERITY_KEY[l])} {s.bySeverity[l]}
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-subtle mt-0.5 text-[10px] leading-relaxed">{t('pkg.noSeverity')}</div>
            ))}
          {s.needsReboot && <div className="text-warning mt-0.5 text-[11px] leading-relaxed">⚠ {t('pkg.rebootWhy')}</div>}

          {/* Gói cốt lõi (kernel, glibc, openssl…) đang có lỗ hổng: bản đang chạy → bản vá */}
          {keys.length > 0 && (
            <div className="mt-1.5" data-key-pkgs>
              <div className="text-subtle mb-0.5 flex items-center gap-2 text-[10px]">
                <span className="text-muted font-medium">{t('pkg.keyPkgs')}</span>
                <span className="text-danger">● {t('pkg.vulnerable')}</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {keys.map((u) => (
                  <KeyPackageChip key={u.name} u={u} t={t} />
                ))}
              </div>
            </div>
          )}

          {/* "Đợt này đụng vào cái gì" — sáu con số thay cho 435 cái tên */}
          <div className="mt-1.5 flex flex-wrap gap-1">
            {s.groups.map((g) => (
              <span key={g.group} className={`rounded border px-1.5 py-0.5 text-[10px] ${GROUP_TINT[g.group]}`}>
                {t(GROUP_KEY[g.group])} {g.names.length}
              </span>
            ))}
          </div>

          <VulnTable row={row} t={t} autoLoad={autoLoadInfo} />

          <button
            type="button"
            className="text-accent hover:text-content mt-1.5 text-[11px]"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? t('pkg.hideDetails') : t('pkg.showDetails', { n: s.total })}
          </button>

          {open && (
            <div className="border-edge mt-1.5 space-y-1.5 border-t pt-1.5">
              {/* Gói bảo mật tách riêng lên đầu: đó là danh sách người ta thật sự cần chép ra */}
              {security.length > 0 &&
                (rated ? (
                  // Có mức độ / CVE: chia theo mức, mỗi gói một dòng kèm mã CVE (main đã xếp Critical trước)
                  <div className="space-y-1">
                    {levels.map((l) => {
                      const rows = securityUpdates.filter((u) => (u.severity ?? 'unknown') === l)
                      return (
                        <div key={l}>
                          <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-medium">
                            <span className={`rounded border px-1.5 py-px ${SEVERITY_TINT[l]}`}>{t(SEVERITY_KEY[l])}</span>
                            <span className="text-muted">
                              {t('pkg.securityGroup')} ({rows.length})
                            </span>
                          </div>
                          {rows.map((u) => (
                            <SecurityRow key={u.name} u={u} t={t} />
                          ))}
                        </div>
                      )
                    })}
                    <p className="text-subtle text-[10px] leading-relaxed">{t('pkg.cveNote')}</p>
                  </div>
                ) : (
                  <div>
                    <div className="text-danger text-[10px] font-medium">
                      {t('pkg.securityGroup')} ({security.length})
                    </div>
                    <div className="text-danger/90 font-mono text-[10px] leading-relaxed break-all">{security.join('  ')}</div>
                  </div>
                ))}
              {s.groups.map((g) => (
                <div key={g.group}>
                  <div className="text-muted text-[10px] font-medium">
                    {t(GROUP_KEY[g.group])} ({g.names.length})
                  </div>
                  <div className="text-subtle font-mono text-[10px] leading-relaxed break-all">{g.names.join('  ')}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** Hai bảng "mới xuất hiện" / "đã vá" giữa hai lần quét. Mục mới xếp trước vì đó là thứ phải làm gì đó. */
function CompareScans({
  t,
  data,
  labelOf
}: {
  t: TFunc
  data: { older: PatchScanDetailDto; newer: PatchScanDetailDto; diff: ScanDiff }
  labelOf: (hostId: string) => string
}) {
  const { older, newer, diff } = data
  const CAP = 200
  const table = (items: PatchItem[], tone: string): ReactElement => (
    <div className="border-edge overflow-hidden rounded border">
      <table className="w-full table-fixed text-[11px]">
        <colgroup>
          <col className="w-[22%]" />
          <col className="w-[12%]" />
          <col className="w-[26%]" />
          <col />
        </colgroup>
        <tbody>
          {items.slice(0, CAP).map((i) => (
            <tr key={`${i.hostId}${i.kind}${i.id}`} className="border-edge border-t first:border-t-0" data-cmp-row>
              <td className={`truncate px-2 py-1 font-mono ${tone}`} title={i.id}>
                {i.id}
              </td>
              <td className="px-2 py-1">
                <SeverityBadge level={i.severity ?? 'unknown'} t={t} />
              </td>
              <td className="text-content truncate px-2 py-1">{labelOf(i.hostId)}</td>
              <td className="text-muted truncate px-2 py-1 font-mono" title={i.packages.join(' ')}>
                {i.packages[0] ?? ''}
                {i.packages.length > 1 ? ` +${i.packages.length - 1}` : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {items.length > CAP && <div className="text-subtle border-edge border-t px-2 py-1 text-[10px]">{t('pkg.cmp.more', { n: items.length - CAP })}</div>}
    </div>
  )
  return (
    <div data-scan-compare>
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <span className="text-content text-xs font-semibold">{t('pkg.cmp.title')}</span>
        <span className="text-subtle text-[11px]">
          {new Date(older.createdAt).toLocaleString()} → {new Date(newer.createdAt).toLocaleString()}
        </span>
      </div>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <div className={`rounded border px-3 py-2 ${diff.added.length > 0 ? 'border-danger bg-danger/10 text-danger' : 'border-edge bg-input text-success'}`}>
          <div className="text-2xl leading-8 font-semibold tabular-nums">{diff.added.length}</div>
          <div className="text-[11px]">{t('pkg.cmp.added', { n: diff.added.length })}</div>
        </div>
        <div className={`rounded border px-3 py-2 ${diff.fixed.length > 0 ? 'border-success/50 bg-success/10 text-success' : 'border-edge bg-input text-muted'}`}>
          <div className="text-2xl leading-8 font-semibold tabular-nums">{diff.fixed.length}</div>
          <div className="text-[11px]">{t('pkg.cmp.fixed', { n: diff.fixed.length })}</div>
        </div>
        <div className="border-edge bg-input text-content rounded border px-3 py-2">
          <div className="text-2xl leading-8 font-semibold tabular-nums">{diff.remaining}</div>
          <div className="text-subtle text-[11px]">{t('pkg.cmp.remaining', { n: diff.remaining })}</div>
        </div>
      </div>
      <div className="text-subtle mb-3 text-[10px]">
        {t('pkg.cmp.compared', { n: diff.compared.length })}
        {diff.skipped.length > 0 && <span className="text-warning"> · {t('pkg.cmp.skipped', { n: diff.skipped.length })}</span>}
      </div>
      <div className="text-danger mb-1 text-xs font-semibold">{t('pkg.cmp.added', { n: diff.added.length })}</div>
      <div className="mb-3">{diff.added.length > 0 ? table(diff.added, 'text-danger') : <p className="text-success text-[11px]">{t('pkg.cmp.noneAdded')}</p>}</div>
      <div className="text-success mb-1 text-xs font-semibold">{t('pkg.cmp.fixed', { n: diff.fixed.length })}</div>
      <div className="mb-2">{diff.fixed.length > 0 ? table(diff.fixed, 'text-success') : <p className="text-muted text-[11px]">{t('pkg.cmp.noneFixed')}</p>}</div>
    </div>
  )
}

/** Danh sách các lần quét đã lưu. Chênh lệch Critical so với lần quét ngay trước đó cho thấy fleet đang tốt lên hay xấu đi. */
function HistoryList({
  t,
  list,
  msg,
  confirmClear,
  onBack,
  onOpen,
  onCompare,
  onDelete,
  onClear
}: {
  t: TFunc
  list: PatchScanDto[]
  msg: string | null
  confirmClear: boolean
  onBack: () => void
  onOpen: (id: string) => void
  onCompare: (id: string, olderId: string) => void
  onDelete: (id: string) => void
  onClear: () => void
}) {
  return (
    <div data-scan-history>
      <div className="mb-2 flex items-center gap-2">
        <Button type="button" className="!px-2 !py-1 !text-xs" onClick={onBack}>
          ←
        </Button>
        <span className="text-content text-xs font-semibold">{t('pkg.hist.title')}</span>
        <span className="flex-1" />
        {list.length > 0 && (
          <Button type="button" className="!px-2 !py-1 !text-xs" onClick={onClear}>
            {confirmClear ? t('pkg.hist.clearConfirm', { n: list.length }) : t('pkg.hist.clear')}
          </Button>
        )}
      </div>
      {msg && <div className="text-danger mb-2 text-[11px]">{msg}</div>}
      {list.length === 0 ? (
        <p className="text-subtle py-6 text-center text-xs">{t('pkg.hist.empty')}</p>
      ) : (
        <div className="space-y-1.5">
          {list.map((s, i) => {
            const prev = list[i + 1]
            const delta = prev ? s.critical - prev.critical : null
            return (
              <div key={s.id} className="border-edge bg-input rounded border px-3 py-2" data-scan-row>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-content text-xs font-medium">{new Date(s.createdAt).toLocaleString()}</span>
                  <span className="text-muted text-[11px]">{t('pkg.hist.line', { hosts: s.hosts, need: s.needPatch, pkgs: s.packages })}</span>
                  {s.failed > 0 && <span className="text-danger text-[10px]">{t('pkg.hist.failed', { n: s.failed })}</span>}
                  <span className="flex-1" />
                  {prev && (
                    <Button type="button" className="!px-2 !py-0.5 !text-[11px]" onClick={() => onCompare(s.id, prev.id)}>
                      {t('pkg.cmp.hist')}
                    </Button>
                  )}
                  <Button type="button" className="!px-2 !py-0.5 !text-[11px]" onClick={() => onOpen(s.id)}>
                    {t('pkg.hist.view')}
                  </Button>
                  <Button type="button" className="!px-2 !py-0.5 !text-[11px]" onClick={() => onDelete(s.id)}>
                    {t('pkg.hist.delete')}
                  </Button>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {(['critical', 'important', 'moderate', 'low'] as const).map((l) => (
                    <span key={l} className={`rounded border px-1.5 py-px text-[10px] ${s[l] > 0 ? SEVERITY_TINT[l] : 'border-edge text-subtle'}`}>
                      {t(SEVERITY_KEY[l])} {s[l]}
                    </span>
                  ))}
                  {delta !== null && delta !== 0 && (
                    <span className={`text-[10px] font-medium ${delta > 0 ? 'text-danger' : 'text-success'}`} title={t('pkg.hist.vsPrev', { n: delta > 0 ? `+${delta}` : delta })}>
                      {delta > 0 ? '▲' : '▼'} {Math.abs(delta)}
                    </span>
                  )}
                </div>
                <div className="text-subtle mt-1 truncate text-[10px]" title={s.labels.join(', ')}>
                  {s.labels.join(' · ')}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <p className="text-subtle mt-2 text-[10px]">{t('pkg.hist.hint')}</p>
    </div>
  )
}

/** Ô chọn có trạng thái "một phần" (nhóm mà chỉ vài máy được tick). */
function TriCheck({ checked, partial, onChange, label }: { checked: boolean; partial?: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={(el) => {
        if (el) el.indeterminate = !checked && !!partial
      }}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

/** Kết quả quét gần nhất của từng máy (gộp từ lịch sử + lần vừa quét) — để màn chọn máy nói được máy nào đã vá, máy nào chưa từng quét. */
interface LastScan {
  row: HostUpdatesDto
  at: number
}

/**
 * Màn chọn máy: dải số liệu cả fleet, cây nhóm bên trái, bảng máy bên phải (tìm kiếm, trạng thái
 * theo lần quét cuối). Bấm TÊN nhóm để lọc bảng, tick ô nhóm để chọn cả nhóm (gồm nhóm con).
 *
 * Mặc định KHÔNG chọn máy nào (xem ghi chú ở `selected`): chọn cả fleet là một hành động có ý.
 */
function HostPicker({
  t,
  hosts,
  groups,
  selected,
  last,
  onSelect
}: {
  t: TFunc
  hosts: HostDto[]
  groups: GroupDto[]
  selected: Set<string>
  last: Record<string, LastScan>
  onSelect: (ids: string[], on: boolean) => void
}) {
  const [filter, setFilter] = useState<string>('all')
  const [query, setQuery] = useState('')

  // Máy thuộc một nhóm kể cả các nhóm con của nó
  const subtree = (gid: string): Set<string> => {
    const out = new Set<string>([gid])
    for (let grew = true; grew; ) {
      grew = false
      for (const g of groups) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) (out.add(g.id), (grew = true))
    }
    return out
  }
  const hostsIn = (gid: string): HostDto[] => {
    if (gid === 'all') return hosts
    if (gid === 'none') return hosts.filter((h) => !h.groupId)
    const ids = subtree(gid)
    return hosts.filter((h) => h.groupId && ids.has(h.groupId))
  }
  const groupName = (id: string | null): string => groups.find((g) => g.id === id)?.name ?? t('pkg.ungrouped')

  // Cây nhóm trải phẳng kèm độ sâu; nhóm không có máy SSH nào thì ẩn
  const rows: { id: string; name: string; depth: number }[] = []
  const walk = (parent: string | null, depth: number): void => {
    for (const g of groups.filter((x) => (x.parentId ?? null) === parent).sort((a, b) => a.name.localeCompare(b.name))) {
      if (hostsIn(g.id).length > 0) rows.push({ id: g.id, name: g.name, depth })
      walk(g.id, depth + 1)
    }
  }
  walk(null, 0)
  const ungrouped = hostsIn('none')

  const q = query.trim().toLowerCase()
  const visible = hostsIn(filter)
    .filter((h) => !q || h.label.toLowerCase().includes(q) || h.hostname.toLowerCase().includes(q))
    .sort((a, b) => a.label.localeCompare(b.label))
  const visibleIds = visible.map((h) => h.id)
  const allVisible = visible.length > 0 && visible.every((h) => selected.has(h.id))
  const someVisible = visible.some((h) => selected.has(h.id))

  const groupRow = (id: string, name: string, depth: number, count: number, ids: string[]): ReactElement => {
    const on = ids.length > 0 && ids.every((x) => selected.has(x))
    const some = ids.some((x) => selected.has(x))
    return (
      <div
        key={id}
        role="button"
        tabIndex={0}
        onClick={() => setFilter(id)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setFilter(id)}
        className={`flex cursor-pointer items-center gap-2 rounded border px-2 py-1.5 text-xs ${
          filter === id ? 'border-accent bg-hover' : 'hover:bg-hover border-transparent'
        }`}
        style={{ marginLeft: depth * 14 }}
        data-group={id}
      >
        <TriCheck checked={on} partial={some} label={name} onChange={(v) => onSelect(ids, v)} />
        <span className="text-content min-w-0 flex-1 truncate">{name}</span>
        <span className="text-subtle shrink-0 text-[10px] tabular-nums">{count}</span>
      </div>
    )
  }

  const statusOf = (h: HostDto): { text: string; cls: string } => {
    const l = last[h.id]
    if (!l) return { text: t('pkg.status.never'), cls: 'text-subtle' }
    const tone = patchTone(l.row)
    const crit = l.row.updates.filter((u) => u.security && u.severity === 'critical').length
    const sec = l.row.updates.filter((u) => u.security).length
    const cls = TILE_NUMBER[tone]
    if (tone === 'error') return { text: t('pkg.status.error'), cls }
    if (tone === 'clean') return { text: `✓ ${t('pkg.status.ok')}`, cls }
    if (tone === 'security') return { text: crit > 0 ? `${t('pkg.sev.critical')} ${crit}` : t('pkg.security', { n: sec }), cls }
    if (tone === 'reboot') return { text: t('pkg.tileReboot'), cls }
    return { text: t('pkg.status.need', { n: l.row.updates.length }), cls }
  }

  const known = hosts.map((h) => last[h.id]).filter((x): x is LastScan => !!x)
  const stat = (n: number, label: string, cls: string): ReactElement => (
    <div className="min-w-0 flex-1 px-3 py-1" data-stat={label}>
      <div className={`text-xl leading-7 font-semibold tabular-nums ${cls}`}>{n}</div>
      <div className="text-subtle truncate text-[11px]">{label}</div>
    </div>
  )

  const cell = 'px-2 py-1.5 text-xs'
  return (
    <div data-host-picker>
      <div className="border-edge bg-hover mb-2 flex divide-x rounded border py-1" title={t('pkg.stat.hint')} data-fleet-stats>
        {stat(hosts.length, t('pkg.stat.machines'), 'text-content')}
        {stat(known.filter((x) => patchTone(x.row) === 'clean').length, t('pkg.stat.upToDate'), 'text-success')}
        {stat(known.filter((x) => !x.row.error && x.row.updates.length > 0).length, t('pkg.stat.need'), 'text-danger')}
        {stat(known.filter((x) => !x.row.error && needsReboot(x.row.updates)).length, t('pkg.stat.reboot'), 'text-warning')}
      </div>

      {hosts.length === 0 ? (
        <p className="text-subtle py-8 text-center text-xs">{t('pkg.noHosts')}</p>
      ) : (
        <div className="grid grid-cols-[250px_minmax(0,1fr)] gap-2">
          <div className="border-edge bg-input max-h-[calc(100vh-330px)] min-h-56 overflow-y-auto rounded border p-2">
            <div className="text-muted mb-1 px-1 text-[11px] font-semibold">
              {t('pkg.groups')} ({rows.length + (ungrouped.length > 0 ? 1 : 0)})
            </div>
            {groupRow('all', t('pkg.allMachines'), 0, hosts.length, hosts.map((h) => h.id))}
            {rows.map((r) => {
              const inside = hostsIn(r.id)
              return groupRow(r.id, r.name, r.depth, inside.length, inside.map((h) => h.id))
            })}
            {ungrouped.length > 0 && groupRow('none', t('pkg.ungrouped'), 0, ungrouped.length, ungrouped.map((h) => h.id))}
          </div>

          <div className="border-edge bg-input flex max-h-[calc(100vh-330px)] min-h-56 min-w-0 flex-col rounded border">
            <div className="border-edge flex items-center gap-2 border-b px-3 py-2">
              <span className="text-content text-xs font-semibold">
                {filter === 'all' ? t('pkg.allMachines') : filter === 'none' ? t('pkg.ungrouped') : groupName(filter)} ({visible.length})
              </span>
              <span className="flex-1" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('pkg.search')}
                className="border-edge bg-panel text-content w-64 max-w-full rounded border px-2 py-1 text-xs"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <table className="w-full table-fixed text-left">
                <colgroup>
                  <col className="w-9" />
                  <col className="w-[26%]" />
                  <col className="w-[20%]" />
                  <col className="w-[16%]" />
                  <col className="w-[20%]" />
                  <col />
                </colgroup>
                <thead className="bg-panel text-subtle sticky top-0 z-10 text-[11px]">
                  <tr>
                    <th className={cell}>
                      <TriCheck checked={allVisible} partial={someVisible} label={t('pkg.col.machine')} onChange={(v) => onSelect(visibleIds, v)} />
                    </th>
                    <th className={`${cell} font-medium`}>{t('pkg.col.machine')}</th>
                    <th className={`${cell} font-medium`}>{t('pkg.col.address')}</th>
                    <th className={`${cell} font-medium`}>{t('pkg.col.group')}</th>
                    <th className={`${cell} font-medium`}>{t('pkg.col.status')}</th>
                    <th className={`${cell} font-medium`}>{t('pkg.col.lastScan')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((h) => {
                    const s = statusOf(h)
                    const l = last[h.id]
                    return (
                      <tr key={h.id} className="border-edge hover:bg-hover cursor-pointer border-t" onClick={() => onSelect([h.id], !selected.has(h.id))} data-host-row={h.id}>
                        <td className={cell}>
                          <TriCheck checked={selected.has(h.id)} label={h.label} onChange={(v) => onSelect([h.id], v)} />
                        </td>
                        <td className={`${cell} text-content truncate font-medium`} title={h.label}>
                          {h.label}
                        </td>
                        <td className={`${cell} text-subtle truncate font-mono text-[11px]`} title={h.hostname}>
                          {h.hostname}
                        </td>
                        <td className={`${cell} text-muted truncate`}>{groupName(h.groupId)}</td>
                        <td className={`${cell} truncate ${s.cls}`}>{s.text}</td>
                        <td className={`${cell} text-subtle truncate text-[11px]`}>{l ? new Date(l.at).toLocaleString() : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {visible.length === 0 && <p className="text-subtle py-6 text-center text-xs">{t('pkg.noMatch')}</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * F37 — "máy nào cần vá gì", quét cả fleet.
 *
 * Câu hỏi này hiện phải SSH vào từng máy gõ tay nên với vài chục host thì thực tế không ai
 * hỏi. Ở đây tick host rồi quét một lượt, ra bảng đọc được.
 *
 * ⚠️ CHỈ ĐỌC — cố ý không có nút "vá tất cả": vá là việc phải có mặt mà xem, và một nút chạy
 * `apt upgrade` trên cả fleet là thứ chỉ cần bấm nhầm một lần.
 */
export function PackageUpdatesView() {
  const embedded = true
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const allHosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const hosts = allHosts.filter((h) => h.protocol === 'ssh')
  /**
   * Bắt đầu bằng KHÔNG chọn máy nào. Tick sẵn cả fleet nghĩa là một cú bấm vô ý mở kết nối SSH
   * tới mọi máy trong danh sách — đọc thì vô hại, nhưng vẫn là hàng chục phiên đăng nhập không
   * ai yêu cầu, và trên fleet lớn thì mất vài phút mới dừng lại được.
   */
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [results, setResults] = useState<HostUpdatesDto[]>([])
  /** pick = chọn máy · results = kết quả (vừa quét hoặc mở lại từ lịch sử) · history = danh sách các lần quét. */
  const [view, setView] = useState<'pick' | 'results' | 'history' | 'compare'>('pick')
  /** Đang xem một bản quét CŨ (không phải lần vừa quét) — cờ này tắt việc tự lưu và đổi lời nhắn. */
  const [viewing, setViewing] = useState<PatchScanDto | null>(null)
  /** Nhãn máy lúc quét — dùng khi xem bản cũ, vì máy có thể đã đổi tên hay bị xoá. */
  const [snapLabels, setSnapLabels] = useState<Record<string, string>>({})
  const [history, setHistory] = useState<PatchScanDto[]>([])
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'unsaved'>('idle')
  const [lastByHost, setLastByHost] = useState<Record<string, LastScan>>({})
  const [compare, setCompare] = useState<{ older: PatchScanDetailDto; newer: PatchScanDetailDto; diff: ScanDiff } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [histMsg, setHistMsg] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)
  /** Máy vừa bấm trên lưới ô — thẻ chi tiết của nó được viền nổi. */
  const [focusId, setFocusId] = useState<string | null>(null)
  const cards = useRef(new Map<string, HTMLDivElement>())

  /** Preload cũ (pnpm dev chưa khởi động lại) chưa có hàm lịch sử — coi như không có, đừng ném lỗi trắng. */
  const histApi = (): typeof window.infra.diag | null => (typeof window.infra.diag.patchScanList === 'function' ? window.infra.diag : null)

  const refreshHistory = async (): Promise<PatchScanDto[]> => {
    try {
      const list = (await histApi()?.patchScanList()) ?? []
      setHistory(list)
      return list
    } catch {
      return []
    }
  }
  /**
   * Trạng thái "lần quét cuối" của từng máy: lấy từ vài bản lưu gần nhất (mới trước), máy nào đã
   * có thì không ghi đè bằng bản cũ hơn. Vault khoá thì chi tiết không giải mã được → bỏ qua,
   * bảng chỉ hiện "Chưa quét" chứ không báo lỗi.
   */
  const loadLast = async (list: PatchScanDto[]): Promise<void> => {
    const api = histApi()
    if (!api) return
    const acc: Record<string, LastScan> = {}
    for (const s of list.slice(0, 8)) {
      try {
        const d = await api.patchScanGet(s.id)
        if (!d || d.locked) break
        for (const r of d.results) acc[r.hostId] ??= { row: r, at: r.scannedAt ?? d.createdAt }
      } catch {
        break
      }
    }
    setLastByHost((prev) => ({ ...acc, ...prev }))
  }
  useEffect(() => {
    void refreshHistory().then(loadLast)
    // Chỉ một lần lúc mở: để nút "Lịch sử (n)" biết có gì mà hiện
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** `override`: quét lại đúng các máy này (từ kết quả đang xem) thay vì các máy đang tick. */
  const selectMany = (ids: string[], on: boolean): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of ids) (on ? next.add(id) : next.delete(id))
      return next
    })

  const scan = async (override?: string[]): Promise<void> => {
    const ids = override ?? hosts.filter((h) => selected.has(h.id)).map((h) => h.id)
    if (ids.length === 0 || busy) return
    setSelected(new Set(ids))
    setViewing(null)
    setSaveState('idle')
    setHistMsg(null)
    setView('results')
    setBusy(true)
    setResults([])
    setDone(0)
    const collected: HostUpdatesDto[] = []
    // Chạy theo lô thay vì Promise.all cả loạt: một fleet 30 máy mở 30 kết nối cùng lúc
    // qua cùng một gate là cách chắc chắn để bị nghẽn hoặc bị chặn
    for (let i = 0; i < ids.length; i += CONCURRENCY) {
      const batch = await Promise.all(
        ids.slice(i, i + CONCURRENCY).map(async (hostId) => {
          try {
            const r = await window.infra.diag.updates(hostId)
            // Main cũ (pnpm dev HMR) chưa gửi giờ quét → lấy giờ nhận
            return { ...r, scannedAt: r.scannedAt ?? Date.now() }
          } catch (err) {
            return {
              hostId,
              manager: 'unknown' as const,
              updates: [],
              error: err instanceof Error ? err.message : String(err)
            }
          }
        })
      )
      collected.push(...batch)
      setResults([...collected])
      setDone(collected.length)
    }
    setBusy(false)
    setLastByHost((prev) => ({
      ...prev,
      ...Object.fromEntries(collected.filter((r) => !r.error || !prev[r.hostId]).map((r) => [r.hostId, { row: r, at: r.scannedAt ?? Date.now() }]))
    }))
    // Lưu vào lịch sử. Máy lỗi hết thì không có gì đáng lưu. Thất bại không được làm mất kết quả
    // đang hiện — chỉ báo "chưa lưu" để người dùng biết và không tưởng đã có bản lưu.
    if (collected.some((r) => !r.error)) {
      const labelMap = Object.fromEntries(collected.map((r) => [r.hostId, hosts.find((h) => h.id === r.hostId)?.label ?? r.hostId]))
      setSnapLabels(labelMap)
      try {
        const api = histApi()
        const id = api ? await api.patchScanSave(collected, labelMap) : null
        setSaveState(id ? 'saved' : 'unsaved')
        if (id) void refreshHistory()
      } catch {
        setSaveState('unsaved')
      }
    }
  }

  /** Quét lại đúng các máy của kết quả đang hiện (máy đã bị xoá khỏi danh sách thì bỏ qua). */
  const rescanCurrent = (): void => {
    const alive = new Set(hosts.map((h) => h.id))
    const ids = [...new Set(results.map((r) => r.hostId))].filter((id) => alive.has(id))
    void scan(ids.length > 0 ? ids : undefined)
  }

  const openHistory = async (): Promise<void> => {
    setHistMsg(null)
    setConfirmClear(false)
    await refreshHistory()
    setView('history')
  }

  const openScan = async (id: string): Promise<void> => {
    setHistMsg(null)
    try {
      const d = await histApi()?.patchScanGet(id)
      if (!d) return setHistMsg(t('pkg.hist.gone'))
      if (d.locked) return setHistMsg(t('pkg.hist.locked'))
      if (d.results.length === 0) return setHistMsg(t('pkg.hist.gone'))
      setResults(d.results)
      setSnapLabels(d.labelOf)
      setViewing(d)
      setFocusId(null)
      setSaveState('idle')
      setView('results')
    } catch (err) {
      setHistMsg(err instanceof Error ? err.message : String(err))
    }
  }

  /** So bản `newerId` với bản `olderId` — cả hai phải giải mã được (vault mở). */
  const openCompare = async (newerId: string, olderId: string): Promise<void> => {
    setHistMsg(null)
    try {
      const api = histApi()
      const [newer, older] = await Promise.all([api?.patchScanGet(newerId), api?.patchScanGet(olderId)])
      if (!newer || !older) return setHistMsg(t('pkg.hist.gone'))
      if (newer.locked || older.locked) return setHistMsg(t('pkg.hist.locked'))
      setCompare({ older, newer, diff: diffScans(older.results, newer.results) })
      setView('compare')
    } catch (err) {
      setHistMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const deleteScan = async (id: string): Promise<void> => {
    await histApi()?.patchScanDelete(id)
    await refreshHistory()
  }

  const clearHistory = async (): Promise<void> => {
    if (!confirmClear) return setConfirmClear(true)
    setConfirmClear(false)
    await histApi()?.patchScanClear()
    await refreshHistory()
  }

  // Bản cũ: nhãn lúc quét. Lần vừa quét: nhãn hiện tại (user vừa đổi tên thì thấy ngay)
  const labelOf = (hostId: string): string =>
    viewing ? (snapLabels[hostId] ?? hosts.find((h) => h.id === hostId)?.label ?? hostId) : (hosts.find((h) => h.id === hostId)?.label ?? snapLabels[hostId] ?? hostId)
  // Máy có bản vá bảo mật lên đầu, rồi tới máy nhiều bản cập nhật nhất
  const critOf = (r: HostUpdatesDto): number => r.updates.filter((u) => u.security && u.severity === 'critical').length
  const ordered = [...results].sort((a, b) => {
    const secA = a.updates.filter((u) => u.security).length
    const secB = b.updates.filter((u) => u.security).length
    return critOf(b) - critOf(a) || secB - secA || b.updates.length - a.updates.length || labelOf(a.hostId).localeCompare(labelOf(b.hostId))
  })
  const fleet = summarizeFleet(results)
  const risk = fleetRisk(results)
  // "Chưa rõ mức" chỉ thêm cột khi thật sự có — apt luôn rơi vào đây
  const riskLevels = SEVERITY_LEVELS.filter((l) => l !== 'unknown' || risk.bySeverity.unknown > 0)
  const lastScan = results.reduce((m, r) => Math.max(m, r.scannedAt ?? 0), 0)
  const scannedIds = new Set(results.map((r) => r.hostId))
  const waiting = hosts.filter((h) => selected.has(h.id) && !scannedIds.has(h.id))
  const pickTile = (hostId: string): void => {
    setFocusId(hostId)
    cards.current.get(hostId)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  /**
   * Thanh thao tác GHIM Ở ĐÁY (nằm ngoài vùng cuộn): kết quả dài hàng nghìn dòng CVE, để nút "Quét
   * lại" ở cuối nội dung thì không ai thấy — đó chính là lỗi "quét một lần rồi hết đường quét tiếp".
   */
  const flash = (msg: string): void => {
    setNotice(msg)
    window.setTimeout(() => setNotice(null), 3000)
  }
  const exportAt = viewing?.createdAt ?? Math.max(0, ...results.map((r) => r.scannedAt ?? 0))
  const [building, setBuilding] = useState(false)
  /** Ngôn ngữ của file báo cáo (người nhận có thể không dùng cùng ngôn ngữ với app); mặc định theo app. */
  const [reportLang, setReportLang] = useState<'vi' | 'en' | 'ja'>(lang)
  const saveFile = (name: string, mime: string, body: string, bom = false): void => {
    const blob = new Blob(bom ? ['\uFEFF', body] : [body], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  /** Mô tả CVE nằm trên từng máy (đọc qua SSH): chỉ lấy cho vài máy đáng lo nhất, có trần thời gian, lỗi thì bỏ qua — báo cáo vẫn đầy đủ, chỉ thiếu cột mô tả. */
  const fetchDescriptions = async (): Promise<Record<string, Record<string, string>>> => {
    const out: Record<string, Record<string, string>> = {}
    if (typeof window.infra.diag.cveInfo !== 'function') return out
    const targets = results
      .filter((r) => !r.error && (r.vulns?.length ?? 0) > 0)
      .sort((a, b) => (b.vulns ?? []).filter((v) => v.severity === 'critical').length - (a.vulns ?? []).filter((v) => v.severity === 'critical').length)
      .slice(0, 8)
    const deadline = Date.now() + 90_000
    const queue = [...targets]
    const worker = async (): Promise<void> => {
      for (let r = queue.shift(); r && Date.now() < deadline; r = queue.shift()) {
        try {
          const info = await Promise.race([window.infra.diag.cveInfo(r.hostId, r.manager), new Promise<never>((_, rej) => window.setTimeout(() => rej(new Error('timeout')), Math.max(1000, deadline - Date.now())))])
          if (!info.error) out[r.hostId] = info.descriptions
        } catch {
          /* bỏ qua: thiếu mô tả không làm hỏng báo cáo */
        }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    return out
  }
  const exportReport = async (kind: 'html' | 'md'): Promise<void> => {
    if (building) return
    setBuilding(true)
    try {
      const descriptions = await fetchDescriptions()
      const model = buildReportModel({ rows: results, labelOf, generatedAt: Date.now(), descriptions })
      const tr = (k: string, p?: Record<string, string | number>): string => translate(reportLang, k as I18nKey, p)
      const day = new Date(model.generatedAt).toISOString().slice(0, 10)
      const who = results.length === 1 ? labelOf(results[0]!.hostId).replace(/[^\w.-]+/g, '_') : 'fleet'
      if (kind === 'html') saveFile(`patch-report-${who}-${day}.html`, 'text/html;charset=utf-8', reportToHtml(model, tr, reportLang))
      else saveFile(`patch-report-${who}-${day}.md`, 'text/markdown;charset=utf-8', reportToMarkdown(model, tr), true)
      flash(t('pkg.exp.reportSaved'))
    } finally {
      setBuilding(false)
    }
  }
  const downloadCsv = (): void => {
    saveFile(`patch-scan-${new Date(exportAt || Date.now()).toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8', scanToCsv(results, labelOf), true)
    flash(t('pkg.exp.saved'))
  }
  // Bản đang hiện đã lưu (hoặc đang xem bản cũ) → so được với bản ngay trước nó trong lịch sử
  const currentId = viewing?.id ?? (saveState === 'saved' ? history[0]?.id : undefined)
  const currentIdx = currentId ? history.findIndex((h) => h.id === currentId) : -1
  const previous = currentIdx >= 0 ? history[currentIdx + 1] : undefined

  const footer =
    view === 'compare' ? (
      <div className="flex items-center gap-2">
        <Button type="button" onClick={() => setView(results.length > 0 ? 'results' : 'history')}>
          ←
        </Button>
      </div>
    ) : view === 'results' ? (
      <div className="flex flex-wrap items-center gap-2" data-scan-toolbar>
        <Button type="button" disabled={busy} onClick={() => setView('pick')}>
          {t('pkg.back')}
        </Button>
        <Button type="button" disabled={busy} onClick={() => void openHistory()}>
          {t('pkg.hist.title')}
          {history.length > 0 ? ` (${history.length})` : ''}
        </Button>
        <Select
          value={reportLang}
          disabled={building}
          title={t('pkg.exp.lang')}
          aria-label={t('pkg.exp.lang')}
          onChange={(e) => setReportLang(e.target.value as 'vi' | 'en' | 'ja')}
          className="!w-auto"
        >
          <option value="vi">Tiếng Việt</option>
          <option value="en">English</option>
          <option value="ja">日本語</option>
        </Select>
        <Button type="button" disabled={busy || building || results.length === 0} onClick={() => void exportReport('html')}>
          {building ? t('pkg.exp.building') : t('pkg.exp.html')}
        </Button>
        <Button type="button" disabled={busy || building || results.length === 0} onClick={() => void exportReport('md')}>
          {t('pkg.exp.mdReport')}
        </Button>
        <Button type="button" disabled={busy || results.length === 0} onClick={downloadCsv}>
          {t('pkg.exp.csv')}
        </Button>
        <Button type="button" disabled={busy || !previous || !currentId} title={previous ? undefined : t('pkg.cmp.noPrev')} onClick={() => currentId && previous && void openCompare(currentId, previous.id)}>
          {t('pkg.cmp.btn')}
        </Button>
        <span className="min-w-0 flex-1" />
        {notice && <span className="text-success text-[11px]">{notice}</span>}
        {saveState === 'saved' && <span className="text-success text-[11px]">{t('pkg.hist.saved')}</span>}
        {saveState === 'unsaved' && <span className="text-warning text-[11px]">{t('pkg.hist.unsaved')}</span>}
        <Button variant="primary" disabled={busy || results.length === 0} onClick={rescanCurrent}>
          {busy ? t('pkg.scanning', { done, total: selected.size }) : t('pkg.rescan')}
        </Button>
      </div>
    ) : view === 'pick' ? (
      <div className="flex flex-wrap items-center gap-2" data-pick-toolbar>
        {/* Chọn cả fleet vẫn làm được, nhưng phải là một hành động CÓ Ý */}
        <Button type="button" disabled={busy || hosts.length === 0} onClick={() => setSelected(new Set(hosts.map((h) => h.id)))}>
          {t('pkg.selectAll', { n: hosts.length })}
        </Button>
        <Button type="button" disabled={busy || selected.size === 0} onClick={() => setSelected(new Set())}>
          {t('pkg.selectNone')}
        </Button>
        <span className="text-muted text-xs">{t('pkg.selected', { n: selected.size })}</span>
        <span className="min-w-0 flex-1" />
        {history.length > 0 && (
          <Button type="button" disabled={busy} onClick={() => void openHistory()}>
            {t('pkg.hist.open', { n: history.length })}
          </Button>
        )}
        <Button variant="primary" disabled={busy || selected.size === 0} onClick={() => void scan()}>
          {busy ? t('pkg.scanning', { done, total: selected.size }) : selected.size === 0 ? t('pkg.pickHosts') : t('pkg.scan', { n: selected.size })}
        </Button>
      </div>
    ) : undefined

  return (
    <ModalOrPanel
      embedded={embedded}
      footer={footer}
      title={t('pkg.title')}
    >
      {/* Quét cả fleet mất vài phút — trong tab thì dùng hết chiều rộng cho danh sách kết quả */}
      <div className="w-full">
        <p className="text-muted mb-2 text-xs leading-relaxed">{t('pkg.desc')}</p>

        {view === 'history' ? (
          <HistoryList
            t={t}
            list={history}
            msg={histMsg}
            confirmClear={confirmClear}
            onBack={() => setView(results.length > 0 ? 'results' : 'pick')}
            onOpen={(id) => void openScan(id)}
            onCompare={(id, olderId) => void openCompare(id, olderId)}
            onDelete={(id) => void deleteScan(id)}
            onClear={() => void clearHistory()}
          />
        ) : view === 'compare' && compare ? (
          <CompareScans t={t} data={compare} labelOf={(id) => compare.newer.labelOf[id] ?? compare.older.labelOf[id] ?? hosts.find((h) => h.id === id)?.label ?? id} />
        ) : view === 'pick' ? (
          <HostPicker t={t} hosts={hosts} groups={groups} selected={selected} last={lastByHost} onSelect={selectMany} />
        ) : (
          <>
            {viewing && (
              <div className="border-warning/50 bg-warning/10 text-warning mb-2 rounded border px-3 py-1.5 text-[11px] leading-relaxed" data-viewing-old>
                {t('pkg.hist.viewing', { time: new Date(viewing.createdAt).toLocaleString(), n: results.length })}
              </div>
            )}

            {/* Tình hình cả fleet ĐẶT TRƯỚC danh sách máy: câu hỏi đầu tiên là "có gấp không",
                câu "máy nào" chỉ đến sau đó */}
            <div className="border-edge bg-hover mb-2 rounded border px-3 py-2" data-fleet-band>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <div className="text-content min-w-0 flex-1 text-xs font-medium">
                  {t('pkg.fleetLine', { scanned: fleet.scanned, need: fleet.needPatch, clean: fleet.clean })}
                  {fleet.failed > 0 && <span className="text-danger"> · {t('pkg.fleetFailed', { n: fleet.failed })}</span>}
                </div>
                {/* Ba ô số liệu bên phải: CVE · gói · lần quét gần nhất */}
                {risk.basis === 'cve' && risk.total > 0 && (
                  <div className="border-danger/50 bg-danger/10 text-danger shrink-0 rounded-lg border px-3 py-1" data-stat="cves">
                    <div className="text-base leading-5 font-semibold tabular-nums">{risk.total}</div>
                    <div className="text-[10px]">CVE</div>
                  </div>
                )}
                {fleet.securityPackages > 0 && (
                  <div className="border-edge bg-input text-content shrink-0 rounded-lg border px-3 py-1" data-stat="security">
                    <div className="text-base leading-5 font-semibold tabular-nums">{fleet.securityPackages}</div>
                    <div className="text-subtle text-[10px]">{t('pkg.security', { n: '' }).trim()}</div>
                  </div>
                )}
                {lastScan > 0 && (
                  <div className="border-edge bg-input text-content shrink-0 rounded-lg border px-3 py-1" data-stat="last">
                    <div className="text-subtle text-[10px]">{t('pkg.lastScan', { time: '' }).replace(/[:：]\s*$/, '')}</div>
                    <div className="text-[11px] leading-4 font-medium">{new Date(lastScan).toLocaleString()}</div>
                  </div>
                )}
              </div>
              {fleet.criticalHosts > 0 && (
                <div className="text-danger mt-1 text-[11px] leading-relaxed font-semibold">{t('pkg.fleetCritical', { n: fleet.criticalHosts })}</div>
              )}
              {fleet.securityHosts > 0 && (
                <div className="text-danger mt-1 text-[11px] leading-relaxed">
                  {t('pkg.fleetSecurity', { hosts: fleet.securityHosts, pkgs: fleet.securityPackages })}
                </div>
              )}
              {fleet.rebootHosts > 0 && (
                <div className="text-warning mt-0.5 text-[11px] leading-relaxed">
                  {t('pkg.fleetReboot', { n: fleet.rebootHosts })}
                </div>
              )}
              {fleet.securityHosts === 0 && fleet.needPatch > 0 && (
                <div className="text-muted mt-1 text-[11px] leading-relaxed">{t('pkg.fleetNoSecurity')}</div>
              )}
            </div>

            {/* Hai con số đầu tiên phải nhìn: bao nhiêu gói phải vá, và các lỗ hổng gấp tới đâu */}
            {fleet.scanned > fleet.failed && (
              <div className="mb-2 grid grid-cols-[minmax(150px,1fr)_3fr] items-stretch gap-2" data-risk-row>
                <div className="border-edge bg-input rounded border px-3 py-2">
                  <div className="text-muted text-[11px] font-medium">{t('pkg.needTile')}</div>
                  <div className={`text-2xl leading-8 font-semibold tabular-nums ${fleet.packages > 0 ? 'text-content' : 'text-success'}`}>
                    {fleet.packages}
                  </div>
                  <div className="text-subtle text-[10px]">{t('pkg.packagesOn', { hosts: fleet.needPatch })}</div>
                </div>
                <div className="border-edge bg-input rounded border px-3 py-2">
                  <div className="text-muted mb-1 text-[11px] font-medium">{t('pkg.riskTitle')}</div>
                  <div className={`grid gap-1.5 ${riskLevels.length === 5 ? 'grid-cols-5' : 'grid-cols-4'}`}>
                    {riskLevels.map((l) => (
                      <div key={l} className={`rounded border px-2 py-1 ${RISK_BOX[l]}`} data-risk={l}>
                        <div className="text-lg leading-6 font-semibold tabular-nums">{risk.bySeverity[l]}</div>
                        <div className="truncate text-[10px]">{t(SEVERITY_KEY[l])}</div>
                      </div>
                    ))}
                  </div>
                  <div className="text-subtle mt-1 text-[10px] leading-relaxed">{t(risk.basis === 'cve' ? 'pkg.riskByCve' : 'pkg.riskByPkg')}</div>
                </div>
              </div>
            )}

            {/* Cả fleet trong một cái nhìn: mỗi máy một ô, màu = mức đáng lo. Bấm ô để tới thẻ chi tiết.
                Quét đúng một máy thì lưới này chỉ lặp lại thẻ bên dưới → ẩn. */}
            <div className={`mb-2 grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-1.5 ${ordered.length === 1 && !busy ? 'hidden' : ''}`}>
              {ordered.map((row) => {
                const tone = patchTone(row)
                const security = row.updates.filter((u) => u.security).length
                return (
                  <button
                    key={row.hostId}
                    type="button"
                    title={row.error ?? t('pkg.gridHint')}
                    onClick={() => pickTile(row.hostId)}
                    className={`cursor-pointer rounded-md border px-2 py-1.5 text-left hover:brightness-110 ${TILE_CLASS[tone]} ${
                      focusId === row.hostId ? 'ring-accent-fg ring-1' : ''
                    }`}
                  >
                    <div className="text-content truncate text-[11px] font-medium">{labelOf(row.hostId)}</div>
                    <div className="flex items-baseline gap-1.5">
                      <span className={`text-lg leading-6 font-semibold tabular-nums ${TILE_NUMBER[tone]}`}>
                        {tone === 'error' ? '✕' : tone === 'clean' ? '✓' : row.updates.length}
                      </span>
                      <span className={`min-w-0 truncate text-[10px] ${TILE_NUMBER[tone]}`}>
                        {tone === 'error'
                          ? t('pkg.tileError')
                          : tone === 'clean'
                            ? t('pkg.tileClean')
                            : tone === 'security'
                              ? critOf(row) > 0
                                ? `${t('pkg.sev.critical')} ${critOf(row)}`
                                : t('pkg.security', { n: security })
                              : tone === 'reboot'
                                ? t('pkg.tileReboot')
                                : t('pkg.tilePending')}
                      </span>
                    </div>
                  </button>
                )
              })}
              {/* Máy đã chọn mà chưa tới lượt quét: vẫn có ô, để biết còn bao nhiêu máy nữa */}
              {busy &&
                waiting.map((h) => (
                  <div key={h.id} className="border-edge animate-pulse rounded-md border border-dashed px-2 py-1.5">
                    <div className="text-muted truncate text-[11px] font-medium">{h.label}</div>
                    <div className="text-subtle text-[10px] leading-6">{t('pkg.tileWaiting')}</div>
                  </div>
                ))}
            </div>

            <div className="mb-2">
              {ordered.map((row) => (
                <HostResultCard
                  key={row.hostId}
                  row={row}
                  label={labelOf(row.hostId)}
                  t={t}
                  focused={focusId === row.hostId}
                  autoLoadInfo={ordered.length === 1 && !busy}
                  cardRef={(el) => {
                    if (el) cards.current.set(row.hostId, el)
                    else cards.current.delete(row.hostId)
                  }}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </ModalOrPanel>
  )
}
