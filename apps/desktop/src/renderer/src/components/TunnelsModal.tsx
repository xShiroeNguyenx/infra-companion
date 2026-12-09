import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  filterTunnels,
  isTunnelRunning,
  tunnelCounts,
  tunnelLocalAddress,
  tunnelOverview,
  tunnelRoute,
  type TunnelListFilter,
  type TunnelRuleDto,
  type TunnelStatus,
  type TunnelType
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useUiStore } from '../stores/ui'
import { pinnedFirst, useTunnelFavoritesStore } from '../stores/favorites'
import { Button, ConfirmModal, Field, Modal, ModalOrPanel, Select, TextInput } from './ui'
import { BoltIcon } from './icons'
import { OpenInTabButton } from './OpenInTabButton'
import { TunnelsTopology } from './TunnelsTopology'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

const TYPE_KEY: Record<TunnelType, I18nKey> = {
  L: 'tunnel.typeL',
  R: 'tunnel.typeR',
  D: 'tunnel.typeD'
}

const TYPE_SHORT: Record<TunnelType, I18nKey> = {
  L: 'tunnel.typeShortL',
  R: 'tunnel.typeShortR',
  D: 'tunnel.typeShortD'
}

const STATE_KEY: Record<TunnelStatus, I18nKey> = {
  active: 'tunnel.stateActive',
  starting: 'tunnel.stateStarting',
  error: 'tunnel.stateError',
  stopped: 'tunnel.stateStopped'
}

const STATE_PILL: Record<TunnelStatus, string> = {
  active: 'border-success/50 bg-success/10 text-success',
  starting: 'border-warning/50 bg-warning/10 text-warning',
  error: 'border-danger/50 bg-danger/10 text-danger',
  stopped: 'border-edge-strong text-muted'
}

const FILTERS: { id: TunnelListFilter; key: I18nKey }[] = [
  { id: 'all', key: 'tunnel.chipAll' },
  { id: 'running', key: 'tunnel.chipRunning' },
  { id: 'stopped', key: 'tunnel.chipStopped' },
  { id: 'errors', key: 'tunnel.chipErrors' },
  { id: 'favorites', key: 'tunnel.chipFavorites' }
]

const VIEW_KEY = 'infra.tunnels.view'

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.3"
    >
      <path d="M8 1.7l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.9 4.2 13.5l.7-4.3-3.1-3 4.3-.6z" strokeLinejoin="round" />
    </svg>
  )
}

const STATUS_DOT: Record<TunnelStatus, string> = {
  active: 'bg-success',
  starting: 'animate-pulse bg-warning',
  error: 'bg-danger',
  stopped: 'bg-edge-strong'
}

/** Mô tả route (port đi đâu) — dùng làm nhãn mặc định khi user không đặt tên riêng. */
const routeOf = (r: Pick<TunnelRuleDto, 'type' | 'bindPort' | 'destHost' | 'destPort'>): string =>
  r.type === 'D' ? `SOCKS5 :${r.bindPort}` : `:${r.bindPort} → ${r.destHost}:${r.destPort}`

/** Route kèm địa chỉ nghe khi KHÔNG phải loopback (`0.0.0.0:8080 → …` là mở cho cả mạng — phải thấy). */
const fullRouteOf = (r: TunnelRuleDto): string => {
  const bindHost = r.bindHost && r.bindHost !== '127.0.0.1' && r.bindHost !== 'localhost' ? r.bindHost : ''
  return r.type === 'D' ? `SOCKS5 ${bindHost}:${r.bindPort}` : `${bindHost}:${r.bindPort} → ${r.destHost}:${r.destPort}`
}

/**
 * Nút lục giác của danh sách gọn: viền + nền theo `--tone`, icon ở giữa. Vẽ bằng SVG (không
 * clip-path) để viền đi đúng theo cạnh lục giác. Neon thêm quầng sáng (main.css `.ui-hexbtn`).
 */
function HexButton({ tone, title, pressed, onClick, children }: { tone: string; title: string; pressed?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      onClick={onClick}
      className="ui-hexbtn relative grid h-7 w-[34px] shrink-0 place-items-center"
      style={{ ['--tone' as string]: tone } as React.CSSProperties}
    >
      <svg viewBox="0 0 34 28" className="absolute inset-0 size-full overflow-visible" aria-hidden>
        <polygon points="8.5,1.5 25.5,1.5 32.5,14 25.5,26.5 8.5,26.5 1.5,14" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
      <span className="relative flex">{children}</span>
    </button>
  )
}

/**
 * Nút Chạy/Dừng tròn có vòng trạng thái: tắt = vòng mờ + ▶; đang chạy = vòng sáng kín + ■;
 * đang khởi động = cung vàng quay; lỗi = vòng đỏ + ▶ (bấm để thử lại). Vòng nói TRẠNG THÁI,
 * không phải tiến độ — tunnel không có "đi được bao nhiêu phần trăm".
 */
