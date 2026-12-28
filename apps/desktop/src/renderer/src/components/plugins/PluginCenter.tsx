import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  PLUGIN_V2_CATEGORIES,
  pluginThemeProblem,
  themeDisplayName,
  themeRef,
  type PluginV2ActivityDto,
  type PluginV2ActivityKind,
  type PluginV2Category,
  type PluginV2Dto
} from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { usePluginStore } from '../../stores/plugins'
import { pluginRunnable, pluginText, pluginsWithUpdates, usePluginsV2Store } from '../../stores/pluginsV2'
import { usePluginChecksStore } from '../../stores/pluginChecks'
import { useSettingsStore } from '../../stores/settings'
import { useTabsStore } from '../../stores/tabs'
import { useUiStore } from '../../stores/ui'
import { Switch } from '../SettingsParts'
import { Button, ConfirmModal } from '../ui'
import { MarketTab, PluginRow } from './LegacyPlugins'
import { BuyDialogHost, CodeDialogHost, GithubDialogHost, MarketplaceV2Section, UpdatesV2Tab } from './MarketplaceV2'
import { PERMISSION_META } from './PluginDialogs'
import { PluginIcon } from './PluginIcon'
import { PluginSdkTab } from './PluginSdkTab'
import { themeProblemKey } from './PluginThemeHost'
import { useAgo } from './useAgo'
import { usePluginMarketStore } from '../../stores/pluginMarket'

type CenterTab = 'overview' | 'installed' | 'market' | 'updates' | 'sdk' | 'install'
type Filter = 'all' | 'running' | 'disabled' | PluginV2Category

const CATEGORY_KEY: Record<PluginV2Category, I18nKey> = {
  monitoring: 'pv2.cat.monitoring',
  tools: 'pv2.cat.tools',
  utilities: 'pv2.cat.utilities',
  system: 'pv2.cat.system',
  other: 'pv2.cat.other',
  appearance: 'pv2.cat.appearance'
}

const ACTIVITY_META: Record<PluginV2ActivityKind, { glyph: string; key: I18nKey }> = {
  installed: { glyph: '＋', key: 'pv2.act.installed' },
  updated: { glyph: '↑', key: 'pv2.act.updated' },
  enabled: { glyph: '▶', key: 'pv2.act.enabled' },
  disabled: { glyph: '⏸', key: 'pv2.act.disabled' },
  consented: { glyph: '✓', key: 'pv2.act.consented' },
  removed: { glyph: '✕', key: 'pv2.act.removed' }
}

/**
 * Plugin Center — trang quản lý plugin (thay popup Plugins cũ), theo mẫu thiết kế: thẻ số liệu, chip
 * lọc, lưới thẻ plugin, nhật ký hoạt động. Plugin v1 (không cô lập) vẫn liệt kê ở tab Đã cài đặt,
 * kèm nhãn cảnh báo. Mọi thao tác đi qua main; trang này chỉ hiện và chuyển lời.
 */
