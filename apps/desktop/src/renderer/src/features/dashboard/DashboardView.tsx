import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { collectAttention, pluginCheckAttention, type AttentionKind, type MetricHistoryHostDto, type MetricHistoryPointDto, type TunnelRuleDto } from '@infra/shared'
import type { WorkspaceTab } from '../../stores/tabs'
import { useDataStore } from '../../stores/data'
import { pinnedFirst, useFavoritesStore, useTunnelFavoritesStore } from '../../stores/favorites'
import { useMonitorStore } from '../../stores/monitor'
import { useSettingsStore } from '../../stores/settings'
import { useTabsStore } from '../../stores/tabs'
import { useUiStore } from '../../stores/ui'
import { useReplicationStore } from '../../stores/replication'
import { useWatcherStore } from '../../stores/watcher'
import { AreaSpark } from '../../components/AreaSpark'
import { useWorkspacesStore } from '../../stores/workspaces'
import { Button } from '../../components/ui'
import { Chevron, HostGlyph, NavGlyph } from '../../components/icons'
import { OfficePanel } from '../../components/OfficePanel'
import { ServerStack } from '../../components/ServerStack'
import { HeaderWave } from '../../components/HeaderWave'
import { MonGlyph } from '../../components/MonitorGlyphs'
import { toneStyle } from '../../components/surface'
import { TOOL_ART } from '../../lib/toolArt'
import { ToolGrid } from './ToolGrid'
import { GroupHostsPanel } from './GroupHostsPanel'
import { APP_SHORTCUTS, terminalShortcuts } from '../../lib/shortcutList'
import { useHttpChecksStore } from '../../stores/httpChecks'
import { usePluginChecksStore } from '../../stores/pluginChecks'
import { useT } from '../../i18n'

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const

/** Nhãn cho từng loại vấn đề trên dải "Cần chú ý". */
const ATTENTION_LABEL: Record<AttentionKind, 'dashboard.attHostDown' | 'dashboard.attTunnel' | 'dashboard.attRepl' | 'dashboard.attHttp' | 'dashboard.attCheck'> = {
  'host-down': 'dashboard.attHostDown',
  'tunnel-error': 'dashboard.attTunnel',
  replication: 'dashboard.attRepl',
  'http-down': 'dashboard.attHttp',
  'plugin-check': 'dashboard.attCheck'
}

// Giống Sidebar: user@host hoặc user@host:port thì coi là quick-connect target
const QUICK_PATTERN = /^[^@\s]+@[^@\s]+$/
const QUICK_PORT_PATTERN = /^[^@\s]+@.+:\d+$/

/** Khoảng thời gian của mục "Kết nối gần đây" — nhớ lựa chọn giữa các lần mở app. */
type RecentRange = '24h' | '7d' | '30d' | 'all'
const RECENT_RANGES: { id: RecentRange; ms: number | null; key: 'dashboard.range24h' | 'dashboard.range7d' | 'dashboard.range30d' | 'dashboard.rangeAll' }[] = [
  { id: '24h', ms: 86_400_000, key: 'dashboard.range24h' },
  { id: '7d', ms: 7 * 86_400_000, key: 'dashboard.range7d' },
  { id: '30d', ms: 30 * 86_400_000, key: 'dashboard.range30d' },
  { id: 'all', ms: null, key: 'dashboard.rangeAll' }
]
const RECENT_RANGE_KEY = 'infra.dashboard.recentRange'
/** data store chỉ nạp 50 mục lịch sử mới nhất (`listHistory(50)`) — đủ số này thì đếm là "50+". */
const HISTORY_CAP = 50
const RECENT_SHOWN = 10

function loadRecentRange(): RecentRange {
  try {
    const v = localStorage.getItem(RECENT_RANGE_KEY)
    return RECENT_RANGES.some((r) => r.id === v) ? (v as RecentRange) : '7d'
  } catch {
    return '7d'
  }
}

/** Gắn màu nhấn cho một thẻ: biến `--tone` thừa kế xuống icon chồng máy, viền, quầng (Neon). */
function hue(color: string): CSSProperties {
  return { ['--tone' as string]: color } as CSSProperties
}

/** Thời điểm kết nối: hôm nay → giờ:phút, cũ hơn → ngày/tháng. */
function formatWhen(ts: number, locale: string): string {
  const d = new Date(ts)
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  if (sameDay) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })
}

function isToday(ts: number): boolean {
  return ts >= new Date().setHours(0, 0, 0, 0)
}

/** Tóm tắt workspace "n server · n tab · n pane" — nhóm máy chủ + bố cục đã lưu (nếu có). */
function summarize(ws: { hostIds: string[]; tabs: WorkspaceTab[] }, t: ReturnType<typeof useT>): string {
  const parts = [t('ws.servers', { n: ws.hostIds.length })]
  if (ws.tabs.length > 0) {
    const panes = ws.tabs.reduce((n, tab) => n + (tab.kind === 'terminal' ? tab.panes.length : 0), 0)
    parts.push(t('ws.summaryTabs', { n: ws.tabs.length }), t('ws.summaryPanes', { n: panes }))
  }
  return parts.join(' · ')
}