function PlayButton({ status, title, onClick }: { status: TunnelStatus; title: string; onClick: () => void }) {
  const running = status === 'active' || status === 'starting'
  const tone = status === 'error' ? 'var(--c-danger)' : status === 'starting' ? 'var(--c-warning)' : 'var(--c-success)'
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      data-status={status}
      className="ui-playbtn relative grid size-[30px] shrink-0 place-items-center rounded-full"
      style={{ ['--tone' as string]: tone } as React.CSSProperties}
    >
      <svg viewBox="0 0 32 32" className="absolute inset-0 size-full" aria-hidden>
        <circle cx="16" cy="16" r="13" strokeWidth="2" className="ui-playbtn-track" />
        {status !== 'stopped' && (
          <circle
            cx="16"
            cy="16"
            r="13"
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={status === 'starting' ? '22 60' : '82 0'}
            className={`ui-playbtn-ring ${status === 'starting' ? 'ui-playbtn-spin' : ''}`}
          />
        )}
      </svg>
      <svg viewBox="0 0 16 16" width="13" height="13" className="relative" aria-hidden style={{ fill: 'color-mix(in srgb, var(--tone) 80%, white)' }}>
        {running ? <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /> : <path d="M5 2.8v10.4a.6.6 0 0 0 .9.5l8-5.2a.6.6 0 0 0 0-1L5.9 2.3a.6.6 0 0 0-.9.5z" />}
      </svg>
    </button>
  )
}

const GLYPH = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Icon nét cho ba nút lục giác: sửa (bánh răng), chi tiết (cột sóng), xoá (thùng rác). */
function HexGlyph({ id }: { id: 'edit' | 'details' | 'delete' }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden {...GLYPH}>
      {id === 'edit' && (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 3.5v2.2M12 18.3v2.2M4.6 7.75l1.9 1.1M17.5 15.15l1.9 1.1M4.6 16.25l1.9-1.1M17.5 8.85l1.9-1.1" />
          <circle cx="12" cy="12" r="6.6" />
        </>
      )}
      {id === 'details' && <path d="M6 19v-4M10.7 19v-7.5M15.3 19V8.5M20 19V5" />}
      {id === 'delete' && <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M10.2 11v5.5M13.8 11v5.5" />}
    </svg>
  )
}


/** Ô số liệu đầu trang: icon + số lớn + nhãn, dòng phụ tuỳ chọn. */
function StatTile({ icon, tone, value, label, sub }: { icon: MonGlyphId; tone: string; value: number; label: string; sub?: ReactNode }) {
  return (
    <div className="ui-card border-edge bg-elevated flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5">
      <span className={`grid size-9 shrink-0 place-items-center rounded-lg border ${tone}`}>
        <MonGlyph id={icon} size={18} />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="text-content block text-xl font-bold tabular-nums">{value}</span>
        <span className="text-muted block truncate text-[11px]">{label}</span>
        {sub && <span className="block truncate text-[10px]">{sub}</span>}
      </span>
    </div>
  )
}

