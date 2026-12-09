import { useMemo, useState } from 'react'
import {
  SNIPPET_CATEGORIES,
  SNIPPET_LIBRARY,
  foldForSearch,
  librarySnippetInput,
  librarySnippetsPresent,
  type LibrarySnippet,
  type SnippetCategory
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useSettingsStore } from '../stores/settings'
import { useToastsStore } from '../stores/toasts'
import { useT } from '../i18n'
import { Modal } from './ui'
import { HeaderWave } from './HeaderWave'
import { MonGlyph } from './MonitorGlyphs'
import { PanelGlyph } from './workbench/PanelGlyph'
import { CATEGORY } from './snippetMeta'

/**
 * Hộp **Thư viện lệnh**: chọn những lệnh vận hành thường dùng để thêm vào Snippets. Lệnh đã có
 * (cùng lệnh, khác tên cũng tính) hiện "Đã có" và không chọn được — thêm hai lần không nhân đôi.
 * Danh sách rỗng thì chọn sẵn tất cả; đã có snippet thì không chọn sẵn gì, để không lỡ tay đổ
 * cả thư viện vào danh sách người ta đã sắp xếp.
 */
export function SnippetLibraryModal({ onClose }: { readonly onClose: () => void }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const snippets = useDataStore((s) => s.snippets)
  const push = useToastsStore((s) => s.push)
  const present = useMemo(() => librarySnippetsPresent(SNIPPET_LIBRARY, snippets), [snippets])
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(() =>
    snippets.length === 0 ? new Set(SNIPPET_LIBRARY.filter((s) => !present.has(s.id)).map((s) => s.id)) : new Set()
  )
  const [busy, setBusy] = useState(false)

  const visible = useMemo(() => {
    const tokens = foldForSearch(query).split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return SNIPPET_LIBRARY
    return SNIPPET_LIBRARY.filter((s) => {
      const hay = foldForSearch(`${s.label[lang]} ${s.label.en} ${s.script}`)
      return tokens.every((tok) => hay.includes(tok))
    })
  }, [query, lang])
  const groups = SNIPPET_CATEGORIES.map((c) => ({ category: c, items: visible.filter((s) => s.category === c) })).filter((g) => g.items.length > 0)
  const addable = (items: readonly LibrarySnippet[]): LibrarySnippet[] => items.filter((s) => !present.has(s.id))

  const setMany = (ids: readonly string[], on: boolean): void =>
    setPicked((prev) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  const toggle = (id: string): void => setMany([id], !picked.has(id))

  const add = async (): Promise<void> => {
    const items = SNIPPET_LIBRARY.filter((s) => picked.has(s.id) && !present.has(s.id))
    if (items.length === 0 || busy) return
    setBusy(true)
    let added = 0
    try {
      for (const item of items) {
        await window.infra.data.saveSnippet(librarySnippetInput(item, lang))
        added++
      }
    } catch (error) {
      push(error instanceof Error ? error.message : String(error))
    }
    // Nạp lại một lần (kể cả khi dừng giữa chừng) để danh sách khớp với vault
    try {
      useDataStore.setState({ snippets: await window.infra.data.listSnippets() })
    } catch {
      // lỗi đọc lại đã được báo ở trên hoặc vault vừa khoá — danh sách cũ vẫn dùng được
    }
    setBusy(false)
    if (added > 0) push(t('snipLib.added', { n: added }), 'info')
    if (added === items.length) onClose()
  }

  const pickedCount = SNIPPET_LIBRARY.filter((s) => picked.has(s.id) && !present.has(s.id)).length
  const allAddable = addable(visible)

  const header = (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="book" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('snipLib.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('snipLib.sub')}</div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
    </div>
  )

  const footer = (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-subtle min-w-0 flex-1 text-[11px] leading-relaxed">{t('snipLib.varsNote')}</p>
      <button
        type="button"
        onClick={onClose}
        className="ui-tbtn border-edge text-content hover:bg-hover flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm"
      >
        {t('common.cancel')}
      </button>
      <button
        type="button"
        disabled={pickedCount === 0 || busy}
        onClick={() => void add()}
        className="bg-accent hover:bg-accent/90 flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium text-white shadow-sm disabled:opacity-50"
      >
        <MonGlyph id="plus" size={14} />
        {busy ? t('common.saving') : t('snipLib.add', { n: pickedCount })}
      </button>
    </div>
  )

  return (
    <Modal title={t('snipLib.title')} header={header} footer={footer} width="w-[min(880px,94vw)]" onClose={onClose}>
      <div className="flex h-[min(62vh,620px)] min-h-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="border-edge bg-input focus-within:border-accent flex min-w-56 flex-1 items-center gap-2 rounded-lg border px-2.5">
            <MonGlyph id="search" size={14} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('snipLib.search')}
              className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none"
            />
          </label>
          <span className="text-muted text-xs tabular-nums">{t('snipLib.selected', { n: pickedCount })}</span>
          <button
            type="button"
            disabled={allAddable.length === 0}
            onClick={() => setMany(allAddable.map((s) => s.id), true)}
            className="border-edge text-muted hover:bg-hover hover:text-content rounded-md border px-2.5 py-1 text-xs disabled:opacity-40"
          >
            {t('snipLib.selectAll')}
          </button>
          <button
            type="button"
            disabled={pickedCount === 0}
            onClick={() => setPicked(new Set())}
            className="border-edge text-muted hover:bg-hover hover:text-content rounded-md border px-2.5 py-1 text-xs disabled:opacity-40"
          >
            {t('snipLib.selectNone')}
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {groups.length === 0 && <p className="text-subtle py-10 text-center text-sm">{t('snipLib.noMatch')}</p>}
          {groups.map(({ category, items }) => (
            <LibraryGroup
              key={category}
              category={category}
              items={items}
              lang={lang}
              present={present}
              picked={picked}
              onToggle={toggle}
              onGroup={(on) => setMany(addable(items).map((s) => s.id), on)}
            />
          ))}
        </div>
      </div>
    </Modal>
  )
}

function LibraryGroup({
  category,
  items,
  lang,
  present,
  picked,
  onToggle,
  onGroup
}: {
  readonly category: SnippetCategory
  readonly items: readonly LibrarySnippet[]
  readonly lang: 'vi' | 'en' | 'ja'
  readonly present: ReadonlySet<string>
  readonly picked: ReadonlySet<string>
  readonly onToggle: (id: string) => void
  readonly onGroup: (on: boolean) => void
}) {
  const t = useT()
  const meta = CATEGORY[category]
  const open = items.filter((s) => !present.has(s.id))
  const allOn = open.length > 0 && open.every((s) => picked.has(s.id))
  return (
    <section className="ui-card border-edge bg-elevated rounded-xl border">
      <header className="border-edge flex items-center gap-2.5 border-b px-3 py-2">
        <span style={{ color: meta.tone }}>
          <PanelGlyph id={meta.icon} size={16} />
        </span>
        <h3 className="text-content flex-1 text-sm font-semibold">{t(meta.key)}</h3>
        <label className="text-muted flex cursor-pointer items-center gap-1.5 text-[11px] select-none">
          <input
            type="checkbox"
            className="accent-accent size-3.5"
            checked={allOn}
            disabled={open.length === 0}
            onChange={() => onGroup(!allOn)}
            aria-label={t('snipLib.selectGroup', { cat: t(meta.key) })}
          />
          {t('snipLib.selectAll')}
        </label>
      </header>
      <ul className="grid gap-1 p-1.5 md:grid-cols-2">
        {items.map((item) => {
          const has = present.has(item.id)
          return (
            <li key={item.id}>
              <label className={`flex items-center gap-3 rounded-lg px-2.5 py-1.5 ${has ? 'opacity-55' : 'hover:bg-hover cursor-pointer'}`}>
                <input
                  type="checkbox"
                  className="accent-accent size-3.5 shrink-0"
                  checked={has || picked.has(item.id)}
                  disabled={has}
                  onChange={() => onToggle(item.id)}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-content truncate text-[13px]">{item.label[lang]}</div>
                  <div className="text-subtle truncate font-mono text-[11px]" title={item.script}>
                    {item.script}
                  </div>
                </div>
                {has && (
                  <span className="border-edge text-subtle flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]">
                    <MonGlyph id="check" size={10} />
                    {t('snipLib.present')}
                  </span>
                )}
              </label>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
