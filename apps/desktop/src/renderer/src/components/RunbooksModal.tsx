import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  DEFAULT_VARIANT_ID,
  RUNBOOK_CATEGORIES,
  RUNBOOK_CATEGORY_ICON,
  RUNBOOK_LIBRARY,
  fillVars,
  hasUnfilledVars,
  parseRunbookText,
  pushRecent,
  relatedRunbooks,
  renderRunbookText,
  runbookToMarkdown,
  searchRunbooks,
  variantScript,
  variantVars,
  type Runbook,
  type RunbookCategory,
  type RunbookStep,
  type RunbookVariant
} from '@infra/shared'
import { useRunbooksStore } from '../stores/runbooks'
import { useSettingsStore } from '../stores/settings'
import { terminalTargetPane, useTabsStore } from '../stores/tabs'
import { useToastsStore } from '../stores/toasts'
import { useVaultStore } from '../stores/vault'
import { Button, ConfirmModal, Field, Modal, Select, TextArea, TextInput } from './ui'
import { OpenInTabButton } from './OpenInTabButton'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { useT, type I18nKey } from '../i18n'

const CATEGORY_KEY: Record<RunbookCategory, I18nKey> = {
  firewall: 'runbooks.cat.firewall',
  web: 'runbooks.cat.web',
  ssl: 'runbooks.cat.ssl',
  ssh: 'runbooks.cat.ssh',
  users: 'runbooks.cat.users',
  cron: 'runbooks.cat.cron',
  disk: 'runbooks.cat.disk',
  services: 'runbooks.cat.services',
  database: 'runbooks.cat.database',
  logs: 'runbooks.cat.logs',
  network: 'runbooks.cat.network',
  docker: 'runbooks.cat.docker',
  other: 'runbooks.cat.other'
}

/** Icon nét cho từng nhóm (danh sách, ô tiêu đề). Emoji `RUNBOOK_CATEGORY_ICON` vẫn dùng ở ô chọn nhóm của form. */
const CATEGORY_GLYPH: Record<RunbookCategory, MonGlyphId> = {
  firewall: 'shield',
  web: 'globe',
  ssl: 'lock',
  ssh: 'term',
  users: 'users',
  cron: 'clock',
  disk: 'disk',
  services: 'cpu',
  database: 'layers',
  logs: 'list',
  network: 'net',
  docker: 'grid',
  other: 'folder'
}

/** Gợi ý giá trị cho ô biến — toàn giá trị mẫu (dải tài liệu RFC 5737, example.com), không phải dữ liệu thật. */
const VAR_EXAMPLE: Record<string, string> = {
  ip: '203.0.113.10',
  port: '8080',
  domain: 'example.com',
  user: 'deploy',
  db: 'app_db',
  name: 'app',
  unit: 'nginx',
  size: '2G',
  tz: 'UTC'
}

const FAV_KEY = 'infra.runbooks.favorites'
const RECENT_KEY = 'infra.runbooks.recent'
const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const

function loadIds(key: string): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
function saveIds(key: string, ids: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids))
  } catch {
    /* mất persist thì thôi — vẫn dùng được trong phiên */
  }
}

type Mode = { kind: 'view' } | { kind: 'edit'; draft: Runbook }
type Scope = 'all' | 'fav' | 'recent'
/** Mục đang chọn ở "Danh mục": một nhóm, hoặc "Của tôi" (sổ tay tự viết). */
type Cat = RunbookCategory | 'mine'

/**
 * Sổ tay vận hành — các bước làm một việc hay gặp (whitelist IP theo iptables/firewalld/ufw,
 * cron, allow/deny IP ở nginx/Apache, vhost, SSL, siết SSH…) với lệnh chép được, biến `{{ip}}`
 * điền một lần cho cả sổ, chỗ nguy hiểm phải xác nhận, và **sổ tay riêng** user tự viết (lưu
 * trong vault). Mục đích: việc vài tháng làm một lần không phải tra lại từ đầu.
 *
 * Bố cục 3 cột: danh mục + danh sách · chi tiết · thông tin + thao tác nhanh + sổ liên quan.
 * Cột phải tự ẩn khi khung hẹp (panel Workbench), các thao tác vẫn có ở hàng nút trên tiêu đề.
 * App KHÔNG tự chạy cả sổ: mỗi lệnh gửi vào terminal bằng một lần bấm của user.
 */
