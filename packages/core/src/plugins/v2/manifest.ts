import {
  PLUGIN_CHECK_DEFAULT_EVERY_MINUTES,
  PLUGIN_CHECK_MAX_EVERY_MINUTES,
  PLUGIN_CHECK_MIN_EVERY_MINUTES,
  TERMINAL_PALETTE_KEYS,
  THEME_COLOR_RE,
  type PluginCheckTargetKind,
  type TerminalPaletteKey
} from '@infra/shared'
import { semverGt } from '../registry'
import { ICON_EXTENSIONS, SCRIPT_EXTENSIONS, THEME_PREVIEW_EXTENSIONS, normalizeAssetPath } from './assets'

/**
 * Manifest của plugin v2 (gói web chạy trong iframe sandbox). Thuần, không throw: trả danh sách
 * lỗi để trang Plugins hiển thị. Xem docs/PLUGIN-V2.md.
 *
 * Khác v1 ở chỗ quan trọng: quyền lạ là LỖI (fail closed). Plugin khai một quyền mà app này không
 * biết tức là nó cần thứ app chưa có; nạp nó lên với ít quyền hơn sẽ thành "xanh nhưng không chạy".
 */

/**
 * Danh mục trên Plugin Center (chip lọc): Giám sát, Công cụ, Tiện ích, Hệ thống, Khác, Giao diện.
 * Thêm mới thì nối vào CUỐI: app cũ gặp danh mục lạ trong danh mục nguồn thì coi là `other`.
 */
export type PluginCategory = 'monitoring' | 'tools' | 'utilities' | 'system' | 'other' | 'appearance'
export type PluginPermission = 'hosts.exec' | 'hosts.propose' | 'db.query' | 'ai' | 'terminal.read' | 'terminal.insert' | 'theme'
/** `sql`: câu SELECT / SHOW chạy qua `db.runScript`, không bao giờ xuống shell của host. */
export type ScriptInterpreter = 'sh' | 'awk' | 'sql'
export type PluginLang = 'vi' | 'en' | 'ja'
export type LocalizedTitles = Partial<Record<PluginLang, string>>
export type ThemeBase = 'dark' | 'light' | 'neon'
export type TerminalPalette = Partial<Record<TerminalPaletteKey, string>>

export const PLUGIN_CATEGORIES: readonly PluginCategory[] = ['monitoring', 'tools', 'utilities', 'system', 'other', 'appearance']
export const PLUGIN_TAGS_MAX = 5
export const PLUGIN_TAG_MAX_LENGTH = 24
export const PLUGIN_PERMISSIONS: readonly PluginPermission[] = ['hosts.exec', 'hosts.propose', 'db.query', 'ai', 'terminal.read', 'terminal.insert', 'theme']
export const THEME_BASES: readonly ThemeBase[] = ['dark', 'light', 'neon']
/** Số theme tối đa một plugin góp. */
export const PLUGIN_THEMES_MAX = 4
const LANGS: readonly PluginLang[] = ['vi', 'en', 'ja']

export interface PluginIcon {
  kind: 'file' | 'emoji'
  value: string
}

export interface PluginTabV2 {
  id: string
  title: string
  titles: LocalizedTitles
  entry: string
  icon: PluginIcon | null
}

export interface PluginCommandV2 {
  id: string
  title: string
  titles: LocalizedTitles
}

export interface PluginScriptV2 {
  id: string
  file: string
  interpreter: ScriptInterpreter
  description: string
}

/**
 * Theme cho chính giao diện app (`contributes.themes`). CSS tự do (mọi selector, mọi thuộc tính):
 * thứ chặn nằm ở chỗ khác (CSP không mạng, chỉ phục vụ file của theme đang dùng, hộp đồng ý hiện
 * toàn bộ CSS, ghim digest, lối thoát ở khay). Xem docs/PLUGIN-V2.md, mục "Theme".
 */
export interface PluginThemeV2 {
  id: string
  name: string
  names: LocalizedTitles
  /** Theme có sẵn nằm dưới: `data-theme` trên `<html>` lấy giá trị này. */
  base: ThemeBase
  /** File `.css` trong gói. Thư mục chứa nó là phạm vi file cửa sổ app được nạp cho theme. */
  style: string
  preview: string | null
  terminal: TerminalPalette | null
}

