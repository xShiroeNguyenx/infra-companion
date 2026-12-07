import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  SERVICE_CATALOG,
  emptyServiceWatch,
  type HostDto,
  type MetricHistoryPointDto,
  type MonitorSettingsDto,
  type MonitorThresholdsDto
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useMonitorStore } from '../stores/monitor'
import { useTabsStore } from '../stores/tabs'
import { useToastsStore } from '../stores/toasts'
import { useWatcherStore } from '../stores/watcher'
import { useQuickPickChips } from './quickPick'
import { Button, Modal } from './ui'
import { StatusPill, toneStyle } from './surface'
import { ServerStack } from './ServerStack'
import { HostGlyph } from './icons'
import { AreaSpark } from './AreaSpark'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { hostLive, matchesStatus, stepThreshold, type HostLive, type PickFilter, type StatusFilter } from '../lib/monitorPick'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

/**
 * Monitoring (F04) — hộp chọn host + ngưỡng cảnh báo. Bấm bắt đầu → đóng hộp, dashboard hiện ở
 * MonitorDock (hoặc thành tab với "Mở trong tab").
 *
 * Bố cục theo ảnh mẫu của user: cột trái là NHÓM / WORKSPACE (bấm = lọc lưới bên phải, "Chọn tất
 * cả" chọn đúng những host đang hiện — thay cho hàng chip "chọn nhanh" cũ), lưới thẻ host có icon,
 * nhóm, trạng thái và nét Load 24h; khối ngưỡng có icon + nút tăng/giảm; dải nút cố định ở đáy.
 *
 * Hai thứ ảnh mẫu có mà app KHÔNG có dữ liệu thì không bịa:
 * - nhãn loại máy (Service / App / DB / Web): host không có trường "loại" → nhãn là TÊN NHÓM;
 * - "Online" cho mọi host: chỉ hiện khi app thật sự biết (đang monitoring, hoặc đang bật Theo dõi
 *   uptime) — host chưa ai kiểm thì để trống.
 */

type PctKey = 'loadPct' | 'memPct' | 'diskPct' | 'stealPct' | 'connCount'
const PCT_KEYS: PctKey[] = ['loadPct', 'memPct', 'diskPct', 'stealPct', 'connCount']
// Load %/CPU không bị chặn 100 (server bận thường trực 300-400%+); conn là số tuyệt đối
const PCT_MAX: Record<PctKey, number> = { loadPct: 10_000, memPct: 100, diskPct: 100, stealPct: 100, connCount: 1_000_000 }
const PCT_LABEL: Record<PctKey, string> = {
  loadPct: 'Load %',
  memPct: 'RAM %',
  diskPct: 'Disk %',
  stealPct: 'Steal %',
  connCount: 'Conn'
}

/** Icon, màu, bước ▲▼ và mức gợi ý (khi ô đang trống mà bấm ▲) của từng ô ngưỡng. */
const FIELD: Record<PctKey, { glyph: MonGlyphId; tone: string; step: number; suggest: number }> = {
  loadPct: { glyph: 'cpu', tone: 'var(--tone-violet)', step: 50, suggest: 300 },
  memPct: { glyph: 'ram', tone: 'var(--tone-cyan)', step: 5, suggest: 90 },
  diskPct: { glyph: 'disk', tone: 'var(--tone-blue)', step: 5, suggest: 90 },
  stealPct: { glyph: 'bolt', tone: 'var(--tone-amber)', step: 5, suggest: 20 },
  connCount: { glyph: 'net', tone: 'var(--tone-pink)', step: 100, suggest: 2000 }
}

const INPUT_CLS =
  'ui-field border-edge bg-input text-content placeholder-subtle focus:border-accent w-16 rounded border px-2 py-1 text-xs outline-none'

const VIEW_KEY = 'infra.monitor.pickView'
const DAY_MS = 86_400_000

const LIVE: Record<HostLive, { key: I18nKey; cls: string } | null> = {
  monitoring: { key: 'monitor.liveMonitoring', cls: 'text-success' },
  connecting: { key: 'monitor.liveConnecting', cls: 'text-warning' },
  error: { key: 'monitor.liveError', cls: 'text-danger' },
  online: { key: 'monitor.liveOnline', cls: 'text-success' },
  offline: { key: 'monitor.liveOffline', cls: 'text-danger' },
  unknown: null
}