/** Nút icon nhỏ ở cột thao tác của bảng. */
function IconBtn({ icon, title, onClick, danger, disabled }: { icon: MonGlyphId; title: string; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-7 shrink-0 place-items-center rounded-md border border-transparent disabled:opacity-40 ${
        danger ? 'text-subtle hover:border-danger/50 hover:bg-danger/10 hover:text-danger' : 'text-subtle hover:border-edge-strong hover:bg-hover hover:text-content'
      }`}
    >
      <MonGlyph id={icon} size={14} />
    </button>
  )
}

/**
 * Trang Tunnels (popup, tab, trang Navigator): số liệu tổng quan, sơ đồ máy này → host → tunnel →
 * đích, bảng tunnel có chọn nhiều + thao tác hàng loạt, và form tạo/sửa.
 *
 * Chỉ hiện thứ app thật sự biết: cấu hình rule + trạng thái runtime (`TunnelStateDto`). Không có
 * độ trễ / thời gian chạy / thẻ — main không đo những thứ đó nên trang không vẽ chỗ cho chúng.
 *
 * `compact` — dành cho vùng nhúng RỘNG NHƯNG THẤP (panel đáy Workbench, mặc định cao chừng 250px):
 * một danh sách chia 2 cột, mỗi tunnel một dòng, nút tròn Chạy/Dừng + nút lục giác.
 */
export function TunnelsModal({
  onClose,
  embedded,
  compact,
  consumeIntent
}: {
  onClose?: () => void
  embedded?: boolean
  compact?: boolean
  /** Hộp mở từ App: làm ngay việc panel Workbench nhờ (form tạo / sửa tunnel X) — xem `formIntent`. */
  consumeIntent?: boolean
}) {
  const t = useT()
  const { hosts, tunnels, tunnelStates, saveTunnel, deleteTunnel, startTunnel, stopTunnel } = useDataStore()
  const favIds = useTunnelFavoritesStore((s) => s.ids)
  const toggleFav = useTunnelFavoritesStore((s) => s.toggle)
  // Tunnel được ghim nổi lên đầu; trong từng nửa vẫn giữ thứ tự A→Z của store
  const ordered = useMemo(() => pinnedFirst(tunnels, favIds), [tunnels, favIds])
  const [mode, setMode] = useState<'list' | 'add'>('list')
  const [hostId, setHostId] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState<TunnelType>('L')
  const [bindPort, setBindPort] = useState('')
  const [destHost, setDestHost] = useState('127.0.0.1')
  const [destPort, setDestPort] = useState('')
  /** F15 — bật ngay khi mở app (sau khi vault mở). Cờ đã có trong vault từ lâu, nay mới có ô tick. */
  const [autoStart, setAutoStart] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<TunnelRuleDto | null>(null)
  /** null = form đang TẠO MỚI; có giá trị = đang SỬA rule này (saveTunnel nhận id → UPDATE). */
  const [editingId, setEditingId] = useState<string | null>(null)
  /** Bản gọn: tunnel đang mở dòng Chi tiết (route đầy đủ, host, lỗi) — một dòng một lúc. */
  const [detailsId, setDetailsId] = useState<string | null>(null)

  // ── bản đầy đủ: xem, lọc, chọn ──
  const [view, setView] = useState<'topology' | 'list'>(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'topology'))
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<TunnelListFilter>('all')
  const [typeFilter, setTypeFilter] = useState<TunnelType[]>([])
  /** Host đang xem — sơ đồ và bảng dùng chung; null = mọi host. */
  const [hostFilter, setHostFilter] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [confirmBulk, setConfirmBulk] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const activeCount = tunnels.filter((rule) => tunnelStates[rule.id]?.status === 'active').length
  const hostLabel = (id: string): string => hosts.find((h) => h.id === id)?.label ?? t('tunnel.hostDeleted')
  const counts = tunnelCounts(tunnels, tunnelStates, favIds)
  const overview = tunnelOverview(tunnels)
  const usedHostIds = useMemo(() => [...new Set(ordered.map((r) => r.hostId))], [ordered])

  const visible = useMemo(
    () =>
      filterTunnels(ordered, {
        filter,
        query,
        types: typeFilter,
        hostIds: hostFilter ? [hostFilter] : [],
        favIds,
        states: tunnelStates,
        hostLabel
      }),
    // hostLabel đọc `hosts` — đã nằm trong deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ordered, filter, query, typeFilter, hostFilter, favIds, tunnelStates, hosts]
  )

  // Bỏ khỏi lựa chọn những tunnel đã bị xoá (từ cửa sổ khác, panel khác…)
  useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((id) => tunnels.some((r) => r.id === id))
      return next.length === prev.length ? prev : next
    })
  }, [tunnels])

  const pickView = (v: 'topology' | 'list'): void => {
    setView(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* mất persist thì thôi */
    }
  }

  const resetForm = (): void => {
    setHostId('')
    setName('')
    setType('L')
    setBindPort('')
    setDestHost('127.0.0.1')
    setDestPort('')
    setAutoStart(false)
    setError(null)
  }

  const openAdd = (): void => {
    setEditingId(null)
    resetForm()
    // Đang xem một host → tunnel mới mặc định đi qua host đó
    if (hostFilter && !compact) setHostId(hostFilter)
    setMode('add')
  }

  const openEdit = (rule: TunnelRuleDto): void => {
    setEditingId(rule.id)
    setHostId(rule.hostId)
    // Nhãn tự-sinh (== route) coi như CHƯA đặt tên → để trống ô tên (tunnel cũ mở ra sạch)
    setName(rule.label && rule.label !== routeOf(rule) ? rule.label : '')
    setType(rule.type)
    setBindPort(String(rule.bindPort))
    setDestHost(rule.destHost ?? '127.0.0.1')
    setDestPort(rule.destPort != null ? String(rule.destPort) : '')
    setAutoStart(rule.autoStart)
    setError(null)
    setMode('add')
  }

  /** Nhân bản: form TẠO MỚI điền sẵn như tunnel gốc, trừ cổng nghe (trùng cổng thì không mở được). */
  const openDuplicate = (rule: TunnelRuleDto): void => {
    openEdit(rule)
    setEditingId(null)
    setName(t('tunnel.copyOf', { name: rule.label || routeOf(rule) }))
    setBindPort('')
  }

  // Chạy một lần lúc mở: đọc rồi xoá ngay, để đóng hộp mở lại bằng menu không bị nhảy vào form cũ
  useEffect(() => {
    if (!consumeIntent) return
    const ui = useUiStore.getState()
    const intent = ui.formIntent
    if (intent?.target !== 'tunnels') return
    ui.setFormIntent(null)
    if (intent.kind === 'new') return openAdd()
    const rule = useDataStore.getState().tunnels.find((r) => r.id === intent.id)
    if (rule) openEdit(rule)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ lúc mở hộp
  }, [])

  const submit = async (): Promise<void> => {
    setError(null)
    if (!hostId) return setError(t('tunnel.errHost'))
    const bind = Number(bindPort)
    if (!Number.isInteger(bind) || bind < 1 || bind > 65_535) return setError(t('tunnel.errBind'))
    let dest: number | null = null
    if (type !== 'D') {
      dest = Number(destPort)
      if (!destHost.trim()) return setError(t('tunnel.errDestHost'))
      if (!Number.isInteger(dest) || dest < 1 || dest > 65_535) return setError(t('tunnel.errDestPort'))
    }
    const ok = await saveTunnel({
      id: editingId ?? undefined,
      hostId,
      type,
      bindPort: bind,
      destHost: type === 'D' ? null : destHost.trim(),
      destPort: type === 'D' ? null : dest,
      autoStart,
      // Tên do user đặt; trống → nhãn tự-sinh theo route (khớp routeOf để openEdit nhận là "chưa đặt tên")
      label: name.trim() || (type === 'D' ? `SOCKS5 :${bind}` : `:${bind} → ${destHost.trim()}:${dest}`)
    })
    if (ok) {
      // Sửa tunnel đang chạy → dừng để lần Chạy sau áp cấu hình mới (rule đang chạy giữ cấu hình cũ)
      const st = editingId ? tunnelStates[editingId]?.status : undefined
      if (editingId && (st === 'active' || st === 'starting')) void stopTunnel(editingId)
      setMode('list')
      setEditingId(null)
      setBindPort('')
      setDestPort('')
    }
  }

  const setAuto = (rule: TunnelRuleDto, value: boolean): Promise<boolean> =>
    saveTunnel({
      id: rule.id,
      hostId: rule.hostId,
      type: rule.type,
      label: rule.label,
      bindHost: rule.bindHost,
      bindPort: rule.bindPort,
      destHost: rule.destHost,
      destPort: rule.destPort,
      autoStart: value
    })

  const statusOf = (rule: TunnelRuleDto): TunnelStatus => tunnelStates[rule.id]?.status ?? 'stopped'
  const toggleRun = (rule: TunnelRuleDto): void => void (isTunnelRunning(statusOf(rule)) ? stopTunnel(rule.id) : startTunnel(rule.id))

  const copyAddress = (rule: TunnelRuleDto): void => {
    const addr = tunnelLocalAddress(rule)
    if (!addr) return
    void navigator.clipboard.writeText(addr).then(() => {
      setCopiedId(rule.id)
      window.setTimeout(() => setCopiedId((cur) => (cur === rule.id ? null : cur)), 1500)
    })
  }

  /** ★ ghim + ⚡ tự bật — dùng chung cho mọi kiểu nút bên dưới. */
  const renderToggles = (rule: TunnelRuleDto): React.ReactNode => {
    const pinned = favIds.includes(rule.id)
    return (
      <>
        <button
          type="button"
          className={`shrink-0 rounded p-1 ${pinned ? 'text-warning hover:bg-hover' : 'text-subtle hover:bg-hover hover:text-warning'}`}
          title={pinned ? t('sidebar.unfavorite') : t('sidebar.favorite')}
          onClick={() => toggleFav(rule.id)}
        >
          <StarIcon filled={pinned} />
        </button>
        {/* ⚡ tự bật khi mở app — bật/tắt ngay trên hàng (cùng ngôn ngữ với ★: sáng = đang bật). */}
        <button
          type="button"
          aria-pressed={rule.autoStart}
          className={`shrink-0 rounded p-1 ${rule.autoStart ? 'text-warning hover:bg-hover' : 'text-subtle hover:bg-hover hover:text-warning'}`}
          title={rule.autoStart ? t('tunnel.autoStartOff') : t('tunnel.autoStartOn')}
          onClick={() => void setAuto(rule, !rule.autoStart)}
        >
          <BoltIcon filled={rule.autoStart} />
        </button>
      </>
    )
  }

  /**
   * Bản gọn (panel đáy): nút tròn Chạy/Dừng + ba nút lục giác Sửa · Chi tiết · Xoá — chỉ icon cho
   * vừa hai cột; tên nút nằm ở tooltip + aria-label.
   */
  const renderIconActions = (rule: TunnelRuleDto, detailsOpen: boolean): React.ReactNode => {
    const status = statusOf(rule)
    const running = isTunnelRunning(status)
    return (
      <span className="flex shrink-0 items-center gap-1">
        {renderToggles(rule)}
        <span className="mx-0.5">
          <PlayButton status={status} title={running ? t('tunnel.stop') : t('tunnel.start')} onClick={() => toggleRun(rule)} />
        </span>
        <HexButton tone="var(--tone-blue)" title={t('tunnel.edit')} onClick={() => openEdit(rule)}>
          <HexGlyph id="edit" />
        </HexButton>
        <HexButton tone="var(--tone-violet)" title={t('tunnel.details')} pressed={detailsOpen} onClick={() => setDetailsId(detailsOpen ? null : rule.id)}>
          <HexGlyph id="details" />
        </HexButton>
        <HexButton tone="var(--c-danger)" title={t('common.delete')} onClick={() => setConfirmDelete(rule)}>
          <HexGlyph id="delete" />
        </HexButton>
      </span>
    )
  }

  const deleteDialog = confirmDelete && (
    <ConfirmModal
      title={t('tunnel.deleteTitle')}
      message={t('tunnel.deleteMsg', { label: confirmDelete.label || `:${confirmDelete.bindPort}` })}
      onConfirm={() => {
        void deleteTunnel(confirmDelete.id)
        setConfirmDelete(null)
      }}
      onCancel={() => setConfirmDelete(null)}
    />
  )

  // ─────────────────────────── form tạo / sửa ───────────────────────────
  const form = (
    <div className={`ui-card border-edge bg-elevated mx-auto w-full max-w-xl rounded-xl border p-4 ${embedded ? '' : 'my-1'}`}>
      <p className="text-subtle mb-3 text-[11px] leading-relaxed">{t('tunnel.formSubtitle')}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="text-content mb-2 text-xs font-semibold">
            {editingId ? t('tunnel.editTitle') : t('tunnel.new')}
          </div>
          <Field label={t('tunnel.name')}>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder={t('tunnel.namePh')} />
          </Field>
          <Field label={t('tunnel.viaHost')}>
            <Select value={hostId} onChange={(e) => setHostId(e.target.value)} autoFocus>
              <option value="">{t('tunnel.chooseHost')}</option>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('tunnel.kind')}>
            <Select value={type} onChange={(e) => setType(e.target.value as TunnelType)}>
              {(Object.keys(TYPE_KEY) as TunnelType[]).map((ty) => (
                <option key={ty} value={ty}>
                  {t(TYPE_KEY[ty])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={type === 'R' ? t('tunnel.bindServer') : t('tunnel.bindLocal')}>
            <TextInput value={bindPort} onChange={(e) => setBindPort(e.target.value)} placeholder={t('tunnel.bindPh')} />
          </Field>
          {type !== 'D' && (
            <div className="flex gap-2">
              <div className="flex-1">
                <Field label={t('tunnel.destHost')}>
                  <TextInput value={destHost} onChange={(e) => setDestHost(e.target.value)} />
                </Field>
              </div>
              <div className="w-28">
                <Field label={t('tunnel.destPort')}>
                  <TextInput value={destPort} onChange={(e) => setDestPort(e.target.value)} placeholder="3306" />
                </Field>
              </div>
            </div>
          )}
          {/* label bọc checkbox: bấm cả dòng là tick */}
          <label className="mb-3 flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="accent-accent mt-0.5"
            />
            <span className="min-w-0">
              <span className="text-content block text-xs">⚡ {t('tunnel.autoStart')}</span>
              <span className="text-subtle block text-[10px] leading-relaxed">{t('tunnel.autoStartHint')}</span>
            </span>
          </label>
          {error && <p className="mb-3 text-xs text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              onClick={() => {
                setMode('list')
                setEditingId(null)
              }}
            >
              {t('tunnel.back')}
            </Button>
            <Button type="submit" variant="primary">
              {t('tunnel.save')}
            </Button>
          </div>
        </form>
    </div>
  )

  // ─────────────────────────── bản gọn (panel đáy) ───────────────────────────
  if (compact) {
    return (
      <ModalOrPanel embedded title={t('tunnel.title')} onClose={onClose}>
        {mode === 'list' && (
          <>
            {tunnels.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-4">
                <p className="text-subtle text-xs">{t('tunnel.empty')}</p>
                <Button variant="primary" className="!px-2 !py-1 !text-xs" onClick={openAdd}>
                  {t('tunnel.new')}
                </Button>
              </div>
            )}
          {compact && tunnels.length > 0 && (
            <div className="mb-2">
              <div className="mb-2 flex items-center gap-2">
                <span className={`text-[11px] ${activeCount > 0 ? 'text-success' : 'text-muted'}`}>{t('tunnel.activeCount', { n: activeCount, total: tunnels.length })}</span>
                <div className="flex-1" />
                <Button variant="primary" className="!px-2 !py-1 !text-xs" onClick={openAdd}>
                  {t('tunnel.new')}
                </Button>
              </div>
              {/* MỘT danh sách chia 2 cột (đọc hết cột trái rồi sang phải), không gom theo host nữa:
                  khối theo host làm panel thấp này phải cuộn ngang lẫn dọc, và host ít tunnel bỏ
                  trắng gần hết khối. Tên host vẫn còn, mờ, ngay sau tên tunnel. Hẹp thì về 1 cột. */}
              <div className="ui-tunlist border-edge bg-input divide-edge/70 grid divide-y overflow-hidden rounded-md border @2xl:grid-cols-2 @2xl:divide-x @2xl:divide-y-0">
                {[ordered.slice(0, Math.ceil(ordered.length / 2)), ordered.slice(Math.ceil(ordered.length / 2))]
                  .filter((half) => half.length > 0)
                  .map((half, col) => (
                    <div key={col} className="divide-edge/70 min-w-0 divide-y">
                      {half.map((rule) => {
                        const status = tunnelStates[rule.id]?.status ?? 'stopped'
                        const detail = tunnelStates[rule.id]?.detail
                        const route = routeOf(rule)
                        const open = detailsId === rule.id
                        return (
                          <div key={rule.id} className="min-w-0">
                            <div className="hover:bg-hover flex min-w-0 items-center gap-1.5 px-2.5 py-1">
                              <span className={`size-2 shrink-0 rounded-full ${STATUS_DOT[status]}`} />
                              <span className="border-edge-strong text-muted shrink-0 rounded border px-1 font-mono text-[10px] leading-4" title={t(TYPE_KEY[rule.type])}>
                                {rule.type}
                              </span>
                              {/* Tên (lỗi thay chỗ tên khi có) + host mờ. Route đầy đủ ở tooltip và ở Chi tiết. */}
                              <span className="flex min-w-0 flex-1 items-baseline gap-1.5" title={detail ? `${route} — ${detail}` : `${hostLabel(rule.hostId)} · ${route}`}>
                                <span className={`min-w-0 truncate text-xs ${detail ? 'text-danger' : 'text-content'}`}>
                                  {rule.label || route}
                                  {detail ? ` — ${detail}` : ''}
                                </span>
                                <span className="text-subtle min-w-0 shrink-[2] truncate text-[10px]">{hostLabel(rule.hostId)}</span>
                              </span>
                              {renderIconActions(rule, open)}
                            </div>
                            {open && (
                              <div className="text-subtle space-y-0.5 pr-3 pb-2 pl-9 text-[11px]">
                                <div className="text-muted font-mono">{fullRouteOf(rule)}</div>
                                <div>{t('dashboard.tunnelVia', { host: hostLabel(rule.hostId) })}</div>
                                {detail && <div className="text-danger break-words">{detail}</div>}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ))}
              </div>
            </div>
          )}
            {deleteDialog}
          </>
        )}
        {mode === 'add' && form}
      </ModalOrPanel>
    )
  }

  // ─────────────────────────── bản đầy đủ ───────────────────────────
  const visibleIds = visible.map((r) => r.id)
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id))
  const selRules = tunnels.filter((r) => selected.includes(r.id))
  const toggleSel = (id: string): void => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const stoppedRules = tunnels.filter((r) => !isTunnelRunning(statusOf(r)))
  const runningRules = tunnels.filter((r) => isTunnelRunning(statusOf(r)))
  const filtered = query.trim() !== '' || filter !== 'all' || typeFilter.length > 0 || hostFilter !== null

  const actionsBar = (
    <div className="flex flex-wrap items-center gap-2">
      {tunnels.length > 0 && (
        <div className="hidden items-center gap-1 @4xl:flex" role="group">
          <button type="button" aria-pressed={view === 'topology'} onClick={() => pickView('topology')} className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs">
            <MonGlyph id="net" size={13} />
            {t('tunnel.viewTopology')}
          </button>
          <button type="button" aria-pressed={view === 'list'} onClick={() => pickView('list')} className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs">
            <MonGlyph id="list" size={13} />
            {t('tunnel.viewList')}
          </button>
        </div>
      )}
      <div className="flex-1" />
      {stoppedRules.length > 0 && (
        <Button className="!text-xs" onClick={() => stoppedRules.forEach((r) => void startTunnel(r.id))}>
          <span className="inline-flex items-center gap-1.5">
            <MonGlyph id="play" size={12} />
            {t('tunnel.startAll', { n: stoppedRules.length })}
          </span>
        </Button>
      )}
      {runningRules.length > 0 && (
        <Button className="!text-xs" onClick={() => runningRules.forEach((r) => void stopTunnel(r.id))}>
          {t('tunnel.stopAll', { n: runningRules.length })}
        </Button>
      )}
      <Button variant="primary" className="!text-xs" onClick={openAdd}>
        {t('tunnel.new')}
      </Button>
    </div>
  )

  const stats = (
    <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3 @5xl:grid-cols-6">
      <StatTile icon="server" tone="border-accent/40 bg-accent-soft/40 text-accent" value={overview.hosts} label={t('tunnel.statHosts')} />
      <StatTile
        icon="link"
        tone="border-[var(--tone-violet)]/40 text-[var(--tone-violet)]"
        value={counts.all}
        label={t('tunnel.statTotal')}
        sub={overview.autoStart > 0 ? <span className="text-warning">⚡ {t('tunnel.statAutoSub', { n: overview.autoStart })}</span> : undefined}
      />
      <StatTile icon="play" tone="border-success/40 bg-success/10 text-success" value={counts.running} label={t('tunnel.statRunning')} />
      <StatTile
        icon="pulse"
        tone="border-edge-strong text-muted"
        value={counts.stopped}
        label={t('tunnel.statStopped')}
        sub={counts.errors > 0 ? <span className="text-danger">{t('tunnel.statErrorsSub', { n: counts.errors })}</span> : undefined}
      />
      <StatTile icon="cpu" tone="border-[var(--tone-blue)]/40 text-[var(--tone-blue)]" value={overview.localPorts} label={t('tunnel.statLocalPorts')} />
      <StatTile icon="globe" tone="border-warning/40 bg-warning/10 text-warning" value={overview.targets} label={t('tunnel.statTargets')} />
    </div>
  )

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <label className="ui-field border-edge bg-input focus-within:border-accent flex min-w-48 flex-1 items-center gap-2 rounded-md border px-2.5 py-1.5">
        <MonGlyph id="search" size={14} className="text-subtle" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('tunnel.searchPh')}
          className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
        />
        {query && (
          <button type="button" className="text-subtle hover:text-content text-xs" title={t('tunnel.clearSearch')} onClick={() => setQuery('')}>
            ×
          </button>
        )}
      </label>
      <Select value={hostFilter ?? ''} onChange={(e) => setHostFilter(e.target.value || null)} className="!w-auto !text-xs" aria-label={t('tunnel.filterHost')}>
        <option value="">{t('tunnel.allHosts')}</option>
        {usedHostIds.map((id) => (
          <option key={id} value={id}>
            {hostLabel(id)}
          </option>
        ))}
      </Select>
      <Select value={filter} onChange={(e) => setFilter(e.target.value as TunnelListFilter)} className="!w-auto !text-xs" aria-label={t('tunnel.filterTitle')}>
        {FILTERS.map((f) => (
          <option key={f.id} value={f.id}>
            {t(f.key)}
          </option>
        ))}
      </Select>
      <div className="flex items-center gap-1" role="group" aria-label={t('tunnel.filterType')}>
        {(['L', 'R', 'D'] as TunnelType[]).map((ty) => (
          <button
            key={ty}
            type="button"
            title={t(TYPE_KEY[ty])}
            aria-pressed={typeFilter.includes(ty)}
            onClick={() => setTypeFilter((prev) => (prev.includes(ty) ? prev.filter((x) => x !== ty) : [...prev, ty]))}
            className="ui-pill px-2.5 py-1 text-[11px]"
          >
            {t(TYPE_SHORT[ty])}
          </button>
        ))}
      </div>
      {filtered && (
        <button
          type="button"
          className="text-accent text-[11px] hover:underline"
          onClick={() => {
            setQuery('')
            setFilter('all')
            setTypeFilter([])
            setHostFilter(null)
          }}
        >
          {t('tunnel.clearFilters')}
        </button>
      )}
    </div>
  )

  const row = (rule: TunnelRuleDto): ReactNode => {
    const status = statusOf(rule)
    const detail = tunnelStates[rule.id]?.detail
    const route = tunnelRoute(rule)
    const checked = selected.includes(rule.id)
    const running = isTunnelRunning(status)
    const addr = tunnelLocalAddress(rule)
    const bindShown = rule.type === 'R' ? `${t('tunnel.listenOnServer')} :${rule.bindPort}` : (addr ?? `:${rule.bindPort}`)
    return (
      <tr key={rule.id} className={`border-edge/70 hover:bg-hover/60 border-t align-middle ${checked ? 'bg-accent-soft/20' : ''}`}>
        <td className="w-8 py-2 pr-1 pl-3">
          <input type="checkbox" className="accent-accent" checked={checked} onChange={() => toggleSel(rule.id)} aria-label={rule.label || route} />
        </td>
        <td className="w-14 py-2">
          <span className="flex items-center">{renderToggles(rule)}</span>
        </td>
        <td className="max-w-0 min-w-40 py-2 pr-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="border-edge-strong text-muted shrink-0 rounded border px-1 font-mono text-[10px] leading-4" title={t(TYPE_KEY[rule.type])}>
              {rule.type}
            </span>
            <span className="text-content truncate text-xs font-medium" title={rule.label || route}>
              {rule.label || route}
            </span>
          </div>
          <div className="text-subtle mt-0.5 truncate text-[10px]" title={`${hostLabel(rule.hostId)} · ${route}`}>
            {hostLabel(rule.hostId)}
            {/* Bảng hẹp ẩn hai cột route → route xuống dòng phụ */}
            <span className="@4xl:hidden"> · {route}</span>
            <span className="hidden @4xl:inline"> · {t(TYPE_SHORT[rule.type])}</span>
          </div>
          {detail && (
            <div className="text-danger mt-0.5 truncate text-[10px]" title={detail}>
              {detail}
            </div>
          )}
        </td>
        <td className="hidden py-2 pr-2 font-mono text-[11px] @4xl:table-cell">
          <span className="text-content">{bindShown}</span>
        </td>
        <td className="text-subtle hidden w-6 py-2 text-center @4xl:table-cell">{rule.type === 'R' ? '←' : '→'}</td>
        <td className="hidden py-2 pr-3 font-mono text-[11px] @4xl:table-cell">
          <span className="text-content">{rule.type === 'D' ? t('tunnel.targetSocks') : `${rule.destHost}:${rule.destPort}`}</span>
        </td>
        <td className="py-2 pr-3">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] whitespace-nowrap ${STATE_PILL[status]}`}>
            <span className={`size-1.5 rounded-full ${STATUS_DOT[status]}`} />
            {t(STATE_KEY[status])}
          </span>
        </td>
        <td className="py-2 pr-3">
          <div className="flex items-center justify-end gap-1">
            <Button variant={running ? 'default' : 'primary'} className="!min-w-16 !px-2 !py-1 !text-[11px]" onClick={() => toggleRun(rule)}>
              {running ? t('tunnel.stop') : t('tunnel.start')}
            </Button>
            {addr ? (
              <IconBtn
                icon={copiedId === rule.id ? 'check' : 'copy'}
                title={copiedId === rule.id ? t('tunnel.addressCopied', { addr }) : t('tunnel.copyAddress', { addr })}
                onClick={() => copyAddress(rule)}
              />
            ) : (
              <span className="size-7 shrink-0" aria-hidden />
            )}
            <IconBtn icon="pen" title={t('tunnel.edit')} onClick={() => openEdit(rule)} />
            <IconBtn icon="layers" title={t('tunnel.duplicate')} onClick={() => openDuplicate(rule)} />
            <IconBtn icon="trash" title={t('common.delete')} danger onClick={() => setConfirmDelete(rule)} />
          </div>
        </td>
      </tr>
    )
  }

  const table = (
    <div className="ui-card border-edge bg-elevated overflow-hidden rounded-xl border">
      <div className="border-edge flex items-center gap-2 border-b px-3 py-2">
        <MonGlyph id="link" size={14} className="text-accent" />
        <span className="text-content text-xs font-semibold">{hostFilter ? t('tunnel.listFor', { host: hostLabel(hostFilter) }) : t('tunnel.listAll')}</span>
        <span className="bg-accent-soft/50 text-accent rounded-full px-1.5 text-[10px] tabular-nums">{visible.length}</span>
        {hostFilter && (
          <button type="button" className="ui-pill ml-1 px-2 py-0.5 text-[10px]" onClick={() => setHostFilter(null)}>
            × {t('tunnel.allHosts')}
          </button>
        )}
      </div>
      <div className="px-3 py-2">{toolbar}</div>
      {tunnels.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <MonGlyph id="link" size={30} className="text-accent/70" />
          <p className="text-content text-sm">{t('tunnel.empty')}</p>
          <p className="text-subtle max-w-md text-xs">{t('tunnel.emptyHint')}</p>
          <Button variant="primary" className="mt-1" onClick={openAdd}>
            {t('tunnel.new')}
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <p className="text-subtle px-4 py-8 text-center text-xs">{t('tunnel.noMatch')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="text-subtle text-[10px] font-semibold tracking-wider uppercase">
                <th className="py-1.5 pr-1 pl-3 font-semibold">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={allChecked}
                    aria-label={t('tunnel.selectAll')}
                    title={t('tunnel.selectAll')}
                    onChange={() =>
                      setSelected((prev) => (allChecked ? prev.filter((id) => !visibleIds.includes(id)) : [...new Set([...prev, ...visibleIds])]))
                    }
                  />
                </th>
                <th />
                <th className="py-1.5 pr-3 font-semibold">{t('tunnel.colName')}</th>
                <th className="hidden py-1.5 pr-2 font-semibold @4xl:table-cell">{t('tunnel.colLocal')}</th>
                <th className="hidden @4xl:table-cell" />
                <th className="hidden py-1.5 pr-3 font-semibold @4xl:table-cell">{t('tunnel.colRemote')}</th>
                <th className="py-1.5 pr-3 font-semibold">{t('tunnel.colStatus')}</th>
                <th className="py-1.5 pr-3 text-right font-semibold">{t('tunnel.colActions')}</th>
              </tr>
            </thead>
            <tbody>{visible.map(row)}</tbody>
          </table>
        </div>
      )}
      {/* Thanh dưới: thao tác hàng loạt khi có chọn; luôn nói có bao nhiêu tunnel tự bật khi mở app */}
      {tunnels.length > 0 && (
        <div className="border-edge bg-panel/60 flex flex-wrap items-center gap-2 border-t px-3 py-2">
          {selRules.length > 0 ? (
            <>
              <span className="text-content text-xs font-medium">{t('tunnel.selectedCount', { n: selRules.length })}</span>
              <Button className="!px-2 !py-1 !text-[11px]" onClick={() => selRules.filter((r) => !isTunnelRunning(statusOf(r))).forEach((r) => void startTunnel(r.id))}>
                {t('tunnel.start')}
              </Button>
              <Button className="!px-2 !py-1 !text-[11px]" onClick={() => selRules.filter((r) => isTunnelRunning(statusOf(r))).forEach((r) => void stopTunnel(r.id))}>
                {t('tunnel.stop')}
              </Button>
              <Button className="!px-2 !py-1 !text-[11px]" onClick={() => selRules.filter((r) => !r.autoStart).forEach((r) => void setAuto(r, true))}>
                ⚡ {t('tunnel.bulkAutoOn')}
              </Button>
              <Button className="!px-2 !py-1 !text-[11px]" onClick={() => selRules.filter((r) => r.autoStart).forEach((r) => void setAuto(r, false))}>
                {t('tunnel.bulkAutoOff')}
              </Button>
              <Button variant="danger" className="!px-2 !py-1 !text-[11px]" onClick={() => setConfirmBulk(true)}>
                {t('common.delete')}
              </Button>
              <button type="button" className="text-subtle hover:text-content text-[11px]" onClick={() => setSelected([])}>
                ×
              </button>
            </>
          ) : (
            <span className="text-subtle text-[11px]">{t('tunnel.activeCount', { n: activeCount, total: tunnels.length })}</span>
          )}
          <div className="flex-1" />
          <span className={`inline-flex min-w-0 items-center gap-1 text-[11px] ${overview.autoStart > 0 ? 'text-warning' : 'text-subtle'}`}>
            <BoltIcon filled={overview.autoStart > 0} />
            <span className="truncate">{t('tunnel.autoFooter', { n: overview.autoStart })}</span>
          </span>
        </div>
      )}
    </div>
  )

  const bulkDialog = confirmBulk && (
    <ConfirmModal
      title={t('tunnel.bulkDeleteTitle')}
      message={t('tunnel.bulkDeleteMsg', { n: selRules.length })}
      onConfirm={() => {
        selRules.forEach((r) => void deleteTunnel(r.id))
        setSelected([])
        setConfirmBulk(false)
      }}
      onCancel={() => setConfirmBulk(false)}
    />
  )

  const body =
    mode === 'add' ? (
      form
    ) : (
      <div className="@container flex flex-col gap-3">
        {actionsBar}
        {stats}
        {view === 'topology' && tunnels.length > 0 && (
          <div className="hidden @4xl:block">
            <TunnelsTopology
              rules={ordered}
              states={tunnelStates}
              hostLabel={hostLabel}
              selectedHost={hostFilter}
              onSelectHost={setHostFilter}
              renderToggle={(rule) => {
                const status = statusOf(rule)
                return <PlayButton status={status} title={isTunnelRunning(status) ? t('tunnel.stop') : t('tunnel.start')} onClick={() => toggleRun(rule)} />
              }}
            />
          </div>
        )}
        {table}
        {deleteDialog}
        {bulkDialog}
      </div>
    )

  if (embedded) return <ModalOrPanel embedded title={t('tunnel.title')}>{body}</ModalOrPanel>

  const header = (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="link" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{mode === 'add' ? (editingId ? t('tunnel.editTitle') : t('tunnel.new')) : t('tunnel.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('tunnel.subtitle')}</div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
    </div>
  )

  return (
    <Modal
      title={t('tunnel.title')}
      header={header}
      width={mode === 'add' ? 'w-[min(640px,94vw)]' : 'w-[min(1280px,95vw)]'}
      onClose={onClose}
      headerExtra={
        <>
          <OpenInTabButton kind="tunnels" onDone={onClose} />
          <button
            type="button"
            className="border-edge-strong text-muted hover:bg-hover hover:text-content shrink-0 rounded border px-2 py-0.5 text-[11px] font-normal"
            title={t('tunnel.detachHint')}
            onClick={() => void window.infra.tunnels.openDetached()}
          >
            ⧉ {t('tunnel.detach')}
          </button>
        </>
      }
    >
      {body}
    </Modal>
  )
}
