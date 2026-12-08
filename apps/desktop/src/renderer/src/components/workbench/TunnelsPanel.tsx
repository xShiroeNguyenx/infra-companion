import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  filterTunnels,
  isTunnelRunning,
  tunnelCounts,
  tunnelFullRoute,
  tunnelGlyph,
  tunnelHasOwnName,
  tunnelLocalAddress,
  tunnelName,
  tunnelRoute,
  type TunnelGlyph,
  type TunnelListFilter,
  type TunnelRuleDto,
  type TunnelStatus,
  type TunnelType
} from '@infra/shared'
import { useDataStore } from '../../stores/data'
import { pinnedFirst, useTunnelFavoritesStore } from '../../stores/favorites'
import { useTabsStore } from '../../stores/tabs'
import { useToastsStore } from '../../stores/toasts'
import { useUiStore } from '../../stores/ui'
import { useT } from '../../i18n'
import type { I18nKey } from '../../i18n/dict'
import { Button, ConfirmModal } from '../ui'
import { FilterPill, StatusPill, toneStyle, type Tone } from '../surface'
import { NavGlyph } from '../icons'
import { PanelGlyph, type PanelGlyphId } from './PanelGlyph'
import { ChipRow, MenuHeading, MenuItem, MenuSep, PanelMenu, SquareButton } from './PanelMenu'

const TYPES: TunnelType[] = ['L', 'R', 'D']
const TYPE_SHORT: Record<TunnelType, I18nKey> = { L: 'tunnel.typeShortL', R: 'tunnel.typeShortR', D: 'tunnel.typeShortD' }
const TYPE_LONG: Record<TunnelType, I18nKey> = { L: 'tunnel.typeL', R: 'tunnel.typeR', D: 'tunnel.typeD' }
const STATE: Record<TunnelStatus, { key: I18nKey; tone?: Tone }> = {
  active: { key: 'tunnel.stateActive', tone: 'success' },
  starting: { key: 'tunnel.stateStarting', tone: 'warning' },
  error: { key: 'tunnel.stateError', tone: 'danger' },
  stopped: { key: 'tunnel.stateStopped' }
}
const DOT: Record<TunnelStatus, string> = {
  active: 'bg-success',
  starting: 'bg-warning animate-pulse',
  error: 'bg-danger',
  stopped: 'bg-edge-strong'
}
/** Viền + nền của thẻ ở Dark/Light (Neon tự tô lại theo `--tone`, xem `.ui-tun-row` trong main.css). */
const ROW_CLASS: Record<TunnelStatus, string> = {
  active: 'border-success/45 bg-success/[0.06]',
  starting: 'border-warning/45 bg-warning/[0.05]',
  error: 'border-danger/40 bg-input/40',
  stopped: 'border-edge bg-input/40'
}
/** Màu ô icon theo dịch vụ đích — chỉ để mắt phân biệt nhanh DB / web / proxy. */
const GLYPH_TONE: Record<TunnelGlyph, string> = {
  db: 'var(--tone-violet)',
  web: 'var(--tone-cyan)',
  socks: 'var(--tone-amber)',
  remote: 'var(--tone-pink)',
  forward: 'var(--tone-blue)'
}

type MenuState = { kind: 'more' | 'filter' | 'row'; anchor: HTMLElement; id?: string }

/**
 * Panel **Tunnels** của theme Workbench: tiêu đề + số đang chạy, ô tìm + bộ lọc loại/host, chip
 * Tất cả / Đang chạy / Yêu thích (/ Lỗi khi có), mỗi tunnel một thẻ, dải thống kê ở đáy.
 *
 * Chạy/Dừng ngay trên nhãn trạng thái của dòng (hover thì nhãn đổi thành việc sẽ làm); mọi việc
 * khác ở menu ⋮. Form tạo/sửa vẫn là của hộp Tunnels (panel 230px không phải chỗ đặt form) —
 * panel chỉ nhờ hộp mở thẳng vào form qua `formIntent`.
 *
 * Đường sóng nhỏ trên dòng đang chạy là KÝ HIỆU "đang chạy", không phải biểu đồ: tunnel không
 * báo lưu lượng nên không có số liệu nào để vẽ.
 */
