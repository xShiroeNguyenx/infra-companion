/**
 * Bộ con trỏ chuột của app: mỗi BỘ là một bảng màu + kiểu nét, áp lên CÙNG một bộ hình cho
 * từng VAI (con trỏ thường, bàn tay, chữ I, kéo giãn…). Toàn bộ là SVG sinh bằng mã — không
 * đóng gói ảnh nào, không có bản quyền bên thứ ba.
 *
 * Giới hạn của Chromium mà mọi hình ở đây phải tuân:
 * - Ảnh con trỏ lớn hơn 128×128 bị BỎ QUA IM LẶNG → mọi ảnh ở đây là `SIZE`×`SIZE` (32px).
 * - Con trỏ KHÔNG chạy hoạt ảnh → "đang bận" / "chờ" là hình đứng yên.
 * - Điểm nhấn phải nằm trong ảnh, nếu không cả khai báo bị bỏ.
 *
 * Hình vẽ trên lưới 24 đơn vị (1 đơn vị = 1 CSS px), đặt vào khung 32px với lề `PAD` mỗi phía
 * để chứa quầng sáng. Không dùng `<use>` hay `<filter>`: SVG làm ảnh con trỏ mà engine hiểu
 * khác đi thì con trỏ biến mất không báo lỗi, nên chỉ dùng path + stroke + linearGradient.
 */

export type CursorRoleId =
  | 'default'
  | 'link'
  | 'progress'
  | 'help'
  | 'text'
  | 'crosshair'
  | 'move'
  | 'ewResize'
  | 'nsResize'
  | 'neswResize'
  | 'nwseResize'
  | 'hand'
  | 'notAllowed'
  | 'wait'
  | 'grab'
  | 'grabbing'

export type CursorThemeId = 'aurora' | 'cyberBlue' | 'violetGlow' | 'matrixGreen' | 'crystalGlass' | 'holo' | 'minimalDark' | 'pixelPro'

/** `fill` = tô bằng màu chính của bộ; `line` = nét không tô; `dot` = chấm tô bằng màu nét. */
type PartKind = 'fill' | 'line' | 'dot'
interface Part {
  kind: PartKind
  d: string
}

export interface CursorRole {
  id: CursorRoleId
  /** Từ khoá CSS tương ứng — vừa là con trỏ dự phòng, vừa để UI hiện "(text)", "(move)"… */
  css: string
  hot: [number, number]
  parts: Part[]
}

export interface CursorTheme {
  id: CursorThemeId
  /** Màu tô hình đặc; `accent` = theo màu nhấn của theme app. */
  fill: string
  /** Màu nét của hình chỉ có nét (chữ I, mũi tên giãn…); `accent` như trên. */
  line: string
  /** Viền mảnh quanh hình đặc. */
  stroke: string
  /** Quầng sáng; null = không có (Minimal Dark). */
  glow: string | null
  fillOpacity?: number
  /** Có thì tô dải màu thay cho `fill`/`line`. */
  gradient?: string[]
  /** Kiểu điểm ảnh: tắt khử răng cưa, mũi tên bậc thang. */
  pixel?: boolean
}

const PAD = 4
export const CURSOR_THEME_SIZE = 24 + 2 * PAD

// ── Hình ──────────────────────────────────────────────────────────────────────

const ARROW = 'M3 2 L3 19.5 L7.4 15.4 L10.3 21.6 L13.1 20.4 L10.3 14.3 L16.2 14.3 Z'
/** Mũi tên bậc thang cho bộ Pixel. */
const PIXEL_ARROW = 'M3 2 H5 V4 H7 V6 H9 V8 H11 V10 H13 V12 H15 V14 H11 V16 H12 V18 H13 V20 H11 V22 H9 V20 H8 V18 H7 V16 H5 V18 H3 Z'
const HAND =
  'M9 3 C9 1.9 10.8 1.9 10.8 3 L10.8 10 L11.2 10 L11.2 8.4 C11.2 7.4 13 7.4 13 8.4 L13 10.2 L13.4 10.2 L13.4 9.2 ' +
  'C13.4 8.2 15.2 8.2 15.2 9.2 L15.2 10.8 L15.6 10.8 L15.6 10.2 C15.6 9.2 17.4 9.2 17.4 10.2 L17.4 15.6 ' +
  'C17.4 19.2 15.2 21.8 12.2 21.8 L11 21.8 C8.8 21.8 7.6 20.6 6.6 19 L4 14.6 C3.5 13.7 4.6 12.6 5.6 13.4 L7.4 14.9 L9 14.9 Z'
