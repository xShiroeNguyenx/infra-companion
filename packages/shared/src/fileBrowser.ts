import { archiveFormatOf } from './remoteArchive'
import type { FileEntryDto } from './types'

/**
 * Luật thuần của trình duyệt file (pane Local / Remote của SFTP): phân loại file theo tên, lọc
 * theo mục bên trái + loại file, sắp xếp theo cột, chọn nhiều dòng kiểu Explorer, danh sách thư
 * mục đánh dấu. Không đụng React — `FilePane` chỉ gọi các hàm này.
 */

export type FileCategory = 'code' | 'config' | 'document' | 'archive' | 'image' | 'other'

export const FILE_CATEGORIES: readonly FileCategory[] = ['code', 'config', 'document', 'archive', 'image', 'other']

const CODE = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'php', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'swift',
  'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'm', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'lua', 'pl',
  'r', 'sql', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'vue', 'svelte', 'dart', 'ex', 'exs', 'erl', 'hs',
  'clj', 'groovy', 'gradle', 'tf', 'proto', 'graphql', 'gql'
])
const CONFIG = new Set([
  'json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'config', 'env', 'properties', 'xml',
  'plist', 'service', 'timer', 'socket', 'cnf', 'rc', 'lock', 'editorconfig', 'npmrc', 'gitignore', 'dockerignore'
])
const DOCUMENT = new Set([
  'md', 'markdown', 'txt', 'rst', 'adoc', 'pdf', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'tsv',
  'ppt', 'pptx', 'odp', 'log', 'epub'
])
const ARCHIVE = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'tbz2', 'xz', 'txz', 'zst', '7z', 'rar', 'jar', 'war', 'deb', 'rpm', 'iso', 'dmg'])
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'avif', 'heic', 'psd'])
/** Tên file không đuôi nhưng rõ là cấu hình / mã. */
const CONFIG_NAMES = new Set(['dockerfile', 'makefile', 'procfile', 'vagrantfile', 'gemfile', 'rakefile', 'jenkinsfile', 'caddyfile', 'nginx.conf'])

/** Đuôi file viết thường, không dấu chấm; `.bashrc` → `bashrc`, `README` → ''. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot < 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

export function fileCategory(name: string): FileCategory {
  const lower = name.toLowerCase()
  // .tar.gz / .tgz… — dùng đúng bộ nhận dạng của tính năng giải nén để hai nơi không lệch nhau
  if (archiveFormatOf(name) !== null) return 'archive'
  if (CONFIG_NAMES.has(lower)) return 'config'
  // dotfile không đuôi thật (.bashrc, .env, .gitignore) gần như luôn là cấu hình
  if (lower.startsWith('.') && lower.indexOf('.', 1) < 0) return 'config'
  const ext = fileExtension(lower)
  if (lower.startsWith('.env')) return 'config'
  if (CODE.has(ext)) return 'code'
  if (CONFIG.has(ext)) return 'config'
  if (DOCUMENT.has(ext)) return 'document'
  if (ARCHIVE.has(ext)) return 'archive'
  if (IMAGE.has(ext)) return 'image'
  return 'other'
}

/** Thư mục (và symlink trỏ đi đâu đó) không có loại file. */
export function isFileLike(entry: FileEntryDto): boolean {
  return entry.kind !== 'dir'
}

export type BrowserView = 'all' | 'dirs' | 'files' | 'recent' | 'bookmarks'

/** "Gần đây" = sửa trong chừng này thời gian. */
export const RECENT_WINDOW_MS = 7 * 24 * 60 * 60_000

export type SortKey = 'name' | 'size' | 'mtime' | 'type'

export interface SortSpec {
  key: SortKey
  dir: 'asc' | 'desc'
}

export const DEFAULT_SORT: SortSpec = { key: 'name', dir: 'asc' }

/**
 * Bấm vào tiêu đề cột: cùng cột → đảo chiều; cột khác → chiều mặc định của cột đó (tên/loại tăng
 * dần, kích thước/ngày giảm dần — thứ người ta muốn thấy đầu tiên là file lớn nhất, mới nhất).
 */