export function RunbooksModal({ onClose, embedded }: { onClose?: () => void; embedded?: boolean }) {
  const t = useT()
  const vaultState = useVaultStore((s) => s.state)
  const custom = useRunbooksStore((s) => s.custom)
  const loaded = useRunbooksStore((s) => s.loaded)
  const loadError = useRunbooksStore((s) => s.error)
  const load = useRunbooksStore((s) => s.load)
  const save = useRunbooksStore((s) => s.save)
  const remove = useRunbooksStore((s) => s.remove)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [cat, setCat] = useState<Cat>(RUNBOOK_LIBRARY[0]?.category ?? 'firewall')
  const [selectedId, setSelectedId] = useState<string | null>(RUNBOOK_LIBRARY[0]?.id ?? null)
  const [mode, setMode] = useState<Mode>({ kind: 'view' })
  const [confirmDelete, setConfirmDelete] = useState<Runbook | null>(null)
  const [favorites, setFavorites] = useState<string[]>(() => loadIds(FAV_KEY))
  const [recent, setRecent] = useState<string[]>(() => loadIds(RECENT_KEY))

  useEffect(() => {
    if (!loaded || vaultState === 'unlocked') void load()
  }, [loaded, load, vaultState])

  const all = useMemo(() => [...custom, ...RUNBOOK_LIBRARY], [custom])
  const byId = useMemo(() => new Map(all.map((r) => [r.id, r])), [all])
  const selected = selectedId ? (byId.get(selectedId) ?? null) : null

  const counts = useMemo(() => {
    const out = new Map<RunbookCategory, number>()
    for (const rb of all) out.set(rb.category, (out.get(rb.category) ?? 0) + 1)
    return out
  }, [all])

  /** Danh sách cột trái: phạm vi (tất cả/ưa thích/gần đây) → nhóm (chỉ khi không tìm) → tìm kiếm. */
  const items = useMemo(() => {
    const base =
      scope === 'fav'
        ? all.filter((r) => favorites.includes(r.id))
        : scope === 'recent'
          ? recent.map((id) => byId.get(id)).filter((r): r is Runbook => !!r)
          : query.trim()
            ? all
            : cat === 'mine'
              ? custom
              : all.filter((r) => r.category === cat)
    return searchRunbooks(base, query)
  }, [scope, all, favorites, recent, byId, query, cat, custom])

  const listTitle =
    scope === 'fav'
      ? t('runbooks.scopeFav')
      : scope === 'recent'
        ? t('runbooks.scopeRecent')
        : query.trim()
          ? t('runbooks.listSearch')
          : t('runbooks.listOf', { name: cat === 'mine' ? t('runbooks.mine') : t(CATEGORY_KEY[cat]) })

  const open = (rb: Runbook): void => {
    setSelectedId(rb.id)
    setMode({ kind: 'view' })
    setRecent((prev) => {
      const next = pushRecent(prev, rb.id)
      saveIds(RECENT_KEY, next)
      return next
    })
  }
  const toggleFav = (id: string): void =>
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev]
      saveIds(FAV_KEY, next)
      return next
    })

  const startNew = (): void =>
    setMode({
      kind: 'edit',
      draft: {
        id: crypto.randomUUID(),
        title: '',
        category: cat === 'mine' ? 'other' : cat,
        tags: [],
        summary: '',
        warnings: [],
        variants: [{ id: DEFAULT_VARIANT_ID, label: '', steps: [] }],
        builtin: false
      }
    })

  /** Sao chép sổ tay có sẵn (variant đang xem) thành bản của mình để sửa theo hạ tầng thật. */
  const cloneToMine = (rb: Runbook, variantId: string): void => {
    const variant = rb.variants.find((v) => v.id === variantId) ?? rb.variants[0]!
    setMode({
      kind: 'edit',
      draft: {
        ...rb,
        id: crypto.randomUUID(),
        title: `${rb.title}${variant.label ? ` (${variant.label})` : ''}`,
        variants: [{ id: DEFAULT_VARIANT_ID, label: '', steps: variant.steps }],
        builtin: false
      }
    })
  }

  const scopes: { id: Scope; icon: MonGlyphId; label: I18nKey }[] = [
    { id: 'all', icon: 'grid', label: 'runbooks.scopeAll' },
    { id: 'fav', icon: 'star', label: 'runbooks.scopeFav' },
    { id: 'recent', icon: 'clock', label: 'runbooks.scopeRecent' }
  ]
  const catRow = (id: Cat, icon: MonGlyphId, label: string, count: number): ReactNode => {
    const active = scope === 'all' && !query.trim() && cat === id
    return (
      <button
        key={id}
        type="button"
        aria-pressed={active}
        onClick={() => {
          setScope('all')
          setQuery('')
          setCat(id)
        }}
        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs ${
          active ? 'bg-accent text-white' : 'text-muted hover:bg-hover hover:text-content'
        }`}
      >
        <MonGlyph id={icon} size={15} className={active ? '' : 'text-subtle'} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className={`rounded-md px-1.5 text-[10px] tabular-nums ${active ? 'bg-white/20' : 'bg-hover'}`}>{count}</span>
      </button>
    )
  }

  const left = (
    <aside className="ui-card border-edge bg-elevated flex w-72 shrink-0 flex-col overflow-hidden rounded-xl border">
      <div className="flex flex-col gap-2 p-3 pb-2">
        <label className="ui-field border-edge-strong bg-input focus-within:border-accent flex items-center gap-2 rounded-lg border px-2.5 py-1.5">
          <MonGlyph id="search" size={14} className="text-subtle" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('runbooks.search')}
            className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
        </label>
        <div className="flex gap-1">
          {scopes.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={scope === s.id}
              onClick={() => setScope(s.id)}
              className="ui-pill inline-flex flex-1 items-center justify-center gap-1.5 px-2 py-1 text-[11px]"
            >
              <MonGlyph id={s.icon} size={13} />
              {t(s.label)}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="mb-1 flex items-center justify-between px-1 pt-1">
          <span className="text-subtle text-[10px] font-semibold tracking-wider uppercase">{t('runbooks.categories')}</span>
          <button type="button" className="text-accent hover:text-content text-[11px]" onClick={startNew}>
            {t('runbooks.new')}
          </button>
        </div>
        <div className="flex flex-col gap-0.5">
          {catRow('mine', 'pen', t('runbooks.mine'), custom.length)}
          {RUNBOOK_CATEGORIES.filter((c) => (counts.get(c) ?? 0) > 0).map((c) => catRow(c, CATEGORY_GLYPH[c], t(CATEGORY_KEY[c]), counts.get(c) ?? 0))}
        </div>

        <div className="text-subtle mt-4 mb-1 truncate px-1 text-[10px] font-semibold tracking-wider uppercase">
          {listTitle} · {items.length}
        </div>
        {loadError && (scope === 'all' ? cat === 'mine' : true) && <p className="text-subtle mb-2 px-1 text-[10px] leading-relaxed">{t('runbooks.locked')}</p>}
        <div className="flex flex-col gap-1">
          {items.map((rb) => (
            <ListItem key={rb.id} rb={rb} selected={rb.id === selectedId} fav={favorites.includes(rb.id)} onClick={() => open(rb)} />
          ))}
        </div>
        {items.length === 0 && (
          <p className="text-subtle px-2 py-6 text-center text-[11px] leading-relaxed">
            {scope === 'fav'
              ? t('runbooks.favEmpty')
              : scope === 'recent'
                ? t('runbooks.recentEmpty')
                : cat === 'mine' && !query.trim()
                  ? t('runbooks.mineEmpty')
                  : t('runbooks.empty')}
          </p>
        )}
      </div>
    </aside>
  )

  const center =
    mode.kind === 'edit' ? (
      <div className="ui-card border-edge bg-elevated min-h-0 min-w-0 flex-1 overflow-y-auto rounded-xl border p-4">
        <RunbookEditor
          draft={mode.draft}
          onCancel={() => setMode({ kind: 'view' })}
          onSave={async (rb) => {
            await save(rb)
            setSelectedId(rb.id)
            setMode({ kind: 'view' })
          }}
        />
      </div>
    ) : selected ? (
      <RunbookDetail
        key={selected.id}
        rb={selected}
        all={all}
        fav={favorites.includes(selected.id)}
        onFav={() => toggleFav(selected.id)}
        onOpen={open}
        onEdit={() => setMode({ kind: 'edit', draft: selected })}
        onDelete={() => setConfirmDelete(selected)}
        onClone={(variantId) => cloneToMine(selected, variantId)}
      />
    ) : (
      <div className="ui-card border-edge bg-elevated text-subtle flex min-w-0 flex-1 flex-col items-center justify-center gap-2 rounded-xl border text-xs">
        <MonGlyph id="book" size={30} className="text-accent/70" />
        {t('runbooks.pick')}
      </div>
    )

  const body = (
    <div className={`@container flex min-h-0 gap-3 ${embedded ? 'h-full w-full' : 'h-[78vh] w-full'}`}>
      {left}
      {center}
    </div>
  )

  const dialogs = confirmDelete && (
    <ConfirmModal
      title={t('runbooks.deleteTitle')}
      message={t('runbooks.deleteMsg', { title: confirmDelete.title })}
      onConfirm={() => {
        void remove(confirmDelete.id)
        if (selectedId === confirmDelete.id) setSelectedId(RUNBOOK_LIBRARY[0]?.id ?? null)
        setFavorites((prev) => {
          const next = prev.filter((x) => x !== confirmDelete.id)
          saveIds(FAV_KEY, next)
          return next
        })
        setConfirmDelete(null)
      }}
      onCancel={() => setConfirmDelete(null)}
    />
  )

  if (embedded) {
    return (
      <div className="flex min-h-0 flex-1 flex-col px-3 py-3">
        {body}
        {dialogs}
      </div>
    )
  }

  const header = (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="book" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('runbooks.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('runbooks.subtitle')}</div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
    </div>
  )
  return (
    <Modal
      title={t('runbooks.title')}
      header={header}
      width="w-[min(1440px,96vw)]"
      onClose={onClose}
      headerExtra={<OpenInTabButton kind="runbooks" onDone={onClose} />}
    >
      {body}
      {dialogs}
    </Modal>
  )
}

function ListItem({ rb, selected, fav, onClick }: { readonly rb: Runbook; readonly selected: boolean; readonly fav: boolean; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected || undefined}
      className={`flex w-full items-center gap-2.5 rounded-lg border px-2 py-2 text-left ${
        selected ? 'border-accent/60 bg-accent-soft/30 text-content' : 'text-muted hover:bg-hover hover:text-content border-transparent'
      }`}
    >
      <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${selected ? 'bg-accent/25 text-accent' : 'bg-hover text-subtle'}`}>
        <MonGlyph id={rb.builtin ? CATEGORY_GLYPH[rb.category] : 'pen'} size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-content block truncate text-xs font-medium">{rb.title}</span>
        {rb.tags.length > 0 && <span className="text-subtle block truncate text-[10px]">{rb.tags.slice(0, 5).join(' · ')}</span>}
      </span>
      {fav && <MonGlyph id="star" size={13} className="text-warning [&_path]:fill-current" />}
    </button>
  )
}