const GRAB =
  'M6.2 10 C6.2 9 7.8 9 7.8 10 L7.8 12.5 L8.2 12.5 L8.2 6.8 C8.2 5.8 9.8 5.8 9.8 6.8 L9.8 11.8 L10.2 11.8 L10.2 5.6 ' +
  'C10.2 4.6 11.8 4.6 11.8 5.6 L11.8 11.8 L12.2 11.8 L12.2 6.4 C12.2 5.4 13.8 5.4 13.8 6.4 L13.8 12.2 L14.2 12.2 ' +
  'L14.2 8.6 C14.2 7.6 15.8 7.6 15.8 8.6 L15.8 15.2 C15.8 19 13.8 21.4 11 21.4 C8.2 21.4 6.2 19.2 6.2 15.8 Z'
const FIST =
  'M6.2 12.4 C6.2 11.2 7.8 11.2 7.8 12.4 L8.2 12.4 L8.2 10.6 C8.2 9.6 9.8 9.6 9.8 10.6 L10.2 10.6 L10.2 10 ' +
  'C10.2 9 11.8 9 11.8 10 L12.2 10 L12.2 10.4 C12.2 9.4 13.8 9.4 13.8 10.4 L14.2 10.4 L14.2 11.2 ' +
  'C14.2 10.2 15.8 10.2 15.8 11.2 L15.8 15.6 C15.8 19.2 13.8 21.4 11 21.4 C8.2 21.4 6.2 19.2 6.2 15.8 Z'
const CHAIN = 'M17.2 21.2 L16.4 22 A1.8 1.8 0 0 1 13.9 19.5 L14.7 18.7 M20.3 18.5 L21.1 17.7 A1.8 1.8 0 0 0 18.6 15.2 L17.8 16 M16.4 20 L19 17.4'
const SPIN = 'M19 15 A3.6 3.6 0 1 1 15.4 18.6'
const QUESTION = 'M16.2 15.4 C16.2 13.6 20.6 13.6 20.6 15.8 C20.6 17.2 18.4 17.4 18.4 19'
const QUESTION_DOT = 'M18.4 20.2 A1 1 0 1 1 18.39 20.2 Z'
const IBEAM =
  'M8.5 3 H10.6 C11.3 3 12 3.5 12 4.4 C12 3.5 12.7 3 13.4 3 H15.5 M12 4.4 V19.6 ' +
  'M8.5 21 H10.6 C11.3 21 12 20.5 12 19.6 C12 20.5 12.7 21 13.4 21 H15.5 M10 12 H14'
const CROSS = 'M12 2 V9 M12 15 V22 M2 12 H9 M15 12 H22'
const CENTER_DOT = 'M12 10.8 A1.2 1.2 0 1 1 11.99 10.8 Z'
const MOVE = 'M12 2.5 V21.5 M2.5 12 H21.5 M9 5.5 L12 2.5 L15 5.5 M9 18.5 L12 21.5 L15 18.5 M5.5 9 L2.5 12 L5.5 15 M18.5 9 L21.5 12 L18.5 15'
const EW = 'M2.5 12 H21.5 M6.5 8 L2.5 12 L6.5 16 M17.5 8 L21.5 12 L17.5 16'
const NS = 'M12 2.5 V21.5 M8 6.5 L12 2.5 L16 6.5 M8 17.5 L12 21.5 L16 17.5'
const NESW = 'M4.5 19.5 L19.5 4.5 M4.5 13.5 V19.5 H10.5 M13.5 4.5 H19.5 V10.5'
const NWSE = 'M4.5 4.5 L19.5 19.5 M4.5 10.5 V4.5 H10.5 M13.5 19.5 H19.5 V13.5'
const NOT = 'M12 4 A8 8 0 1 1 11.99 4 Z M6.4 6.4 L17.6 17.6'
const HOURGLASS = 'M7 3 H17 M7 21 H17 M8.2 3 C8.2 8 12 9.8 12 12 C12 14.2 8.2 16 8.2 21 M15.8 3 C15.8 8 12 9.8 12 12 C12 14.2 15.8 16 15.8 21'
const SAND = 'M10 6.6 H14 L12 9.4 Z M9.6 20 H14.4 L12 16.8 Z'

const fill = (d: string): Part => ({ kind: 'fill', d })
const line = (d: string): Part => ({ kind: 'line', d })
const dot = (d: string): Part => ({ kind: 'dot', d })
const C: [number, number] = [12, 12]