export function nextSort(current: SortSpec, key: SortKey): SortSpec {
  if (current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
  return { key, dir: key === 'size' || key === 'mtime' ? 'desc' : 'asc' }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function compare(a: FileEntryDto, b: FileEntryDto, key: SortKey): number {
  const byName = collator.compare(a.name, b.name)
  if (key === 'name') return byName
  if (key === 'mtime') return a.mtimeMs - b.mtimeMs || byName
  // cặp hai thư mục đã được `browseEntries` xử lý trước (kích thước thư mục do server báo vô nghĩa)
  if (key === 'size') return a.size - b.size || byName
  const ta = a.kind === 'dir' ? '' : fileCategory(a.name)
  const tb = b.kind === 'dir' ? '' : fileCategory(b.name)
  return ta.localeCompare(tb) || byName
}

export interface BrowseOptions {
  view: BrowserView
  /** Rỗng = không lọc theo loại. Chỉ áp cho file — thư mục vẫn hiện để còn đi vào được. */
  categories: readonly FileCategory[]
  sort: SortSpec
  now: number
}

/**
 * Danh sách hiện ra cho một thư mục. Thư mục luôn đứng trước, TRỪ ở "Gần đây" — ở đó thứ tự thời
 * gian mới là thứ người ta cần, tách thư mục ra đầu thì file vừa sửa bị đẩy xuống dưới.
 * Mục `bookmarks` không liệt kê thư mục hiện tại (pane hiện danh sách đánh dấu) → trả rỗng.
 */
export function browseEntries(entries: readonly FileEntryDto[], opts: BrowseOptions): FileEntryDto[] {
  if (opts.view === 'bookmarks') return []
  const cats = new Set(opts.categories)
  const list = entries.filter((e) => {
    if (opts.view === 'dirs' && e.kind !== 'dir') return false
    if (opts.view === 'files' && e.kind === 'dir') return false
    if (opts.view === 'recent' && opts.now - e.mtimeMs > RECENT_WINDOW_MS) return false
    if (cats.size > 0 && isFileLike(e) && !cats.has(fileCategory(e.name))) return false
    return true
  })
  const sign = opts.sort.dir === 'asc' ? 1 : -1
  const dirsFirst = opts.view !== 'recent'
  return list.sort((a, b) => {
    if (dirsFirst && (a.kind === 'dir') !== (b.kind === 'dir')) return a.kind === 'dir' ? -1 : 1
    // thư mục không có kích thước thật → luôn theo tên tăng dần, kể cả khi sắp kích thước giảm dần
    if (opts.sort.key === 'size' && a.kind === 'dir' && b.kind === 'dir') return collator.compare(a.name, b.name)
    return sign * compare(a, b, opts.sort.key)
  })
}

/** Số file mỗi loại trong thư mục hiện tại — hiện cạnh ô lọc. */
export function categoryCounts(entries: readonly FileEntryDto[]): Record<FileCategory, number> {
  const counts: Record<FileCategory, number> = { code: 0, config: 0, document: 0, archive: 0, image: 0, other: 0 }
  for (const e of entries) if (isFileLike(e)) counts[fileCategory(e.name)]++
  return counts
}

// ── Chọn nhiều dòng ─────────────────────────────────────────────────────────────────────────

export interface SelectionState {
  selected: readonly string[]
  /** Dòng mốc cho Shift+bấm. */
  anchor: string | null
}

export const EMPTY_SELECTION: SelectionState = { selected: [], anchor: null }

/**
 * Bấm một dòng, theo kiểu Explorer: bấm thường = chỉ chọn dòng đó; Ctrl/⌘ (hoặc ô tick) = thêm /
 * bỏ dòng đó; Shift = chọn liền một đoạn từ mốc tới dòng bấm theo THỨ TỰ ĐANG HIỆN (đã lọc, đã
 * sắp xếp), mốc giữ nguyên để Shift-bấm tiếp vẫn tính từ chỗ cũ.
 */
export function clickSelection(
  state: SelectionState,
  order: readonly string[],
  target: string,
  mods: { toggle?: boolean; range?: boolean }
): SelectionState {
  if (mods.range) {
    const from = state.anchor !== null ? order.indexOf(state.anchor) : -1
    const to = order.indexOf(target)
    if (from < 0 || to < 0) return { selected: [target], anchor: target }
    const [lo, hi] = from <= to ? [from, to] : [to, from]
    const range = order.slice(lo, hi + 1)
    const selected = mods.toggle ? [...new Set([...state.selected, ...range])] : range
    return { selected, anchor: state.anchor }
  }
  if (mods.toggle) {
    const has = state.selected.includes(target)
    return { selected: has ? state.selected.filter((n) => n !== target) : [...state.selected, target], anchor: target }
  }
  return { selected: [target], anchor: target }
}

/**
 * Sau khi danh sách đổi (refresh, lọc lại): bỏ những dòng không còn hiện. Giữ dòng đã ẩn trong
 * vùng chọn thì nút Xoá sẽ xoá cả thứ người dùng không còn nhìn thấy.
 */
export function pruneSelection(state: SelectionState, visible: readonly string[]): SelectionState {
  const set = new Set(visible)
  const selected = state.selected.filter((n) => set.has(n))
  const anchor = state.anchor !== null && set.has(state.anchor) ? state.anchor : null
  if (selected.length === state.selected.length && anchor === state.anchor) return state
  return { selected, anchor }
}

// ── Thư mục đánh dấu ────────────────────────────────────────────────────────────────────────

export const MAX_BOOKMARKS = 30

/** Bật/tắt đánh dấu một thư mục; mục mới lên đầu, quá giới hạn thì bỏ mục cũ nhất. */
export function toggleBookmark(list: readonly string[], path: string): string[] {
  if (!path) return [...list]
  if (list.includes(path)) return list.filter((p) => p !== path)
  return [path, ...list].slice(0, MAX_BOOKMARKS)
}

/** Đọc danh sách đã lưu: chỉ giữ chuỗi không rỗng, bỏ trùng, cắt giới hạn. */
export function normalizeBookmarks(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const p of raw) if (typeof p === 'string' && p && !out.includes(p)) out.push(p)
  return out.slice(0, MAX_BOOKMARKS)
}

/** Tên ngắn để hiện cho một đường dẫn: thư mục cuối cùng (`/var/log/nginx` → `nginx`). */
export function pathLeaf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  if (!trimmed) return path || '/'
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const leaf = cut >= 0 ? trimmed.slice(cut + 1) : trimmed
  // ổ đĩa Windows "C:" → giữ "C:\"
  return /^[A-Za-z]:$/.test(leaf) ? `${leaf}\\` : leaf
}