/**
 * Phép kiểm chạy theo lịch (`contributes.checks`, docs/plugin-checks.md). App dựng `entry` trong iframe
 * ẩn cho từng lượt; lượt đó chỉ chạm được đúng mục tiêu người dùng đã chọn và đúng các script ở đây.
 */
export interface PluginCheckV2 {
  id: string
  title: string
  titles: LocalizedTitles
  entry: string
  target: PluginCheckTargetKind
  /** Id trong `contributes.scripts`. */
  scripts: string[]
  defaultEveryMinutes: number
  minEveryMinutes: number
}

export interface PluginManifestV2 {
  apiVersion: 2
  id: string
  name: string
  version: string
  description: string | null
  author: string | null
  category: PluginCategory
  /** Nhãn tự do hiện trên thẻ plugin (vd "Log", "Terminal"), tối đa 5. */
  tags: string[]
  icon: PluginIcon | null
  /** Phiên bản app tối thiểu (từ `engines.infra`), null = không đòi. */
  minAppVersion: string | null
  permissions: PluginPermission[]
  background: string | null
  contributes: {
    tabs: PluginTabV2[]
    commands: PluginCommandV2[]
    scripts: PluginScriptV2[]
    themes: PluginThemeV2[]
    checks: PluginCheckV2[]
  }
}

export type ManifestV2Result = { ok: true; manifest: PluginManifestV2 } | { ok: false; errors: string[] }

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SHORT_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-.]+)?$/
const ENGINE_RE = /^(?:>=\s*)?(\d+\.\d+\.\d+)$/
const COMMAND_SUFFIX_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$/
/** Emoji / ký hiệu ngắn: không khoảng trắng, không ký tự điều khiển, không ký tự đường dẫn/HTML. */
const EMOJI_RE = /^[^\s\u0000-\u001f\u007f<>"'`/\\]{1,16}$/

const MAX_TABS = 8
const MAX_COMMANDS = 32
const MAX_SCRIPTS = 32
const MAX_CHECKS = 8
const TITLE_MAX = 60
const THEME_ID_MAX = 40
const THEME_NAME_MAX = 40

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t !== '' && t.length <= max ? t : null
}

function parseIcon(raw: unknown, where: string, errors: string[]): PluginIcon | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'string' && /\.[a-z0-9]+$/i.test(raw.trim())) {
    const file = normalizeAssetPath(raw, ICON_EXTENSIONS)
    if (file) return { kind: 'file', value: file }
    errors.push(`${where} phải là file .svg/.png/.webp trong gói, hoặc một emoji`)
    return null
  }
  if (typeof raw === 'string' && EMOJI_RE.test(raw.trim())) return { kind: 'emoji', value: raw.trim() }
  errors.push(`${where} phải là file .svg/.png/.webp trong gói, hoặc một emoji`)
  return null
}

/** Nhãn tự do: chuỗi ngắn, không ký tự điều khiển hay HTML, bỏ trùng không phân biệt hoa thường. */
export function parsePluginTags(raw: unknown, where: string, errors: string[]): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > PLUGIN_TAGS_MAX) {
    errors.push(`${where} phải là mảng tối đa ${PLUGIN_TAGS_MAX} nhãn`)
    return []
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const [i, tag] of raw.entries()) {
    const t = typeof tag === 'string' ? tag.trim() : ''
    if (t === '' || t.length > PLUGIN_TAG_MAX_LENGTH || /[\u0000-\u001f\u007f<>]/.test(t)) {
      errors.push(`${where}[${i}] phải là chuỗi 1–${PLUGIN_TAG_MAX_LENGTH} ký tự, không có < >`)
      continue
    }
    const key = t.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(t)
    }
  }
  return out
}

function parseTitles(raw: unknown, where: string, errors: string[], max = TITLE_MAX): LocalizedTitles {
  if (raw === undefined) return {}
  if (!isObject(raw)) {
    errors.push(`${where} phải là object { vi, en, ja }`)
    return {}
  }
  const out: LocalizedTitles = {}
  for (const [lang, value] of Object.entries(raw)) {
    if (!(LANGS as readonly string[]).includes(lang)) {
      errors.push(`${where}: ngôn ngữ "${lang}" không hỗ trợ (chỉ vi, en, ja)`)
      continue
    }
    const t = text(value, max)
    if (!t) errors.push(`${where}.${lang} phải là chuỗi không rỗng, tối đa ${max} ký tự`)
    else out[lang as PluginLang] = t
  }
  return out
}

