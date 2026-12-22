import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  RUNBOOK_LIBRARY,
  hostTagsMatch,
  type HostDto,
  type SecurityFindingDto,
  type SecurityFindingLevel,
  type SecurityScanDto
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { useWatcherStore } from '../stores/watcher'
import { Button, Modal } from './ui'
import { OpenInTabButton } from './OpenInTabButton'
import { HeaderWave } from './HeaderWave'
import { MonGlyph } from './MonitorGlyphs'
import { useT, type I18nKey } from '../i18n'

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const

/** Cùng số với `CONCURRENCY` ở main/ipc/security.ts — chỉ để hiển thị, main mới là nơi giới hạn thật. */
const PARALLEL = 4

const LEVEL_KEY: Record<SecurityFindingLevel, I18nKey> = {
  high: 'sec.level.high',
  medium: 'sec.level.medium',
  low: 'sec.level.low',
  info: 'sec.level.info'
}
const LEVEL_TINT: Record<SecurityFindingLevel, string> = {
  high: 'border-danger/50 bg-danger/10 text-danger',
  medium: 'border-warning/50 bg-warning/10 text-warning',
  low: 'border-edge bg-hover text-content',
  info: 'border-edge bg-hover text-subtle'
}

type View = 'cards' | 'list'
type Sort = 'severity' | 'score' | 'name'
const VIEW_KEY = 'infra.security.view'
const loadView = (): View => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'cards')

/** Lọc nhóm: tất cả · một nhóm · host không thuộc nhóm nào. */
type GroupFilter = { kind: 'all' } | { kind: 'none' } | { kind: 'group'; id: string }

/** Điểm → màu: 90+ xanh, 70+ vàng, dưới nữa đỏ. */
function scoreTone(score: number): string {
  return score >= 90 ? 'text-success' : score >= 70 ? 'text-warning' : 'text-danger'
}

/** Đếm số việc theo mức của một máy (bỏ `info` — đó là ghi nhận, không phải việc cần làm). */
function levelCounts(s: SecurityScanDto): { high: number; medium: number; low: number; todo: number } {
  let high = 0
  let medium = 0
  let low = 0
  for (const f of s.findings) {
    if (f.level === 'high') high += 1
    else if (f.level === 'medium') medium += 1
    else if (f.level === 'low') low += 1
  }
  return { high, medium, low, todo: high + medium + low }
}

/**
 * Vòng điểm của một máy: cung tròn dài theo điểm, màu theo cùng thang với con số trong thẻ.
 * Máy không quét được vẽ vòng đứt + dấu ✕ — KHÔNG vẽ điểm 0, vì "chưa biết" khác "tệ nhất".
 */
