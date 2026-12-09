import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { HeaderWave } from './HeaderWave'
import { HighlightRulesSection } from './HighlightRulesSection'
import { LocaldevSettingsView } from '../features/localdev/LocaldevSettingsView'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { MouseCursorSection } from './MouseCursorSection'
import { SettingsApp } from './SettingsApp'
import { SettingsAppearance } from './SettingsAppearance'
import { SettingsBackground } from './SettingsBackground'
import { SettingsGuard } from './SettingsGuard'
import { SettingsShortcuts } from './SettingsShortcuts'
import { SettingsSmart } from './SettingsSmart'
import { SettingsTerminal } from './SettingsTerminal'

/** Các nhóm cài đặt hiển thị ở cột điều hướng bên trái của màn hình Settings. */
type SettingsSection =
  | 'appearance'
  | 'background'
  | 'cursor'
  | 'terminal'
  | 'autocomplete'
  | 'highlight'
  | 'shortcuts'
  | 'guard'
  | 'app'
  | 'localdev'

/** Local dev giữ cột đọc hẹp (form dài một cột); mọi mục khác bày lưới thẻ nên cần bề ngang. */
const NARROW_SECTIONS: ReadonlySet<SettingsSection> = new Set(['localdev'])

/** Dòng mô tả dưới tiêu đề từng mục (chỉ những mục có). */
const SECTION_SUB: Partial<Record<SettingsSection, I18nKey>> = {
  appearance: 'settings.appearanceSub',
  background: 'settings.backgroundSub',
  terminal: 'settings.terminalSub',
  autocomplete: 'settings.autocompleteSub',
  highlight: 'settings.highlightSub',
  shortcuts: 'settings.shortcutsSub',
  guard: 'settings.guardSub',
  app: 'settings.appSub'
}

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [section, setSection] = useState<SettingsSection>('appearance')

  // Esc để đóng màn hình (trước dùng Modal lo việc này). Mục Phím tắt đang ghi phím thì tự chặn
  // Esc ở pha capture, nên Esc lúc đó chỉ huỷ ghi chứ không đóng Settings.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])


  const navItems: Array<{ id: SettingsSection; label: string; glyph: MonGlyphId }> = [
    { id: 'appearance', label: t('settings.appearance'), glyph: 'palette' },
    { id: 'background', label: t('settings.background'), glyph: 'image' },
    { id: 'cursor', label: t('settings.cursorMouse'), glyph: 'mouse' },
    { id: 'terminal', label: t('settings.terminal'), glyph: 'term' },
    { id: 'autocomplete', label: t('settings.autocomplete'), glyph: 'spark' },
    // F25 — cùng họ "terminal thông minh", đứng ngay sau shell integration/auto-complete
    { id: 'highlight', label: t('settings.highlight'), glyph: 'pen' },
    { id: 'shortcuts', label: t('settings.shortcuts'), glyph: 'bolt' },
    { id: 'guard', label: t('settings.cmdGuard'), glyph: 'shield' },
    // Hành vi của chính app (khay hệ thống…) — không thuộc terminal hay giao diện
    { id: 'app', label: t('settings.app'), glyph: 'gear' },
    // Local dev là môi trường dev local (không phải SSH) — để cuối danh sách, mặc định TẮT
    { id: 'localdev', label: t('settings.localdev'), glyph: 'server' }
  ]
  const active = navItems.find((n) => n.id === section)
  const subKey = SECTION_SUB[section]

  return (
    // Màn hình Settings toàn cửa sổ (thay cho hộp thoại nhỏ trước đây): cột trái điều hướng nhóm,
    // phải là nội dung cuộn riêng — mỗi nhóm đủ chỗ, không còn chật như modal.
    <div className="ui-settings bg-app text-content absolute inset-0 z-50 flex flex-col">
      <header className="border-edge relative isolate flex shrink-0 items-center gap-3 overflow-hidden border-b px-5 py-3">
        <HeaderWave className="!left-auto right-0 !w-1/2" />
        <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-10 shrink-0 place-items-center rounded-xl border">
          <MonGlyph id="gear" size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="ui-mon-title text-base font-semibold">{t('settings.title')}</h1>
          <p className="text-subtle truncate text-xs">{t('settings.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          title={t('common.close')}
          aria-label={t('common.close')}
          className="border-edge text-subtle hover:bg-hover hover:text-content grid size-8 place-items-center rounded-lg border"
        >
          <MonGlyph id="x" size={16} />
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="border-edge w-56 shrink-0 space-y-0.5 overflow-y-auto border-r p-3">
          {navItems.map((item) => {
            const on = section === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                aria-current={on ? 'page' : undefined}
                className={`ui-navrail-item relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm ${
                  on ? 'bg-accent-soft/40 text-content font-medium' : 'text-muted hover:bg-hover hover:text-content'
                }`}
              >
                {on && <span aria-hidden className="bg-accent absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full" />}
                <MonGlyph id={item.glyph} size={16} className={on ? 'text-accent' : ''} />
                <span className="truncate">{item.label}</span>
              </button>
            )
          })}
        </nav>

        <main className="flex-1 overflow-y-auto">
          <div className={`mx-auto px-6 py-3 ${NARROW_SECTIONS.has(section) ? 'max-w-2xl' : 'max-w-6xl'}`}>
            <div className="mb-3 flex items-center gap-3">
              {active && (
                <span className="border-accent/40 bg-accent-soft/40 text-accent grid size-10 shrink-0 place-items-center rounded-xl border">
                  <MonGlyph id={active.glyph} size={20} />
                </span>
              )}
              <div className="min-w-0">
                <h2 className="text-content text-base font-semibold">{active?.label ?? ''}</h2>
                {subKey && <p className="text-subtle mt-0.5 text-xs">{t(subKey)}</p>}
              </div>
            </div>

            {section === 'appearance' && <SettingsAppearance />}
            {section === 'background' && <SettingsBackground />}
            {section === 'terminal' && <SettingsTerminal onOpenCursor={() => setSection('cursor')} />}
            {section === 'cursor' && <MouseCursorSection />}

            {section === 'autocomplete' && <SettingsSmart />}
            {section === 'highlight' && <HighlightRulesSection />}
            {section === 'shortcuts' && <SettingsShortcuts />}
            {section === 'guard' && <SettingsGuard />}
            {section === 'app' && <SettingsApp />}
            {section === 'localdev' && <LocaldevSettingsView />}
          </div>
        </main>
      </div>
    </div>
  )
}