/** `apiVersion` của một manifest thô: 1 (không khai), 2, hoặc null (giá trị lạ). */
export function manifestApiVersion(raw: unknown): 1 | 2 | null {
  if (!isObject(raw) || raw.apiVersion === undefined) return 1
  return raw.apiVersion === 2 ? 2 : null
}

/** Validate + chuẩn hoá manifest v2. `dirName` = tên thư mục chứa plugin, `id` phải trùng. */
export function validateManifestV2(raw: unknown, dirName: string): ManifestV2Result {
  if (!isObject(raw)) return { ok: false, errors: ['manifest.json phải là một object JSON'] }
  const errors: string[] = []

  if (raw.apiVersion !== 2) errors.push('apiVersion phải là 2')

  const id = raw.id
  if (typeof id !== 'string' || !ID_RE.test(id) || id.length > 64) {
    errors.push('id phải là kebab-case (a-z, 0-9, "-"), tối đa 64 ký tự')
  } else if (id !== dirName) {
    errors.push(`id ("${id}") phải trùng tên thư mục ("${dirName}")`)
  }

  const name = text(raw.name, 100)
  if (!name) errors.push('name phải là chuỗi không rỗng, tối đa 100 ký tự')

  const version = raw.version
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) errors.push('version phải đúng semver (vd "1.0.0")')

  let description: string | null = null
  if (raw.description !== undefined) {
    description = text(raw.description, 1000)
    if (description === null) errors.push('description phải là chuỗi, tối đa 1000 ký tự')
  }

  let author: string | null = null
  if (raw.author !== undefined) {
    author = text(raw.author, 100)
    if (author === null) errors.push('author phải là chuỗi, tối đa 100 ký tự')
  }

  let category: PluginCategory = 'other'
  if (raw.category !== undefined) {
    if ((PLUGIN_CATEGORIES as readonly unknown[]).includes(raw.category)) category = raw.category as PluginCategory
    else errors.push(`category phải là một trong: ${PLUGIN_CATEGORIES.join(', ')}`)
  }

  const icon = parseIcon(raw.icon, 'icon', errors)
  const tags = parsePluginTags(raw.tags, 'tags', errors)

  let minAppVersion: string | null = null
  if (raw.engines !== undefined) {
    if (!isObject(raw.engines)) {
      errors.push('engines phải là object')
    } else if (raw.engines.infra !== undefined) {
      const m = typeof raw.engines.infra === 'string' ? ENGINE_RE.exec(raw.engines.infra.trim()) : null
      if (m) minAppVersion = m[1]!
      else errors.push('engines.infra phải dạng ">=X.Y.Z" hoặc "X.Y.Z"')
    }
  }

  const permissions: PluginPermission[] = []
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      errors.push('permissions phải là mảng')
    } else {
      for (const p of raw.permissions) {
        if (!(PLUGIN_PERMISSIONS as readonly unknown[]).includes(p)) {
          errors.push(`quyền "${String(p)}" không hỗ trợ ở phiên bản app này`)
        } else if (!permissions.includes(p as PluginPermission)) {
          permissions.push(p as PluginPermission)
        }
      }
    }
  }

  let background: string | null = null
  if (raw.background !== undefined) {
    background = normalizeAssetPath(raw.background, ['.html'])
    if (!background) errors.push('background phải là file .html trong gói')
  }

  const tabs: PluginTabV2[] = []
  const commands: PluginCommandV2[] = []
  const scripts: PluginScriptV2[] = []
  const themes: PluginThemeV2[] = []
  const checks: PluginCheckV2[] = []
  const contributes = raw.contributes
  if (contributes !== undefined && !isObject(contributes)) {
    errors.push('contributes phải là object')
  } else if (contributes) {
    parseTabs(contributes.tabs, tabs, errors)
    parseCommands(contributes.commands, typeof id === 'string' ? id : '', commands, errors)
    parseScripts(contributes.scripts, scripts, errors)
    parseThemes(contributes.themes, themes, errors)
    parseChecks(contributes.checks, scripts, checks, errors)
  }

  // Plugin chỉ có theme (không tab, không trang nền) là hợp lệ: nó không chạy JS nào cả
  const hasThemesDeclared = isObject(contributes) && contributes.themes !== undefined
  if (tabs.length === 0 && !background && !hasThemesDeclared && checks.length === 0) {
    errors.push('plugin cần ít nhất một tab (contributes.tabs), trang nền (background), theme (contributes.themes) hoặc phép kiểm (contributes.checks)')
  }
  if (commands.length > 0 && tabs.length === 0 && !background) errors.push('lệnh cần tab hoặc trang nền để nhận')
  if (scripts.some((s) => s.interpreter !== 'sql') && !permissions.includes('hosts.exec')) errors.push('contributes.scripts (sh/awk) cần quyền "hosts.exec"')
  if (scripts.some((s) => s.interpreter === 'sql') && !permissions.includes('db.query')) errors.push('contributes.scripts (sql) cần quyền "db.query"')
  // Cùng kiểu với script / hosts.exec: khai thứ này thì phải khai quyền kia, và ngược lại
  if (hasThemesDeclared && !permissions.includes('theme')) errors.push('contributes.themes cần quyền "theme"')
  if (permissions.includes('theme') && !hasThemesDeclared) errors.push('quyền "theme" cần ít nhất một theme trong contributes.themes')

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    manifest: {
      apiVersion: 2,
      id: id as string,
      name: name!,
      version: version as string,
      description,
      author,
      category,
      tags,
      icon,
      minAppVersion,
      permissions,
      background,
      contributes: { tabs, commands, scripts, themes, checks }
    }
  }
}

