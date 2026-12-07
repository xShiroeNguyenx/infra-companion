import { useEffect, useRef, useState } from 'react'
import { TOOLS, TOOL_CATEGORIES, openTool, splitMenuLabel, toolKey, type ToolCategory } from '../lib/toolCatalog'
import { TOOL_ART, artFeatures, artFeaturesBanner } from '../lib/toolArt'
import { useLocaldevStore } from '../stores/localdev'
import { useTabsStore } from '../stores/tabs'
import { useWatcherStore } from '../stores/watcher'
import { CategoryGlyph, SearchIcon } from './icons'
import { toneStyle } from './surface'
import { useT, type I18nKey } from '../i18n'

/**
 * Tab "Tất cả tính năng" — nơi ở chính thức của mọi công cụ.
 *
 * Menu `⋯` chỉ giữ những thứ dùng hằng ngày; danh sách đầy đủ ở đây, chia nhóm, có mô tả và ô
 * tìm kiếm. Một dropdown hai chục dòng là dropdown không ai đọc — chưa kể nó chỉ dài thêm mãi.
 * Công cụ MỚI vào thẳng đây, không chen vào menu.
 *
 * Bố cục: đầu trang (biểu tượng + tên + câu giới thiệu + ô tìm, `Ctrl+K` để nhảy vào ô tìm),
 * rồi từng nhóm có tiêu đề + một câu mô tả + nút gập (nhớ theo máy). Mỗi công cụ là một thẻ:
 * hình, tên, mô tả 2 dòng (rê chuột xem đủ), mũi tên. Theme Neon thêm hình riêng cho từng công
 * cụ, ảnh trang trí ở đầu trang và quầng sáng; theme khác giữ emoji và vẻ phẳng.
 */

/** Một câu giải thích dưới tên mỗi nhóm. */
const CATEGORY_DESC: Record<ToolCategory, I18nKey> = {
  session: 'features.catSessionDesc',
  fleet: 'features.catFleetDesc',
  diagnostics: 'features.catDiagnosticsDesc',
  security: 'features.catSecurityDesc',
  data: 'features.catDataDesc',
  app: 'features.catAppDesc'
}

const FOLDED_KEY = 'infra.features.folded'
const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

function readFolded(): ToolCategory[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FOLDED_KEY) || '[]') as unknown
    return Array.isArray(raw) ? raw.filter((v): v is ToolCategory => TOOL_CATEGORIES.some((c) => c.id === v)) : []
  } catch {
    return []
  }
}

function ChevronRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className="ui-feature-go shrink-0">
      <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Mũi tên gập nhóm: chỉ lên khi đang mở (bấm là gập), xoay xuống khi đã gập. */
