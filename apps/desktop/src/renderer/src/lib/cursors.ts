/**
 * Con trỏ chuột tuỳ chỉnh cho toàn app.
 *
 * Con trỏ tự thêm là một **CẶP trạng thái**: ảnh thường + ảnh **hover** (khi trỏ vào thứ bấm
 * được, tuỳ chọn).
 *
 * Hai nguồn:
 * - **Bộ con trỏ** (`@infra/shared` cursorThemes): app tự vẽ, một bộ phủ mọi vai (thường, bàn tay,
 *   chữ I, kéo giãn…). Cố ý KHÔNG đóng gói bộ con trỏ của bên thứ ba (Bibata, Breeze, macOS…):
 *   chúng là GPL/LGPL hoặc có bản quyền riêng, không mang vào repo MIT được.
 * - **Tự thêm** (file này): user chọn file ảnh, app vẽ lại ra canvas thành PNG (xem `importCursorFile`).
 *   Ảnh hover là TUỲ CHỌN và dùng chung điểm nhấn với ảnh thường.
 *
 * Giới hạn của Chromium cần biết:
 * - Ảnh lớn hơn 128×128 bị **BỎ QUA IM LẶNG** (không lỗi, chỉ là con trỏ không đổi) →
 *   mọi ảnh nhập vào đều bị thu về `CURSOR_MAX_PX`.
 * - **`.ani` (con trỏ động của Windows) không chạy** — không có định dạng con trỏ động nào
 *   dùng được trên web. `.gif` động chỉ lấy khung hình đầu.
 * - Điểm nhấn (hotspot) phải nằm TRONG ảnh, nếu không cả khai báo bị bỏ.
 */

/** Cạnh tối đa của ảnh con trỏ — Chromium bỏ qua ảnh lớn hơn mức này. */
export const CURSOR_MAX_PX = 128
/** Số con trỏ tự thêm tối đa — chặn localStorage phình to (mỗi PNG 128px ~ vài chục KB). */
export const CURSOR_CUSTOM_MAX = 12
/** Đuôi file cho hộp thoại chọn ảnh. `.ani` cố ý KHÔNG có mặt (web không chạy được). */
export const CURSOR_ACCEPT = '.png,.gif,.webp,.svg,.cur,.ico,image/*'

/** Một con trỏ do user tự thêm. */
export interface CustomCursor {
  id: string
  name: string
  /** LUÔN là PNG base64 — mọi file nhập vào đều được vẽ lại ra canvas, xem `importCursorFile`. */
  dataUrl: string
  /** Điểm nhấn: toạ độ pixel trong ảnh ứng với "đầu mũi tên". */
  hotX: number
  hotY: number
  /** Kích thước ảnh sau khi thu nhỏ — để kẹp điểm nhấn trong khoảng hợp lệ. */
  width: number
  height: number
  /**
   * Ảnh khi trỏ vào thứ bấm được (tuỳ chọn). Cố ý **dùng CHUNG điểm nhấn** với ảnh thường:
   * thực tế người ta chọn bản hover cùng cỡ, thêm một cặp X/Y nữa chỉ làm rối hàng.
   */
  hoverDataUrl?: string
  hoverWidth?: number
  hoverHeight?: number
}

/**
 * Màu accent ĐANG áp — kể cả accent mặc định của theme, không chỉ màu user tự chọn.
 * Đọc từ CSS var nên không cần biết theme/override nào đang thắng.
 */
export function currentAccent(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--c-accent').trim() || '#3b82f6'
}

/**
 * Chỉ chấp nhận PNG base64 — đúng thứ `importCursorFile` sinh ra.
 * Chuỗi này được ghép thẳng vào CSS nên không được để lọt data URI hình dạng khác
 * (SVG có thể chứa nội dung tuỳ ý) hay ký tự phá vỡ `url("…")`.
 */
const PNG_DATA_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/

function clampInt(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo
  return Math.min(Math.max(Math.round(v), lo), hi)
}

/** Ghép data URI + điểm nhấn thành giá trị CSS, kẹp điểm nhấn vào trong ảnh. */
function imageCss(dataUrl: string, hotX: number, hotY: number, w: number, h: number, fallback: string): string | null {
  if (!PNG_DATA_RE.test(dataUrl)) return null
  // Điểm nhấn ra ngoài ảnh làm Chromium bỏ cả khai báo → kẹp về trong khoảng
  const x = clampInt(hotX, 0, Math.max(0, w - 1))
  const y = clampInt(hotY, 0, Math.max(0, h - 1))
  return `url("${dataUrl}") ${x} ${y}, ${fallback}`
}

/** Giá trị CSS `cursor` của một con trỏ tự thêm; null nếu dữ liệu không hợp lệ. */
export function customCursorCss(c: CustomCursor): string | null {
  return imageCss(c.dataUrl, c.hotX, c.hotY, c.width, c.height, 'default')
}

/** Trạng thái hover của con trỏ tự thêm; null = chưa thêm ảnh hover. */
export function customCursorHoverCss(c: CustomCursor): string | null {
  if (!c.hoverDataUrl) return null
  return imageCss(c.hoverDataUrl, c.hotX, c.hotY, c.hoverWidth ?? 0, c.hoverHeight ?? 0, 'pointer')
}