function parseThemes(raw: unknown, out: PluginThemeV2[], errors: string[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PLUGIN_THEMES_MAX) {
    errors.push(`contributes.themes phải là mảng 1–${PLUGIN_THEMES_MAX} theme`)
    return
  }
  const seen = new Set<string>()
  raw.forEach((t, i) => {
    const where = `contributes.themes[${i}]`
    if (!isObject(t)) {
      errors.push(`${where} phải là object`)
      return
    }
    const before = errors.length
    const tid = t.id
    if (typeof tid !== 'string' || !SHORT_ID_RE.test(tid) || tid.length > THEME_ID_MAX) errors.push(`${where}.id phải là kebab-case, tối đa ${THEME_ID_MAX} ký tự`)
    else if (seen.has(tid)) errors.push(`${where}.id trùng: "${tid}"`)
    const name = text(t.name, THEME_NAME_MAX)
    if (!name) errors.push(`${where}.name phải là chuỗi không rỗng, tối đa ${THEME_NAME_MAX} ký tự`)
    const names = parseTitles(t.names, `${where}.names`, errors, THEME_NAME_MAX)
    const base = t.base
    if (!(THEME_BASES as readonly unknown[]).includes(base)) errors.push(`${where}.base phải là "dark", "light" hoặc "neon"`)
    const style = normalizeAssetPath(t.style, ['.css'])
    if (!style) errors.push(`${where}.style phải là file .css trong gói`)
    let preview: string | null = null
    if (t.preview !== undefined) {
      preview = normalizeAssetPath(t.preview, THEME_PREVIEW_EXTENSIONS)
      if (!preview) errors.push(`${where}.preview phải là ảnh .png/.webp/.jpg/.svg trong gói`)
    }
    const terminal = parseTerminalPalette(t.terminal, `${where}.terminal`, errors)
    if (errors.length === before) {
      seen.add(tid as string)
      out.push({ id: tid as string, name: name!, names, base: base as ThemeBase, style: style!, preview, terminal })
    }
  })
}

/** Bảng màu xterm: mọi khoá tuỳ chọn; khoá lạ là lỗi (thường là gõ sai tên, im lặng thì màu không đổi mà không ai biết vì sao). */
function parseTerminalPalette(raw: unknown, where: string, errors: string[]): TerminalPalette | null {
  if (raw === undefined) return null
  if (!isObject(raw)) {
    errors.push(`${where} phải là object màu`)
    return null
  }
  const out: TerminalPalette = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!(TERMINAL_PALETTE_KEYS as readonly string[]).includes(key)) {
      errors.push(`${where}: khoá "${key}" không có (dùng: ${TERMINAL_PALETTE_KEYS.join(', ')})`)
      continue
    }
    if (typeof value !== 'string' || !THEME_COLOR_RE.test(value)) {
      errors.push(`${where}.${key} phải là màu hex #rgb, #rrggbb hoặc #rrggbbaa`)
      continue
    }
    out[key as TerminalPaletteKey] = value
  }
  return out
}