/** Đường đi của tunnel cho dòng chi tiết: `:8080 → db:5432`, SOCKS thì chỉ có cổng nghe. */
function tunnelRoute(rule: TunnelRuleDto): string {
  const bind = `${rule.bindHost && rule.bindHost !== '127.0.0.1' && rule.bindHost !== 'localhost' ? rule.bindHost : ''}:${rule.bindPort}`
  if (rule.type === 'D') return `SOCKS ${bind}`
  return `${bind} → ${rule.destHost ?? '?'}:${rule.destPort ?? '?'}`
}

/**
 * Trang Dashboard — màn hình home nằm dưới các tab (activeId=null), mở qua nút 🏠.
 * Đọc dữ liệu có sẵn ở renderer (hosts/history/favorites/tunnels/workspaces); riêng mục
 * "Lịch sử monitoring" query metrics.db qua IPC (chỉ khi Dashboard đang hiện).
 * Card dùng bg-panel: khi bật ảnh nền, --c-panel đã bán trong suốt.
 * Trạng thái realtime vẫn là việc của MonitorDock góc phải — ở đây chỉ có LỊCH SỬ.
 */
export function DashboardView({ active }: { active: boolean }) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const history = useDataStore((s) => s.history)
  const tunnels = useDataStore((s) => s.tunnels)
  const tunnelStates = useDataStore((s) => s.tunnelStates)
  const startTunnel = useDataStore((s) => s.startTunnel)
  const stopTunnel = useDataStore((s) => s.stopTunnel)
  const favIds = useFavoritesStore((s) => s.ids)
  const tunnelFavIds = useTunnelFavoritesStore((s) => s.ids)
  const workspaces = useWorkspacesStore((s) => s.workspaces)
  const openWorkspace = useWorkspacesStore((s) => s.open)
  const { openLocal, openSsh, openQuick, openToolTab } = useTabsStore()
  const setModal = useUiStore((s) => s.setModal)
  const termShortcuts = useSettingsStore((s) => s.shortcuts)
  const [quick, setQuick] = useState('')
  /**
   * Đảo đang mở danh sách host đầy đủ (bấm đảo trên sơ đồ văn phòng) — hiện INLINE ngay dưới sơ
   * đồ, có nút quay lại. Chuỗi rỗng = các máy chưa thuộc nhóm nào. Lưu id chứ không lưu DTO: nhóm
   * bị xoá/đổi trong lúc xem thì danh sách tự đóng thay vì hiện bản đã cũ.
   */
  const [viewGroupKey, setViewGroupKey] = useState<string | null>(null)
  const [recentRange, setRecentRange] = useState<RecentRange>(loadRecentRange)
  /** Tunnel đang mở dòng chi tiết (đường đi, máy, lỗi) — một dòng một lúc cho danh sách khỏi xô lệch. */
  const [openTunnelId, setOpenTunnelId] = useState<string | null>(null)

  const watcherEnabled = useWatcherStore((s) => s.enabled)
  const hostStatuses = useWatcherStore((s) => s.statuses)
  const replRuntime = useReplicationStore((s) => s.runtime)

  /**
   * Chỉ những slave có chẩn đoán mức `critical` mới lên dải: `warn` xuất hiện thường xuyên
   * (trễ nhấp nhô) và đưa hết vào thì dải lúc nào cũng đỏ, tức là hết tác dụng.
   */
  const replicaIssues = useMemo(
    () =>
      Object.values(replRuntime).flatMap((pair) =>
        Object.entries(pair.replicas).flatMap(([replicaId, entry]) => {
          const worst = entry.snapshot.diagnoses.find((d) => d.severity === 'critical')
          return worst ? [{ id: replicaId, label: entry.snapshot.sample.replicaLabel, detail: worst.title }] : []
        })
      ),
    [replRuntime]
  )

  // Theo dõi URL: check đang BÁO (fail liên tiếp đủ số lần) cũng lên dải "Cần chú ý"
  const httpChecks = useHttpChecksStore((s) => s.checks)
  const httpSummaries = useHttpChecksStore((s) => s.summaries)
  // Kiểm tra định kỳ của plugin: cùng những vấn đề đã báo, và chỉ mức nguy hiểm
  const checksOverview = usePluginChecksStore((s) => s.overview)
  const attention = useMemo(
    () =>
      collectAttention({
        watcherEnabled,
        hosts,
        hostStatus: hostStatuses,
        tunnels,
        tunnelState: tunnelStates,
        replicaIssues,
        httpChecks,
        httpState: httpSummaries,
        checkIssues: pluginCheckAttention(checksOverview?.schedules ?? [])
      }),
    [watcherEnabled, hosts, hostStatuses, tunnels, tunnelStates, replicaIssues, httpChecks, httpSummaries, checksOverview]
  )

  // Cheat sheet: phím app (cố định) + 4 phím terminal theo đúng giá trị user đang đặt
  const shortcuts = useMemo(
    () => [...APP_SHORTCUTS, ...terminalShortcuts(termShortcuts)],
    [termShortcuts]
  )

  /**
   * Kết nối trong khoảng đã chọn. Lịch sử bị vault dedup theo target (mỗi đích một dòng, giữ lần
   * mới nhất) → số đếm = "số đích khác nhau", và chỉ có lần THÀNH CÔNG (main ghi lúc trạng thái
   * chuyển `connected`). Không có số lần lỗi nên không vẽ — đừng bịa số.
   */
  const recent = useMemo(() => {
    const ms = RECENT_RANGES.find((r) => r.id === recentRange)?.ms ?? null
    const from = ms === null ? 0 : Date.now() - ms
    const list = history.filter((h) => h.connectedAt >= from)
    // Cả 50 mục nạp được đều lọt vào khoảng → thật ra có thể còn nữa
    return { list, capped: history.length >= HISTORY_CAP && list.length === history.length }
  }, [history, recentRange])

  const pickRecentRange = (id: RecentRange): void => {
    setRecentRange(id)
    try {
      localStorage.setItem(RECENT_RANGE_KEY, id)
    } catch {
      /* chỉ là nhớ lựa chọn — không lưu được thì lần sau về mặc định */
    }
  }

  const favHosts = useMemo(() => hosts.filter((h) => favIds.includes(h.id)), [hosts, favIds])
  const groupColor = useMemo(() => new Map(groups.map((g) => [g.id, g.color])), [groups])

  // Tunnel được ghim nổi lên đầu — cùng thứ tự với modal/tab Tunnels và cửa sổ tách rời
  const orderedTunnels = useMemo(() => pinnedFirst(tunnels, tunnelFavIds), [tunnels, tunnelFavIds])

  // Đảo đang mở → nhóm + máy của nó, xếp theo ĐÚNG quy tắc của sơ đồ (buildOffice): máy trỏ tới
  // nhóm đã bị xoá cũng nằm ở đảo "chưa thuộc nhóm nào"
  const viewGroup = useMemo(() => {
    if (viewGroupKey === null) return null
    if (viewGroupKey === '') {
      const known = new Set(groups.map((g) => g.id))
      const loose = hosts.filter((h) => !h.groupId || !known.has(h.groupId))
      return loose.length > 0 ? { group: { name: t('office.ungrouped'), color: null, username: null }, hosts: loose } : null
    }
    const group = groups.find((g) => g.id === viewGroupKey)
    return group ? { group, hosts: hosts.filter((h) => h.groupId === group.id) } : null
  }, [viewGroupKey, groups, hosts, t])

  const isQuick = QUICK_PATTERN.test(quick.trim()) || QUICK_PORT_PATTERN.test(quick.trim())

  const connectQuick = (): void => {
    if (!isQuick) return
    void openQuick(quick.trim())
    setQuick('')
  }

  const manageLink = (target: 'workspaces' | 'tunnels'): ReactNode => (
    <button
      className="text-accent flex items-center gap-1 text-[11px] hover:underline"
      onClick={() => (target === 'workspaces' ? openToolTab('workspaces') : setModal(target))}
    >
      {t('dashboard.manage')} <span aria-hidden>→</span>
    </button>
  )

  const workspacesArt = TOOL_ART.workspaces?.art

  return (
    <div className={`absolute inset-0 overflow-y-auto ${active ? '' : 'hidden'}`}>
      {/* Dashboard giờ chứa nhiều mục hơn (lưới công cụ, lịch sử monitoring, workspaces,
          tunnels) nên nới rộng hẳn khung; max-w vẫn có để trên màn siêu rộng không bị
          kéo thành những hàng dài quá tầm mắt. */}
      <div className="mx-auto w-full max-w-[1600px] space-y-6 p-6">
        {/* Đầu trang là một khối riêng (mọi theme): icon chồng máy + tiêu đề + ngày, nhãn tình
            trạng hệ thống, rồi kết nối nhanh + Terminal mới ở bên phải. Neon thêm nền gradient,
            quầng sáng và sóng sáng chạy ngang. `flex-wrap`: cửa sổ hẹp thì cụm phải xuống dòng
            chứ không tràn ra ngoài. KHÔNG `overflow-hidden` ở khối này: gợi ý "Kết nối tới …" thả
            xuống dưới ô nhập phải lòi ra ngoài khối — sóng sáng tự nằm gọn trong lớp riêng. */}
        <header className="ui-dash-hero border-edge bg-panel relative isolate flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border px-6 py-5">
          <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-xl" aria-hidden>
            <HeaderWave />
          </div>
          <div className="flex min-w-0 items-center gap-3.5">
            <span style={toneStyle('blue')} className="shrink-0">
              <ServerStack live size={62} className="ui-dash-stack" />
            </span>
            {/* ServerStack chỉ hiện ở Neon (như thẻ Yêu thích) — Tối/Sáng dùng ô icon nét phẳng */}
            <span className="ui-classic-only border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
                <rect x="3.5" y="3.5" width="17" height="7" rx="1.8" />
                <rect x="3.5" y="13.5" width="17" height="7" rx="1.8" />
                <path d="M7 7h.01M7 17h.01M11 7h6M11 17h6" />
              </svg>
            </span>
            <div className="min-w-0">
              <h1 className="ui-mon-title text-content text-[1.75rem] leading-tight font-bold">{t('dashboard.title')}</h1>
              <p className="text-muted mt-0.5 text-[13px]">
                {new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            </div>
          </div>
          <span className="bg-edge-strong hidden h-10 w-px sm:block" aria-hidden />
          <HealthPill alerts={attention.length} watcherOn={watcherEnabled} />
          {/* Kết nối nhanh nằm cùng hàng với "Terminal mới": cả hai đều là "mở một phiên mới", để
              chung một chỗ thì khỏi phải đi tìm. Gợi ý xác nhận thả xuống dạng absolute vì hàng
              đầu trang không còn chỗ cho một dòng nữa bên dưới. */}
          <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2.5">
            <div className="relative">
              <label className="ui-field border-edge-strong bg-input focus-within:border-accent flex w-72 items-center gap-2 rounded-lg border px-3 py-2 lg:w-96">
                <span className="text-subtle shrink-0 font-mono text-xs font-bold" aria-hidden>
                  &gt;_
                </span>
                <input
                  value={quick}
                  onChange={(e) => setQuick(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') connectQuick()
                  }}
                  placeholder={t('dashboard.quickPlaceholder')}
                  aria-label={t('dashboard.quickConnect')}
                  title={t('dashboard.quickConnect')}
                  className="text-content placeholder-subtle min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </label>
              {isQuick && (
                <button
                  className="border-accent/40 bg-elevated text-accent-fg hover:bg-accent-soft/60 absolute top-full right-0 left-0 z-20 mt-1 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs shadow-lg"
                  onClick={connectQuick}
                >
                  <span className="text-accent">→</span>
                  <span className="truncate">{t('sidebar.connectTo', { target: quick.trim() })}</span>
                </button>
              )}
            </div>
            <Button variant="primary" className="ui-dash-new flex shrink-0 items-center gap-1.5 rounded-lg px-4 py-2 font-semibold" onClick={() => void openLocal()}>
              <svg width="13" height="13" viewBox="0 0 12 12" fill="none" aria-hidden>
                <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              {t('dashboard.newTerminal')}
            </Button>
          </div>
        </header>

        {/* Dải "Cần chú ý" — CHỈ hiện khi thật sự có vấn đề, và khi đó phải là thứ đầu tiên
            đập vào mắt nên nằm TRÊN cả lưới công cụ. Luôn hiện một khối kể cả khi trống thì
            mắt sẽ học cách bỏ qua nó, và lúc có chuyện thật cũng không ai nhìn. */}
        {attention.length > 0 && (
          <section className="border-danger/50 bg-danger/10 rounded-md border px-3 py-2.5">
            <h2 className="text-danger mb-2 text-[10px] font-semibold tracking-wider uppercase">
              ⚠ {t('dashboard.attention', { n: attention.length })}
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {attention.map((item) => (
                <span
                  key={item.id}
                  className="border-danger/40 bg-app text-content rounded border px-2 py-1 text-[11px]"
                  title={item.detail}
                >
                  {t(ATTENTION_LABEL[item.kind])} <span className="font-medium">{item.label}</span>
                  {item.detail && <span className="text-subtle"> · {item.detail}</span>}
                </span>
              ))}
            </div>
          </section>
        )}

        <ToolGrid />

        {/* Văn phòng hạ tầng (bản tổng quan) nằm NGAY DƯỚI lưới công cụ, chỗ các thẻ nhóm host
            trước đây: mỗi nhóm là một đảo, nên nó trả lời luôn câu "nhóm nào, máy nào đang có
            việc / đang báo động". Bấm một đảo → danh sách đầy đủ của nhóm hiện INLINE ngay dưới
            (không popup), có nút mở cả nhóm và nút quay lại. Chỉ mount khi Home đang hiện: phần
            này nghe hoạt động MCP / lệnh hàng loạt / hàng đợi SFTP, ẩn rồi thì không cần nghe. */}
        {active && hosts.length > 0 && (
          <section className="space-y-2">
            <OfficePanel
              variant="overview"
              pickedGroup={viewGroup ? viewGroupKey : null}
              onPickGroup={(key) => setViewGroupKey((cur) => (cur === key ? null : key))}
              onOpenFull={() => openToolTab('office')}
            />
            {viewGroup ? (
              <GroupHostsPanel group={viewGroup.group} hosts={viewGroup.hosts} onBack={() => setViewGroupKey(null)} />
            ) : (
              <p className="text-subtle text-[10px]">{t('office.homeHint')}</p>
            )}
          </section>
        )}

        <DashSection icon={<StarGlyph />} title={t('dashboard.favorites')}>
          {favHosts.length === 0 ? (
            <p className="text-subtle text-[11px]">{t('dashboard.noFavorites')}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {favHosts.map((host) => {
                const color = (host.groupId ? groupColor.get(host.groupId) : null) ?? 'var(--c-accent)'
                // Chấm trạng thái chỉ khi Watcher đang chạy và đã đo máy này — không đo thì không đoán
                const status = watcherEnabled ? hostStatuses[host.id] : undefined
                return (
                  <button
                    key={host.id}
                    className="ui-dash-card border-edge bg-panel hover:bg-hover flex min-w-0 items-center gap-3 rounded-md border px-3 py-2.5 text-left"
                    style={hue(color)}
                    title={t('sidebar.connectTo', { target: host.label })}
                    onClick={() => void openSsh(host.id)}
                  >
                    <ServerStack live={status?.ok === true} className="ui-dash-stack" size={34} />
                    <span className="ui-classic-only">
                      <HostGlyph color={color} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="text-content flex items-center gap-1.5 text-xs font-medium">
                        <span className="text-warning shrink-0" aria-hidden>
                          ★
                        </span>
                        <span className="truncate">{host.label}</span>
                      </span>
                      <span className="text-subtle mt-0.5 block truncate font-mono text-[11px]">
                        {host.username ? `${host.username}@` : ''}
                        {host.hostname}
                      </span>
                    </span>
                    {status && (
                      <span
                        className={`ui-dash-dot size-2 shrink-0 rounded-full ${status.ok ? 'bg-success' : 'bg-danger'}`}
                        title={status.ok ? t('watcher.up', { ms: status.latencyMs ?? 0 }) : t('watcher.down')}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </DashSection>

        <MonitorHistorySection active={active} locale={locale} />

        <DashSection
          icon={<NavGlyph id="history" size={18} />}
          title={t('dashboard.recent')}
          extra={
            history.length > 0 && (
              <span className="text-muted text-[11px] tabular-nums">
                {t('dashboard.recentCount', { n: recent.capped ? `${recent.list.length}+` : recent.list.length })}
              </span>
            )
          }
          action={
            <label className="text-subtle flex items-center gap-1.5 text-[11px]">
              {t('dashboard.rangeLabel')}
              <select
                value={recentRange}
                onChange={(e) => pickRecentRange(e.target.value as RecentRange)}
                className="ui-input border-edge bg-input text-content rounded border px-2 py-0.5 text-[11px] outline-none"
              >
                {RECENT_RANGES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {t(r.key)}
                  </option>
                ))}
              </select>
            </label>
          }
        >
          {history.length === 0 ? (
            <p className="text-subtle text-[11px]">{t('dashboard.noRecent')}</p>
          ) : recent.list.length === 0 ? (
            <p className="text-subtle text-[11px]">{t('dashboard.recentNoneInRange')}</p>
          ) : (
            <TwoColumnList items={recent.list.slice(0, RECENT_SHOWN)}>
              {(entry) => (
                <button
                  key={entry.id}
                  className="text-muted hover:bg-hover hover:text-content flex w-full items-center gap-2.5 px-3 py-2 text-left text-[11px]"
                  onClick={() => {
                    if (entry.hostId) void openSsh(entry.hostId)
                    else void openQuick(entry.target.replace(/:22$/, ''))
                  }}
                >
                  <span className="text-success flex shrink-0" title={t('dashboard.recentOkTitle')}>
                    <CheckGlyph />
                  </span>
                  <span className="text-content min-w-0 flex-1 truncate font-mono">{entry.target}</span>
                  <span className="text-subtle flex shrink-0 items-center gap-1 tabular-nums">
                    {isToday(entry.connectedAt) ? <ClockGlyph /> : <CalendarGlyph />}
                    {formatWhen(entry.connectedAt, locale)}
                  </span>
                </button>
              )}
            </TwoColumnList>
          )}
        </DashSection>

        <DashSection icon={<NavGlyph id="workspaces" size={18} />} title={t('dashboard.workspaces')} action={manageLink('workspaces')}>
          {workspaces.length === 0 ? (
            <p className="text-subtle text-[11px]">{t('dashboard.noWorkspaces')}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {workspaces.map((ws, i) => (
                <button
                  key={ws.id}
                  className="ui-dash-card border-edge bg-panel hover:bg-hover group flex min-w-0 items-center gap-3 rounded-md border px-3 py-2.5 text-left"
                  style={hue(i % 2 === 0 ? 'var(--tone-blue)' : 'var(--tone-violet)')}
                  title={t('ws.open')}
                  onClick={() => openWorkspace(ws.id)}
                >
                  {workspacesArt && <img src={workspacesArt} alt="" data-tool-art="workspaces" className="ui-neon-only ui-dash-art size-10 shrink-0" draggable={false} />}
                  <span className="ui-classic-only border-edge bg-input text-muted flex size-9 shrink-0 items-center justify-center rounded">
                    <NavGlyph id="workspaces" size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-content block truncate text-xs font-medium">{ws.name}</span>
                    <span className="text-subtle mt-0.5 block truncate text-[11px]">{summarize(ws, t)}</span>
                  </span>
                  <span className="text-subtle group-hover:text-content shrink-0 text-sm" aria-hidden>
                    ›
                  </span>
                </button>
              ))}
            </div>
          )}
        </DashSection>

        <DashSection icon={<NavGlyph id="tunnels" size={18} />} title={t('dashboard.tunnels')} action={manageLink('tunnels')}>
          {tunnels.length === 0 ? (
            <p className="text-subtle text-[11px]">{t('dashboard.noTunnels')}</p>
          ) : (
            <TwoColumnList items={orderedTunnels}>
              {(rule) => {
                const state = tunnelStates[rule.id]?.status ?? 'stopped'
                const detail = tunnelStates[rule.id]?.detail
                const running = state === 'active' || state === 'starting'
                const open = openTunnelId === rule.id
                const hostLabel = hosts.find((h) => h.id === rule.hostId)?.label
                return (
                  <div key={rule.id}>
                    <div className="flex items-center gap-2 px-3 py-2" title={state === 'error' && detail ? detail : undefined}>
                      <button
                        className="hover:bg-hover flex size-5 shrink-0 items-center justify-center rounded"
                        aria-expanded={open}
                        title={t('dashboard.tunnelDetails')}
                        onClick={() => setOpenTunnelId(open ? null : rule.id)}
                      >
                        <Chevron open={open} />
                      </button>
                      <span
                        className={`flex shrink-0 ${
                          state === 'active'
                            ? 'text-success'
                            : state === 'starting'
                              ? 'text-warning animate-pulse'
                              : state === 'error'
                                ? 'text-danger'
                                : 'text-subtle'
                        }`}
                      >
                        <NavGlyph id="tunnels" size={15} />
                      </span>
                      <span className="text-content min-w-0 flex-1 truncate text-xs">
                        {tunnelFavIds.includes(rule.id) && <span className="text-warning">★ </span>}
                        <span className="text-subtle font-mono">[{rule.type}]</span> {rule.label || `:${rule.bindPort}`}
                      </span>
                      <button
                        className="text-subtle hover:bg-hover hover:text-content flex size-6 shrink-0 items-center justify-center rounded"
                        title={t('dashboard.tunnelTerminal', { host: hostLabel ?? '?' })}
                        disabled={!hostLabel}
                        onClick={() => void openSsh(rule.hostId)}
                      >
                        <TerminalGlyph />
                      </button>
                      <Button
                        type="button"
                        variant={running ? 'default' : 'primary'}
                        className="!px-2 !py-0.5 !text-[11px]"
                        onClick={() => void (running ? stopTunnel(rule.id) : startTunnel(rule.id))}
                      >
                        {running ? `■ ${t('tunnel.stop')}` : `▶ ${t('tunnel.start')}`}
                      </Button>
                    </div>
                    {open && (
                      <div className="text-subtle space-y-0.5 pr-3 pb-2 pl-10 text-[11px]">
                        <div className="text-muted font-mono">{tunnelRoute(rule)}</div>
                        {hostLabel && <div>{t('dashboard.tunnelVia', { host: hostLabel })}</div>}
                        {state === 'error' && detail && <div className="text-danger break-words">{detail}</div>}
                      </div>
                    )}
                  </div>
                )
              }}
            </TwoColumnList>
          )}
        </DashSection>

        <DashSection icon={<KeyboardGlyph />} title={t('dashboard.shortcuts')}>
          <TwoColumnList items={shortcuts}>
            {(sc) => <ShortcutRow key={sc.key} label={t(sc.key)} keys={sc.combo} />}
          </TwoColumnList>
          <p className="text-subtle mt-1.5 text-[10px]">{t('dashboard.sc.mouseTip')}</p>
        </DashSection>
      </div>
    </div>
  )
}

/**
 * Khung một mục ở nửa dưới Dashboard: icon nét + tên mục (chữ thường, cỡ đọc được — tiêu đề viết
 * hoa 10px cũ chìm mất giữa các thẻ), thông tin phụ ngay sau tên, nút hành động dạt phải.
 */
function DashSection({
  icon,
  title,
  extra,
  action,
  children
}: {
  icon: ReactNode
  title: string
  extra?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section>
      <div className="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="ui-dash-icon text-accent flex shrink-0" aria-hidden>
          {icon}
        </span>
        <h2 className="text-content text-sm font-semibold">{title}</h2>
        {extra}
        {action && <div className="ml-auto flex items-center gap-3">{action}</div>}
      </div>
      {children}
    </section>
  )
}

const MON_HISTORY_LIMIT = 6
const MON_REFRESH_MS = 60_000
const DAY_MS = 24 * 3_600_000

/** Màu theo mức tải: cùng ngưỡng 70/90 với thẻ tài nguyên của văn phòng. */
function loadColor(pct: number | null): string {
  if (pct === null) return 'var(--tone-blue)'
  if (pct >= 90) return 'var(--c-danger)'
  if (pct >= 70) return 'var(--c-warning)'
  return 'var(--tone-blue)'
}

/** Mục "Lịch sử monitoring": các host từng được monitor (dữ liệu metrics.db còn trong
 *  hạn giữ 30 ngày) + biểu đồ vùng Load 24h; bấm thẻ mở modal lịch sử đầy đủ.
 *  Chỉ fetch khi Dashboard đang hiện (active) — tránh query nền vô ích. */
function MonitorHistorySection({ active, locale }: { active: boolean; locale: string }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const live = useMonitorStore((s) => s.data)
  const [monHosts, setMonHosts] = useState<MetricHistoryHostDto[] | null>(null)
  const [charts, setCharts] = useState<Record<string, MetricHistoryPointDto[]>>({})
  // Mốc cuối của trục thời gian: chốt cùng lúc với lần nạp dữ liệu để biểu đồ và số liệu khớp nhau
  const [windowEnd, setWindowEnd] = useState(() => Date.now())

  useEffect(() => {
    if (!active) return
    let alive = true
    const load = async (): Promise<void> => {
      const list = (await window.infra.monitor.historyHosts()).slice(0, MON_HISTORY_LIMIT)
      if (!alive) return
      setMonHosts(list)
      const now = Date.now()
      setWindowEnd(now)
      // Load 24h (bucket 10') từng host — tuần tự cho nhẹ (tối đa 6 query SQLite local)
      for (const h of list) {
        const points = await window.infra.monitor.queryHistory(h.hostId, now - DAY_MS, now, 10)
        if (!alive) return
        setCharts((prev) => ({ ...prev, [h.hostId]: points }))
      }
    }
    void load()
    const timer = setInterval(() => void load(), MON_REFRESH_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [active])

  return (
    <DashSection icon={<ChartGlyph />} title={t('dashboard.monHistory')}>
      {/* Chưa từng monitor host nào → một dòng hướng dẫn (khác danh sách rỗng do đang nạp) */}
      {monHosts !== null && monHosts.length === 0 ? (
        <p className="text-subtle text-[11px]">{t('dashboard.noMonHistory')}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {(monHosts ?? []).map((mh) => {
            const host = hosts.find((h) => h.id === mh.hostId)
            const label = host?.label ?? `${mh.hostId.slice(0, 8)}…`
            const points = charts[mh.hostId]
            const latest = points ? ([...points].reverse().find((p) => p.loadPct !== null)?.loadPct ?? null) : null
            const color = loadColor(latest)
            // Đang monitor ngay lúc này? (MonitorDock đang chạy và mẫu gần nhất thành công)
            const sample = live[mh.hostId]?.sample
            return (
              <button
                key={mh.hostId}
                className="ui-dash-card border-edge bg-panel hover:bg-hover flex min-w-0 flex-col gap-2 rounded-md border p-3 text-left"
                style={hue(color)}
                title={t('dashboard.monOpen')}
                onClick={() => useMonitorStore.getState().setHistoryHost(mh.hostId)}
              >
                <div className="flex w-full min-w-0 items-center gap-2.5">
                  <ServerStack live={sample?.ok === true} className="ui-dash-stack" size={30} />
                  <span className="ui-classic-only">
                    <HostGlyph color={color} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {sample && (
                        <span
                          className={`ui-dash-dot size-1.5 shrink-0 rounded-full ${sample.ok ? 'bg-success' : 'bg-danger'}`}
                          aria-hidden
                        />
                      )}
                      <span className="text-content truncate text-xs font-medium">{label}</span>
                    </div>
                    <div className="text-subtle truncate text-[10px]">Load 24h ({t('monitor.loadNorm')})</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-lg leading-none font-semibold tabular-nums" style={{ color }}>
                      {latest === null ? '—' : `${Math.round(latest)}%`}
                    </div>
                    <div className="text-subtle mt-1 text-[10px]">{t('dashboard.monLast', { when: formatWhen(mh.lastTs, locale) })}</div>
                  </div>
                </div>
                {points ? <AreaSpark points={points} from={windowEnd - DAY_MS} to={windowEnd} color={color} /> : <div className="h-12" />}
              </button>
            )
          })}
        </div>
      )}
    </DashSection>
  )
}


/** Một dòng cheat sheet — export để thẻ "Phím tắt" trong Trợ giúp dùng đúng cách trình bày này. */
export function ShortcutRow({ label, keys }: { label: string; keys: string[] }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-1.5">
      <span className="text-muted min-w-0 truncate text-[11px]">{label}</span>
      <span className="flex shrink-0 items-center gap-1">
        {keys.map((k) => (
          <kbd
            key={k}
            className="border-edge-strong bg-input text-muted rounded border px-1 py-0.5 font-mono text-[10px] leading-none"
          >
            {k}
          </kbd>
        ))}
      </span>
    </div>
  )
}

/**
 * Khung danh sách chia 2 cột BÊN TRONG một mục.
 *
 * Cố ý là MỘT hộp có viền duy nhất với đường kẻ dọc ở giữa, không phải 2 hộp rời: 2 hộp
 * rời trông như 2 danh sách khác nhau, mà đây vẫn là một danh sách. Dưới `xl` thì về 1 cột
 * và `divide-y` nối 2 nửa lại thành một dải liên tục (đổi sang `divide-x` khi đủ rộng).
 */
function TwoColumnList<T>({ items, children }: { readonly items: readonly T[]; readonly children: (item: T) => ReactNode }) {
  // Nửa đầu nhận phần dư khi lẻ → đọc theo cột trái rồi sang cột phải
  const half = Math.ceil(items.length / 2)
  const chunks = items.length <= 1 ? [items] : [items.slice(0, half), items.slice(half)]
  return (
    <div className="ui-dash-list border-edge bg-panel divide-edge/70 grid divide-y rounded-md border xl:grid-cols-2 xl:divide-x xl:divide-y-0">
      {chunks.map((chunk, i) => (
        <div key={i} className="divide-edge/70 min-w-0 divide-y">
          {chunk.map(children)}
        </div>
      ))}
    </div>
  )
}

/* Icon nét 14–18px cho các mục — cùng nét với NavGlyph (currentColor, bo tròn). */
const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function StarGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden {...STROKE}>
      <path d="m12 3.5 2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z" />
    </svg>
  )
}

function ChartGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden {...STROKE}>
      <path d="M4 4v16h16" />
      <path d="m7.5 14.5 3.5-4 3 2.5 5-6" />
    </svg>
  )
}

function KeyboardGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden {...STROKE}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8" />
    </svg>
  )
}

function CheckGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden {...STROKE} strokeWidth={2}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.3 2.7 2.7L16.2 9.5" />
    </svg>
  )
}

function ClockGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden {...STROKE}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  )
}

function CalendarGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden {...STROKE}>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  )
}

function TerminalGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden {...STROKE}>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m7 10 3 2.5L7 15M12.5 15h4.5" />
    </svg>
  )
}

/**
 * Nhãn tình trạng ở đầu trang. Ba mức, và chỉ nói điều app THẬT SỰ biết:
 * - có mục "Cần chú ý" → đỏ kèm số mục (chi tiết là dải ngay bên dưới đầu trang);
 * - không có mục nào + đang bật Kiểm tra kết nối server → "Hệ thống ổn định";
 * - không có mục nào nhưng Kiểm tra kết nối server TẮT → "Không có cảnh báo": app không biết máy nào đã
 *   ngừng trả lời, nên không được nói là "ổn định".
 * Đường nhịp tim là ICON, không phải biểu đồ — đằng sau nó không có số liệu nào.
 */
function HealthPill({ alerts, watcherOn }: { alerts: number; watcherOn: boolean }) {
  const t = useT()
  const state = alerts > 0 ? 'alert' : watcherOn ? 'ok' : 'quiet'
  const tone = {
    alert: 'text-danger border-danger/40 bg-danger/10',
    ok: 'text-success border-success/35 bg-success/10',
    quiet: 'text-muted border-edge-strong bg-input'
  }[state]
  const label = state === 'alert' ? t('dashboard.attention', { n: alerts }) : state === 'ok' ? t('dashboard.healthOk') : t('dashboard.healthQuiet')
  const tip = state === 'ok' ? t('dashboard.healthOkTip') : state === 'quiet' ? t('dashboard.healthQuietTip') : undefined
  return (
    <span
      className={`ui-dash-health flex shrink-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-semibold ${tone}`}
      title={tip}
      data-state={state}
    >
      <span className="ui-dash-health-dot size-2 shrink-0 rounded-full bg-current" aria-hidden />
      {label}
      {state === 'alert' ? (
        <MonGlyph id="warn" size={16} />
      ) : (
        <svg width="46" height="16" viewBox="0 0 46 16" fill="none" className="ui-dash-ecg shrink-0" aria-hidden>
          <path
            d="M1 10 C5 10 7 6 11 7 S16 11 19 10 L22 9 L25 3 L28 13 L31 6 L33 9 C36 10 39 5 45 4"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  )
}
