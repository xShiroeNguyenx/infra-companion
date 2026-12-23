import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  INV_WARN,
  VERSION_KEYS,
  agoParts,
  diffFacts,
  emptyFacts,
  filterFactsRows,
  formatMb,
  formatUptime,
  inventoryChips,
  inventoryHealth,
  inventoryRole,
  inventoryTotals,
  osFamily,
  type FactChange,
  type HostDto,
  type HostFactsDto,
  type InvChip,
  type InvHealth,
  type InvRole,
  type InvStatus,
  type InventoryRowDto
} from '@infra/shared'
import { MultiHostPicker } from './MultiHostPicker'
import { useDataStore } from '../stores/data'
import { useInventoryStore } from '../stores/inventory'
import { useMonitorStore } from '../stores/monitor'
import { useSettingsStore } from '../stores/settings'
import { useTabsStore } from '../stores/tabs'
import { useToastsStore } from '../stores/toasts'
import { Button, ModalOrPanel, Select, TextInput } from './ui'
import { RoleIcon, ServerArt } from './inventory/ServerArt'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const
const PAGE_SIZE = 15
/** Trạng thái "Thu x phút trước" và độ cũ của số Monitoring tính lại theo nhịp này. */
const TICK_MS = 30_000
const LS_VIEW = 'inv.view'

const STATUS_ORDER: readonly InvStatus[] = ['online', 'warning', 'offline', 'stale', 'none']
const STATUS_KEY: Record<InvStatus, I18nKey> = {
  online: 'inv.s.online',
  warning: 'inv.s.warning',
  offline: 'inv.s.offline',
  stale: 'inv.s.stale',
  none: 'inv.s.none'
}
const STATUS_TONE: Record<InvStatus, string> = {
  online: 'var(--c-success)',
  warning: 'var(--c-warning)',
  offline: 'var(--c-danger)',
  stale: 'var(--c-muted)',
  none: 'var(--c-subtle)'
}
const ROLE_KEY: Record<InvRole, I18nKey> = {
  app: 'inv.role.app',
  web: 'inv.role.web',
  db: 'inv.role.db',
  cache: 'inv.role.cache',
  generic: 'inv.role.generic'
}
const WARN_KEY: Record<InvHealth['warns'][number], I18nKey> = {
  cpu: 'inv.warn.cpu',
  mem: 'inv.warn.mem',
  disk: 'inv.warn.disk',
  reboot: 'inv.warn.reboot'
}

type T = ReturnType<typeof useT>

/** Một máy trên trang: host SSH (có thể chưa thu) hoặc dòng kiểm kê của host đã xoá. */
interface Entry {
  id: string
  label: string
  host: HostDto | null
  row: InventoryRowDto | null
  facts: HostFactsDto | null
  chips: InvChip[]
  role: InvRole
  health: InvHealth
  osFam: string | null
  ip: string
  changes: FactChange[]
  failedErr: string | null
}

/**
 * Kiểm kê fleet (CMDB nhẹ) dạng thẻ: 6 ô tổng, lọc theo trạng thái / hệ điều hành / nhóm, mỗi máy
 * một thẻ có hình rack theo vai trò (đoán từ phần mềm), CPU/RAM/đĩa và phần mềm chính. Bấm thẻ mở
 * panel chi tiết. Dạng Bảng giữ bảng cũ (ô tô vàng = đổi so với lần thu trước).
 *
 * Số CPU/RAM/đĩa lấy từ Monitoring khi host đang được đo (số sống), không thì từ lần thu. Thu bằng
 * một lệnh chỉ-đọc qua kênh exec riêng (xuyên login-script), song song tối đa 4 host.
 */