function parseTabs(raw: unknown, out: PluginTabV2[], errors: string[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw) || raw.length > MAX_TABS) {
    errors.push(`contributes.tabs phải là mảng tối đa ${MAX_TABS} tab`)
    return
  }
  const seen = new Set<string>()
  raw.forEach((t, i) => {
    const where = `contributes.tabs[${i}]`
    if (!isObject(t)) {
      errors.push(`${where} phải là object`)
      return
    }
    const before = errors.length
    const tid = t.id
    if (typeof tid !== 'string' || !SHORT_ID_RE.test(tid) || tid.length > 32) errors.push(`${where}.id phải là kebab-case, tối đa 32 ký tự`)
    else if (seen.has(tid)) errors.push(`${where}.id trùng: "${tid}"`)
    const title = text(t.title, TITLE_MAX)
    if (!title) errors.push(`${where}.title phải là chuỗi không rỗng, tối đa ${TITLE_MAX} ký tự`)
    const titles = parseTitles(t.titles, `${where}.titles`, errors)
    const entry = normalizeAssetPath(t.entry, ['.html'])
    if (!entry) errors.push(`${where}.entry phải là file .html trong gói`)
    const icon = parseIcon(t.icon, `${where}.icon`, errors)
    if (errors.length === before) {
      seen.add(tid as string)
      out.push({ id: tid as string, title: title!, titles, entry: entry!, icon })
    }
  })
}

function parseCommands(raw: unknown, pluginId: string, out: PluginCommandV2[], errors: string[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw) || raw.length > MAX_COMMANDS) {
    errors.push(`contributes.commands phải là mảng tối đa ${MAX_COMMANDS} lệnh`)
    return
  }
  const seen = new Set<string>()
  raw.forEach((c, i) => {
    const where = `contributes.commands[${i}]`
    if (!isObject(c)) {
      errors.push(`${where} phải là object`)
      return
    }
    const before = errors.length
    const cid = c.id
    const prefix = `${pluginId}.`
    // Lệnh mang tiền tố id plugin → hai plugin không bao giờ tranh nhau một id trong palette
    if (typeof cid !== 'string' || cid.length > 96 || !cid.startsWith(prefix) || !COMMAND_SUFFIX_RE.test(cid.slice(prefix.length))) {
      errors.push(`${where}.id phải dạng "${pluginId || '<id>'}.ten-lenh"`)
    } else if (seen.has(cid)) {
      errors.push(`${where}.id trùng: "${cid}"`)
    }
    const title = text(c.title, TITLE_MAX)
    if (!title) errors.push(`${where}.title phải là chuỗi không rỗng, tối đa ${TITLE_MAX} ký tự`)
    const titles = parseTitles(c.titles, `${where}.titles`, errors)
    if (errors.length === before) {
      seen.add(cid as string)
      out.push({ id: cid as string, title: title!, titles })
    }
  })
}

function parseScripts(raw: unknown, out: PluginScriptV2[], errors: string[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw) || raw.length > MAX_SCRIPTS) {
    errors.push(`contributes.scripts phải là mảng tối đa ${MAX_SCRIPTS} script`)
    return
  }
  const seen = new Set<string>()
  raw.forEach((s, i) => {
    const where = `contributes.scripts[${i}]`
    if (!isObject(s)) {
      errors.push(`${where} phải là object`)
      return
    }
    const before = errors.length
    const sid = s.id
    if (typeof sid !== 'string' || !SHORT_ID_RE.test(sid) || sid.length > 32) errors.push(`${where}.id phải là kebab-case, tối đa 32 ký tự`)
    else if (seen.has(sid)) errors.push(`${where}.id trùng: "${sid}"`)
    const interpreter = s.interpreter
    if (interpreter !== 'sh' && interpreter !== 'awk' && interpreter !== 'sql') errors.push(`${where}.interpreter phải là "sh", "awk" hoặc "sql"`)
    const file = normalizeAssetPath(s.file, SCRIPT_EXTENSIONS)
    if (!file) errors.push(`${where}.file phải là file .sh/.awk/.sql trong gói`)
    else if (file.endsWith('.sql') !== (interpreter === 'sql')) errors.push(`${where}: file .sql đi với interpreter "sql"`)
    const description = text(s.description, 200)
    if (!description) errors.push(`${where}.description phải là chuỗi không rỗng, tối đa 200 ký tự (hiện cho người dùng lúc cài)`)
    if (errors.length === before) {
      seen.add(sid as string)
      out.push({ id: sid as string, file: file!, interpreter: interpreter as ScriptInterpreter, description: description! })
    }
  })
}

