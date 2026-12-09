import { SNIPPET_CATEGORIES, type SnippetCategory, type SnippetIcon } from '@infra/shared'
import type { I18nKey } from '../i18n/dict'
import type { PanelGlyphId } from './workbench/PanelGlyph'

/** Tên, icon và màu của từng danh mục snippet — trang Snippets, Thư viện lệnh và bảng Lệnh nhanh dùng chung. */
export const CATEGORY: Record<SnippetCategory, { key: I18nKey; icon: PanelGlyphId; tone: string }> = {
  system: { key: 'snippet.cat.system', icon: 'system', tone: 'var(--tone-blue)' },
  service: { key: 'snippet.cat.service', icon: 'service', tone: 'var(--tone-violet)' },
  network: { key: 'snippet.cat.network', icon: 'network', tone: 'var(--tone-cyan)' },
  logs: { key: 'snippet.cat.logs', icon: 'file', tone: 'var(--tone-amber)' },
  container: { key: 'snippet.cat.container', icon: 'container', tone: 'var(--tone-blue)' },
  package: { key: 'snippet.cat.package', icon: 'package', tone: 'var(--tone-pink)' },
  other: { key: 'snippet.cat.other', icon: 'terminal', tone: 'var(--c-accent)' }
}

/** Icon của một snippet (`snippetIcon`): icon danh mục, riêng lệnh database / web server có icon riêng. */
export const ICON: Record<SnippetIcon, { icon: PanelGlyphId; tone: string }> = {
  ...Object.fromEntries(SNIPPET_CATEGORIES.map((c) => [c, { icon: CATEGORY[c].icon, tone: CATEGORY[c].tone }])),
  db: { icon: 'db', tone: 'var(--tone-violet)' },
  web: { icon: 'web', tone: 'var(--tone-cyan)' }
} as Record<SnippetIcon, { icon: PanelGlyphId; tone: string }>
