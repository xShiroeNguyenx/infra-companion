import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useSettingsStore, type Language } from '../stores/settings'
import { MonGlyph } from './MonitorGlyphs'

/**
 * Nút 🌐 đổi ngôn ngữ, đặt ở chỗ luôn thấy (cụm phải thanh tab, màn hình mở khoá vault) thay vì chỉ
 * nằm sâu trong Cài đặt → Giao diện. Đổi ngay, cùng `setLanguage` với Cài đặt nên hai nơi luôn khớp.
 *
 * Chữ của nút KHÔNG đi qua i18n, cố ý: người lỡ chọn một ngôn ngữ mình không đọc được phải vẫn tìm ra
 * đường quay lại. Vì vậy tên mỗi ngôn ngữ viết bằng chính ngôn ngữ đó, và tooltip ghi cả ba thứ tiếng.
 */
const OPTIONS: ReadonlyArray<{ value: Language; native: string }> = [
  { value: 'vi', native: 'Tiếng Việt' },
  { value: 'en', native: 'English' },
  { value: 'ja', native: '日本語' }
]

/** Tooltip của nút, đọc được dù giao diện đang ở thứ tiếng nào. */
export const LANGUAGE_TIP = 'Ngôn ngữ · Language · 言語'

/** Tên ngôn ngữ viết bằng chính nó (dùng cho Command Palette). */
export const LANGUAGE_NATIVE: Readonly<Record<Language, string>> = { vi: 'Tiếng Việt', en: 'English', ja: '日本語' }

export function LanguageSwitcher({ className = '' }: { className?: string }) {
  const language = useSettingsStore((s) => s.language)
  const setLanguage = useSettingsStore((s) => s.setLanguage)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    if (!open) return
    // Mở bảng thì đưa focus vào ngôn ngữ đang dùng, để ↑↓ + Enter chọn được ngay
    itemRefs.current[Math.max(0, OPTIONS.findIndex((o) => o.value === language))]?.focus()
    const onDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ đặt focus lúc mở, không đặt lại khi đổi ngôn ngữ
  }, [open])

  const choose = (value: Language): void => {
    if (value !== language) setLanguage(value)
    setOpen(false)
    buttonRef.current?.focus()
  }

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const items = itemRefs.current.filter((x): x is HTMLButtonElement => x !== null)
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') {
      // Đừng để Esc lan ra ngoài: nó còn đóng hộp thoại / bỏ chọn ở nơi khác
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      buttonRef.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus()
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className={`relative flex items-center ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        className={`ui-lang-btn flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium ${
          open ? 'border-accent/60 bg-accent-soft text-content' : 'border-edge text-muted hover:bg-hover hover:text-content'
        }`}
        title={LANGUAGE_TIP}
        aria-label={LANGUAGE_TIP}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span className="text-accent flex">
          <MonGlyph id="globe" size={14} />
        </span>
        <span className="font-mono text-[11px] tracking-wide uppercase">{language}</span>
      </button>
      {open && (
        <div
          role="menu"
          aria-label={LANGUAGE_TIP}
          onKeyDown={onMenuKey}
          className="ui-menu ui-lang-menu border-edge-strong bg-elevated absolute top-8 right-0 z-50 min-w-44 rounded-md border p-1 shadow-xl"
        >
          {OPTIONS.map((opt, i) => {
            const on = opt.value === language
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  itemRefs.current[i] = el
                }}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                lang={opt.value}
                onClick={() => choose(opt.value)}
                className={`flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-xs outline-none ${
                  on ? 'bg-accent-soft text-content' : 'text-muted hover:bg-hover hover:text-content focus-visible:bg-hover focus-visible:text-content'
                }`}
              >
                <span className="border-edge-strong bg-app/50 text-muted grid h-5 w-7 shrink-0 place-items-center rounded border font-mono text-[10px] font-semibold uppercase">
                  {opt.value}
                </span>
                <span className="flex-1">{opt.native}</span>
                <span aria-hidden className={`text-accent w-3 text-center ${on ? '' : 'invisible'}`}>
                  ✓
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