function everyMinutes(v: unknown, fallback: number, where: string, errors: string[]): number {
  if (v === undefined) return fallback
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > PLUGIN_CHECK_MAX_EVERY_MINUTES) {
    errors.push(`${where} phải là số phút nguyên, 1–${PLUGIN_CHECK_MAX_EVERY_MINUTES}`)
    return fallback
  }
  return v
}

function parseChecks(raw: unknown, scripts: readonly PluginScriptV2[], out: PluginCheckV2[], errors: string[]): void {
  if (raw === undefined) return
  if (!Array.isArray(raw) || raw.length > MAX_CHECKS) {
    errors.push(`contributes.checks phải là mảng tối đa ${MAX_CHECKS} phép kiểm`)
    return
  }
  const seen = new Set<string>()
  raw.forEach((c, i) => {
    const where = `contributes.checks[${i}]`
    if (!isObject(c)) {
      errors.push(`${where} phải là object`)
      return
    }
    const before = errors.length
    const cid = c.id
    if (typeof cid !== 'string' || !SHORT_ID_RE.test(cid) || cid.length > 32) errors.push(`${where}.id phải là kebab-case, tối đa 32 ký tự`)
    else if (seen.has(cid)) errors.push(`${where}.id trùng: "${cid}"`)
    const title = text(c.title, TITLE_MAX)
    if (!title) errors.push(`${where}.title phải là chuỗi không rỗng, tối đa ${TITLE_MAX} ký tự`)
    const titles = parseTitles(c.titles, `${where}.titles`, errors)
    const entry = normalizeAssetPath(c.entry, ['.html'])
    if (!entry) errors.push(`${where}.entry phải là file .html trong gói`)
    const target = c.target
    if (target !== 'host' && target !== 'db') errors.push(`${where}.target phải là "host" hoặc "db"`)
    // Script của phép kiểm phải là script đã khai (nên đã đòi quyền và đã hiện nội dung lúc đồng ý), và
    // đúng loại: lượt kiểm DB không chạy lệnh trên host, và ngược lại
    const used: string[] = []
    if (!Array.isArray(c.scripts) || c.scripts.length === 0) errors.push(`${where}.scripts phải là mảng id script, ít nhất một`)
    else {
      for (const sid of c.scripts) {
        const script = scripts.find((s) => s.id === sid)
        if (!script) errors.push(`${where}.scripts: không có script "${String(sid)}" trong contributes.scripts`)
        else if ((script.interpreter === 'sql') !== (target === 'db')) errors.push(`${where}.scripts: "${script.id}" không hợp với target "${String(target)}" (db đi với sql, host đi với sh/awk)`)
        else if (!used.includes(script.id)) used.push(script.id)
      }
    }
    const min = Math.max(PLUGIN_CHECK_MIN_EVERY_MINUTES, everyMinutes(c.minEveryMinutes, PLUGIN_CHECK_MIN_EVERY_MINUTES, `${where}.minEveryMinutes`, errors))
    const def = Math.max(min, everyMinutes(c.defaultEveryMinutes, PLUGIN_CHECK_DEFAULT_EVERY_MINUTES, `${where}.defaultEveryMinutes`, errors))
    if (errors.length === before) {
      seen.add(cid as string)
      out.push({ id: cid as string, title: title!, titles, entry: entry!, target: target as PluginCheckTargetKind, scripts: used, defaultEveryMinutes: def, minEveryMinutes: min })
    }
  })
}

/** Parse chuỗi JSON rồi validate. Không throw. */
export function parseManifestV2(textJson: string, dirName: string): ManifestV2Result {
  let raw: unknown
  try {
    raw = JSON.parse(textJson)
  } catch (e) {
    return { ok: false, errors: [`manifest.json không phải JSON hợp lệ: ${(e as Error).message}`] }
  }
  return validateManifestV2(raw, dirName)
}

/** App phiên bản `appVersion` có chạy được plugin này không. */
export function isCompatibleWithApp(manifest: Pick<PluginManifestV2, 'minAppVersion'>, appVersion: string): boolean {
  if (!manifest.minAppVersion) return true
  return !semverGt(manifest.minAppVersion, appVersion)
}

/** Tiêu đề theo ngôn ngữ đang dùng, rơi về `title` gốc. */
export function localizedTitle(item: { title: string; titles: LocalizedTitles }, lang: PluginLang): string {
  return item.titles[lang] ?? item.title
}