/** Nút icon vuông ở hàng tiêu đề chi tiết. */
function IconButton({ icon, title, onClick, active, className = '' }: { icon: MonGlyphId; title: string; onClick: () => void; active?: boolean; className?: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      className={`border-edge-strong hover:bg-hover grid size-8 shrink-0 place-items-center rounded-lg border ${active ? 'text-warning' : 'text-muted hover:text-content'} ${className}`}
    >
      <MonGlyph id={icon} size={15} className={active ? '[&_path]:fill-current' : ''} />
    </button>
  )
}

/** Thẻ có tiêu đề + icon ở cột chi tiết / cột phải. */
function Card({ icon, title, right, children, className = '' }: { icon: MonGlyphId; title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`ui-card border-edge bg-elevated rounded-xl border p-3.5 ${className}`}>
      <div className="mb-2.5 flex items-center gap-2">
        <MonGlyph id={icon} size={16} className="text-accent" />
        <span className="text-content min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
        {right}
      </div>
      {children}
    </section>
  )
}

/** Chi tiết một sổ tay: cảnh báo → chọn hệ → điền biến → từng bước với Chép / Gửi vào terminal. Cột phải: thông tin + thao tác + liên quan. */
function RunbookDetail({
  rb,
  all,
  fav,
  onFav,
  onOpen,
  onEdit,
  onDelete,
  onClone
}: {
  readonly rb: Runbook
  readonly all: readonly Runbook[]
  readonly fav: boolean
  readonly onFav: () => void
  readonly onOpen: (rb: Runbook) => void
  readonly onEdit: () => void
  readonly onDelete: () => void
  readonly onClone: (variantId: string) => void
}) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const push = useToastsStore((s) => s.push)
  const { tabs, activeId, lastTerminalTabId } = useTabsStore()
  const [variantId, setVariantId] = useState(rb.variants[0]!.id)
  const [values, setValues] = useState<Record<string, string>>({})
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set())
  const [pendingDanger, setPendingDanger] = useState<(() => void) | null>(null)

  const variant: RunbookVariant = rb.variants.find((v) => v.id === variantId) ?? rb.variants[0]!
  const vars = variantVars(variant)
  const related = useMemo(() => relatedRunbooks(rb, all), [rb, all])

  // Đổi hệ → các bước khác hẳn, bỏ trạng thái thu gọn cũ.
  useEffect(() => setCollapsed(new Set()), [variantId])

  /**
   * Pane terminal đích của nút Gửi. Không tự tìm ở đây: `terminalTargetPane()` biết cả trường
   * hợp Sổ tay đang MỞ DẠNG TAB — lúc đó tab active chính là Sổ tay nên phải rơi về tab terminal
   * user vào gần nhất. Ba giá trị store ở trên được đọc để component re-render khi chúng đổi
   * (mở/đóng tab, đổi tab, pane vừa kết nối xong) — helper thì đọc lại state mới nhất.
   */
  const targetPane = useMemo(
    () => terminalTargetPane()?.pane ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cố ý phụ thuộc vào 3 giá trị store
    [tabs, activeId, lastTerminalTabId]
  )

  const guard = (danger: boolean, action: () => void): void => {
    if (danger) setPendingDanger(() => action)
    else action()
  }
  const toClipboard = (text: string, msg: I18nKey): void => {
    void navigator.clipboard.writeText(text).then(
      () => push(t(msg), 'info'),
      () => push(t('runbooks.copyFailed'))
    )
  }

  const copy = (step: RunbookStep): void => guard(!!step.danger, () => toClipboard(fillVars(step.command ?? '', values), 'runbooks.copied'))

  /** Chép mọi lệnh của hệ đang xem. Có bước nguy hiểm thì xác nhận trước khi vào clipboard (cùng lệ với chép từng bước). */
  const copyAll = (): void => {
    const script = variantScript(variant, values)
    if (!script) return push(t('runbooks.noCommands'))
    guard(
      variant.steps.some((s) => s.danger && s.command),
      () => toClipboard(script, 'runbooks.copiedAll')
    )
  }
  const copyMarkdown = (): void => toClipboard(runbookToMarkdown(rb, variant, values), 'runbooks.copiedMd')

  const send = (step: RunbookStep): void => {
    const cmd = fillVars(step.command ?? '', values)
    if (hasUnfilledVars(cmd, values)) return push(t('runbooks.unfilled'))
    if (!targetPane) return push(t('runbooks.noPane'))
    guard(!!step.danger, () => {
      window.infra.terminal.write(targetPane.sessionId, cmd.endsWith('\n') ? cmd : cmd + '\n')
      push(t('runbooks.sent', { label: targetPane.title }), 'info')
    })
  }

  const toggleStep = (i: number): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })

  const editAction = rb.builtin
    ? { icon: 'copy' as const, label: t('runbooks.clone'), run: () => onClone(variant.id) }
    : { icon: 'pen' as const, label: t('runbooks.edit'), run: onEdit }

  const main = (
    <div className="flex min-w-0 flex-col gap-3">
      {/* Đường dẫn + tiêu đề */}
      <section className="ui-card border-edge bg-elevated rounded-xl border p-4">
        <nav className="text-subtle mb-3 flex min-w-0 items-center gap-1.5 text-[11px]">
          <MonGlyph id="book" size={13} />
          <span>{t('runbooks.title')}</span>
          <MonGlyph id="chevron" size={11} />
          <span className="text-accent">{rb.builtin ? t(CATEGORY_KEY[rb.category]) : t('runbooks.mine')}</span>
          <MonGlyph id="chevron" size={11} />
          <span className="text-muted truncate">{rb.title}</span>
        </nav>
        <div className="flex items-start gap-3">
          <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/30 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
            <MonGlyph id={rb.builtin ? CATEGORY_GLYPH[rb.category] : 'pen'} size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-content text-lg leading-tight font-bold">{rb.title}</h2>
            {rb.summary && <p className="text-muted mt-1 text-xs leading-relaxed">{rb.summary}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <IconButton icon="star" title={t(fav ? 'runbooks.favRemove' : 'runbooks.favAdd')} onClick={onFav} active={fav} />
            <IconButton icon="copy" title={t('runbooks.copyAll')} onClick={copyAll} />
            <IconButton icon="download" title={t('runbooks.markdown')} onClick={copyMarkdown} className="@6xl:hidden" />
            {!rb.builtin && <IconButton icon="trash" title={t('common.delete')} onClick={onDelete} className="hover:!text-danger" />}
            <Button variant="primary" className="inline-flex items-center gap-1.5 !px-3 !py-1.5 !text-xs" onClick={editAction.run}>
              <MonGlyph id={editAction.icon} size={14} />
              {editAction.label}
            </Button>
          </div>
        </div>
        {rb.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {rb.tags.map((tag) => (
              <span key={tag} className="border-edge-strong text-muted rounded-full border px-2.5 py-0.5 text-[10px]">
                {tag}
              </span>
            ))}
          </div>
        )}
      </section>

      {rb.warnings.length > 0 && (
        <section className="border-danger/50 bg-danger/10 rounded-xl border px-4 py-3">
          <div className="text-danger mb-1.5 flex items-center gap-2 text-sm font-semibold">
            <MonGlyph id="warn" size={16} />
            {t('runbooks.warnings')}
          </div>
          <ul className="text-content/90 list-disc space-y-1 pl-5 text-xs leading-relaxed">
            {rb.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </section>
      )}

      {(rb.variants.length > 1 || rb.variants[0]!.label) && (
        <div className="flex flex-wrap gap-2">
          {rb.variants.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={v.id === variant.id}
              onClick={() => setVariantId(v.id)}
              className="ui-pill inline-flex items-center gap-2 px-3.5 py-1.5 text-xs"
            >
              <MonGlyph id="layers" size={14} />
              {v.label || v.id}
            </button>
          ))}
        </div>
      )}

      {vars.length > 0 && (
        <Card icon="spark" title={t('runbooks.vars')}>
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 @3xl:grid-cols-2">
            {vars.map((name) => (
              <label key={name} className="flex items-center gap-3">
                <span className="text-content w-24 shrink-0 truncate font-mono text-xs">{`{{${name}}}`}</span>
                <TextInput
                  value={values[name] ?? ''}
                  placeholder={VAR_EXAMPLE[name] ? t('runbooks.varExample', { v: VAR_EXAMPLE[name] }) : ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [name]: e.target.value }))}
                  className="!font-mono !text-xs"
                />
              </label>
            ))}
          </div>
          <p className="text-subtle mt-2 flex items-start gap-1.5 text-[10px] leading-relaxed">
            <MonGlyph id="info" size={12} className="text-accent mt-px" />
            {t('runbooks.varHint')}
          </p>
        </Card>
      )}

      <Card
        icon="list"
        title={t('runbooks.stepsTitle')}
        right={<span className="text-subtle text-[11px]">{t('runbooks.steps', { n: variant.steps.length })}</span>}
      >
        <ol className="flex flex-col gap-2">
          {variant.steps.map((step, i) => {
            const isOpen = !collapsed.has(i)
            return (
              <li key={i} className={`bg-input rounded-xl border ${step.danger ? 'border-danger/50' : 'border-edge'}`}>
                <button type="button" aria-expanded={isOpen} onClick={() => toggleStep(i)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
                  <span
                    className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                      step.danger ? 'bg-danger/20 text-danger' : 'bg-accent/20 text-accent'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="text-content min-w-0 flex-1 text-xs font-semibold">{step.title}</span>
                  {step.danger && (
                    <span className="border-danger/40 bg-danger/10 text-danger inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium">
                      <MonGlyph id="warn" size={11} />
                      {t('runbooks.dangerTitle')}
                    </span>
                  )}
                  <MonGlyph id={isOpen ? 'up' : 'down'} size={15} className="text-subtle" />
                </button>
                {isOpen && (step.command || step.note) && (
                  <div className="flex flex-col gap-2 px-3 pb-3 pl-13">
                    {step.command && (
                      <div className="bg-app border-edge flex items-start gap-2 rounded-lg border py-1.5 pr-1.5 pl-3">
                        <pre className="text-content min-w-0 flex-1 overflow-x-auto py-1 font-mono text-[11.5px] leading-relaxed whitespace-pre">
                          {fillVars(step.command, values)}
                        </pre>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            className="border-edge-strong text-muted hover:bg-hover hover:text-content inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px]"
                            onClick={() => copy(step)}
                          >
                            <MonGlyph id="copy" size={12} />
                            {t('runbooks.copy')}
                          </button>
                          <button
                            type="button"
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] ${
                              targetPane ? 'bg-accent hover:bg-accent-hover text-white' : 'border-edge-strong text-subtle border'
                            }`}
                            title={targetPane ? t('runbooks.sendTo', { label: targetPane.title }) : t('runbooks.noPane')}
                            onClick={() => send(step)}
                          >
                            <MonGlyph id="play" size={11} />
                            {t('runbooks.send')}
                          </button>
                        </div>
                      </div>
                    )}
                    {step.note && (
                      <p className="text-subtle flex items-start gap-1.5 text-[11px] leading-relaxed whitespace-pre-line">
                        <MonGlyph id="info" size={12} className="text-accent mt-0.5" />
                        <span className="min-w-0">{step.note}</span>
                      </p>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      </Card>
    </div>
  )

  const infoRow = (icon: MonGlyphId, label: string, value: ReactNode): ReactNode => (
    <div className="flex items-center gap-2 py-1 text-xs">
      <MonGlyph id={icon} size={13} className="text-subtle" />
      <span className="text-subtle w-24 shrink-0">{label}</span>
      <span className="text-content min-w-0 flex-1 truncate">{value}</span>
    </div>
  )
  const action = (icon: MonGlyphId, label: string, run: () => void, primary = false): ReactNode => (
    <button
      type="button"
      onClick={run}
      className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs ${
        primary ? 'border-accent bg-accent/90 hover:bg-accent text-white' : 'border-edge-strong text-muted hover:bg-hover hover:text-content'
      }`}
    >
      <MonGlyph id={icon} size={14} />
      {label}
    </button>
  )

  const side = (
    <aside className="hidden w-64 shrink-0 flex-col gap-3 @6xl:flex">
      <Card icon="info" title={t('runbooks.info')}>
        {infoRow(rb.builtin ? CATEGORY_GLYPH[rb.category] : 'folder', t('runbooks.infoCategory'), t(CATEGORY_KEY[rb.category]))}
        {infoRow('book', t('runbooks.infoSource'), t(rb.builtin ? 'runbooks.srcBuiltin' : 'runbooks.srcMine'))}
        {!rb.builtin &&
          rb.updatedAt !== undefined &&
          infoRow('calendar', t('runbooks.infoUpdated'), new Date(rb.updatedAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }))}
        {infoRow('list', t('runbooks.infoSteps'), variant.steps.length)}
        {rb.variants.length > 1 && infoRow('layers', t('runbooks.infoVariants'), rb.variants.length)}
        {vars.length > 0 && infoRow('spark', t('runbooks.infoVars'), vars.length)}
      </Card>
      <Card icon="bolt" title={t('runbooks.actions')}>
        <div className="flex flex-col gap-1.5">
          {action('copy', t('runbooks.copyAll'), copyAll, true)}
          {action('download', t('runbooks.markdown'), copyMarkdown)}
          {action(editAction.icon, editAction.label, editAction.run)}
        </div>
      </Card>
      <Card icon="link" title={t('runbooks.related')}>
        {related.length === 0 ? (
          <p className="text-subtle text-[11px]">{t('runbooks.relatedEmpty')}</p>
        ) : (
          <div className="flex flex-col gap-0.5">
            {related.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onOpen(r)}
                className="text-muted hover:bg-hover hover:text-content flex items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs"
              >
                <MonGlyph id={r.builtin ? CATEGORY_GLYPH[r.category] : 'pen'} size={13} className="text-subtle" />
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                <MonGlyph id="chevron" size={12} className="text-subtle" />
              </button>
            ))}
          </div>
        )}
      </Card>
    </aside>
  )

  return (
    <>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-0.5">{main}</div>
      {side}
      {pendingDanger && (
        <ConfirmModal
          title={t('runbooks.dangerTitle')}
          message={t('runbooks.dangerMsg')}
          onConfirm={() => {
            pendingDanger()
            setPendingDanger(null)
          }}
          onCancel={() => setPendingDanger(null)}
        />
      )}
    </>
  )
}

/** Soạn sổ tay riêng: các trường đơn giản + các bước viết theo định dạng `##` / `$` / `!!`. */
function RunbookEditor({ draft, onCancel, onSave }: { readonly draft: Runbook; readonly onCancel: () => void; readonly onSave: (rb: Runbook) => Promise<void> }) {
  const t = useT()
  const [title, setTitle] = useState(draft.title)
  const [category, setCategory] = useState<RunbookCategory>(draft.category)
  const [tags, setTags] = useState(draft.tags.join(', '))
  const [summary, setSummary] = useState(draft.summary)
  const [warnings, setWarnings] = useState(draft.warnings.join('\n'))
  const [stepsText, setStepsText] = useState(renderRunbookText(draft.variants[0]?.steps ?? []))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const parsed = useMemo(() => parseRunbookText(stepsText), [stepsText])

  const submit = async (): Promise<void> => {
    setError(null)
    if (!title.trim()) return setError(t('runbooks.form.errTitle'))
    if (parsed.length === 0) return setError(t('runbooks.form.errSteps'))
    setBusy(true)
    try {
      await onSave({
        id: draft.id,
        title: title.trim(),
        category,
        tags: tags.split(',').map((s) => s.trim()).filter(Boolean),
        summary: summary.trim(),
        warnings: warnings.split('\n').map((s) => s.trim()).filter(Boolean),
        variants: [{ id: DEFAULT_VARIANT_ID, label: '', steps: parsed }],
        builtin: false
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="text-content mb-2 text-xs font-semibold">{t('runbooks.form.heading')}</div>
      <Field label={t('runbooks.form.title')}>
        <TextInput value={title} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder={t('runbooks.form.titlePh')} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('runbooks.form.category')}>
          <Select value={category} onChange={(e) => setCategory(e.target.value as RunbookCategory)}>
            {RUNBOOK_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {RUNBOOK_CATEGORY_ICON[c]} {t(CATEGORY_KEY[c])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('runbooks.form.tags')}>
          <TextInput value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t('runbooks.form.tagsPh')} />
        </Field>
      </div>
      <Field label={t('runbooks.form.summary')}>
        <TextArea value={summary} onChange={(e) => setSummary(e.target.value)} rows={2} />
      </Field>
      <Field label={t('runbooks.form.warnings')}>
        <TextArea value={warnings} onChange={(e) => setWarnings(e.target.value)} rows={2} placeholder={t('runbooks.form.warningsPh')} />
      </Field>
      <Field label={`${t('runbooks.form.steps')} · ${t('runbooks.steps', { n: parsed.length })}`}>
        <TextArea value={stepsText} onChange={(e) => setStepsText(e.target.value)} rows={14} className="!font-mono !text-xs" placeholder={t('runbooks.form.stepsPh')} />
      </Field>
      <p className="text-subtle -mt-1 mb-3 text-[10px] leading-relaxed whitespace-pre-line">{t('runbooks.form.stepsHint')}</p>
      {error && <p className="text-danger mb-3 text-xs">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onCancel}>
          {t('runbooks.form.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('runbooks.form.save')}
        </Button>
      </div>
    </form>
  )
}