/** Thứ tự = thứ tự hiện ở ô xem trước. */
export const CURSOR_ROLES: readonly CursorRole[] = [
  { id: 'default', css: 'default', hot: [3, 2], parts: [fill(ARROW)] },
  { id: 'link', css: 'pointer', hot: [3, 2], parts: [fill(ARROW), line(CHAIN)] },
  { id: 'progress', css: 'progress', hot: [3, 2], parts: [fill(ARROW), line(SPIN)] },
  { id: 'help', css: 'help', hot: [3, 2], parts: [fill(ARROW), line(QUESTION), dot(QUESTION_DOT)] },
  { id: 'text', css: 'text', hot: C, parts: [line(IBEAM)] },
  { id: 'crosshair', css: 'crosshair', hot: C, parts: [line(CROSS), dot(CENTER_DOT)] },
  { id: 'move', css: 'move', hot: C, parts: [line(MOVE)] },
  { id: 'ewResize', css: 'ew-resize', hot: C, parts: [line(EW)] },
  { id: 'nsResize', css: 'ns-resize', hot: C, parts: [line(NS)] },
  { id: 'neswResize', css: 'nesw-resize', hot: C, parts: [line(NESW)] },
  { id: 'nwseResize', css: 'nwse-resize', hot: C, parts: [line(NWSE)] },
  { id: 'hand', css: 'pointer', hot: [9.9, 2], parts: [fill(HAND)] },
  { id: 'notAllowed', css: 'not-allowed', hot: C, parts: [line(NOT)] },
  { id: 'wait', css: 'wait', hot: C, parts: [line(HOURGLASS), dot(SAND)] },
  { id: 'grab', css: 'grab', hot: [11, 12], parts: [fill(GRAB)] },
  { id: 'grabbing', css: 'grabbing', hot: [11, 13], parts: [fill(FIST)] }
]

export const CURSOR_THEMES: readonly CursorTheme[] = [
  { id: 'aurora', fill: 'accent', line: 'accent', stroke: '#ffffff', glow: 'accent' },
  { id: 'cyberBlue', fill: '#38bdf8', line: '#38bdf8', stroke: '#e0f2fe', glow: '#0ea5e9' },
  { id: 'violetGlow', fill: '#c084fc', line: '#c084fc', stroke: '#f5f3ff', glow: '#a855f7' },
  { id: 'matrixGreen', fill: '#22c55e', line: '#4ade80', stroke: '#dcfce7', glow: '#16a34a' },
  { id: 'crystalGlass', fill: '#bae6fd', fillOpacity: 0.35, line: '#e0f2fe', stroke: '#ffffff', glow: '#60a5fa' },
  { id: 'holo', fill: '#a855f7', line: '#a855f7', stroke: '#e0f2fe', glow: '#22d3ee', gradient: ['#06b6d4', '#8b5cf6', '#ec4899'] },
  { id: 'minimalDark', fill: '#0b0f19', line: '#ffffff', stroke: '#ffffff', glow: null },
  { id: 'pixelPro', fill: '#ffffff', line: '#ffffff', stroke: '#1f2937', glow: '#d946ef', pixel: true }
]

/** Màu nhấn đi thẳng vào SVG trong `url("…")` của CSS → chỉ nhận dạng màu an toàn. */
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\))$/i
const ACCENT_FALLBACK = '#8b5cf6'

export function safeCursorColor(color: string): string {
  const c = color.trim()
  return SAFE_COLOR.test(c) ? c : ACCENT_FALLBACK
}