/** '' = null (tắt / kế thừa); số thì kẹp 0-max. */
function parsePct(raw: string, max: number): number | null {
  const v = raw.trim()
  if (v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return Math.min(max, Math.max(0, Math.round(n)))
}

/** Gắn màu nhấn cho một phần tử: biến `--tone` thừa kế xuống icon chồng máy, nhãn nhóm, viền (Neon). */
function hue(color: string): CSSProperties {
  return { ['--tone' as string]: color } as CSSProperties
}

/** Phạm vi đang lọc ở cột trái: tất cả · host chưa có nhóm · một nhóm (`g:`) · một workspace (`w:`). */
type Scope = 'all' | 'none' | `g:${string}` | `w:${string}`

function loadView(): 'grid' | 'list' {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

export function MonitorModal({ onClose }: { onClose: () => void }) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const allHosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const monitorData = useMonitorStore((s) => s.data)
  const watcherOn = useWatcherStore((s) => s.enabled)
  const statuses = useWatcherStore((s) => s.statuses)
  const hosts = useMemo(
    () => allHosts.filter((h) => h.protocol === 'ssh').sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    [allHosts]
  )
  // Đang theo dõi dở → tick sẵn tập host đó, sửa rồi start lại là THAY tập cũ
  const [selected, setSelected] = useState<Set<string>>(() => new Set(Object.keys(useMonitorStore.getState().data)))
  const [scope, setScope] = useState<Scope>('all')
  const [query, setQuery] = useState('')
  const [pickFilter, setPickFilter] = useState<PickFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [view, setView] = useState<'grid' | 'list'>(loadView)

  const { groupChips, wsChips } = useQuickPickChips(hosts)
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  const ungrouped = useMemo(() => hosts.filter((h) => !h.groupId || !groupById.has(h.groupId)).map((h) => h.id), [hosts, groupById])

  const [settings, setSettings] = useState<MonitorSettingsDto | null>(null)
  const [showPerHost, setShowPerHost] = useState(false)
  const [showServices, setShowServices] = useState(false)
  /** Ô "tự thêm" — giữ ở state riêng, chỉ vào settings khi bấm Thêm (gõ dở không thành cấu hình). */
  const [customName, setCustomName] = useState('')
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    void window.infra.monitor.getSettings().then(setSettings)
  }, [])

  // Nét Load 24h trên thẻ: chỉ host đã có lịch sử trong 24h qua. Chỉ là trang trí — lỗi đọc lịch sử
  // thì thẻ không có nét, không chặn việc chọn host.
  const [sparks, setSparks] = useState<Record<string, MetricHistoryPointDto[]>>({})
  const [sparkEnd, setSparkEnd] = useState(0)
  const sparkHostIds = useRef(new Set(hosts.map((h) => h.id)))
  useEffect(() => {
    let cancelled = false
    const now = Date.now()
    void (async () => {
      const list = await window.infra.monitor.historyHosts()
      const wanted = list.filter((h) => sparkHostIds.current.has(h.hostId) && h.lastTs >= now - DAY_MS)
      const entries = await Promise.all(
        wanted.map(async (h) => [h.hostId, await window.infra.monitor.queryHistory(h.hostId, now - DAY_MS, now, 10)] as const)
      )
      if (cancelled) return
      setSparks(Object.fromEntries(entries))
      setSparkEnd(now)
    })().catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const setView2 = (next: 'grid' | 'list'): void => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      /* không lưu được thì thôi — lần sau về dạng thẻ */
    }
  }

  const toggle = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const setMany = (ids: string[], on: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  const setDefault = (key: keyof MonitorThresholdsDto, value: number | null | boolean): void => {
    setSettings((s) => (s ? { ...s, defaults: { ...s.defaults, [key]: value } } : s))
  }

  /** Số mục đang dõi — hiện cạnh nhãn để biết tính năng có đang bật mà không cần mở khối ra. */
  const serviceWatchCount = (settings?.serviceWatch?.enabledIds.length ?? 0) + (settings?.serviceWatch?.customNames.length ?? 0)

  /** Bật/tắt một mục trong danh sách dựng sẵn. */
  const toggleServiceId = (id: string): void => {
    setSettings((s) => {
      if (!s) return s
      const w = s.serviceWatch ?? emptyServiceWatch()
      const enabledIds = w.enabledIds.includes(id) ? w.enabledIds.filter((x) => x !== id) : [...w.enabledIds, id]
      return { ...s, serviceWatch: { ...w, enabledIds } }
    })
  }

  /** Thêm tên tiến trình tự nhập. Trùng (kể cả khác hoa thường phần đuôi) thì bỏ qua im lặng. */
  const addCustomService = (): void => {
    const name = customName.trim()
    if (!name) return
    setSettings((s) => {
      if (!s) return s
      const w = s.serviceWatch ?? emptyServiceWatch()
      if (w.customNames.includes(name)) return s
      return { ...s, serviceWatch: { ...w, customNames: [...w.customNames, name] } }
    })
    setCustomName('')
  }

  const removeCustomService = (name: string): void => {
    setSettings((s) => {
      if (!s) return s
      const w = s.serviceWatch ?? emptyServiceWatch()
      return { ...s, serviceWatch: { ...w, customNames: w.customNames.filter((x) => x !== name) } }
    })
  }

  /** Override per-host: input trống = kế thừa defaults (xoá key), số = override. */
  const setOverride = (hostId: string, key: PctKey, raw: string): void => {
    setSettings((s) => {
      if (!s) return s
      const perHost = { ...s.perHost }
      const over = { ...(perHost[hostId] ?? {}) }
      const v = parsePct(raw, PCT_MAX[key])
      if (raw.trim() === '' || v === null) delete over[key]
      else over[key] = v
      if (Object.keys(over).length === 0) delete perHost[hostId]
      else perHost[hostId] = over
      return { ...s, perHost }
    })
  }

  const persist = async (): Promise<void> => {
    if (settings) await window.infra.monitor.setSettings(settings)
  }

  const save = async (): Promise<void> => {
    await persist()
    push(t('monitor.thresholdsSaved'), 'info')
  }

  const testWebhook = async (): Promise<void> => {
    if (!settings?.webhookUrl) return
    setTesting(true)
    try {
      const res = await window.infra.monitor.testWebhook(settings.webhookUrl)
      push(res.message, res.ok ? 'info' : 'error')
    } finally {
      setTesting(false)
    }
  }

  const start = async (): Promise<void> => {
    if (selected.size === 0) return
    const picked = hosts.filter((h) => selected.has(h.id)).map((h) => ({ id: h.id, label: h.label }))
    await persist() // ngưỡng đang nhập có hiệu lực ngay cho phiên theo dõi này
    onClose()
    await useMonitorStore.getState().start(picked)
  }

  /** Bắt đầu theo dõi VÀ mở thành 1 tab riêng (thay vì dock góc phải) — chart/chữ to, dễ xem. */
  const startInTab = async (): Promise<void> => {
    if (selected.size === 0) return
    const picked = hosts.filter((h) => selected.has(h.id)).map((h) => ({ id: h.id, label: h.label }))
    await persist()
    onClose()
    useTabsStore.getState().openMonitorTab()
    await useMonitorStore.getState().start(picked)
  }

  // ── Lọc ─────────────────────────────────────────────────────────────────
  const scopeIds = useMemo((): Set<string> | null => {
    if (scope === 'all') return null
    if (scope === 'none') return new Set(ungrouped)
    const chips = scope.startsWith('g:') ? groupChips : wsChips
    return new Set(chips.find((c) => c.id === scope.slice(2))?.hostIds ?? [])
  }, [scope, ungrouped, groupChips, wsChips])

  const liveOf = (id: string): HostLive => hostLive(id, monitorData, watcherOn, statuses)
  const groupName = (host: HostDto): string | null => (host.groupId ? (groupById.get(host.groupId)?.name ?? null) : null)
  const groupColor = (host: HostDto): string => (host.groupId ? groupById.get(host.groupId)?.color : null) ?? 'var(--c-accent)'

  const needle = query.trim().toLowerCase()
  const visible = hosts.filter((h) => {
    if (scopeIds && !scopeIds.has(h.id)) return false
    if (needle && !h.label.toLowerCase().includes(needle) && !(groupName(h) ?? '').toLowerCase().includes(needle)) return false
    if (pickFilter === 'selected' && !selected.has(h.id)) return false
    if (pickFilter === 'unselected' && selected.has(h.id)) return false
    return matchesStatus(liveOf(h.id), statusFilter)
  })
  const visibleIds = visible.map((h) => h.id)
  const allOn = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id))
  const someOn = visibleIds.some((id) => selected.has(id))

  const selectedHosts = hosts.filter((h) => selected.has(h.id))
  const fmt = (v: number | null | undefined): string => (v === null || v === undefined ? t('monitor.thresholdOff') : `${v}%`)

  const scopeItems: { key: Scope; label: string; ids: string[]; icon: ReactNode; color: string }[] = [
    { key: 'all', label: t('monitor.scopeAll'), ids: hosts.map((h) => h.id), icon: <MonGlyph id="layers" size={16} />, color: 'var(--c-accent)' },
    ...groupChips.map((g) => {
      const color = groupById.get(g.id)?.color ?? 'var(--tone-blue)'
      return { key: `g:${g.id}` as Scope, label: g.name, ids: g.hostIds, icon: <MonGlyph id="layers" size={16} />, color }
    }),
    ...(ungrouped.length > 0
      ? [{ key: 'none' as Scope, label: t('monitor.scopeNone'), ids: ungrouped, icon: <MonGlyph id="layers" size={16} />, color: 'var(--c-subtle)' }]
      : []),
    ...wsChips.map((w) => ({
      key: `w:${w.id}` as Scope,
      label: w.name,
      ids: w.hostIds,
      icon: <MonGlyph id="folder" size={16} />,
      color: 'var(--tone-amber)'
    }))
  ]

  const needsWatcher = (key: I18nKey): string => (watcherOn ? t(key) : t('monitor.statusNeedsWatcher', { status: t(key) }))

  const header = (
    <div className="flex items-center gap-3.5">
      <MonitorBadge />
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('monitor.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('monitor.subtitle')}</div>
      </div>
      <HeaderWave />
    </div>
  )

  const footer = (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="ui-mon-summary border-edge bg-input flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs">
        <span className="text-success flex items-center gap-1.5 font-semibold">
          <MonGlyph id="pulse" size={16} />
          {t('monitor.summarySelected', { n: selected.size })}
        </span>
        {settings &&
          (['loadPct', 'memPct', 'diskPct'] as const).map((key) => (
            <span key={key} className="flex items-center gap-3">
              <span className="bg-edge-strong h-3.5 w-px" />
              <span className="text-muted">
                {PCT_LABEL[key].replace(' %', '')}: <span className="text-content tabular-nums">{fmt(settings.defaults[key])}</span>
              </span>
            </span>
          ))}
      </div>
      <div className="flex-1" />
      {settings && (
        <Button className="inline-flex items-center gap-2" onClick={() => void save()}>
          <MonGlyph id="save" size={16} />
          {t('monitor.saveThresholds')}
        </Button>
      )}
      <Button className="inline-flex items-center gap-2" disabled={selected.size === 0} onClick={() => void startInTab()}>
        <MonGlyph id="external" size={16} />
        {t('monitor.startInTab')}
      </Button>
      <Button variant="primary" className="ui-mon-start inline-flex items-center gap-2" disabled={selected.size === 0} onClick={() => void start()}>
        <MonGlyph id="pulse" size={16} />
        {t('monitor.start', { n: selected.size })}
      </Button>
    </div>
  )

  return (
    <Modal title={t('monitor.title')} onClose={onClose} header={header} footer={footer} width="w-[min(1220px,92vw)]">
      <div className="w-full space-y-3">
        {/* ════ Chọn host ════ */}
        <section className="ui-card ui-mon-section @container rounded-xl p-3.5" style={toneStyle('violet')}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <MonGlyph id="layers" size={20} className="text-accent" />
            <h3 className="text-content text-sm font-semibold">{t('monitor.pickTitle')}</h3>
            <StatusPill tone="violet">{t('monitor.pickSelected', { n: selected.size })}</StatusPill>
            <div className="flex-1" />
            <button
              type="button"
              className="ui-pill flex items-center gap-1.5 px-2.5 py-1 text-xs disabled:opacity-50"
              title={t('monitor.pickAllTip')}
              disabled={visibleIds.length === 0 || allOn}
              onClick={() => setMany(visibleIds, true)}
            >
              <CheckBox state={allOn ? 'on' : someOn ? 'some' : 'off'} />
              {t('monitor.pickAll')}
            </button>
            <button
              type="button"
              className="ui-pill flex items-center gap-1.5 px-2.5 py-1 text-xs disabled:opacity-50"
              title={t('monitor.pickNoneTip')}
              disabled={!someOn}
              onClick={() => setMany(visibleIds, false)}
            >
              <CheckBox state="off" />
              {t('monitor.pickNone')}
            </button>
            <div className="ui-seg border-edge flex rounded-md border p-0.5">
              {(['grid', 'list'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  title={t(v === 'grid' ? 'monitor.viewGrid' : 'monitor.viewList')}
                  onClick={() => setView2(v)}
                  className={`rounded px-2 py-1 ${view === v ? 'bg-accent-soft text-content' : 'text-subtle hover:text-content'}`}
                >
                  <MonGlyph id={v} size={15} />
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-3 @3xl:h-[clamp(15rem,40vh,23rem)] @3xl:flex-row">
            {/* Cột trái: nhóm / workspace — bấm để lọc lưới. Hẹp thì thành hàng nút ngang. */}
            <nav className="flex flex-wrap gap-1 @3xl:w-56 @3xl:shrink-0 @3xl:flex-col @3xl:flex-nowrap @3xl:overflow-y-auto @3xl:pr-1">
              {scopeItems.map((item) => {
                const active = scope === item.key
                const picked = item.ids.filter((id) => selected.has(id)).length
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setScope(item.key)}
                    title={picked > 0 ? t('monitor.scopeSelectedTip', { k: picked, n: item.ids.length }) : undefined}
                    className={`ui-mon-scope flex shrink-0 items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs @3xl:w-full ${
                      active ? 'border-accent/60 bg-accent-soft/40 text-content' : 'text-muted hover:bg-hover hover:text-content border-transparent'
                    }`}
                    style={hue(item.color)}
                  >
                    <span className="ui-mon-scope-icon" style={{ color: item.color }}>
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    <span
                      className={`rounded-full border px-1.5 text-[10px] leading-4 tabular-nums ${
                        picked > 0 ? 'border-accent/60 text-accent' : 'border-edge text-subtle'
                      }`}
                    >
                      {picked > 0 ? `${picked}/${item.ids.length}` : item.ids.length}
                    </span>
                  </button>
                )
              })}
            </nav>

            <div className="@container flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="ui-field border-edge bg-input focus-within:border-accent flex min-w-[12rem] flex-1 items-center gap-2 rounded-md border px-2.5 py-1.5">
                  <MonGlyph id="search" size={15} className="text-subtle" />
                  <input
                    autoFocus
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('monitor.searchPlaceholder')}
                    className="text-content placeholder-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
                  />
                </label>
                <select
                  value={pickFilter}
                  onChange={(e) => setPickFilter(e.target.value as PickFilter)}
                  className="ui-field border-edge bg-input text-content focus:border-accent rounded-md border px-2.5 py-1.5 text-xs outline-none"
                >
                  <option value="all">{t('monitor.showAll')}</option>
                  <option value="selected">{t('monitor.showSelected')}</option>
                  <option value="unselected">{t('monitor.showUnselected')}</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="ui-field border-edge bg-input text-content focus:border-accent rounded-md border px-2.5 py-1.5 text-xs outline-none"
                >
                  <option value="all">{t('monitor.statusAll')}</option>
                  <option value="online">{needsWatcher('monitor.statusOnline')}</option>
                  <option value="offline">{needsWatcher('monitor.statusOffline')}</option>
                  <option value="monitoring">{t('monitor.statusMonitoring')}</option>
                </select>
              </div>

              <div className="min-h-0 overflow-y-auto pr-1 @max-3xl:h-[clamp(13rem,36vh,20rem)] @3xl:flex-1">
                {hosts.length === 0 ? (
                  <p className="text-subtle py-8 text-center text-xs">{t('bulk.noSsh')}</p>
                ) : visible.length === 0 ? (
                  <p className="text-subtle py-8 text-center text-xs">{t('monitor.noMatch')}</p>
                ) : (
                  <div className={view === 'grid' ? 'grid gap-2 @xl:grid-cols-2 @4xl:grid-cols-3' : 'grid gap-1 @2xl:grid-cols-2'}>
                    {visible.map((host) => (
                      <HostPick
                        key={host.id}
                        host={host}
                        dense={view === 'list'}
                        on={selected.has(host.id)}
                        live={liveOf(host.id)}
                        group={groupName(host)}
                        color={groupColor(host)}
                        latencyMs={watcherOn ? (statuses[host.id]?.latencyMs ?? null) : null}
                        spark={sparks[host.id]}
                        sparkEnd={sparkEnd}
                        onToggle={() => toggle(host.id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ════ Ngưỡng cảnh báo ════ */}
        {settings && (
          <section className="ui-card ui-mon-section @container rounded-xl p-3.5" style={toneStyle('violet')}>
            <div className="mb-3 flex items-center gap-2">
              <MonGlyph id="warn" size={20} className="text-warning" />
              <h3 className="text-content text-sm font-semibold">{t('monitor.thresholds')}</h3>
            </div>

            <div className="grid gap-x-5 gap-y-2.5 @md:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-5">
              {PCT_KEYS.map((key) => (
                <ThresholdField
                  key={key}
                  label={PCT_LABEL[key]}
                  glyph={FIELD[key].glyph}
                  tone={FIELD[key].tone}
                  value={settings.defaults[key] ?? null}
                  placeholder={t('monitor.thresholdOff')}
                  onChange={(v) => setDefault(key, v)}
                  onStep={(dir) => setDefault(key, stepThreshold(settings.defaults[key] ?? null, dir, FIELD[key].step, FIELD[key].suggest, PCT_MAX[key]))}
                  parse={(raw) => parsePct(raw, PCT_MAX[key])}
                />
              ))}
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              <button
                type="button"
                role="switch"
                aria-checked={settings.defaults.offline}
                onClick={() => setDefault('offline', !settings.defaults.offline)}
                className={`ui-switch relative h-5 w-9 shrink-0 rounded-full transition-colors ${settings.defaults.offline ? 'bg-accent' : 'bg-edge-strong'}`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform ${
                    settings.defaults.offline ? 'translate-x-4' : ''
                  }`}
                />
              </button>
              <span className="text-content text-xs font-semibold">{t('monitor.thresholdOffline')}</span>
              <span className="text-subtle text-[11px]">{t('monitor.offlineDesc')}</span>
            </div>

            <div className="ui-mon-hint border-edge bg-input/60 text-muted mt-3 flex items-start gap-2 rounded-md border px-3 py-2 text-[11px] leading-relaxed">
              <MonGlyph id="info" size={15} className="text-accent mt-px" />
              <span>{t('monitor.thresholdsHint')}</span>
            </div>

            {selectedHosts.length > 0 && (
              <Disclosure open={showPerHost} onToggle={() => setShowPerHost((v) => !v)} label={t('monitor.perHostOverrides')}>
                <div className="max-h-40 overflow-y-auto">
                  <div className="text-subtle mb-1 flex items-center gap-2 text-[10px]">
                    <span className="w-36 shrink-0" />
                    {PCT_KEYS.map((key) => (
                      <span key={key} className="w-16 text-center">
                        {PCT_LABEL[key]}
                      </span>
                    ))}
                  </div>
                  <div className="space-y-1">
                    {selectedHosts.map((host) => (
                      <div key={host.id} className="flex items-center gap-2 text-[11px]">
                        <span className="text-muted w-36 shrink-0 truncate">{host.label}</span>
                        {PCT_KEYS.map((key) => (
                          <input
                            key={key}
                            className={INPUT_CLS}
                            inputMode="numeric"
                            placeholder={String(settings.defaults[key] ?? '—')}
                            title={PCT_LABEL[key]}
                            value={settings.perHost[host.id]?.[key] ?? ''}
                            onChange={(e) => setOverride(host.id, key, e.target.value)}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                  <p className="text-subtle mt-1.5 text-[10px]">{t('monitor.perHostHint')}</p>
                </div>
              </Disclosure>
            )}

            {/* F71 — service bắt buộc phải chạy. Dùng chung mọi host: máy nào chưa từng chạy
                service đó thì tự động im lặng, nên không cần cấu hình riêng từng host. */}
            <Disclosure
              open={showServices}
              onToggle={() => setShowServices((v) => !v)}
              label={`${t('monitor.serviceWatch')}${serviceWatchCount > 0 ? ` (${serviceWatchCount})` : ''}`}
            >
              <div className="text-content flex flex-wrap gap-x-4 gap-y-1.5 text-[11px]">
                {SERVICE_CATALOG.map((item) => (
                  <label key={item.id} className="flex cursor-pointer items-center gap-1.5 select-none">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={settings.serviceWatch?.enabledIds.includes(item.id) ?? false}
                      onChange={() => toggleServiceId(item.id)}
                    />
                    {item.label}
                  </label>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  className={`${INPUT_CLS} !w-36`}
                  placeholder={t('monitor.serviceCustomPlaceholder')}
                  value={customName}
                  maxLength={15}
                  onChange={(e) => setCustomName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addCustomService()
                    }
                  }}
                />
                <Button className="!px-2 !py-1 !text-xs" disabled={!customName.trim()} onClick={addCustomService}>
                  {t('monitor.serviceAdd')}
                </Button>
                {(settings.serviceWatch?.customNames ?? []).map((name) => (
                  <StatusPill key={name} tone="violet">
                    {name}
                    <button type="button" className="hover:text-danger ml-0.5" title={t('monitor.serviceRemove')} onClick={() => removeCustomService(name)}>
                      ✕
                    </button>
                  </StatusPill>
                ))}
              </div>
              <p className="text-subtle mt-1.5 text-[10px]">{t('monitor.serviceWatchHint')}</p>
            </Disclosure>

            {/* Webhook + thông báo hệ điều hành */}
            <div className="border-edge mt-3 flex flex-wrap items-end gap-3 border-t pt-3 @3xl:flex-nowrap">
              <span
                className="ui-mon-tile border-edge bg-input grid size-11 shrink-0 place-items-center rounded-lg border"
                style={{ ...hue('var(--tone-violet)'), color: 'var(--tone-violet)' }}
              >
                <MonGlyph id="webhook" size={22} />
              </span>
              <div className="min-w-[14rem] flex-1">
                <div className="text-content mb-1 text-xs font-medium">{t('monitor.webhookLabel')}</div>
                <label className="ui-field border-edge bg-input focus-within:border-accent flex items-center gap-2 rounded-md border px-2.5 py-1.5">
                  <MonGlyph id="link" size={15} className="text-subtle" />
                  <input
                    className="text-content placeholder-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
                    placeholder={t('monitor.webhookPlaceholder')}
                    value={settings.webhookUrl}
                    onChange={(e) => setSettings((s) => (s ? { ...s, webhookUrl: e.target.value } : s))}
                  />
                </label>
              </div>
              <Button
                className="inline-flex items-center gap-2 !py-1.5 !text-xs"
                disabled={!settings.webhookUrl.trim() || testing}
                onClick={() => void testWebhook()}
              >
                <MonGlyph id="send" size={14} />
                {testing ? '…' : t('monitor.webhookTest')}
              </Button>
              <label className="text-content flex cursor-pointer items-center gap-1.5 pb-1.5 text-xs select-none">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={settings.osNotify}
                  onChange={(e) => setSettings((s) => (s ? { ...s, osNotify: e.target.checked } : s))}
                />
                {t('monitor.osNotify')}
              </label>
            </div>
          </section>
        )}

        <p className="text-subtle flex items-center gap-2 px-1 text-[11px]">
          <MonGlyph id="term" size={15} />
          {t('monitor.note')}
        </p>
      </div>
    </Modal>
  )
}

/** Ô vuông tick tự vẽ — cùng một hình ở mọi theme (checkbox gốc của hệ điều hành mỗi nơi một kiểu). */
function CheckBox({ state }: { readonly state: 'on' | 'off' | 'some' }) {
  return (
    <span
      className={`ui-mon-check grid size-4 shrink-0 place-items-center rounded border ${
        state === 'off' ? 'border-edge-strong bg-input' : 'border-accent bg-accent text-white'
      }`}
      data-on={state !== 'off'}
    >
      {state === 'on' && <MonGlyph id="check" size={12} />}
      {state === 'some' && <MonGlyph id="dash" size={12} />}
    </span>
  )
}

/** Một host trong lưới (thẻ) hoặc danh sách (`dense`). Bấm cả thẻ để chọn / bỏ chọn. */
function HostPick({
  host,
  dense,
  on,
  live,
  group,
  color,
  latencyMs,
  spark,
  sparkEnd,
  onToggle
}: {
  readonly host: HostDto
  readonly dense: boolean
  readonly on: boolean
  readonly live: HostLive
  readonly group: string | null
  readonly color: string
  readonly latencyMs: number | null
  readonly spark: MetricHistoryPointDto[] | undefined
  readonly sparkEnd: number
  readonly onToggle: () => void
}) {
  const t = useT()
  const status = LIVE[live]
  const statusTitle = live === 'online' && latencyMs !== null ? t('watcher.up', { ms: latencyMs }) : undefined
  const badge = group && (
    <span className="ui-mon-badge max-w-[9rem] shrink-0 truncate rounded px-1.5 text-[10px] leading-4">{group}</span>
  )
  const statusNode = status && (
    <span className={`flex min-w-0 items-center gap-1 text-[11px] ${status.cls}`} title={statusTitle ?? t(status.key)}>
      <span className="ui-mon-dot size-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{t(status.key)}</span>
    </span>
  )
  const sparkNode = spark && spark.length > 0 && (
    <span className="shrink-0" title={t('monitor.sparkTip')}>
      <AreaSpark points={spark} from={sparkEnd - DAY_MS} to={sparkEnd} color="var(--tone)" className={dense ? 'h-4 w-12' : 'h-5 w-16'} />
    </span>
  )

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onToggle}
      style={hue(color)}
      className={`ui-mon-host flex w-full min-w-0 items-center text-left transition-colors ${
        dense ? 'gap-2.5 rounded-md border px-2.5 py-1.5' : 'gap-3 rounded-lg border px-3 py-2.5'
      } ${on ? 'border-accent/70 bg-accent-soft/30' : 'border-edge bg-panel hover:border-edge-strong hover:bg-hover'}`}
    >
      <CheckBox state={on ? 'on' : 'off'} />
      {!dense && (
        <>
          <ServerStack live={live === 'monitoring' || live === 'online'} className="ui-dash-stack" size={34} />
          <span className="ui-classic-only">
            <HostGlyph color={color} />
          </span>
        </>
      )}
      {dense ? (
        <>
          <span className="text-content min-w-0 flex-1 truncate text-xs font-medium">{host.label}</span>
          {badge}
          {statusNode}
          {sparkNode}
        </>
      ) : (
        <>
          {/* Nét Load nằm trên dòng TÊN, không chiếm cả chiều cao thẻ: dòng dưới (nhóm + trạng thái)
              cần đủ bề ngang, thẻ 3 cột chỉ ~290px mà "Prod cluster ● Đang theo dõi" đã ~160px. */}
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="text-content min-w-0 flex-1 truncate text-[13px] font-semibold">{host.label}</span>
              {sparkNode}
            </span>
            <span className="mt-1 flex min-w-0 items-center gap-2">
              {badge}
              {statusNode}
            </span>
          </span>
        </>
      )}
    </button>
  )
}

/** Ô ngưỡng: icon + nhãn + ô số có nút ▲▼. Trống = tắt metric đó. */
function ThresholdField({
  label,
  glyph,
  tone,
  value,
  placeholder,
  onChange,
  onStep,
  parse
}: {
  readonly label: string
  readonly glyph: MonGlyphId
  readonly tone: string
  readonly value: number | null
  readonly placeholder: string
  readonly onChange: (value: number | null) => void
  readonly onStep: (dir: 1 | -1) => void
  readonly parse: (raw: string) => number | null
}) {
  const t = useT()
  const id = useId()
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span style={{ color: tone }} className="ui-mon-field-icon">
        <MonGlyph id={glyph} size={20} />
      </span>
      <label htmlFor={id} className="text-content w-[3.4rem] shrink-0 text-xs font-medium">
        {label}
      </label>
      <span className="ui-field border-edge bg-input focus-within:border-accent flex min-w-[5.5rem] flex-1 items-stretch overflow-hidden rounded-md border">
        <input
          id={id}
          inputMode="numeric"
          className="text-content placeholder-subtle min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-sm tabular-nums outline-none"
          placeholder={placeholder}
          value={value ?? ''}
          onChange={(e) => onChange(parse(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              onStep(e.key === 'ArrowUp' ? 1 : -1)
            }
          }}
        />
        <span className="border-edge flex flex-col border-l">
          <button type="button" tabIndex={-1} aria-label={t('monitor.stepUp')} onClick={() => onStep(1)} className="text-subtle hover:bg-hover hover:text-content flex-1 px-1">
            <MonGlyph id="up" size={12} />
          </button>
          <button type="button" tabIndex={-1} aria-label={t('monitor.stepDown')} onClick={() => onStep(-1)} className="text-subtle hover:bg-hover hover:text-content flex-1 px-1">
            <MonGlyph id="down" size={12} />
          </button>
        </span>
      </span>
    </div>
  )
}

/** Khối gập/mở (Tuỳ chỉnh theo host, Service bắt buộc phải chạy). */
function Disclosure({ open, onToggle, label, children }: { readonly open: boolean; readonly onToggle: () => void; readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="border-edge mt-3 border-t pt-2.5">
      <button type="button" aria-expanded={open} onClick={onToggle} className="text-accent flex items-center gap-1.5 text-[13px] font-semibold hover:underline">
        <MonGlyph id="chevron" size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
        {label}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  )
}

/** Icon đầu hộp: ô bo góc, sóng tín hiệu tô chuyển màu accent → hồng. */
function MonitorBadge() {
  const gid = `mon${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 grid size-12 shrink-0 place-items-center rounded-xl border">
      <svg viewBox="0 0 24 24" width="30" height="30" fill="none" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" style={{ stopColor: 'var(--c-accent)' }} />
            <stop offset="1" style={{ stopColor: 'var(--tone-pink)' }} />
          </linearGradient>
        </defs>
        <path
          d="M2 12h2.2M5.6 9.5v5M8.6 6v12M11.6 9v6M14.6 3.5v17M17.6 7.5v9M20.6 10.5v3M21.9 12h0.1"
          style={{ stroke: `url(#${gid})` }}
        />
      </svg>
    </span>
  )
}

