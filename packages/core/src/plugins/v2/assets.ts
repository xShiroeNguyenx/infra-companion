import { resolve, sep } from 'node:path'

/**
 * File trong gói plugin v2: đường dẫn tương đối an toàn, đuôi được phục vụ, CSP cho trang HTML.
 * Thuần (không I/O) → test được. `protocol.handle('infra-plugin')` ở main chỉ được đọc file mà
 * `resolvePluginAsset` trả về.
 *
 * Gói v2 có thư mục con (khác v1 chỉ có file phẳng), nên mỗi đoạn đường dẫn bị siết riêng:
 * không đoạn rỗng, không `.`/`..`, không file ẩn, không `\`, không NUL.
 */

/** Một đoạn đường dẫn: không bắt đầu bằng dấu chấm → chặn luôn `.`, `..` và file ẩn. */
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/
const MAX_DEPTH = 4
const MAX_PATH_LENGTH = 160
const PLUGIN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Đuôi file app phục vụ cho iframe plugin, kèm Content-Type. */
const SERVED_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
}

/** Script chạy trên host qua `hosts.runScript` (.sh, .awk) hoặc trên DB qua `db.runScript` (.sql). Nằm trong gói nhưng KHÔNG phục vụ cho iframe. */
export const SCRIPT_EXTENSIONS = ['.sh', '.awk', '.sql'] as const

export const ICON_EXTENSIONS = ['.svg', '.png', '.webp'] as const

/** Ảnh xem trước của một theme plugin (`contributes.themes[].preview`). */
export const THEME_PREVIEW_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg', '.svg'] as const

/**
 * File cửa sổ app (trang chính, KHÔNG phải iframe plugin) được nạp cho theme đang dùng: CSS, font,
 * ảnh. Không có `.js`/`.html`: theme không chạy script trong trang app.
 */
export const THEME_ASSET_EXTENSIONS = ['.css', '.woff2', '.svg', '.png', '.webp', '.jpg', '.jpeg'] as const

function extOf(path: string): string {
  const slash = path.lastIndexOf('/')
  const dot = path.lastIndexOf('.')
  return dot > slash ? path.slice(dot).toLowerCase() : ''
}

/**
 * Chuẩn hoá một đường dẫn tương đối trong gói ("scripts/du.sh"). Trả null nếu không an toàn.
 * `allowedExts` rỗng = không xét đuôi.
 */
export function normalizeAssetPath(raw: unknown, allowedExts: readonly string[] = []): string | null {
  if (typeof raw !== 'string') return null
  const path = raw.trim()
  if (path === '' || path.length > MAX_PATH_LENGTH) return null
  if (path.includes('\\') || path.includes('\0') || path.startsWith('/')) return null
  const segments = path.split('/')
  if (segments.length > MAX_DEPTH) return null
  if (!segments.every((s) => SEGMENT_RE.test(s))) return null
  if (allowedExts.length > 0 && !allowedExts.includes(extOf(path))) return null
  return segments.join('/')
}

/** Content-Type của file được phục vụ; null = không phục vụ (script, file lạ). */
export function assetMime(path: string): string | null {
  return SERVED_MIME[extOf(path)] ?? null
}

/** Đường dẫn file được phép nằm trong gói plugin v2 (phục vụ hoặc script). */
export function isPackageFile(path: string): boolean {
  return assetMime(path) !== null || (SCRIPT_EXTENSIONS as readonly string[]).includes(extOf(path))
}

export function isServedAsset(path: string): boolean {
  return assetMime(path) !== null
}

/** Đuôi file (chữ thường, kèm dấu chấm), '' nếu không có. */
export function assetExtension(path: string): string {
  return extOf(path)
}

/**
 * `pathname` của URL `infra-plugin://<id>/…` → đường dẫn tương đối trong gói (đã giải mã và chuẩn
 * hoá), `index.html` khi rỗng. null = không an toàn. Dùng chung cho phục vụ file và rào ở session.
 */
export function pluginAssetPathOf(pathname: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const stripped = decoded.replace(/^\/+/, '')
  return normalizeAssetPath(stripped === '' ? 'index.html' : stripped)
}

/**
 * URL `infra-plugin://<id>/<pathname>` → file trên đĩa. Trả null nếu id sai, đường dẫn không an
 * toàn, file không được phục vụ, hoặc kết quả thoát khỏi thư mục plugin (phòng thủ thêm sau regex).
 */
export function resolvePluginAsset(
  pluginsDir: string,
  pluginId: string,
  pathname: string
): { file: string; mime: string; path: string } | null {
  if (!PLUGIN_ID_RE.test(pluginId) || pluginId.length > 64) return null
  const rel = pluginAssetPathOf(pathname)
  if (!rel) return null
  const mime = assetMime(rel)
  if (!mime) return null
  const base = resolve(pluginsDir, pluginId)
  const file = resolve(base, ...rel.split('/'))
  if (!file.startsWith(base + sep)) return null
  return { file, mime, path: rel }
}

/** Origin của plugin trong scheme riêng — dùng tường minh trong CSP thay cho `'self'`. */
export function pluginOrigin(pluginId: string): string {
  return `infra-plugin://${pluginId}`
}

/**
 * CSP cho trang HTML của plugin. Trang chạy trong iframe sandbox (origin rỗng), nên ghi origin
 * của plugin tường minh: `'self'` với origin rỗng không chắc khớp file của chính nó.
 * Không mạng, không form, không frame con, không đổi `<base>`.
 */
export function pluginDocumentCsp(pluginId: string): string {
  const self = pluginOrigin(pluginId)
  return [
    "default-src 'none'",
    `script-src ${self}`,
    `style-src ${self} 'unsafe-inline'`,
    `img-src ${self} data: blob:`,
    `font-src ${self} data:`,
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'"
  ].join('; ')
}

/**
 * Header kèm mọi file plugin. CSP chỉ gắn cho HTML (file khác không cần, và CSP không áp lên chúng).
 * Font có `Access-Control-Allow-Origin: *`: trình duyệt tải font ở chế độ CORS, và người dùng font
 * (trang app với theme, iframe sandbox origin rỗng) luôn khác origin với `infra-plugin://<id>`. Chỉ
 * font, để không file nào khác đọc được qua CORS; frame nào lấy được file nào là việc của rào ở main.
 */
export function pluginResponseHeaders(pluginId: string, mime: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  }
  if (mime.startsWith('text/html')) headers['Content-Security-Policy'] = pluginDocumentCsp(pluginId)
  if (mime.startsWith('font/')) headers['Access-Control-Allow-Origin'] = '*'
  return headers
}