function ScoreRing({ score, ok, size = 44 }: { score: number; ok: boolean; size?: number }) {
  const r = 17
  const c = 2 * Math.PI * r
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" className={`shrink-0 ${ok ? scoreTone(score) : 'text-danger'}`} aria-hidden>
      <circle cx="22" cy="22" r={r} fill="none" stroke="var(--c-edge-strong)" strokeWidth="4" strokeDasharray={ok ? undefined : '3 4'} />
      {ok && (
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${(c * Math.max(0, Math.min(100, score))) / 100} ${c}`}
          transform="rotate(-90 22 22)"
        />
      )}
      <text x="22" y="26.5" textAnchor="middle" fontSize="13" fontWeight="600" fill="currentColor">
        {ok ? score : '✕'}
      </text>
    </svg>
  )
}

/** Thanh xếp chồng số việc theo mức (nghiêm trọng · nên xem · nhẹ). Không có việc nào thì xanh trọn thanh. */
function LevelBar({ high, medium, low }: { high: number; medium: number; low: number }) {
  if (high + medium + low === 0) return <div className="bg-success/70 h-1.5 w-full rounded-full" />
  return (
    <div className="bg-edge flex h-1.5 w-full gap-px overflow-hidden rounded-full">
      {high > 0 && <div className="bg-danger" style={{ flexGrow: high }} />}
      {medium > 0 && <div className="bg-warning" style={{ flexGrow: medium }} />}
      {low > 0 && <div className="bg-subtle" style={{ flexGrow: low }} />}
    </div>
  )
}

/** Ô số liệu ở hàng tổng kết sau khi quét. */
function StatTile({ icon, label, value, tone = 'text-content' }: { icon: ReactNode; label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="ui-card border-edge bg-input flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5">
      <span className={`bg-hover grid size-9 shrink-0 place-items-center rounded-lg ${tone}`}>{icon}</span>
      <div className="min-w-0">
        <div className={`truncate text-lg leading-tight font-semibold tabular-nums ${tone}`}>{value}</div>
        <div className="text-subtle truncate text-[11px]">{label}</div>
      </div>
    </div>
  )
}

/** Danh sách việc của MỘT máy, mỗi việc có nút sang sổ tay tương ứng (nếu có). */
function FindingList({ findings, onRunbook }: { findings: SecurityFindingDto[]; onRunbook: () => void }) {
  const t = useT()
  if (findings.length === 0) return <p className="text-subtle px-1 py-2 text-[11px]">{t('sec.noFindingsShown')}</p>
  return (
    <div className="divide-edge divide-y">
      {findings.map((f) => {
        const runbook = f.runbookId ? RUNBOOK_LIBRARY.find((r) => r.id === f.runbookId) : undefined
        return (
          <div key={f.id} className="flex items-start gap-3 py-2">
            <span className={`mt-0.5 w-24 shrink-0 rounded-md border px-1.5 py-0.5 text-center text-[10px] font-medium uppercase ${LEVEL_TINT[f.level]}`}>
              {t(LEVEL_KEY[f.level])}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-content text-xs leading-relaxed font-medium">{f.title}</div>
              {f.detail && <div className="text-subtle font-mono text-[10px] leading-relaxed break-all">{f.detail}</div>}
            </div>
            {runbook && (
              <button
                type="button"
                className="ui-pill text-accent inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 text-[11px] whitespace-nowrap"
                title={t('sec.openRunbook', { title: runbook.title })}
                onClick={onRunbook}
              >
                <MonGlyph id="book" size={13} />
                {t('sec.howTo')}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

/**
 * F38 — Kiểm an ninh nhanh cả fleet: tick host, quét bằng MỘT lệnh chỉ-đọc mỗi máy, mỗi máy một
 * điểm và danh sách việc cần làm; mỗi việc có nút mở **Sổ tay vận hành** tương ứng.
 *
 * Không có lệnh sửa nào chạy tự động — app chỉ đọc và chỉ đường, người làm là user (cùng lệ với
 * chẩn đoán replication và AI chẩn đoán).
 *
 * Hai dạng dùng chung một thân: popup (Modal có header/footer riêng) và tab công cụ (`embedded`).
 * Trạng thái online chỉ hiện khi uptime watcher đang bật — không có thì app KHÔNG biết, nên không vẽ.
 */
export function SecurityAuditModal({ onClose, embedded }: { onClose?: () => void; embedded?: boolean }) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const setModal = useUiStore((s) => s.setModal)
  const allHosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const watcherOn = useWatcherStore((s) => s.enabled)
  const statuses = useWatcherStore((s) => s.statuses)
  const hosts = useMemo(() => allHosts.filter((h) => h.protocol === 'ssh'), [allHosts])
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [seeded, setSeeded] = useState(false)
  const [scans, setScans] = useState<SecurityScanDto[]>([])
  const [lastScanAt, setLastScanAt] = useState<number | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [openHost, setOpenHost] = useState<string | null>(null)
  const [hideInfo, setHideInfo] = useState(true)
  const [query, setQuery] = useState('')
  const [groupFilter, setGroupFilter] = useState<GroupFilter>({ kind: 'all' })
  const [onlineOnly, setOnlineOnly] = useState(false)
  const [view, setView] = useState<View>(loadView)
  const [sort, setSort] = useState<Sort>('severity')
  const detailRef = useRef<HTMLDivElement>(null)
  /** Id lượt quét đang chạy (null = không có). Dừng/kết thúc thì đặt lại để kết quả muộn bị bỏ. */
  const activeScan = useRef<string | null>(null)

  // Lần đầu mở: tick sẵn mọi host SSH. Sau đó KHÔNG tự tick lại (user bỏ chọn là ý của user).
  useEffect(() => {
    if (seeded || hosts.length === 0) return
    setSeeded(true)
    setPicked(new Set(hosts.map((h) => h.id)))
  }, [seeded, hosts])

  useEffect(() => {
    // Chỉ nhận tiến độ của lượt quét ĐANG chạy: tiến độ muộn/lạc của lượt khác mà đặt `progress` thì
    // nút Quét xám vĩnh viễn (running = progress !== null) và không còn đường nào quét lại
    const off = window.infra.security.onProgress((p) => {
      if (p.scanId && p.scanId === activeScan.current) setProgress({ done: p.done, total: p.total })
    })
    return off
  }, [])

  const groupName = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const hostById = useMemo(() => new Map(hosts.map((h) => [h.id, h])), [hosts])
  const labelOf = (id: string): string => hostById.get(id)?.label ?? id

  /** Chỉ những nhóm thật sự có host SSH — chip rỗng chỉ làm rối. */
  const groupChips = useMemo(() => {
    const used = new Set(hosts.map((h) => h.groupId))
    return {
      groups: groups.filter((g) => used.has(g.id)).sort((a, b) => a.name.localeCompare(b.name)),
      hasUngrouped: used.has(null)
    }
  }, [hosts, groups])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return hosts.filter((h) => {
      if (groupFilter.kind === 'none' && h.groupId !== null) return false
      if (groupFilter.kind === 'group' && h.groupId !== groupFilter.id) return false
      if (onlineOnly && watcherOn && statuses[h.id]?.ok !== true) return false
      if (!q) return true
      return h.label.toLowerCase().includes(q) || h.hostname.toLowerCase().includes(q) || hostTagsMatch(h, q)
    })
  }, [hosts, query, groupFilter, onlineOnly, watcherOn, statuses])

  const pickedIds = hosts.filter((h) => picked.has(h.id)).map((h) => h.id)
  const running = progress !== null

  const toggle = (id: string): void =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  /** Chọn / bỏ chọn áp lên những máy ĐANG HIỆN (theo tìm kiếm + bộ lọc), không đụng máy bị lọc ẩn. */
  const pickVisible = (on: boolean): void =>
    setPicked((prev) => {
      const next = new Set(prev)
      for (const h of visible) {
        if (on) next.add(h.id)
        else next.delete(h.id)
      }
      return next
    })

  const ordered = useMemo(() => {
    const name = (s: SecurityScanDto): string => hostById.get(s.hostId)?.label ?? s.hostId
    return [...scans].sort((a, b) => {
      if (sort === 'name') return name(a).localeCompare(name(b))
      if (a.ok !== b.ok) return a.ok ? 1 : -1 // host lỗi lên đầu: cần biết là chưa quét được
      if (sort === 'severity') {
        const ca = levelCounts(a)
        const cb = levelCounts(b)
        if (ca.high !== cb.high) return cb.high - ca.high
        if (ca.medium !== cb.medium) return cb.medium - ca.medium
      }
      if (a.score !== b.score) return a.score - b.score // điểm thấp trước
      return name(a).localeCompare(name(b))
    })
  }, [scans, hostById, sort])

  const scan = async (): Promise<void> => {
    if (pickedIds.length === 0) return
    if (activeScan.current) return
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    activeScan.current = id
    setProgress({ done: 0, total: pickedIds.length })
    setScans([])
    setOpenHost(null)
    try {
      const res = await window.infra.security.scan(pickedIds, id)
      // Đã bấm Dừng (activeScan đã bị đặt lại): kết quả dừng dở vẫn hiện, nhưng không ghi đè lượt mới
      if (activeScan.current === id || activeScan.current === null) {
        setScans(res)
        setLastScanAt(Date.now())
      }
    } catch (err) {
      console.error('[security] scan failed:', err)
    } finally {
      if (activeScan.current === id) activeScan.current = null
      setProgress(null)
    }
  }

  /** Dừng giữa chừng: giữ lại kết quả các máy đã xong, nút Quét dùng lại được ngay. */
  const stopScan = (): void => {
    const id = activeScan.current
    if (!id) return
    void window.infra.security.cancel(id)
  }

  /** Tổng theo mức để có một dòng kết luận: "3 nghiêm trọng, 5 nên xem". */
  const totals = useMemo(() => {
    const out: Record<SecurityFindingLevel, number> = { high: 0, medium: 0, low: 0, info: 0 }
    for (const s of scans) for (const f of s.findings) out[f.level] += 1
    return out
  }, [scans])

  const stats = useMemo(() => {
    let withFindings = 0
    let clean = 0
    let failed = 0
    for (const s of scans) {
      if (!s.ok) failed += 1
      else if (levelCounts(s).todo > 0) withFindings += 1
      else clean += 1
    }
    return { withFindings, clean, failed }
  }, [scans])

  const openRunbook = (): void => setModal('runbooks')
  const changeView = (v: View): void => {
    setView(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* mất persist thì thôi */
    }
  }
  const shown = (s: SecurityScanDto): SecurityFindingDto[] => (hideInfo ? s.findings.filter((f) => f.level !== 'info') : s.findings)
  const time = (ms: number): string => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })

  const pickTile = (hostId: string): void => {
    setOpenHost((cur) => (cur === hostId ? null : hostId))
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }

  const titleBlock = (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="shield" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('sec.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('sec.subtitle')}</div>
      </div>
    </div>
  )

  // ---- Chọn máy ------------------------------------------------------------------------------
  const chip = (active: boolean, label: string, onClick: () => void, key?: string): ReactNode => (
    <button key={key} type="button" aria-pressed={active} onClick={onClick} className="ui-pill px-2.5 py-0.5 text-[11px]">
      {label}
    </button>
  )

  const machines = (
    <section className="ui-card border-edge bg-elevated @container flex min-w-0 flex-col gap-2.5 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <MonGlyph id="server" size={16} className="text-accent" />
        <span className="text-content text-sm font-semibold">{t('sec.machines')}</span>
        <span className="bg-hover text-muted rounded-full px-2 py-0.5 text-[10px] tabular-nums">
          {t('sec.selected', { n: pickedIds.length, total: hosts.length })}
        </span>
        <span className="flex-1" />
        <label className="ui-field border-edge-strong bg-input focus-within:border-accent flex w-full items-center gap-1.5 rounded-md border px-2 py-1 @md:w-56">
          <MonGlyph id="search" size={13} className="text-subtle" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('sec.searchPh')}
            className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className="text-accent hover:text-content text-[11px] font-medium" onClick={() => pickVisible(true)}>
          {t('sec.selectAll')}
        </button>
        <span className="text-subtle text-[11px]">·</span>
        <button type="button" className="text-muted hover:text-content text-[11px]" onClick={() => pickVisible(false)}>
          {t('sec.selectNone')}
        </button>
        <span className="bg-edge mx-1 h-4 w-px" />
        {watcherOn && chip(onlineOnly, t('sec.onlineOnly'), () => setOnlineOnly((v) => !v))}
        {(groupChips.groups.length > 0 || groupChips.hasUngrouped) && (
          <>
            {chip(groupFilter.kind === 'all', t('sec.allGroups'), () => setGroupFilter({ kind: 'all' }))}
            {groupChips.groups.map((g) =>
              chip(
                groupFilter.kind === 'group' && groupFilter.id === g.id,
                g.name,
                () => setGroupFilter({ kind: 'group', id: g.id }),
                g.id
              )
            )}
            {groupChips.groups.length > 0 &&
              groupChips.hasUngrouped &&
              chip(groupFilter.kind === 'none', t('sec.noGroup'), () => setGroupFilter({ kind: 'none' }))}
          </>
        )}
      </div>

      <div className="ui-well border-edge bg-input max-h-72 min-h-24 overflow-y-auto rounded-lg border p-1">
        {hosts.length === 0 ? (
          <p className="text-subtle px-2 py-6 text-center text-xs italic">{t('sec.noHosts')}</p>
        ) : visible.length === 0 ? (
          <p className="text-subtle px-2 py-6 text-center text-xs">{t('sec.noMatch')}</p>
        ) : (
          <div className="grid grid-cols-1 gap-0.5 @xl:grid-cols-2">
            {visible.map((h) => (
              <HostRow
                key={h.id}
                host={h}
                checked={picked.has(h.id)}
                onToggle={() => toggle(h.id)}
                group={h.groupId ? groupName.get(h.groupId) : undefined}
                status={watcherOn ? (statuses[h.id]?.ok ?? null) : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )

  // ---- Cấu hình quét + nút Quét ---------------------------------------------------------------
  const feats: I18nKey[] = ['sec.feat1', 'sec.feat2', 'sec.feat3', 'sec.feat4']
  const scanPanel = (
    <section className="ui-card border-edge bg-elevated flex min-w-0 flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center gap-3">
        <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/30 text-accent grid size-14 shrink-0 place-items-center rounded-2xl border">
          <MonGlyph id="shield" size={30} />
        </span>
        <div className="min-w-0">
          <div className="text-content text-sm font-semibold">{t('sec.scanTitle')}</div>
          <div className="text-subtle text-[11px]">{t('sec.parallel', { n: PARALLEL })}</div>
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {feats.map((k) => (
          <li key={k} className="text-muted flex items-start gap-2 text-xs leading-relaxed">
            <MonGlyph id="check" size={14} className="text-success mt-0.5" />
            <span>{t(k)}</span>
          </li>
        ))}
      </ul>
      <span className="flex-1" />
      {running && progress && (
        <div className="bg-edge h-1.5 w-full overflow-hidden rounded-full">
          <div
            className="bg-accent h-full rounded-full transition-[width] duration-300"
            style={{ width: `${progress.total > 0 ? (progress.done / progress.total) * 100 : 0}%` }}
          />
        </div>
      )}
      <Button
        variant="primary"
        className="ui-mon-start inline-flex w-full items-center justify-center gap-2"
        disabled={running || pickedIds.length === 0}
        onClick={() => void scan()}
      >
        <MonGlyph id={running ? 'refresh' : 'play'} size={15} className={running ? 'animate-spin' : ''} />
        {running && progress ? t('sec.scanning', { done: progress.done, total: progress.total }) : t('sec.scan', { n: pickedIds.length })}
      </Button>
      {running && (
        <Button type="button" className="inline-flex w-full items-center justify-center gap-2" onClick={stopScan} data-sec-stop>
          {t('sec.stop')}
        </Button>
      )}
      <button
        type="button"
        className="text-muted hover:text-content inline-flex items-center justify-center gap-1.5 text-[11px]"
        onClick={openRunbook}
      >
        <MonGlyph id="book" size={13} />
        {t('sec.openRunbooks')}
      </button>
    </section>
  )

  // ---- Kết quả --------------------------------------------------------------------------------
  const openScan = openHost ? scans.find((s) => s.hostId === openHost) : undefined
  const results =
    scans.length === 0 ? (
      // Popup chưa quét: footer đã nhắc 'chọn máy rồi bấm Quét', không cần thêm một ô trống nói lại.
      !embedded && !running ? null : (
      <div className="border-edge-strong text-subtle flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center text-xs">
        <MonGlyph id={running ? 'refresh' : 'shield'} size={26} className={`text-accent/70 ${running ? 'animate-spin' : ''}`} />
        {running && progress ? t('sec.scanning', { done: progress.done, total: progress.total }) : t('sec.empty')}
      </div>
      )
    ) : (
      <>
        <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-5">
          <StatTile icon={<MonGlyph id="server" size={18} />} label={t('sec.statScanned')} value={scans.length} tone="text-accent" />
          <StatTile icon={<MonGlyph id="warn" size={18} />} label={t('sec.statFindings')} value={stats.withFindings} tone={stats.withFindings > 0 ? 'text-warning' : 'text-content'} />
          <StatTile icon={<MonGlyph id="check" size={18} />} label={t('sec.statClean')} value={stats.clean} tone="text-success" />
          <StatTile icon={<MonGlyph id="x" size={18} />} label={t('sec.statFailed')} value={stats.failed} tone={stats.failed > 0 ? 'text-danger' : 'text-content'} />
          <StatTile icon={<MonGlyph id="clock" size={18} />} label={t('sec.statLast')} value={lastScanAt ? time(lastScanAt) : '—'} />
        </div>

        <section className="ui-card border-edge bg-elevated flex flex-col gap-3 rounded-xl border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-content text-sm font-semibold">{t('sec.results')}</span>
            {(['high', 'medium', 'low'] as const).map((lvl) =>
              totals[lvl] > 0 ? (
                <span key={lvl} className={`rounded-full border px-2 py-0.5 text-[11px] ${LEVEL_TINT[lvl]}`}>
                  {totals[lvl]} {t(LEVEL_KEY[lvl])}
                </span>
              ) : null
            )}
            {totals.high === 0 && totals.medium === 0 && (
              <span className="text-success inline-flex items-center gap-1 text-[11px]">
                <MonGlyph id="check" size={13} />
                {t('sec.allClear')}
              </span>
            )}
            <span className="flex-1" />
            <label className="text-muted flex cursor-pointer items-center gap-1.5 text-[11px]">
              <input type="checkbox" checked={hideInfo} onChange={(e) => setHideInfo(e.target.checked)} className="accent-accent" />
              {t('sec.hideInfo')}
            </label>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              aria-label={t('sec.sortBy')}
              className="ui-field border-edge-strong bg-input text-content focus:border-accent rounded-md border px-2 py-1 text-[11px] outline-none"
            >
              <option value="severity">{t('sec.sortSeverity')}</option>
              <option value="score">{t('sec.sortScore')}</option>
              <option value="name">{t('sec.sortName')}</option>
            </select>
            <div className="flex gap-1">
              {(['cards', 'list'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => changeView(v)}
                  className="ui-pill inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px]"
                >
                  <MonGlyph id={v === 'cards' ? 'grid' : 'list'} size={13} />
                  {t(v === 'cards' ? 'sec.viewCards' : 'sec.viewList')}
                </button>
              ))}
            </div>
          </div>

          {view === 'cards' ? (
            <>
              {/* Cả fleet trong một cái nhìn: mỗi máy một vòng điểm, máy yếu nhất đứng đầu. Bấm để xem việc của nó. */}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2">
                {ordered.map((s) => {
                  const c = levelCounts(s)
                  const open = openHost === s.hostId
                  return (
                    <button
                      key={s.hostId}
                      type="button"
                      title={s.ok ? t('sec.gridHint') : (s.error ?? '')}
                      aria-pressed={open}
                      onClick={() => pickTile(s.hostId)}
                      className={`bg-input hover:bg-hover flex cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left ${
                        open ? 'border-accent ring-accent/30 ring-2' : !s.ok || c.high > 0 ? 'border-danger/60' : 'border-edge'
                      }`}
                    >
                      <ScoreRing score={s.score} ok={s.ok} />
                      <div className="min-w-0 flex-1">
                        <div className="text-content truncate text-xs font-medium">{labelOf(s.hostId)}</div>
                        {s.ok ? (
                          <>
                            <div className="my-1">
                              <LevelBar high={c.high} medium={c.medium} low={c.low} />
                            </div>
                            <div className="text-subtle truncate text-[10px]">{c.todo > 0 ? t('sec.nFindings', { n: c.todo }) : t('sec.clean')}</div>
                          </>
                        ) : (
                          <div className="text-danger truncate text-[10px]">{t('sec.tileFailed')}</div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
              <div ref={detailRef}>
                {openScan ? (
                  <div className="border-accent/50 bg-input rounded-xl border px-3 py-2">
                    <div className="border-edge flex items-center gap-2 border-b pb-2">
                      <MonGlyph id="server" size={15} className="text-accent" />
                      <span className="text-content min-w-0 flex-1 truncate text-xs font-semibold">{labelOf(openScan.hostId)}</span>
                      <span className="text-subtle text-[10px]">{time(openScan.collectedAt)}</span>
                    </div>
                    {openScan.ok ? (
                      <FindingList findings={shown(openScan)} onRunbook={openRunbook} />
                    ) : (
                      <p className="text-danger py-2 text-[11px]">{openScan.error}</p>
                    )}
                  </div>
                ) : (
                  <p className="text-subtle text-center text-[11px]">{t('sec.pickTile')}</p>
                )}
              </div>
            </>
          ) : (
            <ResultTable
              rows={ordered}
              openHost={openHost}
              onToggle={(id) => setOpenHost((cur) => (cur === id ? null : id))}
              hostOf={(id) => hostById.get(id)}
              shown={shown}
              time={time}
              onRunbook={openRunbook}
            />
          )}
        </section>
      </>
    )

  const body = (
    <div className="@container flex flex-col gap-3 py-1">
      <div className="ui-well border-accent/30 bg-accent-soft/15 flex items-start gap-3 rounded-xl border px-4 py-3">
        <MonGlyph id="info" size={20} className="text-accent mt-0.5 shrink-0" />
        <p className="text-muted text-xs leading-relaxed">{t('sec.hint')}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-[minmax(0,1.7fr)_minmax(250px,1fr)]">
        {machines}
        {scanPanel}
      </div>
      {results}
    </div>
  )

  if (embedded) {
    return (
      // Tab công cụ đã có thanh tiêu đề riêng (ToolTabView) — không vẽ titleBlock lần nữa.
      <div className="@container min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {body}
      </div>
    )
  }

  const header = (
    <div className="pr-4">
      {titleBlock}
      <HeaderWave className="!left-auto !w-1/2 right-0" />
    </div>
  )
  const footer = (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <span className="text-content inline-flex items-center gap-1.5 font-medium tabular-nums">
        <MonGlyph id="check" size={14} className="text-accent" />
        {t('sec.selected', { n: pickedIds.length, total: hosts.length })}
      </span>
      <span className="bg-edge h-4 w-px" />
      <span className="text-muted inline-flex items-center gap-1.5">
        <MonGlyph id="layers" size={14} className="text-subtle" />
        {t('sec.parallel', { n: PARALLEL })}
      </span>
      <span className="flex-1" />
      <span className="text-subtle inline-flex items-center gap-1.5">
        <MonGlyph id="info" size={13} />
        {scans.length > 0 ? t('sec.footerDone') : t('sec.empty')}
      </span>
    </div>
  )
  return (
    <Modal
      title={t('sec.title')}
      header={header}
      footer={footer}
      width="w-[min(1100px,94vw)]"
      onClose={onClose}
      headerExtra={<OpenInTabButton kind="security" onDone={onClose} />}
    >
      {body}
    </Modal>
  )
}

/** Một dòng máy trong danh sách chọn. `status`: undefined = watcher tắt (không biết), null = chưa có kết quả. */
function HostRow({
  host,
  checked,
  onToggle,
  group,
  status
}: {
  host: HostDto
  checked: boolean
  onToggle: () => void
  group?: string
  status?: boolean | null
}) {
  const t = useT()
  return (
    <label
      className={`hover:bg-hover flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 ${checked ? 'bg-accent-soft/20' : ''}`}
    >
      <input type="checkbox" checked={checked} onChange={onToggle} className="accent-accent shrink-0" />
      <span className="bg-hover text-accent grid size-7 shrink-0 place-items-center rounded-md">
        <MonGlyph id="server" size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-content block truncate text-xs font-medium">{host.label}</span>
        <span className="text-subtle block truncate font-mono text-[10px]">{host.hostname}</span>
      </span>
      {status !== undefined && (
        <span
          className={`inline-flex shrink-0 items-center gap-1 text-[10px] ${
            status === true ? 'text-success' : status === false ? 'text-danger' : 'text-subtle'
          }`}
        >
          <span className={`size-1.5 rounded-full ${status === true ? 'bg-success' : status === false ? 'bg-danger' : 'bg-subtle'}`} />
          {t(status === true ? 'sec.online' : status === false ? 'sec.offline' : 'sec.statusUnknown')}
        </span>
      )}
      {group && <span className="bg-hover text-muted max-w-24 shrink-0 truncate rounded px-1.5 py-0.5 text-[10px]">{group}</span>}
    </label>
  )
}

/** Dạng bảng: mỗi máy một dòng, bấm để bung các việc ngay dưới dòng đó. */
function ResultTable({
  rows,
  openHost,
  onToggle,
  hostOf,
  shown,
  time,
  onRunbook
}: {
  rows: SecurityScanDto[]
  openHost: string | null
  onToggle: (id: string) => void
  hostOf: (id: string) => HostDto | undefined
  shown: (s: SecurityScanDto) => SecurityFindingDto[]
  time: (ms: number) => string
  onRunbook: () => void
}) {
  const t = useT()
  const cols = 'grid grid-cols-[52px_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.2fr)_96px_64px_20px] items-center gap-3'
  return (
    <div className="border-edge overflow-hidden rounded-xl border">
      <div className={`${cols} bg-hover text-subtle px-3 py-2 text-[10px] font-medium tracking-wide uppercase`}>
        <span>{t('sec.colScore')}</span>
        <span>{t('sec.colServer')}</span>
        <span>{t('sec.colAddress')}</span>
        <span>{t('sec.colFindings')}</span>
        <span>{t('sec.colStatus')}</span>
        <span>{t('sec.colTime')}</span>
        <span />
      </div>
      {rows.map((s) => {
        const host = hostOf(s.hostId)
        const c = levelCounts(s)
        const open = openHost === s.hostId
        return (
          <div key={s.hostId} className="border-edge border-t">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => onToggle(s.hostId)}
              className={`${cols} hover:bg-hover w-full px-3 py-2 text-left ${open ? 'bg-accent-soft/15' : ''}`}
            >
              <ScoreRing score={s.score} ok={s.ok} size={36} />
              <span className="text-content truncate text-xs font-medium">{host?.label ?? s.hostId}</span>
              <span className="text-subtle truncate font-mono text-[10px]">{host?.hostname ?? ''}</span>
              {s.ok ? (
                <span className="flex min-w-0 items-center gap-2">
                  <span className="w-20 shrink-0">
                    <LevelBar high={c.high} medium={c.medium} low={c.low} />
                  </span>
                  <span className="text-muted truncate text-[11px]">{c.todo > 0 ? t('sec.nFindings', { n: c.todo }) : t('sec.clean')}</span>
                </span>
              ) : (
                <span className="text-danger truncate text-[11px]" title={s.error ?? ''}>
                  {s.error}
                </span>
              )}
              <span
                className={`justify-self-start rounded-full border px-2 py-0.5 text-[10px] ${
                  s.ok ? 'border-success/40 bg-success/10 text-success' : 'border-danger/40 bg-danger/10 text-danger'
                }`}
              >
                {s.ok ? t('sec.stScanned') : t('sec.tileFailed')}
              </span>
              <span className="text-subtle text-[11px] tabular-nums">{time(s.collectedAt)}</span>
              <MonGlyph id={open ? 'down' : 'chevron'} size={14} className="text-subtle" />
            </button>
            {open && (
              <div className="border-edge bg-input border-t px-4 py-1">
                {s.ok ? <FindingList findings={shown(s)} onRunbook={onRunbook} /> : <p className="text-danger py-2 text-[11px]">{s.error}</p>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