export function InventoryPage({ active = true }: { active?: boolean }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const locale = LOCALES[lang]
  const allHosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  // useMemo: lọc lại mỗi render là ra mảng MỚI → effect tick-mặc-định bên dưới chạy lại liên tục
  // và tick lại ngay sau khi user bỏ chọn (bug đã dính: "Bỏ chọn" không có tác dụng)
  const hosts = useMemo(() => allHosts.filter((h) => h.protocol === 'ssh'), [allHosts])
  const rdpCount = useMemo(() => allHosts.filter((h) => h.protocol === 'rdp').length, [allHosts])
  const rows = useInventoryStore((s) => s.rows)
  const loaded = useInventoryStore((s) => s.loaded)
  const progress = useInventoryStore((s) => s.progress)
  const lastResults = useInventoryStore((s) => s.lastResults)
  const load = useInventoryStore((s) => s.load)
  const collect = useInventoryStore((s) => s.collect)
  const remove = useInventoryStore((s) => s.remove)
  const monitor = useMonitorStore((s) => s.data)
  const openSsh = useTabsStore((s) => s.openSsh)
  const push = useToastsStore((s) => s.push)

  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<InvStatus | ''>('')
  const [os, setOs] = useState('')
  const [group, setGroup] = useState('')
  const [view, setView] = useState<'grid' | 'table'>(() => (localStorage.getItem(LS_VIEW) === 'table' ? 'table' : 'grid'))
  const [page, setPage] = useState(0)
  const [selId, setSelId] = useState<string | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [picked, setPicked] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  // Tab ẩn thì không cần nhịp: "Thu x phút trước" chỉ cần đúng lúc đang nhìn
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(id)
  }, [active])

  useEffect(() => {
    if (!menuFor) return
    const close = (): void => setMenuFor(null)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menuFor])

  const ago = (ts: number | null): string => {
    const parts = agoParts(ts, now)
    if (!parts) return ''
    return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-parts.value, parts.unit)
  }

  const entries = useMemo<Entry[]>(() => {
    const failed = new Map(lastResults.filter((r) => !r.ok).map((r) => [r.hostId, r.error ?? '']))
    const byHost = new Map(rows.map((r) => [r.hostId, r]))
    const ids = [...hosts.map((h) => h.id), ...rows.filter((r) => !hosts.some((h) => h.id === r.hostId)).map((r) => r.hostId)]
    const hostById = new Map(hosts.map((h) => [h.id, h]))
    const out = ids.map((id): Entry => {
      const host = hostById.get(id) ?? null
      const row = byHost.get(id) ?? null
      const facts = row?.facts ?? null
      const chips = facts ? inventoryChips(facts) : []
      const s = monitor[id]?.sample ?? null
      const health = inventoryHealth({
        facts,
        collectedAt: row?.collectedAt ?? null,
        failed: failed.has(id),
        live: s
          ? { ok: s.ok, ts: s.ts, cpuPct: s.cpuPct, load1: s.load1, cpuCount: s.cpuCount, memUsedPct: s.memUsedPct, diskUsedPct: s.diskUsedPct }
          : null,
        now
      })
      return {
        id,
        label: host?.label ?? facts?.hostname ?? id,
        host,
        row,
        facts,
        chips,
        role: inventoryRole(chips),
        health,
        osFam: osFamily(facts?.os ?? null),
        ip: facts?.ipv4[0] ?? host?.hostname ?? '',
        changes: row ? diffFacts(row.previous, row.facts) : [],
        failedErr: failed.get(id) ?? null
      }
    })
    // máy chưa thu xuống cuối; còn lại theo tên — không xếp theo trạng thái để thẻ không nhảy chỗ
    // mỗi lần Monitoring đổi số
    return out.sort((a, b) => Number(!a.facts) - Number(!b.facts) || a.label.localeCompare(b.label))
  }, [hosts, rows, lastResults, monitor, now])

  /** Nhóm được chọn + mọi nhóm con của nó. */
  const groupSet = useMemo(() => {
    if (!group || group === '__none') return null
    const set = new Set([group])
    let grew = true
    while (grew) {
      grew = false
      for (const g of groups) {
        if (g.parentId && set.has(g.parentId) && !set.has(g.id)) {
          set.add(g.id)
          grew = true
        }
      }
    }
    return set
  }, [group, groups])

  const shown = useMemo(() => {
    const searched = filterFactsRows(
      entries.map((e) => ({ e, label: `${e.label} ${e.host?.hostname ?? ''}`, facts: e.facts ?? emptyFacts() })),
      query
    ).map((r) => r.e)
    return searched.filter(
      (e) =>
        (!status || e.health.status === status) &&
        (!os || e.osFam === os) &&
        (!group || (group === '__none' ? !e.host?.groupId : !!e.host?.groupId && !!groupSet?.has(e.host.groupId)))
    )
  }, [entries, query, status, os, group, groupSet])

  useEffect(() => setPage(0), [query, status, os, group, view])

  const statusCount = useMemo(() => {
    const c: Record<InvStatus, number> = { online: 0, warning: 0, offline: 0, stale: 0, none: 0 }
    for (const e of entries) c[e.health.status]++
    return c
  }, [entries])
  const osOptions = useMemo(() => [...new Set(entries.map((e) => e.osFam).filter((x): x is string => !!x))].sort(), [entries])
  const groupOptions = useMemo(() => {
    const used = new Set(hosts.map((h) => h.groupId).filter(Boolean))
    return groups.filter((g) => used.has(g.id) || groups.some((c) => c.parentId === g.id)).sort((a, b) => a.name.localeCompare(b.name))
  }, [groups, hosts])
  // Ô tổng và số "đã kiểm kê" chỉ tính host còn trong danh sách — dữ liệu của host đã xoá vẫn có thẻ
  // riêng (nhãn "host đã xoá") nhưng không cộng vào fleet hiện tại
  const liveRows = useMemo(() => {
    const ids = new Set(hosts.map((h) => h.id))
    return rows.filter((r) => ids.has(r.hostId))
  }, [rows, hosts])
  const totals = useMemo(() => inventoryTotals(liveRows.map((r) => r.facts)), [liveRows])

  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const cur = Math.min(page, pages - 1)
  const pageItems = shown.slice(cur * PAGE_SIZE, cur * PAGE_SIZE + PAGE_SIZE)
  const sel = selId ? (entries.find((e) => e.id === selId) ?? null) : null
  const failedList = lastResults.filter((r) => !r.ok)
  const failedN = failedList.length
  const labelOf = (id: string): string => entries.find((e) => e.id === id)?.label ?? id
  const pickedIds = hosts.filter((h) => picked.has(h.id)).map((h) => h.id)
  const busy = progress !== null

  const exportCsv = async (): Promise<void> => {
    const r = await window.infra.inventory.exportCsv()
    push(r.message, r.ok ? 'info' : 'error')
  }
  const switchView = (v: 'grid' | 'table'): void => {
    setView(v)
    localStorage.setItem(LS_VIEW, v)
  }
  const act = {
    collect: (id: string) => void collect([id]),
    terminal: (id: string) => void openSsh(id),
    remove: (id: string) => {
      if (selId === id) setSelId(null)
      void remove(id)
    }
  }

  // chưa thu máy nào: "0 MB" trông như máy có 0 MB RAM — để gạch ngang
  const none = totals.collected === 0
  const tiles = (
    <div className="mb-4 grid grid-cols-2 gap-3 @3xl:grid-cols-3 @6xl:grid-cols-6">
      <Tile icon="server" tone="var(--tone-violet)" label={t('inv.t.servers')} value={String(hosts.length)} sub={t('inv.t.serversSub', { n: totals.collected })} />
      <Tile
        icon="linux"
        tone="var(--c-success)"
        label="Linux/Unix"
        value={String(totals.collected)}
        sub={totals.topOs ? t('inv.t.linuxSub', { os: `${totals.topOs.name} (${totals.topOs.n})` }) : t('inv.t.linuxNone')}
      />
      <Tile icon="windows" tone="var(--tone-blue)" label="Windows" value={String(rdpCount)} sub={t('inv.t.windowsSub')} />
      <Tile icon="cpu" tone="var(--tone-amber)" label={t('inv.t.cpu')} value={none ? '—' : String(totals.cpu)} sub={t('inv.t.cpuSub', { n: totals.collected })} />
      <Tile icon="mem" tone="var(--tone-pink)" label={t('inv.t.mem')} value={none ? '—' : formatMb(totals.memMb)} sub={t('inv.t.cpuSub', { n: totals.collected })} />
      <Tile
        icon="disk"
        tone="var(--tone-cyan)"
        label={t('inv.t.disk')}
        value={none || totals.diskMb === 0 ? '—' : formatMb(totals.diskMb)}
        sub={totals.diskMissing > 0 ? t('inv.t.diskMissing', { n: totals.diskMissing }) : t('inv.t.diskSub')}
        warn={totals.diskMissing > 0}
      />
    </div>
  )

  const toolbar = (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <TextInput className="min-w-48 flex-1 !py-1 !text-xs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('inv.search')} />
      <Select className="!w-auto !py-1 !text-xs" value={status} onChange={(e) => setStatus(e.target.value as InvStatus | '')} aria-label={t('inv.f.allStatus')}>
        <option value="">{t('inv.f.allStatus')}</option>
        {STATUS_ORDER.map((s) => (
          <option key={s} value={s}>
            {t(STATUS_KEY[s])} ({statusCount[s]})
          </option>
        ))}
      </Select>
      <Select className="!w-auto !py-1 !text-xs" value={os} onChange={(e) => setOs(e.target.value)} aria-label={t('inv.f.allOs')}>
        <option value="">{t('inv.f.allOs')}</option>
        {osOptions.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
      {groupOptions.length > 0 && (
        <Select className="!w-auto !max-w-44 !py-1 !text-xs" value={group} onChange={(e) => setGroup(e.target.value)} aria-label={t('inv.f.allGroups')}>
          <option value="">{t('inv.f.allGroups')}</option>
          {groupOptions.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
          <option value="__none">{t('inv.f.noGroup')}</option>
        </Select>
      )}
      <div className="ui-seg border-edge flex overflow-hidden rounded border text-[11px]" role="group">
        {(['grid', 'table'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => switchView(v)}
            className={`cursor-pointer px-2 py-1 ${view === v ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
          >
            {v === 'grid' ? '▦' : '☰'} {t(v === 'grid' ? 'inv.v.grid' : 'inv.v.table')}
          </button>
        ))}
      </div>
      <MultiHostPicker hosts={hosts} groups={groups} picked={picked} onChange={setPicked} disabled={busy} />
      <Button variant="primary" className="!py-1 !text-xs" disabled={busy || pickedIds.length === 0} onClick={() => void collect(pickedIds)}>
        {progress ? t('inv.collecting', { done: progress.done, total: progress.total }) : `▶ ${t('inv.collect')}`}
      </Button>
      <Button className="!py-1 !text-xs" disabled={rows.length === 0} onClick={() => void exportCsv()}>
        ⬇ {t('inv.export')}
      </Button>
    </div>
  )

  const statusLine = (
    <div className="text-subtle mb-3 flex flex-wrap items-center gap-x-3 text-[11px]">
      <span>{t('inv.covered', { n: liveRows.length, total: hosts.length })}</span>
      {failedN > 0 && (
        <button
          type="button"
          className="text-danger cursor-pointer hover:underline"
          onClick={() => setStatus('offline')}
          title={`${failedList.map((f) => `${labelOf(f.hostId)}: ${f.error ?? ''}`).join('\n')}\n\n${t('inv.f.showFailed')}`}
        >
          {t('inv.failed', { n: failedN })}
        </button>
      )}
      {progress && (
        <span className="bg-hover h-1.5 w-40 overflow-hidden rounded">
          <span className="bg-accent block h-full" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
        </span>
      )}
    </div>
  )

  const grid = (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))] gap-3">
        {pageItems.map((e) => (
          <ServerCard
            key={e.id}
            e={e}
            t={t}
            ago={ago}
            busy={busy}
            selected={e.id === selId}
            menuOpen={menuFor === e.id}
            onSelect={() => setSelId((cur) => (cur === e.id ? null : e.id))}
            onMenu={() => setMenuFor((cur) => (cur === e.id ? null : e.id))}
            act={act}
          />
        ))}
      </div>
      <div className="text-subtle mt-3 flex flex-wrap items-center gap-2 text-[11px]">
        <span>{t('inv.p.showing', { from: shown.length ? cur * PAGE_SIZE + 1 : 0, to: Math.min(shown.length, (cur + 1) * PAGE_SIZE), total: shown.length })}</span>
        {pages > 1 && (
          <div className="ml-auto flex items-center gap-1">
            <PageBtn label="‹" title={t('inv.p.prev')} disabled={cur === 0} onClick={() => setPage(cur - 1)} />
            {Array.from({ length: pages }, (_, i) => i)
              .filter((i) => pages <= 7 || i === 0 || i === pages - 1 || Math.abs(i - cur) <= 1)
              .map((i, k, arr) => (
                <span key={i} className="flex items-center gap-1">
                  {k > 0 && i - arr[k - 1]! > 1 && <span className="px-0.5">…</span>}
                  <PageBtn label={String(i + 1)} current={i === cur} onClick={() => setPage(i)} />
                </span>
              ))}
            <PageBtn label="›" title={t('inv.p.next')} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} />
          </div>
        )}
      </div>
    </>
  )

  const body =
    hosts.length === 0 && rows.length === 0 ? (
      <p className="text-subtle py-10 text-center text-xs leading-relaxed">{t('inv.noHosts')}</p>
    ) : shown.length === 0 ? (
      <p className="text-subtle py-10 text-center text-xs">{t('inv.noMatch')}</p>
    ) : view === 'table' ? (
      <InventoryTable entries={shown} t={t} locale={locale} busy={busy} act={act} />
    ) : sel ? (
      <div className="grid gap-4 @5xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0">{grid}</div>
        <div className="order-first @5xl:order-none">
          <Detail e={sel} t={t} locale={locale} ago={ago} busy={busy} act={act} onClose={() => setSelId(null)} />
        </div>
      </div>
    ) : (
      grid
    )

  return (
    <ModalOrPanel embedded title={t('inv.title')}>
      <div className="w-full">
        <div className="mb-4 flex items-start gap-3">
          <span className="bg-accent-soft text-accent-fg flex size-10 shrink-0 items-center justify-center rounded-xl text-lg" aria-hidden>
            📇
          </span>
          <div className="min-w-0">
            <h2 className="text-content text-base font-semibold">{t('inv.title')}</h2>
            <p className="text-subtle text-xs leading-relaxed">
              {t('inv.subtitle')}{' '}
              <span className="cursor-help" title={t('inv.hint')}>
                ⓘ
              </span>
            </p>
          </div>
        </div>
        {tiles}
        {toolbar}
        {statusLine}
        {rows.length === 0 && hosts.length > 0 && <p className="text-subtle mb-3 text-[11px] leading-relaxed">{t('inv.empty')}</p>}
        {body}
      </div>
    </ModalOrPanel>
  )
}

type Act = { collect: (id: string) => void; terminal: (id: string) => void; remove: (id: string) => void }

function Tile({ icon, tone, label, value, sub, warn }: { icon: TileIconName; tone: string; label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="ui-card flex min-w-0 items-center gap-3 px-3 py-2.5" style={{ '--tone': tone } as CSSProperties}>
      <span className="inv-tile-icon flex size-9 shrink-0 items-center justify-center rounded-lg">
        <TileIcon name={icon} />
      </span>
      <div className="min-w-0">
        <div className="text-subtle truncate text-[11px]">{label}</div>
        <div className="text-content text-lg leading-tight font-semibold tabular-nums">{value}</div>
        <div className={`truncate text-[10px] ${warn ? 'text-warning' : 'text-subtle'}`} title={sub}>
          {sub}
        </div>
      </div>
    </div>
  )
}

type TileIconName = 'server' | 'linux' | 'windows' | 'cpu' | 'mem' | 'disk'
function TileIcon({ name }: { name: TileIconName }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} aria-hidden>
      {name === 'server' && (
        <g {...p}>
          <rect x={4} y={4} width={16} height={6} rx={1.5} />
          <rect x={4} y={14} width={16} height={6} rx={1.5} />
          <path d="M8 7h.01M8 17h.01M12 7h5M12 17h5" />
        </g>
      )}
      {name === 'linux' && (
        <g {...p}>
          <rect x={3} y={4} width={18} height={16} rx={2} />
          <path d="m7 10 3 2-3 2M12 15h5" />
        </g>
      )}
      {name === 'windows' && (
        <g {...p}>
          <path d="M4 5.5 11 4.5v7H4ZM13 4.2 20 3v8.5h-7ZM4 13h7v6.5L4 18.5ZM13 13h7V21l-7-1.2Z" />
        </g>
      )}
      {name === 'cpu' && (
        <g {...p}>
          <rect x={6} y={6} width={12} height={12} rx={1.5} />
          <rect x={9.5} y={9.5} width={5} height={5} />
          <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
        </g>
      )}
      {name === 'mem' && (
        <g {...p}>
          <rect x={3} y={7} width={18} height={9} rx={1} />
          <path d="M7 10v3M11 10v3M15 10v3M5 16v2M19 16v2M9 16v2M13 16v2" />
        </g>
      )}
      {name === 'disk' && (
        <g {...p}>
          <ellipse cx={12} cy={6} rx={7} ry={2.5} />
          <path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />
        </g>
      )}
    </svg>
  )
}

function StatusBadge({ e, t, ago }: { e: Entry; t: T; ago: (ts: number | null) => string }) {
  const s = e.health.status
  const text = s === 'stale' ? t('inv.s.staleAt', { ago: ago(e.row?.collectedAt ?? null) }) : t(STATUS_KEY[s])
  const tip =
    s === 'warning'
      ? e.health.warns.map((w) => t(WARN_KEY[w])).join(' · ')
      : s === 'offline' && e.failedErr !== null
        ? t('inv.c.failedTip', { err: e.failedErr || '—' })
        : s === 'offline'
          ? t('inv.s.tipOffline')
          : e.health.live
            ? t('inv.s.tipLive')
            : undefined
  return (
    <span className="ui-status inline-flex shrink-0 items-center gap-1 px-2 py-px text-[10px] whitespace-nowrap" style={{ '--tone': STATUS_TONE[s] } as CSSProperties} title={tip}>
      <span className="size-1.5 rounded-full" style={{ background: STATUS_TONE[s] }} />
      {text}
    </span>
  )
}

/** Một thanh CPU/RAM/đĩa: màu vai trò, vàng từ 75%, đỏ từ ngưỡng cảnh báo. */
function Meter({ label, pct, bad, tip }: { label: string; pct: number | null; bad: number; tip?: string }) {
  const level = pct === null ? undefined : pct >= bad ? 'bad' : pct >= 75 ? 'warn' : undefined
  return (
    <div title={tip} className="grid grid-cols-[3.4rem_minmax(0,1fr)_2.4rem] items-center gap-2 text-[11px]">
      <span className="text-muted truncate whitespace-nowrap">{label}</span>
      <span className="inv-bar block h-1.5 overflow-hidden rounded-full" data-level={level}>
        <span className="block h-full rounded-full" style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
      </span>
      <span className={`text-right tabular-nums ${level === 'bad' ? 'text-danger' : level === 'warn' ? 'text-warning' : 'text-content'}`}>
        {pct === null ? '–' : `${Math.round(pct)}%`}
      </span>
    </div>
  )
}

function Meters({ e, t }: { e: Entry; t: T }) {
  const h = e.health
  const cpuLoad = h.cpuKind === 'load'
  // máy mất kết nối: số còn lại là của lần thu cũ, làm mờ để không trông như số đang đo
  return (
    <div className={`space-y-1.5 ${h.status === 'offline' ? 'opacity-55' : ''}`}>
      <Meter label={cpuLoad ? 'Load' : 'CPU'} pct={h.cpu} bad={cpuLoad ? INV_WARN.load : INV_WARN.cpu} tip={cpuLoad ? t('inv.c.loadTip') : undefined} />
      <Meter label="RAM" pct={h.mem} bad={INV_WARN.mem} />
      <Meter label={t('inv.c.disk')} pct={h.disk} bad={INV_WARN.disk} />
    </div>
  )
}

function Chips({ chips, max }: { chips: InvChip[]; max: number }) {
  const head = chips.slice(0, max)
  const rest = chips.slice(max)
  return (
    <div className="flex min-w-0 flex-wrap gap-1">
      {head.map((c) => (
        <span key={c.key} className="inv-chip px-1.5 py-px text-[10px]" title={c.version ? `${c.label} ${c.version}` : c.label}>
          {c.label}
        </span>
      ))}
      {rest.length > 0 && (
        <span className="inv-chip text-subtle px-1.5 py-px text-[10px]" title={rest.map((c) => (c.version ? `${c.label} ${c.version}` : c.label)).join('\n')}>
          +{rest.length}
        </span>
      )}
    </div>
  )
}

function CardMenu({ e, t, busy, act, close }: { e: Entry; t: T; busy: boolean; act: Act; close: () => void }) {
  const item = (label: string, run: () => void, opts?: { danger?: boolean; disabled?: boolean }) => (
    <button
      type="button"
      disabled={opts?.disabled}
      onClick={() => {
        close()
        run()
      }}
      className={`hover:bg-hover block w-full cursor-pointer rounded px-2 py-1 text-left text-xs disabled:cursor-default disabled:opacity-45 ${opts?.danger ? 'text-danger' : 'text-content'}`}
    >
      {label}
    </button>
  )
  return (
    <div
      className="ui-menu border-edge bg-elevated absolute top-7 right-0 z-20 w-48 rounded border p-1 shadow-xl"
      onPointerDown={(ev) => ev.stopPropagation()}
      onClick={(ev) => ev.stopPropagation()}
    >
      {e.host && item(`▶ ${e.facts ? t('inv.recollect') : t('inv.collect')}`, () => act.collect(e.id), { disabled: busy })}
      {e.host && item(`⌨ ${t('inv.c.terminal')}`, () => act.terminal(e.id))}
      {e.row && item(`✕ ${t('inv.c.remove')}`, () => act.remove(e.id), { danger: true })}
    </div>
  )
}

function ServerCard({
  e,
  t,
  ago,
  busy,
  selected,
  menuOpen,
  onSelect,
  onMenu,
  act
}: {
  e: Entry
  t: T
  ago: (ts: number | null) => string
  busy: boolean
  selected: boolean
  menuOpen: boolean
  onSelect: () => void
  onMenu: () => void
  act: Act
}) {
  const lit = e.health.status === 'online' || e.health.status === 'warning'
  return (
    <article
      className={`inv-card inv-role-${e.role} ui-card hover:border-edge-strong relative flex min-w-0 cursor-pointer flex-col gap-2 p-3`}
      data-sel={selected || undefined}
      onClick={onSelect}
    >
      <div className="flex min-w-0 items-center gap-2">
        <RoleIcon role={e.role} />
        <button
          type="button"
          className="text-content min-w-0 flex-1 cursor-pointer truncate text-left text-sm font-semibold"
          title={`${e.label} — ${t(ROLE_KEY[e.role])}`}
          onClick={(ev) => {
            ev.stopPropagation()
            onSelect()
          }}
        >
          {e.label}
        </button>
        <StatusBadge e={e} t={t} ago={ago} />
        <div className="relative">
          <button
            type="button"
            aria-label={t('inv.c.menu')}
            title={t('inv.c.menu')}
            className="text-subtle hover:text-content hover:bg-hover cursor-pointer rounded px-1 leading-none"
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => {
              ev.stopPropagation()
              onMenu()
            }}
          >
            ⋯
          </button>
          {menuOpen && <CardMenu e={e} t={t} busy={busy} act={act} close={onMenu} />}
        </div>
      </div>
      <div className="text-subtle -mt-1 flex min-w-0 gap-1 text-[11px]">
        <span className="truncate font-mono">{e.ip || '—'}</span>
        {e.osFam && <span className="shrink-0">· {e.osFam}</span>}
        {!e.host && <span className="text-warning shrink-0">· {t('inv.c.deleted')}</span>}
        {e.changes.length > 0 && (
          <span className="text-warning ml-auto shrink-0" title={t('inv.d.changes')}>
            ⟳ {t('inv.c.changes', { n: e.changes.length })}
          </span>
        )}
      </div>
      <div className="flex justify-center py-0.5">
        <ServerArt role={e.role} lit={lit} dim={!e.facts || e.health.status === 'offline'} size={156} />
      </div>
      {e.facts ? (
        <>
          <Meters e={e} t={t} />
          <Chips chips={e.chips} max={3} />
        </>
      ) : (
        <div className="flex min-h-[4.75rem] flex-col items-center justify-center gap-2 text-center">
          <p className={`text-[11px] ${e.failedErr !== null ? 'text-danger line-clamp-2 break-all' : 'text-subtle'}`} title={e.failedErr ?? undefined}>
            {e.failedErr !== null ? t('inv.c.failedTip', { err: e.failedErr || '—' }) : t('inv.c.noData')}
          </p>
          {e.host && (
            <Button
              className="!px-2 !py-0.5 !text-[11px]"
              disabled={busy}
              onClick={(ev) => {
                ev.stopPropagation()
                act.collect(e.id)
              }}
            >
              ▶ {t('inv.collect')}
            </Button>
          )}
        </div>
      )}
    </article>
  )
}

function PageBtn({ label, title, current, disabled, onClick }: { label: string; title?: string; current?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-current={current ? 'page' : undefined}
      disabled={disabled}
      onClick={onClick}
      className={`min-w-6 cursor-pointer rounded border px-1.5 py-0.5 tabular-nums disabled:cursor-default disabled:opacity-40 ${current ? 'border-accent bg-accent-soft/60 text-accent-fg' : 'border-edge text-muted hover:bg-hover'}`}
    >
      {label}
    </button>
  )
}

const FIELD_KEY: Record<string, I18nKey> = {
  hostname: 'inv.col.host',
  os: 'inv.col.os',
  kernel: 'inv.col.kernel',
  diskRootPct: 'inv.col.disk',
  listenPorts: 'inv.col.ports',
  diskTotalMb: 'inv.t.disk'
}
const fieldLabel = (f: string, t: T): string =>
  FIELD_KEY[f] ? t(FIELD_KEY[f]!) : f === 'cpuCount' ? 'CPU' : f === 'memTotalMb' ? 'RAM' : f.startsWith('versions.') ? f.slice(9) : f

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-edge border-t pt-2.5">
      <h4 className="text-subtle mb-1.5 text-[10px] font-semibold tracking-wider uppercase">{title}</h4>
      {children}
    </section>
  )
}
function Row({ k, v, mono }: { k: string; v: ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 py-0.5 text-[11px]">
      <span className="text-subtle">{k}</span>
      <span className={`text-content break-words ${mono ? 'font-mono' : ''}`}>{v}</span>
    </div>
  )
}

function Detail({
  e,
  t,
  locale,
  ago,
  busy,
  act,
  onClose
}: {
  e: Entry
  t: T
  locale: string
  ago: (ts: number | null) => string
  busy: boolean
  act: Act
  onClose: () => void
}) {
  const f = e.facts
  const lit = e.health.status === 'online' || e.health.status === 'warning'
  const chipKeys = new Set(e.chips.map((c) => c.key))
  const otherVersions = f ? VERSION_KEYS.filter((k) => !chipKeys.has(k) && f.versions[k]) : []
  return (
    <aside className={`inv-card inv-role-${e.role} ui-card flex flex-col gap-2.5 p-3 @5xl:sticky @5xl:top-0`}>
      <div className="flex min-w-0 items-center gap-2">
        <RoleIcon role={e.role} />
        <div className="min-w-0 flex-1">
          <div className="text-content truncate text-sm font-semibold">{e.label}</div>
          <div className="text-subtle truncate text-[11px]" title={t('inv.role.guess')}>
            {t(ROLE_KEY[e.role])}
          </div>
        </div>
        <StatusBadge e={e} t={t} ago={ago} />
        <button type="button" aria-label={t('common.close')} title={t('common.close')} className="text-subtle hover:text-content cursor-pointer px-1" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="flex justify-center">
        <ServerArt role={e.role} lit={lit} dim={!f || e.health.status === 'offline'} size={200} />
      </div>
      {!f ? (
        <p className={`text-center text-[11px] ${e.failedErr !== null ? 'text-danger break-all' : 'text-subtle'}`}>
          {e.failedErr !== null ? t('inv.c.failedTip', { err: e.failedErr || '—' }) : t('inv.c.noData')}
        </p>
      ) : (
        <>
          <Section title={t('inv.d.resources')}>
            <Meters e={e} t={t} />
            <p className="text-subtle mt-1.5 text-[10px]">{e.health.live ? t('inv.d.liveSrc') : t('inv.d.snapSrc')}</p>
          </Section>
          <Section title={t('inv.d.system')}>
            <Row k={t('inv.col.os')} v={`${f.os ?? '—'}${f.arch ? ` · ${f.arch}` : ''}`} />
            <Row k={t('inv.col.kernel')} v={f.kernel ?? '—'} mono />
            <Row k="CPU" v={f.cpuCount !== null ? t('inv.d.cores', { n: f.cpuCount }) : '—'} />
            <Row k="RAM" v={formatMb(f.memTotalMb) || '—'} />
            <Row k={t('inv.t.disk')} v={`${formatMb(f.diskTotalMb) || '—'}${f.diskRootPct !== null ? ` · / ${f.diskRootPct}%` : ''}`} />
            <Row k={t('inv.col.uptime')} v={formatUptime(f.uptimeSec) || '—'} />
            {f.virt && <Row k={t('inv.d.virt')} v={f.virt} />}
            {f.rebootRequired && <Row k="" v={<span className="text-warning">⟳ {t('inv.warn.reboot')}</span>} />}
          </Section>
          <Section title={t('inv.d.network')}>
            <Row k={t('inv.d.ips')} v={f.ipv4.join(' ') || '—'} mono />
            <Row k={t('inv.col.ports')} v={f.listenPorts.join(' ') || '—'} mono />
          </Section>
          <Section title={t('inv.d.software')}>
            {e.chips.length === 0 && otherVersions.length === 0 ? (
              <p className="text-subtle text-[11px]">{t('inv.d.noSoftware')}</p>
            ) : (
              <>
                {e.chips.map((c) => (
                  <Row key={c.key} k={c.label} v={c.version ?? '✓'} mono />
                ))}
                {otherVersions.map((k) => (
                  <Row key={k} k={k} v={f.versions[k]} mono />
                ))}
              </>
            )}
          </Section>
          <Section title={t('inv.d.changes')}>
            {!e.row?.previous ? (
              <p className="text-subtle text-[11px]">{t('inv.d.firstRun')}</p>
            ) : e.changes.length === 0 ? (
              <p className="text-subtle text-[11px]">{t('inv.d.noChanges')}</p>
            ) : (
              e.changes.map((c) => (
                <Row
                  key={c.field}
                  k={fieldLabel(c.field, t)}
                  v={
                    <span className="text-warning">
                      {c.before || '—'} → {c.after || '—'}
                    </span>
                  }
                  mono
                />
              ))
            )}
          </Section>
          {e.row && (
            <p className="text-subtle text-[10px]">
              {t('inv.d.collectedAt', {
                at: `${new Date(e.row.collectedAt).toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} (${ago(e.row.collectedAt)})`
              })}
            </p>
          )}
        </>
      )}
      <div className="border-edge flex flex-wrap gap-2 border-t pt-2.5">
        {e.host && (
          <Button className="!px-2 !py-1 !text-xs" disabled={busy} onClick={() => act.collect(e.id)}>
            ▶ {f ? t('inv.recollect') : t('inv.collect')}
          </Button>
        )}
        {e.host && (
          <Button className="!px-2 !py-1 !text-xs" onClick={() => act.terminal(e.id)}>
            ⌨ {t('inv.c.terminal')}
          </Button>
        )}
        {e.row && (
          <Button className="hover:!text-danger ml-auto !px-2 !py-1 !text-xs" onClick={() => act.remove(e.id)}>
            ✕ {t('inv.c.remove')}
          </Button>
        )}
      </div>
    </aside>
  )
}

/** Dạng Bảng: bảng facts cũ, chỉ các máy đã thu. Ô đổi so với lần thu trước tô vàng kèm giá trị cũ. */
function InventoryTable({ entries, t, locale, busy, act }: { entries: Entry[]; t: T; locale: string; busy: boolean; act: Act }) {
  const list = entries.filter((e): e is Entry & { row: InventoryRowDto; facts: HostFactsDto } => !!e.row && !!e.facts)
  if (list.length === 0) return <p className="text-subtle py-10 text-center text-xs">{t('inv.noMatch')}</p>
  return (
    <div className="border-edge overflow-x-auto rounded border">
      <table className="w-full min-w-[1100px] border-collapse text-[11px]">
        <thead className="bg-panel text-subtle sticky top-0 text-left text-[10px] tracking-wider uppercase">
          <tr>
            <Th>{t('inv.col.host')}</Th>
            <Th>{t('inv.col.os')}</Th>
            <Th>{t('inv.col.kernel')}</Th>
            <Th>CPU</Th>
            <Th>RAM</Th>
            <Th>{t('inv.col.disk')}</Th>
            <Th>{t('inv.col.uptime')}</Th>
            {VERSION_KEYS.map((k) => (
              <Th key={k}>{k}</Th>
            ))}
            <Th>{t('inv.col.ports')}</Th>
            <Th>{t('inv.col.collected')}</Th>
            <Th> </Th>
          </tr>
        </thead>
        <tbody className="divide-edge/70 divide-y">
          {list.map((e) => {
            const f = e.facts
            const changed = new Map(e.changes.map((c) => [c.field, c]))
            return (
              <tr key={e.id} className="hover:bg-hover/50 align-top">
                <Td changed={changed.get('hostname')} t={t}>
                  <div className="text-content font-medium">{e.label}</div>
                  <div className="text-subtle font-mono text-[10px]">
                    {f.ipv4.join(' ')}
                    {f.virt && <span className="ml-1">· {f.virt}</span>}
                  </div>
                </Td>
                <Td changed={changed.get('os')} t={t}>
                  {f.os}
                  {f.arch && <span className="text-subtle"> · {f.arch}</span>}
                  {f.rebootRequired && (
                    <div className="text-warning text-[10px]" title={t('inv.rebootYes')}>
                      ⟳ {t('inv.rebootYes')}
                    </div>
                  )}
                </Td>
                <Td changed={changed.get('kernel')} t={t} mono>
                  {f.kernel}
                </Td>
                <Td changed={changed.get('cpuCount')} t={t}>
                  {f.cpuCount}
                </Td>
                <Td changed={changed.get('memTotalMb')} t={t}>
                  {f.memTotalMb !== null ? `${(f.memTotalMb / 1024).toFixed(1)} GB` : ''}
                </Td>
                <Td changed={changed.get('diskRootPct')} t={t}>
                  {f.diskRootPct !== null && (
                    <span className={f.diskRootPct >= 90 ? 'text-danger' : f.diskRootPct >= 75 ? 'text-warning' : ''}>{f.diskRootPct}%</span>
                  )}
                </Td>
                <Td t={t}>{formatUptime(f.uptimeSec)}</Td>
                {VERSION_KEYS.map((k) => (
                  <Td key={k} changed={changed.get(`versions.${k}`)} t={t} mono>
                    {f.versions[k] ?? <span className="text-subtle/50">—</span>}
                  </Td>
                ))}
                <Td changed={changed.get('listenPorts')} t={t} mono>
                  <span className="text-subtle">{f.listenPorts.join(' ')}</span>
                </Td>
                <Td t={t}>
                  <span className="text-subtle whitespace-nowrap">
                    {new Date(e.row.collectedAt).toLocaleString(locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </Td>
                <Td t={t}>
                  <div className="flex gap-1 whitespace-nowrap">
                    {e.host && (
                      <button type="button" className="text-subtle hover:text-content" title={t('inv.recollect')} disabled={busy} onClick={() => act.collect(e.id)}>
                        ▶
                      </button>
                    )}
                    <button type="button" className="text-subtle hover:text-danger" title={t('inv.c.remove')} onClick={() => act.remove(e.id)}>
                      ✕
                    </button>
                  </div>
                </Td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Th({ children }: { children: ReactNode }) {
  return <th className="px-2 py-1.5 font-semibold whitespace-nowrap">{children}</th>
}

/** Ô có `changed` tô vàng nhạt + tooltip giá trị trước → sau: đợt vá đổi kernel, PHP lên bản là thấy ngay. */
function Td({ children, changed, mono, t }: { children: ReactNode; changed?: { before: string; after: string }; mono?: boolean; t: T }) {
  return (
    <td
      className={`px-2 py-1.5 ${mono ? 'font-mono' : ''} ${changed ? 'bg-warning/15' : ''}`}
      title={changed ? t('inv.changed', { before: changed.before || '—', after: changed.after || '—' }) : undefined}
    >
      {children}
    </td>
  )
}