function svgDataUri(body: string): string {
  const s = CURSOR_THEME_SIZE
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="${-PAD} ${-PAD} ${s} ${s}">${body}</svg>`
  // Encode cả chuỗi: `#` trong mã màu sẽ cắt URI làm đôi
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** SVG (data URI) của một vai trong một bộ. `accent` dùng cho bộ theo màu nhấn. */
export function cursorThemeImage(theme: CursorTheme, role: CursorRole, accent: string): string {
  const a = safeCursorColor(accent)
  const pick = (c: string): string => (c === 'accent' ? a : c)
  const grad = theme.gradient ? 'url(#g)' : null
  const fillColor = grad ?? pick(theme.fill)
  const lineColor = grad ?? pick(theme.line)
  const glow = theme.glow ? pick(theme.glow) : null
  const cap = theme.pixel ? 'stroke-linecap="square" stroke-linejoin="miter"' : 'stroke-linecap="round" stroke-linejoin="round"'
  const parts = role.parts.map((p) => (theme.pixel && p.kind === 'fill' && p.d === ARROW ? { ...p, d: PIXEL_ARROW } : p))
  const path = (d: string, attrs: string): string => `<path d="${d}" ${cap} ${attrs}/>`

  // Ba lớp, lớp nào cũng vẽ cho MỌI phần trước khi sang lớp sau: quầng tối (đọc được trên nền
  // sáng), quầng màu, rồi thân hình — để quầng của phần sau không đè lên thân của phần trước.
  const halo = parts.map((p) => path(p.d, `fill="none" stroke="#000000" stroke-width="${p.kind === 'line' ? 4 : 3.4}" opacity=".5"`)).join('')
  const glowLayer = glow
    ? parts.map((p) => path(p.d, `fill="none" stroke="${glow}" stroke-width="8" opacity=".18"`) + path(p.d, `fill="none" stroke="${glow}" stroke-width="5.5" opacity=".32"`)).join('')
    : ''
  const body = parts
    .map((p) => {
      if (p.kind === 'fill') {
        const op = theme.fillOpacity !== undefined ? ` fill-opacity="${theme.fillOpacity}"` : ''
        return path(p.d, `fill="${fillColor}"${op} stroke="${theme.stroke}" stroke-width="1.3"`)
      }
      if (p.kind === 'dot') return path(p.d, `fill="${lineColor}" stroke="none"`)
      return path(p.d, `fill="none" stroke="${lineColor}" stroke-width="1.9"`)
    })
    .join('')

  // userSpaceOnUse: với objectBoundingBox, nét thẳng đứng/ngang có hộp bao dày 0 → dải màu không vẽ gì
  const defs = theme.gradient
    ? `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="4" y1="3" x2="16" y2="20">${theme.gradient
        .map((c, i, arr) => `<stop offset="${arr.length === 1 ? 0 : i / (arr.length - 1)}" stop-color="${c}"/>`)
        .join('')}</linearGradient></defs>`
    : ''
  const inner = defs + halo + glowLayer + body
  return svgDataUri(theme.pixel ? `<g shape-rendering="crispEdges">${inner}</g>` : inner)
}

/** Giá trị cho thuộc tính CSS `cursor`: ảnh + điểm nhấn + con trỏ dự phòng cùng nghĩa. */
export function cursorThemeCss(theme: CursorTheme, role: CursorRole, accent: string): string {
  const [x, y] = role.hot
  return `url("${cursorThemeImage(theme, role, accent)}") ${Math.round(x + PAD)} ${Math.round(y + PAD)}, ${role.css}`
}

/** Tên biến CSS của một vai — main.css đọc các biến này. */
export function cursorRoleVar(role: CursorRoleId): string {
  return `--cur-${role}`
}

/** Toàn bộ biến CSS của một bộ; null nếu id không tồn tại (bộ đã bị bỏ ở bản sau). */
export function cursorThemeVars(themeId: string, accent: string): Record<string, string> | null {
  const theme = CURSOR_THEMES.find((x) => x.id === themeId)
  if (!theme) return null
  const out: Record<string, string> = {}
  for (const role of CURSOR_ROLES) out[cursorRoleVar(role.id)] = cursorThemeCss(theme, role, accent)
  return out
}

export const CURSOR_THEME_PREFIX = 'theme:'

/**
 * Lựa chọn đã lưu ở bản cũ: các con trỏ app tự vẽ lẻ (mũi tên, vòng, tim…) và con trỏ từ khoá
 * của hệ điều hành đã bị bỏ. Đổi chúng sang thứ gần nhất thay vì im lặng về mặc định:
 * hình tự vẽ → bộ Aurora; từ khoá hệ điều hành → `system`. Lựa chọn còn hợp lệ giữ nguyên.
 */
export function migrateCursorSelection(selection: string): string {
  if (selection === 'system' || selection.startsWith('custom:')) return selection
  if (selection.startsWith(CURSOR_THEME_PREFIX)) {
    return CURSOR_THEMES.some((x) => CURSOR_THEME_PREFIX + x.id === selection) ? selection : `${CURSOR_THEME_PREFIX}aurora`
  }
  const legacyNative = ['pointer', 'crosshair', 'cell', 'text', 'grab']
  if (legacyNative.includes(selection)) return 'system'
  return `${CURSOR_THEME_PREFIX}aurora`
}