function FoldChevron({ open }: { open: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      className={`shrink-0 transition-transform ${open ? '' : 'rotate-180'}`}
    >
      <path d="M3.5 10 8 5.5 12.5 10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Một thẻ công cụ. `id` = khoá trong `TOOL_ART` (toolKey, hoặc `watcher` / `localdev`). */
function FeatureCard({
  id,
  icon,
  name,
  desc,
  active,
  onClick
}: {
  readonly id: string
  readonly icon: string
  readonly name: string
  readonly desc: string
  readonly active?: boolean
  readonly onClick: () => void
}) {
  const look = TOOL_ART[id]
  return (
    <button
      type="button"
      onClick={onClick}
      title={desc}
      aria-pressed={active}
      style={toneStyle(look?.tone)}
      className={`ui-feature group flex w-full min-w-0 items-center gap-3 rounded-md border px-3 py-2.5 text-left ${
        active ? 'border-accent bg-accent-soft/30' : 'border-edge bg-panel hover:border-accent/60 hover:bg-hover'
      }`}
    >
      <span className="ui-feature-icon flex size-10 shrink-0 items-center justify-center">
        {look?.art ? (
          <>
            <img src={look.art} alt="" width={40} height={40} className="ui-neon-only size-10" draggable={false} />
            <span className="ui-classic-only text-xl leading-none">{icon}</span>
          </>
        ) : (
          <span className="text-xl leading-none">{icon}</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-content block truncate text-[13px] font-semibold">
          {name} {active && <span className="text-accent">✓</span>}
        </span>
        <span className="text-subtle mt-0.5 line-clamp-2 text-[11px] leading-snug">{desc}</span>
      </span>
      <span className="text-subtle group-hover:text-content">
        <ChevronRight />
      </span>
    </button>
  )
}

export function FeaturesTabView({ active }: { active: boolean }) {
  const t = useT()
  const openLocaldevTab = useTabsStore((s) => s.openLocaldevTab)
  const localdevEnabled = useLocaldevStore((s) => s.enabled)
  const watcherEnabled = useWatcherStore((s) => s.enabled)
  const setWatcherEnabled = useWatcherStore((s) => s.setEnabled)
  const [query, setQuery] = useState('')
  const [folded, setFolded] = useState<ToolCategory[]>(readFolded)
  const searchRef = useRef<HTMLInputElement>(null)

  // Ctrl+K (⌘K) nhảy vào ô tìm — chỉ khi tab này đang hiện, để không giành phím của terminal
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])

  const toggleFold = (id: ToolCategory): void => {
    setFolded((cur) => {
      const next = cur.includes(id) ? cur.filter((c) => c !== id) : [...cur, id]
      try {
        localStorage.setItem(FOLDED_KEY, JSON.stringify(next))
      } catch {
        /* không lưu được thì chỉ mất phần nhớ, gập/mở vẫn chạy */
      }
      return next
    })
  }

  const needle = query.trim().toLowerCase()
  const searching = needle !== ''
  const matches = (name: string, desc: string): boolean =>
    !searching || name.toLowerCase().includes(needle) || desc.toLowerCase().includes(needle)

  const groups = TOOL_CATEGORIES.map((category) => ({
    category,
    tools: TOOLS.filter((tool) => tool.category === category.id).filter((tool) => {
      const { name } = splitMenuLabel(t(tool.menuKey))
      return matches(name, t(tool.descKey))
    })
  }))

  const watcherName = splitMenuLabel(t('menu.watcher'))
  const showWatcher = matches(watcherName.name, t('features.dWatcher'))
  const localdevName = splitMenuLabel(t('menu.localdev'))
  const showLocaldev = localdevEnabled && matches(localdevName.name, t('features.dLocaldev'))
  // Hai mục đặc biệt không nằm trong danh mục (watcher là TOGGLE, local dev mở TAB) nhưng vẫn
  // phải tìm thấy được ở đây → tính vào số mục của nhóm chúng thuộc về
  const extra = (id: ToolCategory): number => (id === 'fleet' && showWatcher ? 1 : 0) + (id === 'app' && showLocaldev ? 1 : 0)
  const shown = groups.filter((g) => g.tools.length + extra(g.category.id) > 0)

  return (
    <div className={`ui-features bg-app absolute inset-0 flex flex-col ${active ? '' : 'hidden'}`}>
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1280px] px-5 pb-8">
          {/* ════ Đầu trang ════ */}
          <header className="ui-features-head relative flex flex-wrap items-center gap-x-8 gap-y-3 py-5">
            {/* Ảnh trang trí (Neon, cửa sổ đủ rộng): nằm dưới chữ, không nhận chuột */}
            <img src={artFeaturesBanner} alt="" className="ui-neon-only ui-features-banner pointer-events-none absolute right-0 bottom-0 hidden h-full @6xl:block" draggable={false} />
            <div className="relative flex min-w-0 items-center gap-4">
              <span className="ui-features-logo border-edge bg-panel flex size-12 shrink-0 items-center justify-center rounded-xl border">
                <img src={artFeatures} alt="" width={32} height={32} className="ui-neon-only size-8" draggable={false} />
                <span className="ui-classic-only text-content text-xl leading-none">⊞</span>
              </span>
              <div className="min-w-0">
                <h1 className="ui-features-title text-content text-lg leading-tight font-semibold">{t('features.title')}</h1>
                <p className="text-subtle mt-0.5 text-xs">{t('features.subtitle')}</p>
              </div>
            </div>
            <label className="ui-features-search border-edge bg-input text-subtle relative flex w-full max-w-md items-center gap-2 rounded-md border px-3 py-1.5 focus-within:border-[var(--c-accent)]">
              <SearchIcon />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query) {
                    e.stopPropagation()
                    setQuery('')
                  }
                }}
                placeholder={t('features.search')}
                className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-sm outline-none"
              />
              <kbd className="border-edge text-subtle shrink-0 rounded border px-1.5 py-px font-sans text-[10px]">{IS_MAC ? '⌘ K' : 'Ctrl + K'}</kbd>
            </label>
          </header>

          {/* ════ Từng nhóm ════ */}
          {shown.length === 0 ? (
            <p className="text-subtle py-10 text-center text-xs">{t('features.noMatch')}</p>
          ) : (
            shown.map(({ category, tools }) => {
              // Đang tìm thì mở hết: kết quả nằm trong nhóm đã gập là kết quả không ai thấy
              const open = searching || !folded.includes(category.id)
              return (
                <section key={category.id} className="mt-4 first:mt-0">
                  <button
                    type="button"
                    aria-expanded={open}
                    disabled={searching}
                    onClick={() => toggleFold(category.id)}
                    title={searching ? undefined : t(open ? 'features.fold' : 'features.unfold')}
                    className="ui-features-cat border-edge flex w-full min-w-0 items-center gap-3 border-b pb-2 text-left enabled:cursor-pointer"
                  >
                    <span className="ui-features-cat-icon text-accent">
                      <CategoryGlyph id={category.id} size={20} />
                    </span>
                    <span className="ui-features-cat-title text-content shrink-0 text-sm font-semibold">{t(category.titleKey)}</span>
                    <span className="text-subtle min-w-0 flex-1 truncate text-xs">{t(CATEGORY_DESC[category.id])}</span>
                    <span className="text-subtle shrink-0 text-[11px] tabular-nums">{tools.length + extra(category.id)}</span>
                    {!searching && (
                      <span className="text-subtle">
                        <FoldChevron open={open} />
                      </span>
                    )}
                  </button>
                  {open && (
                    <div className="mt-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                      {tools.map((tool) => {
                        const { icon, name } = splitMenuLabel(t(tool.menuKey))
                        return <FeatureCard key={tool.id} id={toolKey(tool)} icon={icon} name={name} desc={t(tool.descKey)} onClick={() => openTool(tool)} />
                      })}
                      {category.id === 'fleet' && showWatcher && (
                        <FeatureCard
                          id="watcher"
                          icon={watcherName.icon}
                          name={watcherName.name}
                          desc={t('features.dWatcher')}
                          active={watcherEnabled}
                          onClick={() => setWatcherEnabled(!watcherEnabled)}
                        />
                      )}
                      {category.id === 'app' && showLocaldev && (
                        <FeatureCard id="localdev" icon={localdevName.icon} name={localdevName.name} desc={t('features.dLocaldev')} onClick={() => openLocaldevTab()} />
                      )}
                    </div>
                  )}
                </section>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