export function TunnelsPanel() {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const tunnels = useDataStore((s) => s.tunnels)
  const states = useDataStore((s) => s.tunnelStates)
  const startTunnel = useDataStore((s) => s.startTunnel)
  const stopTunnel = useDataStore((s) => s.stopTunnel)
  const saveTunnel = useDataStore((s) => s.saveTunnel)
  const deleteTunnel = useDataStore((s) => s.deleteTunnel)
  const favIds = useTunnelFavoritesStore((s) => s.ids)
  const toggleFav = useTunnelFavoritesStore((s) => s.toggle)
  const push = useToastsStore((s) => s.push)

  const [filter, setFilter] = useState<TunnelListFilter>('all')
  const [query, setQuery] = useState('')
  const [types, setTypes] = useState<TunnelType[]>([])
  const [hostIds, setHostIds] = useState<string[]>([])
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<TunnelRuleDto | null>(null)

  const hostLabel = useCallback((id: string) => hosts.find((h) => h.id === id)?.label ?? t('tunnel.hostDeleted'), [hosts, t])
  const ordered = useMemo(() => pinnedFirst(tunnels, favIds), [tunnels, favIds])
  const counts = useMemo(() => tunnelCounts(tunnels, states, favIds), [tunnels, states, favIds])
  const visible = useMemo(
    () => filterTunnels(ordered, { filter, query, types, hostIds, favIds, states, hostLabel }),
    [ordered, filter, query, types, hostIds, favIds, states, hostLabel]
  )
  const tunnelHosts = useMemo(
    () =>
      [...new Set(tunnels.map((r) => r.hostId))]
        .map((id) => ({ id, label: hostLabel(id), n: tunnels.filter((r) => r.hostId === id).length }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [tunnels, hostLabel]
  )
  const extraFilters = types.length + hostIds.length
  const narrowed = extraFilters > 0 || query.trim() !== '' || filter !== 'all'

  // Chip "Lỗi" chỉ hiện khi có lỗi — hết lỗi mà vẫn đứng ở chip đó thì danh sách rỗng không lý do
  useEffect(() => {
    if (filter === 'errors' && counts.errors === 0) setFilter('all')
  }, [filter, counts.errors])

  const closeMenu = useCallback(() => setMenu(null), [])
  const toggleMenu = (kind: MenuState['kind'], e: React.MouseEvent<HTMLElement>, id?: string): void => {
    const anchor = e.currentTarget
    setMenu((m) => (m && m.anchor === anchor ? null : { kind, anchor, id }))
  }
  const openForm = (intent: { kind: 'new' } | { kind: 'edit'; id: string } | null): void => {
    const ui = useUiStore.getState()
    ui.setFormIntent(intent && { target: 'tunnels', ...intent })
    ui.setModal('tunnels')
  }
  const toggleRun = (rule: TunnelRuleDto): void => {
    void (isTunnelRunning(states[rule.id]?.status) ? stopTunnel(rule.id) : startTunnel(rule.id))
  }
  const copyAddress = (addr: string): void => {
    void navigator.clipboard.writeText(addr).then(
      () => push(t('tunnel.addressCopied', { addr }), 'info'),
      (error: unknown) => push(error instanceof Error ? error.message : String(error))
    )
  }
  const toggleAutoStart = (rule: TunnelRuleDto): void => {
    void saveTunnel({
      id: rule.id,
      hostId: rule.hostId,
      type: rule.type,
      label: rule.label,
      bindHost: rule.bindHost,
      bindPort: rule.bindPort,
      destHost: rule.destHost,
      destPort: rule.destPort,
      autoStart: !rule.autoStart
    })
  }
  const clearAll = (): void => {
    setFilter('all')
    setQuery('')
    setTypes([])
    setHostIds([])
  }

  const runningRules = tunnels.filter((r) => isTunnelRunning(states[r.id]?.status))
  const favStopped = tunnels.filter((r) => favIds.includes(r.id) && !isTunnelRunning(states[r.id]?.status))
  const menuRule = menu?.kind === 'row' ? tunnels.find((r) => r.id === menu.id) : undefined

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {/* Tiêu đề */}
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2.5">
        <span className="text-accent hidden @[16rem]:inline">
          <NavGlyph id="tunnels" size={18} />
        </span>
        <h2 className="ui-mon-title text-content min-w-0 truncate text-[15px] font-semibold">{t('dashboard.tunnels')}</h2>
        <StatusPill tone={counts.running > 0 ? 'success' : undefined} title={t('tunnel.activeCount', { n: counts.running, total: counts.all })}>
          <span className={`size-1.5 rounded-full ${counts.running > 0 ? 'bg-success' : 'bg-subtle'}`} />
          <span className="tabular-nums">{counts.running}</span>
          <span className="hidden @[17rem]:inline">{t('tunnel.runningWord')}</span>
        </StatusPill>
        <span className="flex-1" />
        <SquareButton icon="plus" title={t('tunnel.newShort')} onClick={() => openForm({ kind: 'new' })} />
        <SquareButton icon="more" title={t('tunnel.moreActions')} pressed={menu?.kind === 'more'} onClick={(e) => toggleMenu('more', e)} />
      </div>

      {tunnels.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 pb-10 text-center">
          <span className="ui-sftp-logo border-accent/40 bg-accent/10 text-accent mb-1 grid size-12 place-items-center rounded-xl border">
            <NavGlyph id="tunnels" size={24} />
          </span>
          <p className="text-content text-sm font-medium">{t('tunnel.empty')}</p>
          <p className="text-subtle text-[11px] leading-relaxed">{t('tunnel.emptyHint')}</p>
          <Button variant="primary" className="mt-1 !text-xs" onClick={() => openForm({ kind: 'new' })}>
            {t('tunnel.new')}
          </Button>
        </div>
      ) : (
        <>
          {/* Ô tìm + bộ lọc loại/host */}
          <div className="flex shrink-0 gap-1.5 px-3">
            <label className="ui-field border-edge bg-input focus-within:border-accent flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1.5">
              <PanelGlyph id="search" size={14} className="text-subtle" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuery('')
                }}
                placeholder={t('tunnel.searchPh')}
                spellCheck={false}
                className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
              />
              {query && (
                <button type="button" className="text-subtle hover:text-content" title={t('tunnel.clearSearch')} aria-label={t('tunnel.clearSearch')} onClick={() => setQuery('')}>
                  <PanelGlyph id="close" size={12} />
                </button>
              )}
            </label>
            <SquareButton
              icon="filter"
              size="lg"
              title={t('tunnel.filterTitle')}
              pressed={menu?.kind === 'filter' || extraFilters > 0}
              badge={extraFilters > 0}
              onClick={(e) => toggleMenu('filter', e)}
            />
          </div>

          {/* Chip */}
          <ChipRow>
            <FilterPill active={filter === 'all'} icon={<PanelGlyph id="all" size={12} />} count={counts.all} onClick={() => setFilter('all')}>
              {t('tunnel.chipAll')}
            </FilterPill>
            <FilterPill active={filter === 'running'} icon={<span className="bg-success block size-2 rounded-full" />} count={counts.running} onClick={() => setFilter('running')}>
              {t('tunnel.chipRunning')}
            </FilterPill>
            <FilterPill
              active={filter === 'favorites'}
              icon={<PanelGlyph id="star" size={12} filled className="text-warning" />}
              count={counts.favorites}
              onClick={() => setFilter('favorites')}
            >
              {t('tunnel.chipFavorites')}
            </FilterPill>
            {counts.errors > 0 && (
              <FilterPill active={filter === 'errors'} icon={<span className="bg-danger block size-2 rounded-full" />} count={counts.errors} onClick={() => setFilter('errors')}>
                {t('tunnel.chipErrors')}
              </FilterPill>
            )}
          </ChipRow>

          {/* Danh sách */}
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-2">
            {visible.length === 0 ? (
              <div className="text-subtle px-2 py-6 text-center text-[11px]">
                <p>{t('tunnel.noMatch')}</p>
                {narrowed && (
                  <button type="button" className="text-accent mt-1 hover:underline" onClick={clearAll}>
                    {t('tunnel.clearFilters')}
                  </button>
                )}
              </div>
            ) : (
              visible.map((rule) => (
                <TunnelRow
                  key={rule.id}
                  rule={rule}
                  status={states[rule.id]?.status ?? 'stopped'}
                  detail={states[rule.id]?.detail}
                  fav={favIds.includes(rule.id)}
                  host={hostLabel(rule.hostId)}
                  open={openId === rule.id}
                  menuOpen={menu?.kind === 'row' && menu.id === rule.id}
                  onToggleFav={() => toggleFav(rule.id)}
                  onToggleRun={() => toggleRun(rule)}
                  onToggleOpen={() => setOpenId(openId === rule.id ? null : rule.id)}
                  onMenu={(e) => toggleMenu('row', e, rule.id)}
                  onCopy={copyAddress}
                  onEdit={() => openForm({ kind: 'edit', id: rule.id })}
                />
              ))
            )}
          </div>

          {/* Thống kê */}
          <div className="ui-tun-stats border-edge bg-panel mx-3 mt-1 mb-3 grid shrink-0 grid-cols-3 rounded-xl border py-2.5">
            <Stat icon={<NavGlyph id="tunnels" size={22} />} color="var(--c-accent)" value={counts.all} label={t('tunnel.statTotal')} />
            <Stat icon={<PanelGlyph id="playCircle" size={24} />} color="var(--c-success)" value={counts.running} label={t('tunnel.statRunning')} divider />
            <Stat icon={<PanelGlyph id="pauseCircle" size={24} />} color="var(--c-muted)" value={counts.stopped} label={t('tunnel.statStopped')} divider />
          </div>
        </>
      )}

      {menu?.kind === 'more' && (
        <PanelMenu anchor={menu.anchor} onClose={closeMenu} width={236}>
          <MenuItem
            icon="manage"
            label={t('tunnel.openManager')}
            onClick={() => {
              closeMenu()
              openForm(null)
            }}
          />
          <MenuItem
            icon="tab"
            label={t('tabs.openInTab')}
            onClick={() => {
              closeMenu()
              useTabsStore.getState().openToolTab('tunnels')
            }}
          />
          <MenuItem
            icon="window"
            label={t('tunnel.detach')}
            title={t('tunnel.detachHint')}
            onClick={() => {
              closeMenu()
              void window.infra.tunnels.openDetached()
            }}
          />
          {(favStopped.length > 0 || runningRules.length > 0) && <MenuSep />}
          {favStopped.length > 0 && (
            <MenuItem
              icon="play"
              label={t('tunnel.startFavorites', { n: favStopped.length })}
              onClick={() => {
                closeMenu()
                for (const r of favStopped) void startTunnel(r.id)
              }}
            />
          )}
          {runningRules.length > 0 && (
            <MenuItem
              icon="stop"
              label={t('tunnel.stopAll', { n: runningRules.length })}
              onClick={() => {
                closeMenu()
                for (const r of runningRules) void stopTunnel(r.id)
              }}
            />
          )}
          <MenuSep />
          <MenuItem
            icon="close"
            label={t('workbench.closePanel')}
            hint="Ctrl+Shift+H"
            onClick={() => {
              closeMenu()
              useUiStore.getState().toggleSidebar()
            }}
          />
        </PanelMenu>
      )}

      {menu?.kind === 'filter' && (
        <PanelMenu anchor={menu.anchor} onClose={closeMenu} width={220}>
          <MenuHeading>{t('tunnel.filterType')}</MenuHeading>
          {TYPES.map((ty) => (
            <MenuItem
              key={ty}
              label={t(TYPE_SHORT[ty])}
              title={t(TYPE_LONG[ty])}
              hint={String(tunnels.filter((r) => r.type === ty).length)}
              checked={types.includes(ty)}
              onClick={() => setTypes((cur) => (cur.includes(ty) ? cur.filter((x) => x !== ty) : [...cur, ty]))}
            />
          ))}
          {tunnelHosts.length > 1 && (
            <>
              <MenuHeading>{t('tunnel.filterHost')}</MenuHeading>
              {tunnelHosts.map((h) => (
                <MenuItem
                  key={h.id}
                  label={h.label}
                  hint={String(h.n)}
                  checked={hostIds.includes(h.id)}
                  onClick={() => setHostIds((cur) => (cur.includes(h.id) ? cur.filter((x) => x !== h.id) : [...cur, h.id]))}
                />
              ))}
            </>
          )}
          {extraFilters > 0 && (
            <>
              <MenuSep />
              <MenuItem
                icon="close"
                label={t('tunnel.clearFilters')}
                onClick={() => {
                  setTypes([])
                  setHostIds([])
                }}
              />
            </>
          )}
        </PanelMenu>
      )}

      {menu?.kind === 'row' && menuRule && (
        <RowMenu
          rule={menuRule}
          anchor={menu.anchor}
          running={isTunnelRunning(states[menuRule.id]?.status)}
          fav={favIds.includes(menuRule.id)}
          onClose={closeMenu}
          onToggleRun={() => toggleRun(menuRule)}
          onCopy={copyAddress}
          onEdit={() => openForm({ kind: 'edit', id: menuRule.id })}
          onToggleFav={() => toggleFav(menuRule.id)}
          onToggleAutoStart={() => toggleAutoStart(menuRule)}
          onDelete={() => setConfirmDelete(menuRule)}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title={t('tunnel.deleteTitle')}
          message={t('tunnel.deleteMsg', { label: tunnelName(confirmDelete) })}
          onConfirm={() => {
            void deleteTunnel(confirmDelete.id)
            setConfirmDelete(null)
          }}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  )
}