export function PluginCenter() {
  const t = useT()
  const overview = usePluginsV2Store((s) => s.overview)
  const loading = usePluginsV2Store((s) => s.loading)
  const legacy = usePluginStore((s) => s.plugins)
  const [tab, setTab] = useState<CenterTab>('overview')
  const target = usePluginsV2Store((s) => s.centerTarget)

  // Nơi khác mở thẳng tới một tab (vd thẻ "Tìm plugin" ở trang Tất cả tính năng) — kể cả khi trang
  // này đang mở sẵn ở tab khác. Đọc xong thì xoá, để mở lại lần sau về đúng Tổng quan.
  useEffect(() => {
    if (!target) return
    setTab(target)
    usePluginsV2Store.setState({ centerTarget: null })
  }, [target])

  // Mở trang là quét lại thư mục: plugin vừa chép vào hiện ngay, không cần khởi động lại app
  useEffect(() => {
    void usePluginsV2Store.getState().rescan()
    void usePluginStore.getState().rescan()
  }, [])

  const plugins = overview?.plugins ?? []
  const rescanAll = (): void => {
    void usePluginsV2Store.getState().rescan()
    void usePluginStore.getState().rescan()
  }

  const tabs: { id: CenterTab; label: string }[] = [
    { id: 'overview', label: t('pv2.tab.overview') },
    { id: 'installed', label: `${t('pv2.tab.installed')} (${plugins.length + legacy.length})` },
    { id: 'market', label: t('pv2.tab.market') },
    { id: 'updates', label: pluginsWithUpdates(plugins).length > 0 ? `${t('pv2.tab.updates')} (${pluginsWithUpdates(plugins).length})` : t('pv2.tab.updates') },
    { id: 'sdk', label: t('pv2.tab.sdk') },
    { id: 'install', label: t('pv2.tab.install') }
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-edge flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 pt-2">
        <div role="tablist" className="flex min-w-0 flex-1 flex-wrap gap-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              role="tab"
              type="button"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`-mb-px border-b-2 px-2.5 py-2 text-xs ${tab === item.id ? 'border-accent text-content font-medium' : 'text-subtle hover:text-content border-transparent'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="text-subtle flex shrink-0 items-center gap-3 pb-1 text-[11px]">
          <button type="button" className="hover:text-content disabled:opacity-50" disabled={loading} onClick={rescanAll}>
            ↻ {t('plugins.rescan')}
          </button>
          <button type="button" className="hover:text-content" onClick={() => window.infra.pluginsV2.openFolder()}>
            📂 {t('plugins.openFolder')}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === 'overview' && <OverviewTab onGo={setTab} />}
        {tab === 'installed' && <InstalledTab />}
        {tab === 'market' && (
          <div className="mx-auto max-w-5xl space-y-6">
            <MarketplaceV2Section />
            <section className="space-y-3">
              <h3 className="text-content text-sm font-semibold">{t('pv2.market.v1Title')}</h3>
              <Notice>{t('pv2.market.v1Only')}</Notice>
              <MarketTab installed={legacy} onInstalled={() => usePluginStore.getState().rescan()} />
            </section>
          </div>
        )}
        {tab === 'updates' && <UpdatesV2Tab />}
        {tab === 'sdk' && <PluginSdkTab />}
        {tab === 'install' && <InstallTab />}
      </div>

      <RemoveConfirmHost />
      <CodeDialogHost />
      <GithubDialogHost />
      {/* Sau hộp 🔑: mở từ trong hộp đó thì nằm đè lên nó */}
      <BuyDialogHost />
    </div>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return <div className="border-warning/40 bg-warning/10 text-content rounded-md border px-3 py-2 text-xs">{children}</div>
}

// ── Tổng quan ───────────────────────────────────────────────────────────────

function OverviewTab({ onGo }: { onGo: (tab: CenterTab) => void }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const overview = usePluginsV2Store((s) => s.overview)
  const plugins = overview?.plugins ?? []
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')

  const running = plugins.filter(pluginRunnable).length
  const disabled = plugins.filter((p) => !p.enabled).length
  const review = plugins.filter((p) => p.consent === 'changed' || !p.compatible).length
  const pct = (n: number): string => (plugins.length ? `${Math.round((n / plugins.length) * 100)}%` : '—')

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return plugins
      .filter((p) => {
        if (filter === 'running') return pluginRunnable(p)
        if (filter === 'disabled') return !p.enabled
        if (filter !== 'all') return p.category === filter
        return true
      })
      .filter((p) => !q || [p.name, p.description ?? '', p.author ?? '', ...p.tags].some((s) => s.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, lang))
  }, [plugins, filter, query, lang])

  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: t('pv2.filter.all') },
    { id: 'running', label: t('pv2.filter.running') },
    { id: 'disabled', label: t('pv2.filter.disabled') },
    ...PLUGIN_V2_CATEGORIES.filter((c) => plugins.some((p) => p.category === c)).map((c) => ({ id: c as Filter, label: t(CATEGORY_KEY[c]) }))
  ]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t('pv2.stat.total')} value={plugins.length} note={overview?.installedLastWeek ? t('pv2.stat.thisWeek', { n: overview.installedLastWeek }) : null} />
        <StatTile label={t('pv2.stat.running')} value={running} note={pct(running)} />
        <StatTile label={t('pv2.stat.disabled')} value={disabled} note={pct(disabled)} />
        <StatTile label={t('pv2.stat.review')} value={review} note={review ? t('pv2.stat.reviewHint') : null} />
      </div>

      <div className="flex flex-col gap-4 xl:flex-row">
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {chips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                aria-pressed={filter === chip.id}
                onClick={() => setFilter(chip.id)}
                className={`ui-pill rounded-full border px-3 py-1 text-[11px] ${filter === chip.id ? 'border-accent bg-accent/15 text-content' : 'border-edge text-muted hover:bg-hover'}`}
              >
                {chip.label}
              </button>
            ))}
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('pv2.search')}
              className="ui-input border-edge-strong bg-input text-content focus:border-accent ml-auto w-56 rounded-md border px-2.5 py-1 text-xs outline-none"
            />
          </div>

          <div className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-3">
            {shown.map((p) => (
              <PluginCard key={p.id} plugin={p} />
            ))}
            <AddCard onGo={onGo} />
          </div>
          {plugins.length > 0 && shown.length === 0 && <p className="text-subtle py-4 text-center text-xs">{t('pv2.noMatch')}</p>}
        </div>

        <aside className="w-full shrink-0 space-y-4 xl:w-72">
          <ActivityPanel />
          <CategoryBars plugins={plugins} />
        </aside>
      </div>
    </div>
  )
}

/** Ô số liệu: số dùng màu chữ của app, không dùng màu trạng thái (để dành cho ổn / cảnh báo / lỗi). */
function StatTile({ label, value, note }: { label: string; value: number; note: string | null }) {
  return (
    <div className="ui-card border-edge bg-panel rounded-xl border px-4 py-3">
      <div className="text-subtle text-[11px]">{label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-content text-2xl font-semibold tabular-nums">{value}</span>
        {note && <span className="text-muted truncate text-[11px]">{note}</span>}
      </div>
    </div>
  )
}

function PluginCard({ plugin: p }: { plugin: PluginV2Dto }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const ago = useAgo()
  const [menu, setMenu] = useState(false)
  const runnable = pluginRunnable(p)
  const store = usePluginsV2Store.getState
  const pluginTheme = useSettingsStore((s) => s.pluginTheme)
  const scheduled = usePluginChecksStore((s) => s.overview?.schedules.filter((c) => c.pluginId === p.id).length ?? 0)
  const locked = usePluginChecksStore((s) => s.overview?.vaultLocked ?? true)

  return (
    <div className="ui-card border-edge bg-panel relative flex flex-col gap-2 rounded-xl border p-3">
      <div className="flex items-start gap-2.5">
        <PluginIcon plugin={p} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-content truncate text-sm font-medium">{p.name}</span>
            <span className="text-subtle shrink-0 text-[10px]">v{p.version}</span>
          </div>
          <div className="text-subtle truncate text-[11px]">{p.author ?? t('pv2.card.noAuthor')}</div>
        </div>
        <button
          type="button"
          aria-pressed={p.favorite}
          title={t(p.favorite ? 'pv2.card.unfavorite' : 'pv2.card.favorite')}
          onClick={() => void store().setFavorite(p.id, !p.favorite)}
          className={`shrink-0 text-sm ${p.favorite ? 'text-warning' : 'text-subtle hover:text-content'}`}
        >
          {p.favorite ? '★' : '☆'}
        </button>
        <div className="relative shrink-0">
          <button type="button" aria-haspopup="menu" aria-expanded={menu} title={t('pv2.card.more')} onClick={() => setMenu((v) => !v)} className="text-subtle hover:text-content px-1 text-sm">
            ⋯
          </button>
          {menu && (
            <>
              <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
              <div role="menu" className="border-edge bg-elevated absolute top-6 right-0 z-20 w-48 rounded-md border py-1 text-xs shadow-lg">
                <MenuItem
                  onClick={() => {
                    setMenu(false)
                    void store().openConsent(p.id)
                  }}
                >
                  🔐 {t('pv2.card.permissions')}
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setMenu(false)
                    window.infra.pluginsV2.openFolder(p.id)
                  }}
                >
                  📂 {t('pv2.card.openFolder')}
                </MenuItem>
                <MenuItem
                  danger
                  onClick={() => {
                    setMenu(false)
                    askRemove(p.id, p.name)
                  }}
                >
                  🗑 {t('pv2.card.remove')}
                </MenuItem>
              </div>
            </>
          )}
        </div>
      </div>

      {(p.tags.length > 0 || p.category !== 'other') && (
        <div className="flex flex-wrap gap-1">
          <span className="bg-hover text-muted rounded px-1.5 py-0.5 text-[10px]">{t(CATEGORY_KEY[p.category])}</span>
          {p.tags.map((tag) => (
            <span key={tag} className="border-edge text-muted rounded border px-1.5 py-0.5 text-[10px]">
              {tag}
            </span>
          ))}
        </div>
      )}

      {p.description && <p className="text-muted line-clamp-2 text-[11px] leading-relaxed">{p.description}</p>}

      {p.permissions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {p.permissions.map((perm) => (
            <span key={perm} className="bg-input text-subtle rounded px-1.5 py-0.5 text-[10px]" title={t(PERMISSION_META[perm].desc)}>
              {PERMISSION_META[perm].icon} {t(PERMISSION_META[perm].label)}
            </span>
          ))}
        </div>
      )}

      {p.origin && (
        <div className="text-subtle flex flex-wrap items-center gap-1.5 text-[10px]">
          <span>
            {p.origin.restricted ? '🔒 ' : ''}
            {p.origin.sourceName ? t('pv2.card.from', { source: p.origin.sourceName }) : t('pv2.mk.restricted')}
          </span>
          {p.origin.update && (
            <button type="button" className="text-accent hover:underline" onClick={() => void usePluginMarketStore.getState().install(p.origin!.sourceId, p.id)}>
              {t('pv2.card.updateTo', { v: p.origin.update })}
            </button>
          )}
        </div>
      )}
      {p.origin && p.origin.status !== 'ok' && (
        <div className="border-warning/40 bg-warning/10 text-content rounded-md border px-2 py-1 text-[11px]">🔒 {t(`pv2.access.${p.origin.status}` as I18nKey)}</div>
      )}
      {!p.compatible && <div className="text-danger text-[11px]">⚠ {t('pv2.card.incompatible', { v: p.minAppVersion ?? '?' })}</div>}
      {p.compatible && p.consent === 'changed' && (
        <button type="button" onClick={() => void store().openConsent(p.id)} className="border-warning/40 bg-warning/10 text-warning rounded-md border px-2 py-1 text-left text-[11px]">
          ⚠ {t('pv2.card.reviewChanged')}
        </button>
      )}

      {p.themes.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {p.themes.map((th) => {
            const ref = themeRef(p.id, th.id)
            const name = themeDisplayName(th, lang)
            if (pluginTheme === ref) {
              return (
                <span key={th.id} className="bg-accent/15 text-accent rounded px-2 py-0.5 text-[11px]">
                  ✓ {t('pv2.card.themeInUse', { name })}
                </span>
              )
            }
            const problem = pluginThemeProblem([p], ref)
            return (
              <Button
                key={th.id}
                className="!px-2 !py-0.5 !text-[11px]"
                disabled={problem !== null}
                title={problem ? t(themeProblemKey(problem)) : name}
                onClick={() => useSettingsStore.getState().setPluginTheme(ref)}
              >
                🎨 {p.themes.length > 1 ? t('pv2.card.useThemeNamed', { name }) : t('pv2.card.useTheme')}
              </Button>
            )
          })}
        </div>
      )}

      <div className="border-edge mt-auto flex flex-wrap items-center gap-2 border-t pt-2">
        <Switch checked={p.enabled} label={t(p.enabled ? 'plugins.disable' : 'plugins.enable')} disabled={(!p.compatible || (p.origin !== null && p.origin.status !== 'ok')) && !p.enabled} onChange={(on) => void store().setEnabled(p.id, on)} />
        <span className="text-subtle min-w-0 flex-1 truncate text-[10px]">
          {p.commands.length > 0 ? `${t('plugins.commands', { n: p.commands.length })} · ` : ''}
          {t('pv2.card.updated', { ago: ago(p.updatedAt) })}
        </span>
        {/* Bật plugin không tự bật phép kiểm nào: không có nút này thì plugin không có trang riêng trông như chẳng làm gì */}
        {runnable && p.checks.length > 0 && (
          <Button
            variant={scheduled === 0 && p.tabs.length === 0 ? 'primary' : 'default'}
            className="shrink-0 !px-2 !py-0.5 !text-[11px]"
            title={t('pv2.card.checksTip')}
            onClick={() => useUiStore.getState().openPluginChecks(scheduled === 0 && !locked ? p.id : null)}
          >
            {scheduled === 0 ? t('pv2.card.schedule') : t('pv2.card.scheduled', { n: scheduled })}
          </Button>
        )}
        {runnable &&
          p.tabs.slice(0, 2).map((page) => (
            <Button key={page.id} className="!px-2 !py-0.5 !text-[11px]" onClick={() => useTabsStore.getState().openPluginTab(p.id, page.id)} title={pluginText(page, lang)}>
              {p.tabs.length > 1 ? pluginText(page, lang) : t('pv2.card.open')}
            </Button>
          ))}
      </div>
    </div>
  )
}

function MenuItem({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`hover:bg-hover block w-full px-3 py-1.5 text-left ${danger ? 'text-danger' : 'text-content'}`}>
      {children}
    </button>
  )
}

function AddCard({ onGo }: { onGo: (tab: CenterTab) => void }) {
  const t = useT()
  return (
    <div className="border-edge-strong flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-center">
      <div className="text-content text-sm font-medium">＋ {t('pv2.add.title')}</div>
      <div className="text-subtle text-[11px]">{t('pv2.add.hint')}</div>
      <div className="flex flex-wrap justify-center gap-1.5">
        <Button className="!px-2 !py-0.5 !text-[11px]" onClick={() => onGo('market')}>
          {t('pv2.tab.market')}
        </Button>
        <Button className="!px-2 !py-0.5 !text-[11px]" onClick={() => onGo('install')}>
          {t('pv2.add.fromFolder')}
        </Button>
        <Button className="!px-2 !py-0.5 !text-[11px]" onClick={() => onGo('sdk')}>
          {t('pv2.add.write')}
        </Button>
      </div>
    </div>
  )
}

const NO_ACTIVITY: PluginV2ActivityDto[] = []

function ActivityPanel() {
  const t = useT()
  const ago = useAgo()
  // Chọn đúng mảng của store rồi mới thay mặc định: selector trả `[]` mới mỗi lần là zustand tưởng dữ liệu
  // đổi liên tục và vẽ lại vô hạn (React #185) lúc ảnh chụp chưa nạp
  const activity = usePluginsV2Store((s) => s.overview?.activity) ?? NO_ACTIVITY
  return (
    <section className="ui-card border-edge bg-panel rounded-xl border p-3">
      <h3 className="text-content mb-2 text-xs font-semibold">{t('pv2.activity.title')}</h3>
      {activity.length === 0 ? (
        <p className="text-subtle text-[11px]">{t('pv2.activity.empty')}</p>
      ) : (
        <ul className="space-y-1.5">
          {activity.slice(0, 12).map((a) => (
            <li key={`${a.ts}:${a.pluginId}:${a.kind}`} className="flex items-start gap-2 text-[11px]">
              <span aria-hidden className="bg-hover text-muted grid size-5 shrink-0 place-items-center rounded text-[10px]">
                {ACTIVITY_META[a.kind].glyph}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-content truncate">
                  {a.name} <span className="text-subtle">v{a.version}</span>
                </div>
                <div className="text-subtle">
                  {t(ACTIVITY_META[a.kind].key)} · {ago(a.ts)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * Plugin theo danh mục: thanh ngang xếp hạng, MỘT màu. So độ dài thanh trên cùng một gốc chính xác
 * hơn so các lát của biểu đồ tròn, nhất là khi chỉ có vài plugin.
 */
function CategoryBars({ plugins }: { plugins: PluginV2Dto[] }) {
  const t = useT()
  const rows = PLUGIN_V2_CATEGORIES.map((c) => ({ c, n: plugins.filter((p) => p.category === c).length }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n)
  const max = Math.max(1, ...rows.map((r) => r.n))
  return (
    <section className="ui-card border-edge bg-panel rounded-xl border p-3">
      <h3 className="text-content mb-2 text-xs font-semibold">{t('pv2.byCategory')}</h3>
      {rows.length === 0 ? (
        <p className="text-subtle text-[11px]">{t('pv2.activity.empty')}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.c} title={t('pv2.byCategoryHint', { n: r.n, cat: t(CATEGORY_KEY[r.c]) })}>
              <div className="mb-0.5 flex items-center justify-between text-[11px]">
                <span className="text-muted">{t(CATEGORY_KEY[r.c])}</span>
                <span className="text-content tabular-nums">{r.n}</span>
              </div>
              <div className="bg-input h-1.5 overflow-hidden rounded-full">
                <div className="bg-accent h-full rounded-full" style={{ width: `${(r.n / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ── Đã cài đặt ──────────────────────────────────────────────────────────────

function InstalledTab() {
  const t = useT()
  const overview = usePluginsV2Store((s) => s.overview)
  const legacy = usePluginStore((s) => s.plugins)
  const [expanded, setExpanded] = useState<string | null>(null)
  const plugins = overview?.plugins ?? []
  const invalid = overview?.invalid ?? []

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section>
        <h3 className="text-content mb-2 text-xs font-semibold">{t('pv2.installed.v2', { n: plugins.length })}</h3>
        {plugins.length === 0 ? (
          <p className="text-subtle text-xs">{t('pv2.installed.noneV2')}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-3">
            {plugins.map((p) => (
              <PluginCard key={p.id} plugin={p} />
            ))}
          </div>
        )}
      </section>

      {invalid.length > 0 && (
        <section>
          <h3 className="text-danger mb-2 text-xs font-semibold">{t('pv2.installed.invalid', { n: invalid.length })}</h3>
          <div className="space-y-1.5">
            {invalid.map((item) => (
              <div key={item.id} className="border-danger/30 bg-danger/5 rounded-md border px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-content font-mono text-xs">{item.id}</span>
                  <button type="button" className="text-subtle hover:text-content ml-auto text-[11px]" onClick={() => window.infra.pluginsV2.openFolder(item.id)}>
                    📂 {t('pv2.card.openFolder')}
                  </button>
                  <button type="button" className="text-danger text-[11px] hover:underline" onClick={() => askRemove(item.id, item.id)}>
                    🗑 {t('pv2.card.remove')}
                  </button>
                </div>
                <ul className="text-muted mt-1 list-disc pl-5 text-[11px]">
                  {item.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3 className="text-content mb-1 text-xs font-semibold">{t('pv2.installed.v1', { n: legacy.length })}</h3>
        <p className="text-subtle mb-2 text-[11px]">{t('pv2.v1.notIsolatedHint')}</p>
        {legacy.length === 0 ? (
          <p className="text-subtle text-xs">{t('pv2.installed.noneV1')}</p>
        ) : (
          legacy.map((p) => (
            <PluginRow
              key={p.id}
              plugin={p}
              expanded={expanded === p.id}
              onToggleExpand={() => setExpanded(expanded === p.id ? null : p.id)}
              onSetEnabled={(enabled) => void usePluginStore.getState().setEnabled(p.id, enabled)}
              onReload={() => void usePluginStore.getState().reload(p.id)}
            />
          ))
        )}
      </section>
    </div>
  )
}

// ── Cài từ thư mục (tab SDK & Phát triển nằm ở PluginSdkTab.tsx) ────────────

function InstallTab() {
  const t = useT()
  return (
    <div className="mx-auto max-w-2xl space-y-4 text-xs">
      <ol className="text-content list-decimal space-y-2 pl-5">
        <li>{t('pv2.install.step1')}</li>
        <li>{t('pv2.install.step2')}</li>
        <li>{t('pv2.install.step3')}</li>
        <li>{t('pv2.install.step4')}</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button className="!px-3 !py-1 !text-xs" onClick={() => window.infra.pluginsV2.openFolder()}>
          📂 {t('plugins.openFolder')}
        </Button>
        <Button variant="primary" className="!px-3 !py-1 !text-xs" onClick={() => void usePluginsV2Store.getState().rescan()}>
          ↻ {t('plugins.rescan')}
        </Button>
      </div>
      <Notice>{t('pv2.install.zipLater')}</Notice>
    </div>
  )
}

// ── Gỡ plugin (hỏi lại trước) ───────────────────────────────────────────────

let setPendingRemove: ((v: { id: string; name: string } | null) => void) | null = null
function askRemove(id: string, name: string): void {
  setPendingRemove?.({ id, name })
}

function RemoveConfirmHost() {
  const t = useT()
  const [pending, setPending] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => {
    setPendingRemove = setPending
    return () => {
      setPendingRemove = null
    }
  }, [])
  if (!pending) return null
  return (
    <ConfirmModal
      title={t('pv2.remove.title')}
      message={t('pv2.remove.message', { name: pending.name })}
      confirmLabel={t('pv2.card.remove')}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        const id = pending.id
        setPending(null)
        void usePluginsV2Store.getState().remove(id)
      }}
    />
  )
}