/** Cặp trạng thái đã giải quyết. null = không override (dùng con trỏ mặc định). */
export interface ResolvedCursor {
  normal: string | null
  hover: string | null
}

/**
 * Tra cặp giá trị CSS cho con trỏ TỰ THÊM (`custom:<id>`). Mọi lựa chọn khác → không override ở đây:
 * `system` là mặc định của hệ điều hành, còn bộ con trỏ (`theme:<id>`) áp qua biến riêng
 * (xem `applyMouseCursor` ở stores/settings).
 * `hover` null = giữ con trỏ ngữ cảnh của trình duyệt (bàn tay) khi trỏ vào thứ bấm được.
 */
export function resolveCursor(selection: string, customs: CustomCursor[]): ResolvedCursor {
  if (!selection.startsWith('custom:')) return { normal: null, hover: null }
  const c = customs.find((x) => x.id === selection.slice('custom:'.length))
  if (!c) return { normal: null, hover: null }
  return { normal: customCursorCss(c), hover: customCursorHoverCss(c) }
}

/** Lọc dữ liệu đọc từ localStorage — bỏ mục thiếu trường hoặc data URI không đúng dạng. */
export function isCustomCursor(x: unknown): x is CustomCursor {
  if (!x || typeof x !== 'object') return false
  const c = x as Record<string, unknown>
  const base =
    typeof c.id === 'string' &&
    typeof c.name === 'string' &&
    typeof c.dataUrl === 'string' &&
    PNG_DATA_RE.test(c.dataUrl) &&
    typeof c.hotX === 'number' &&
    typeof c.hotY === 'number' &&
    typeof c.width === 'number' &&
    typeof c.height === 'number'
  if (!base) return false
  // Ảnh hover là tuỳ chọn: có thì phải đủ bộ và đúng dạng, không thì bỏ qua
  if (c.hoverDataUrl === undefined) return true
  return (
    typeof c.hoverDataUrl === 'string' &&
    PNG_DATA_RE.test(c.hoverDataUrl) &&
    typeof c.hoverWidth === 'number' &&
    typeof c.hoverHeight === 'number'
  )
}

/** Lý do nhập file thất bại — dùng làm hậu tố khoá i18n `settings.cursorErr<Reason>`. */
export type CursorImportError = 'Animated' | 'Decode'

export interface ImportedCursor {
  dataUrl: string
  width: number
  height: number
  /** true = ảnh gốc lớn hơn 128px và đã bị thu nhỏ (cần báo cho user biết). */
  resized: boolean
}

function decodeImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Decode'))
    img.src = src
  })
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Decode'))
    reader.onload = () => resolve(reader.result as string)
    reader.readAsDataURL(file)
  })
}

/**
 * Đọc file ảnh của user thành con trỏ dùng được: vẽ lại ra canvas rồi xuất PNG.
 *
 * Vẽ lại chứ không giữ nguyên file vì ba lý do: ép được trần 128px, chuẩn hoá mọi định dạng
 * (kể cả `.cur`/`.ico` mà Chromium giải mã được) về một dạng duy nhất, và loại bỏ hoàn toàn
 * nội dung lạ trong file SVG. PNG chứ không JPEG vì con trỏ bắt buộc phải có nền trong suốt.
 *
 * Ném `Error` với `message` là một `CursorImportError`.
 */
export async function importCursorFile(file: File): Promise<ImportedCursor> {
  if (/\.ani$/i.test(file.name)) throw new Error('Animated')

  const img = await decodeImage(await readAsDataUrl(file))
  // SVG không khai báo kích thước nội tại → naturalWidth = 0; chọn giùm cỡ con trỏ thường gặp
  const natW = img.naturalWidth || 32
  const natH = img.naturalHeight || 32
  const scale = Math.min(1, CURSOR_MAX_PX / Math.max(natW, natH))
  const width = Math.max(1, Math.round(natW * scale))
  const height = Math.max(1, Math.round(natH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Decode')
  ctx.drawImage(img, 0, 0, width, height)

  const dataUrl = canvas.toDataURL('image/png')
  if (!PNG_DATA_RE.test(dataUrl)) throw new Error('Decode')
  return { dataUrl, width, height, resized: scale < 1 }
}

/**
 * Id cho con trỏ mới. Dùng `Math.random` như `uid()` ở HostMapModal chứ không
 * `crypto.randomUUID` — hàm đó chỉ tồn tại trong secure context, mà bản đóng gói
 * nạp renderer từ `file://`; lỗi kiểu đó chỉ lộ ở app đã cài, không thấy khi `pnpm dev`.
 * Có thành phần thời gian vì id được lưu lâu dài trong localStorage.
 */
export function newCursorId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** Tên gợi ý cho con trỏ mới: tên file bỏ phần đuôi, cắt cho gọn. */
export function cursorNameFromFile(name: string): string {
  return name.replace(/\.[^.]+$/, '').slice(0, 40) || 'cursor'
}