function TunnelRow({
  rule,
  status,
  detail,
  fav,
  host,
  open,
  menuOpen,
  onToggleFav,
  onToggleRun,
  onToggleOpen,
  onMenu,
  onCopy,
  onEdit
}: {
  readonly rule: TunnelRuleDto
  readonly status: TunnelStatus
  readonly detail?: string
  readonly fav: boolean
  readonly host: string
  readonly open: boolean
  readonly menuOpen: boolean
  readonly onToggleFav: () => void
  readonly onToggleRun: () => void
  readonly onToggleOpen: () => void
  readonly onMenu: (e: React.MouseEvent<HTMLElement>) => void
  readonly onCopy: (addr: string) => void
  readonly onEdit: () => void
}) {
  const t = useT()
  const glyph = tunnelGlyph(rule)
  const failed = status === 'error' && Boolean(detail)
  const sub = failed ? detail : tunnelHasOwnName(rule) ? `${host} · ${tunnelRoute(rule)}` : host
  const addr = tunnelLocalAddress(rule)
  return (
    <div
      data-status={status}
      className={`ui-row ui-tun-row group rounded-lg border ${ROW_CLASS[status]}`}
      // Màu viền/quầng theo TRẠNG THÁI (đang mở = vàng), không theo "running" của nút Chạy/Dừng
      style={toneStyle(STATE[status].tone)}
    >
      <div className="flex items-center gap-1.5 py-1.5 pr-1 pl-1">
        {/* ★ khi đã ghim; chưa ghim thì là chấm trạng thái, hover hiện ☆ để ghim */}
        <button
          type="button"
          className="hover:bg-hover grid size-5 shrink-0 place-items-center rounded"
          title={fav ? t('sidebar.unfavorite') : t('sidebar.favorite')}
          aria-label={fav ? t('sidebar.unfavorite') : t('sidebar.favorite')}
          aria-pressed={fav}
          onClick={onToggleFav}
        >
          {fav ? (
            <PanelGlyph id="star" size={13} filled className="text-warning" />
          ) : (
            <>
              <span className={`size-2 rounded-full group-hover:hidden ${DOT[status]}`} />
              <PanelGlyph id="star" size={13} className="text-subtle hidden group-hover:block" />
            </>
          )}
        </button>
        {/* Panel kéo hẹp tới 200px: dưới 16rem bỏ ô icon loại để tên tunnel còn đọc được */}
        <span
          className="hidden size-7 shrink-0 place-items-center rounded-md @[16rem]:grid"
          style={{ color: GLYPH_TONE[glyph], background: `color-mix(in srgb, ${GLYPH_TONE[glyph]} 14%, transparent)` }}
          title={t(TYPE_LONG[rule.type])}
        >
          <PanelGlyph id={glyph} size={15} />
        </span>
        <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={open} title={`${host} · ${tunnelFullRoute(rule)}`} onClick={onToggleOpen}>
          <span className="text-content block truncate text-[12.5px] font-medium">{tunnelName(rule)}</span>
          <span className={`block truncate text-[10.5px] ${failed ? 'text-danger' : 'text-subtle'}`}>{sub}</span>
        </button>
        {status === 'active' && (
          <svg viewBox="0 0 44 14" width="34" height="12" aria-hidden className="ui-tun-pulse hidden shrink-0 @[21rem]:block">
            <path d="M1 11h11c4 0 5-8 9.5-8S27 11 31 11h12" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        <StateButton status={status} detail={detail} onClick={onToggleRun} />
        <button
          type="button"
          className={`hover:bg-hover hover:text-content grid size-6 shrink-0 place-items-center rounded-md ${menuOpen ? 'bg-hover text-content' : 'text-subtle'}`}
          title={t('tunnel.rowActions')}
          aria-label={t('tunnel.rowActions')}
          aria-expanded={menuOpen}
          onClick={onMenu}
        >
          <PanelGlyph id="kebab" size={15} />
        </button>
      </div>
      {open && (
        <div className="border-edge/60 text-subtle space-y-1 border-t px-3 py-2 text-[11px]">
          <div className="text-muted font-mono break-all">{tunnelFullRoute(rule)}</div>
          <div>
            {t('dashboard.tunnelVia', { host })} · {t(TYPE_SHORT[rule.type])}
          </div>
          {rule.autoStart && (
            <div className="text-warning flex items-center gap-1">
              <PanelGlyph id="bolt" size={11} />
              {t('tunnel.autoStart')}
            </div>
          )}
          {failed && <div className="text-danger break-words">{detail}</div>}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {addr && (
              <SmallButton icon="copy" title={t('tunnel.copyAddress', { addr })} onClick={() => onCopy(addr)}>
                <span className="font-mono">{addr}</span>
              </SmallButton>
            )}
            <SmallButton icon="edit" onClick={onEdit}>
              {t('tunnel.edit')}
            </SmallButton>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Nhãn trạng thái kiêm nút Chạy/Dừng: thường hiện trạng thái, hover đổi thành việc sẽ làm; panel
 * hẹp (dưới ~288px) chỉ còn icon ▶/■ — phần đổi chữ do CSS lo (`.ui-tun-state` trong main.css).
 */
function StateButton({ status, detail, onClick }: { readonly status: TunnelStatus; readonly detail?: string; readonly onClick: () => void }) {
  const t = useT()
  const running = isTunnelRunning(status)
  const state = STATE[status]
  const title = status === 'error' && detail ? t('tunnel.clickToRetry', { detail }) : running ? t('tunnel.clickToStop') : t('tunnel.clickToStart')
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      data-status={status}
      className="ui-status ui-tun-state flex h-6 shrink-0 items-center justify-center gap-1 px-1.5 text-[10.5px] leading-none whitespace-nowrap"
      style={toneStyle(state.tone)}
    >
      <span className="ui-tun-lbl items-center gap-1">
        <span className={`size-1.5 rounded-full ${DOT[status]}`} />
        {t(state.key)}
      </span>
      <span className="ui-tun-act items-center gap-1">
        <PanelGlyph id={running ? 'stop' : 'play'} size={10} />
        <span className="ui-tun-act-text">{running ? t('tunnel.stop') : t('tunnel.start')}</span>
      </span>
    </button>
  )
}

function RowMenu({
  rule,
  anchor,
  running,
  fav,
  onClose,
  onToggleRun,
  onCopy,
  onEdit,
  onToggleFav,
  onToggleAutoStart,
  onDelete
}: {
  readonly rule: TunnelRuleDto
  readonly anchor: HTMLElement
  readonly running: boolean
  readonly fav: boolean
  readonly onClose: () => void
  readonly onToggleRun: () => void
  readonly onCopy: (addr: string) => void
  readonly onEdit: () => void
  readonly onToggleFav: () => void
  readonly onToggleAutoStart: () => void
  readonly onDelete: () => void
}) {
  const t = useT()
  const addr = tunnelLocalAddress(rule)
  const run = (fn: () => void) => () => {
    onClose()
    fn()
  }
  return (
    <PanelMenu anchor={anchor} onClose={onClose} width={236}>
      <MenuItem icon={running ? 'stop' : 'play'} label={running ? t('tunnel.stop') : t('tunnel.start')} onClick={run(onToggleRun)} />
      {addr && <MenuItem icon="copy" label={t('tunnel.copyAddress', { addr })} onClick={run(() => onCopy(addr))} />}
      <MenuItem icon="edit" label={t('tunnel.edit')} onClick={run(onEdit)} />
      <MenuSep />
      <MenuItem icon="star" label={t('tunnel.favoriteToggle')} checked={fav} onClick={onToggleFav} />
      <MenuItem icon="bolt" label={t('tunnel.autoStart')} title={t('tunnel.autoStartHint')} checked={rule.autoStart} onClick={onToggleAutoStart} />
      <MenuSep />
      <MenuItem icon="trash" danger label={`${t('common.delete')}…`} onClick={run(onDelete)} />
    </PanelMenu>
  )
}

function SmallButton({ icon, title, onClick, children }: { readonly icon: PanelGlyphId; readonly title?: string; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px]"
    >
      <PanelGlyph id={icon} size={11} />
      <span className="truncate">{children}</span>
    </button>
  )
}

function Stat({ icon, color, value, label, divider }: { readonly icon: ReactNode; readonly color: string; readonly value: number; readonly label: string; readonly divider?: boolean }) {
  return (
    <div className={`flex min-w-0 items-center justify-center gap-2 px-1.5 ${divider ? 'border-edge border-l' : ''}`}>
      <span className="hidden shrink-0 @[19rem]:block" style={{ color }}>
        {icon}
      </span>
      <span className="min-w-0 text-center @[19rem]:text-left">
        <span className="text-content block text-base leading-5 font-semibold tabular-nums">{value}</span>
        <span className="text-subtle block truncate text-[10px]">{label}</span>
      </span>
    </div>
  )
}
