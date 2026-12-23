import { isTunnelUp, trayStrings } from './tray'
import { escapeHtml, TRAY_THEMES, type TrayNoticeTheme } from './trayNotice'
import type { TunnelRuleDto, TunnelStateDto, TunnelStatus, UiLanguage } from './types'

/**
 * Menu chuột phải ở icon khay, tự vẽ thay cho menu gốc của hệ điều hành.
 *
 * Vì sao: menu gốc của Windows không đổi được màu, icon hay bố cục, không có ô tìm, và không đặt
 * được nút ⭐ ghim ngay cạnh từng tunnel. Panel này là một cửa sổ nhỏ không viền đặt sát con trỏ,
 * tô theo theme của app, có flyout "Tất cả tunnel" với ô tìm.
 *
 * Cùng khuôn với popup `trayNotice`: trang tĩnh không preload, không Node, không IPC. Trang báo
 * main bằng cách đổi `document.title` (`tp|<nonce>|<lệnh>|<đối số>`); main đẩy trạng thái mới vào
 * bằng `window.__tp(state)` khi tunnel đổi trạng thái lúc panel đang mở.
 *
 * Linux vẫn dùng menu gốc (`trayMenuModel`): AppIndicator không phát sự kiện chuột phải.
 */

export interface TrayPanelTunnel {
  id: string
  /** Tên rule, hoặc `:port` khi rule không tên. */
  name: string
  /** `:bindPort` — hiện mờ trong flyout để tìm theo cổng. */
  port: string
  status: TunnelStatus
  /** Lý do lỗi (chỉ khi `status === 'error'`). */
  detail: string | null
  pinned: boolean
}

export interface TrayPanelState {
  /** Vault khoá: không biết danh sách rule, chỉ còn mở khoá / dừng tất cả / thoát. */
  locked: boolean
  total: number
  running: number
  /** Mức đầu: tunnel đã ghim; chưa ghim gì thì tạm hiện tunnel đang chạy. */
  primary: TrayPanelTunnel[]
  /** Chưa ghim tunnel nào → hiện dòng gợi ý ghim. */
  pinHint: boolean
  /** Flyout "Tất cả tunnel": mọi rule, thứ tự như đầu vào. */
  all: TrayPanelTunnel[]
  themeReset: boolean
  canStartAll: boolean
  canStopAll: boolean
  canRestartAll: boolean
}

function view(rule: TunnelRuleDto, st: TunnelStateDto | undefined, pinned: ReadonlySet<string>): TrayPanelTunnel {
  const status = st?.status ?? 'stopped'
  return {
    id: rule.id,
    name: rule.label || `:${rule.bindPort}`,
    port: `:${rule.bindPort}`,
    status,
    detail: status === 'error' ? (st?.detail ?? null) : null,
    pinned: pinned.has(rule.id)
  }
}

/** Rule bấm "Khởi động tất cả" sẽ bật: mọi rule chưa chạy (kể cả đang lỗi). */
export function trayStartAllTargets(rules: readonly TunnelRuleDto[], states: readonly TunnelStateDto[]): string[] {
  const byId = new Map(states.map((s) => [s.ruleId, s.status]))
  return rules.filter((r) => !isTunnelUp(byId.get(r.id))).map((r) => r.id)
}

/**
 * Rule bấm "Khởi động lại tất cả" sẽ dừng rồi bật lại: đang chạy + đang lỗi. Rule đang tắt hẳn
 * thì không đụng: user đã chủ ý tắt nó, "khởi động lại" không có nghĩa là bật thêm.
 */
export function trayRestartAllTargets(rules: readonly TunnelRuleDto[], states: readonly TunnelStateDto[]): string[] {
  const byId = new Map(states.map((s) => [s.ruleId, s.status]))
  return rules
    .filter((r) => {
      const st = byId.get(r.id)
      return isTunnelUp(st) || st === 'error'
    })
    .map((r) => r.id)
}

/**
 * Trạng thái panel. Quy tắc mức đầu giống `trayMenuModel`: có ghim thì ghim là nguồn duy nhất (kể
 * cả tunnel ghim đang tắt), chưa ghim thì tạm hiện tunnel đang chạy kèm gợi ý ghim. Khác menu cũ:
 * flyout liệt kê MỌI rule (có ⭐ để ghim / bỏ ghim tại chỗ), không chỉ phần còn lại.
 */
export function trayPanelState(
  rules: readonly TunnelRuleDto[] | null,
  states: readonly TunnelStateDto[],
  pinnedIds: readonly string[] = [],
  pluginThemeActive = false
): TrayPanelState {
  const runningAny = states.filter((s) => isTunnelUp(s.status)).length
  if (rules === null) {
    return {
      locked: true,
      total: runningAny,
      running: runningAny,
      primary: [],
      pinHint: false,
      all: [],
      themeReset: pluginThemeActive,
      canStartAll: false,
      // Dừng không cần vault (không đọc credential) nên vẫn bấm được khi khoá
      canStopAll: runningAny > 0,
      canRestartAll: false
    }
  }
  const byId = new Map(states.map((s) => [s.ruleId, s]))
  const pinned = new Set(pinnedIds)
  const all = rules.map((r) => view(r, byId.get(r.id), pinned))
  const hasPins = all.some((t) => t.pinned)
  const primary = hasPins ? all.filter((t) => t.pinned) : all.filter((t) => isTunnelUp(t.status))
  const running = all.filter((t) => isTunnelUp(t.status)).length
  return {
    locked: false,
    total: rules.length,
    running,
    primary,
    pinHint: !hasPins && rules.length > 0,
    all,
    themeReset: pluginThemeActive,
    canStartAll: trayStartAllTargets(rules, states).length > 0,
    canStopAll: running > 0,
    canRestartAll: trayRestartAllTargets(rules, states).length > 0
  }
}

// ── Vị trí cửa sổ ─────────────────────────────────────────────────────────

/** Kích thước cố định (px, DIP). Cửa sổ luôn chừa chỗ cho flyout ở một bên panel. */
export const TRAY_PANEL = {
  /** Khoảng trong suốt quanh panel để vệt sáng không bị cắt ở mép cửa sổ. */
  PAD: 16,
  PANEL_W: 288,
  FLY_W: 300,
  GAP: 6,
  /** Chiều cao tối thiểu dành cho flyout (ô tìm + ~7 dòng). */
  FLY_MIN_H: 420
} as const

export interface TrayPanelPoint {
  x: number
  y: number
}
export interface TrayPanelRect {
  x: number
  y: number
  width: number
  height: number
}

export interface TrayPanelLayout extends TrayPanelRect {
  /** Flyout mở về bên nào của panel. */
  flySide: 'left' | 'right'
  /** Panel bám đáy cửa sổ (khay ở dưới, Windows) hay đỉnh (menu bar ở trên, macOS). */
  vAlign: 'top' | 'bottom'
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

/**
 * Đặt cửa sổ panel sát con trỏ, trong vùng làm việc của màn hình (không đè taskbar).
 *
 * Panel mở về bên trái con trỏ (khay thường ở góc phải), không đủ chỗ thì sang phải. Flyout mở về
 * phía còn chỗ. Con trỏ ở nửa dưới màn hình → panel mọc lên trên (đáy panel ở con trỏ), nửa trên
 * → mọc xuống. `flySide` / `vAlign` không phụ thuộc `panelH`, nên gọi với `panelH = 0` lúc dựng
 * trang rồi gọi lại khi đã đo được chiều cao thật vẫn ra cùng một hướng.
 */
export function trayPanelLayout(cursor: TrayPanelPoint, work: TrayPanelRect, panelH: number): TrayPanelLayout {
  const { PAD, PANEL_W, FLY_W, GAP, FLY_MIN_H } = TRAY_PANEL
  const right = work.x + work.width
  const bottom = work.y + work.height

  let px = cursor.x - PANEL_W
  if (px < work.x) px = cursor.x
  px = clamp(px, work.x, right - PANEL_W)
  const flySide: 'left' | 'right' = px - work.x >= FLY_W + GAP ? 'left' : 'right'

  const innerH = Math.round(clamp(Math.max(panelH, FLY_MIN_H), 1, work.height))
  const vAlign: 'top' | 'bottom' = cursor.y >= work.y + work.height / 2 ? 'bottom' : 'top'
  const panelTop =
    vAlign === 'bottom' ? clamp(cursor.y, work.y + innerH, bottom) - innerH : clamp(cursor.y, work.y, bottom - innerH)

  return {
    x: Math.round(flySide === 'left' ? px - GAP - FLY_W - PAD : px - PAD),
    y: Math.round(panelTop - PAD),
    width: PANEL_W + GAP + FLY_W + PAD * 2,
    height: innerH + PAD * 2,
    flySide,
    vAlign
  }
}

// ── Lệnh trang gửi về main ───────────────────────────────────────────────

export type TrayPanelCommand =
  | { cmd: 'open' | 'quit' | 'unlock' | 'theme-reset' | 'start-all' | 'stop-all' | 'restart-all' | 'close' }
  | { cmd: 'toggle' | 'pin'; id: string }
  | { cmd: 'size'; height: number }

const SIMPLE = new Set(['open', 'quit', 'unlock', 'theme-reset', 'start-all', 'stop-all', 'restart-all', 'close'])

/**
 * Giải mã `document.title` của trang. Mọi thứ không đúng khuôn → `null` (kể cả title ban đầu).
 * Id chỉ được kiểm hình dạng ở đây; main còn phải kiểm id có thật trong vault.
 */
export function parseTrayPanelCommand(title: string): TrayPanelCommand | null {
  const parts = title.split('|')
  if (parts.length !== 4 || parts[0] !== 'tp' || !/^\d{1,9}$/.test(parts[1]!)) return null
  const cmd = parts[2]!
  const arg = parts[3]!
  if (SIMPLE.has(cmd)) return arg === '' ? ({ cmd } as TrayPanelCommand) : null
  if (cmd === 'toggle' || cmd === 'pin') return /^[A-Za-z0-9_-]{1,128}$/.test(arg) ? { cmd, id: arg } : null
  if (cmd === 'size') {
    const height = Number(arg)
    return /^\d{1,5}$/.test(arg) && height > 0 ? { cmd, height } : null
  }
  return null
}

// ── Trang HTML ────────────────────────────────────────────────────────────

export interface TrayPanelInput {
  theme: TrayNoticeTheme
  lang: UiLanguage
  appName: string
  /** `data:image/png;base64,…` của icon app. Rỗng = bỏ icon. */
  iconDataUrl: string
  flySide: 'left' | 'right'
  vAlign: 'top' | 'bottom'
  state: TrayPanelState
}

/** Thêm màu riêng của panel (trạng thái tunnel, ⭐, nút nguy hiểm) lên bảng màu chung của khay. */
const EXTRA: Record<TrayNoticeTheme, Record<string, string>> = {
  neon: { ok: '#4ade80', warn: '#fbbf24', bad: '#fb7185', idle: '#6b6894', star: '#facc15', rowHover: 'rgba(139, 92, 246, 0.18)', active: 'linear-gradient(90deg, rgba(139, 92, 246, 0.85), rgba(124, 58, 237, 0.55))', activeText: '#ffffff', input: 'rgba(10, 8, 32, 0.55)' },
  dark: { ok: '#22c55e', warn: '#f59e0b', bad: '#f87171', idle: '#52525b', star: '#facc15', rowHover: 'rgba(255, 255, 255, 0.07)', active: 'rgba(59, 130, 246, 0.22)', activeText: '#e4e4e7', input: 'rgba(0, 0, 0, 0.3)' },
  light: { ok: '#16a34a', warn: '#d97706', bad: '#dc2626', idle: '#a1a1aa', star: '#eab308', rowHover: 'rgba(0, 0, 0, 0.05)', active: 'rgba(47, 111, 237, 0.14)', activeText: '#22262d', input: '#ffffff' }
}

const svg = (body: string, size = 18): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

/** Icon nét (kiểu lucide), chuỗi tĩnh — trang chỉ gán chúng bằng innerHTML, chữ của user thì không. */
const ICONS = {
  open: svg('<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  ext: svg('<path d="M15 3h6v6M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', 16),
  palette: svg('<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="12" cy="7" r="1"/><circle cx="16.5" cy="10.5" r="1"/>'),
  tunnels: svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>'),
  layers: svg('<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65M22 12.65l-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>'),
  chevron: svg('<path d="m9 18 6-6-6-6"/>', 16),
  play: svg('<path d="M6 3.8v16.4a.8.8 0 0 0 1.2.7l13.4-8.2a.8.8 0 0 0 0-1.4L7.2 3.1A.8.8 0 0 0 6 3.8z"/>'),
  stop: svg('<rect width="14" height="14" x="5" y="5" rx="2.5"/>'),
  restart: svg('<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>'),
  star: svg('<path d="M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.08 1.12-6.54L2.5 9.41l6.56-.95z"/>', 16),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', 17),
  clear: svg('<path d="M6 6l12 12M18 6 6 18"/>', 14),
  lock: svg('<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
  power: svg('<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>'),
  miniPlay: svg('<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>', 12),
  miniStop: svg('<rect width="12" height="12" x="6" y="6" rx="2" fill="currentColor"/>', 12)
}

/** Chỉ nhận data URL ảnh PNG/JPEG/WebP — mọi thứ khác bị bỏ. */
function safeImage(url: string): string | null {
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : null
}

/** JSON đặt được trong <script>: chặn `</script>` và U+2028/2029. */
function jsJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

/** Trang HTML hoàn chỉnh của panel. Dữ liệu tunnel đi vào qua JSON và được vẽ bằng textContent. */
export function trayPanelHtml(input: TrayPanelInput): string {
  const c = { ...(TRAY_THEMES[input.theme] ?? TRAY_THEMES.dark), ...(EXTRA[input.theme] ?? EXTRA.dark) }
  const s = trayStrings(input.lang)
  const icon = safeImage(input.iconDataUrl)
  const e = escapeHtml
  const { PAD, PANEL_W, FLY_W, GAP } = TRAY_PANEL
  const labels = {
    open: s.open,
    themeReset: s.defaultTheme,
    tunnels: s.tunnels,
    // "1/2 đang chạy" → "đang chạy": panel tự ghép số vào trước
    summary: s.summary(1, 2).replace('1/2', '').trim(),
    noTunnels: s.noTunnels,
    pinHint: s.pinHint,
    all: s.allTunnels,
    unlock: s.unlock,
    startAll: s.startAll,
    stopAll: s.stopAllShort,
    restartAll: s.restartAll,
    search: s.search,
    noMatch: s.noMatch,
    pin: s.pin,
    unpin: s.unpin,
    clickStart: s.clickStart,
    clickStop: s.clickStop,
    connecting: s.connecting,
    quit: s.quit
  }
  return `<!doctype html>
<html lang="${e(input.lang)}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>tray</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; user-select: none; }
  body { font-family: 'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, 'Yu Gothic UI', 'Meiryo', sans-serif; color: ${c.text}; font-size: 13px; }
  button { font: inherit; color: inherit; }
  .root { display: flex; gap: ${GAP}px; height: 100%; padding: ${PAD}px; }
  .root.fly-left { flex-direction: row-reverse; }
  .root.vb { align-items: flex-end; } .root.vt { align-items: flex-start; }
  .card { position: relative; overflow: hidden; border-radius: 14px; border: 1px solid ${c.border}; background: ${c.bg}; box-shadow: ${c.glow}; }
  .panel { width: ${PANEL_W}px; flex: none; opacity: 0; transform: translateY(${input.vAlign === 'bottom' ? 8 : -8}px); transition: opacity .16s ease, transform .16s ease; }
  .panel.in { opacity: 1; transform: none; }
  .flycol { position: relative; width: ${FLY_W}px; flex: none; align-self: stretch; }
  .fly { position: absolute; left: 0; right: 0; display: flex; flex-direction: column; opacity: 0; transition: opacity .12s ease; pointer-events: none; }
  .fly.open { opacity: 1; pointer-events: auto; }
  .head { display: flex; align-items: center; gap: 10px; padding: 12px 14px 11px; border-bottom: 1px solid ${c.divider}; }
  .head img { width: 22px; height: 22px; border-radius: 6px; }
  .head span { font-size: 14.5px; font-weight: 650; letter-spacing: .2px; }
  .sec { padding: 4px 6px; }
  .sec + .sec { border-top: 1px solid ${c.divider}; }
  .row { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 34px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; text-align: left; cursor: pointer; }
  .row:hover, .row:focus-visible { background: ${c.rowHover}; outline: none; }
  .row:disabled { opacity: .42; cursor: default; background: transparent; }
  .row.on { background: ${c.active}; color: ${c.activeText}; box-shadow: inset 0 0 0 1px ${c.border}; }
  .ic { flex: none; display: grid; place-items: center; width: 20px; height: 20px; color: ${c.muted}; }
  .row.on .ic { color: inherit; }
  .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trail { flex: none; display: grid; place-items: center; color: ${c.muted}; }
  .c-ok .ic { color: ${c.ok}; } .c-bad .ic { color: ${c.bad}; } .c-acc .ic { color: ${c.accent}; }
  .c-quit { color: ${c.bad}; } .c-quit .ic { color: ${c.bad}; }
  .hdr { display: flex; align-items: center; gap: 10px; min-height: 32px; padding: 0 10px; color: ${c.muted}; font-size: 12px; font-weight: 600; letter-spacing: .3px; }
  .hdr .lbl { color: ${c.text}; font-size: 13px; }
  .pill { flex: none; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; background: ${c.accentSoft}; color: ${c.accent}; }
  .pill.live { color: ${c.ok}; background: color-mix(in srgb, ${c.ok} 14%, transparent); }
  .note { padding: 4px 10px 6px 40px; font-size: 11.5px; color: ${c.muted}; line-height: 1.4; }
  .list { max-height: 252px; overflow-y: auto; }
  .list::-webkit-scrollbar, .flist::-webkit-scrollbar { width: 8px; }
  .list::-webkit-scrollbar-thumb, .flist::-webkit-scrollbar-thumb { background: ${c.divider}; border-radius: 8px; border: 2px solid transparent; background-clip: padding-box; }
  .trow { display: flex; align-items: center; border-radius: 8px; }
  .trow:hover { background: ${c.rowHover}; }
  .tbtn { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 34px; padding: 0 4px 0 10px; border: 0; background: transparent; text-align: left; cursor: pointer; border-radius: 8px; }
  .tbtn:focus-visible { outline: 1px solid ${c.accent}; }
  .st { position: relative; flex: none; width: 20px; height: 20px; display: grid; place-items: center; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: ${c.idle}; }
  .s-active .dot { background: ${c.ok}; box-shadow: 0 0 6px ${c.ok}; }
  .s-starting .dot { background: ${c.warn}; animation: pulse 1s ease-in-out infinite; }
  .s-error .dot { background: ${c.bad}; }
  .act { position: absolute; inset: 0; display: none; place-items: center; border-radius: 6px; color: ${c.text}; background: ${c.accentSoft}; }
  .trow:hover .act, .tbtn:focus-visible .act { display: grid; }
  .trow:hover .dot, .tbtn:focus-visible .dot { visibility: hidden; }
  .tx { flex: 1; min-width: 0; }
  .nm { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: ${c.muted}; }
  .s-error .sub { color: ${c.bad}; }
  .port { flex: none; font-size: 11px; color: ${c.muted}; font-variant-numeric: tabular-nums; }
  .star { flex: none; display: grid; place-items: center; width: 30px; height: 30px; margin-right: 2px; border: 0; border-radius: 7px; background: transparent; color: ${c.muted}; cursor: pointer; opacity: .75; }
  .star:hover, .star:focus-visible { opacity: 1; color: ${c.star}; background: ${c.rowHover}; outline: none; }
  .star.on { color: ${c.star}; opacity: 1; }
  .star.on svg { fill: currentColor; }
  .srch { display: flex; align-items: center; gap: 8px; margin: 10px 10px 8px; padding: 0 6px 0 11px; height: 38px; border-radius: 10px; border: 1px solid ${c.border}; background: ${c.input}; color: ${c.muted}; }
  .srch:focus-within { border-color: ${c.accent}; box-shadow: 0 0 0 3px ${c.accentSoft}; }
  .srch input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; color: ${c.text}; font: inherit; }
  .srch input::placeholder { color: ${c.muted}; }
  .srch .x { display: none; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: ${c.muted}; cursor: pointer; }
  .srch.has .x { display: grid; }
  .srch .x:hover { background: ${c.rowHover}; color: ${c.text}; }
  .flist { flex: 1; min-height: 0; overflow-y: auto; padding: 0 6px 6px; border-top: 1px solid ${c.divider}; padding-top: 4px; }
  .empty { padding: 18px 12px; text-align: center; color: ${c.muted}; font-size: 12px; }
  .wave { position: absolute; left: 0; bottom: 0; width: 70%; height: 30px; pointer-events: none; opacity: ${c.wave}; }
  ${c.wave === '1' ? '#body > .sec:last-child { padding-bottom: 22px; }' : ''}
  .panel > *:not(.wave) { position: relative; z-index: 1; }
  @keyframes pulse { 50% { opacity: .35; } }
  @media (prefers-reduced-motion: reduce) { .panel, .fly { transition: none; } .s-starting .dot { animation: none; } }
</style></head>
<body>
<div class="root ${input.flySide === 'left' ? 'fly-left' : 'fly-right'} ${input.vAlign === 'bottom' ? 'vb' : 'vt'}" id="root">
  <div class="card panel" id="panel" role="menu" aria-label="${e(input.appName)}">
    <svg class="wave" viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="wg" x1="0" x2="1"><stop offset="0" stop-color="#7c3aed" stop-opacity=".6"/><stop offset=".7" stop-color="#8b5cf6" stop-opacity=".14"/><stop offset="1" stop-color="#8b5cf6" stop-opacity="0"/></linearGradient></defs>
      <path d="M0 12 C 60 10, 110 17, 160 27 L 176 30 L 0 30 Z" fill="url(#wg)"/>
      <path d="M0 15 C 60 13, 110 20, 168 30" fill="none" stroke="#c4b5fd" stroke-opacity=".7" stroke-width="1.4"/>
    </svg>
    <div class="head">${icon ? `<img src="${icon}" alt="">` : ''}<span>${e(input.appName)}</span></div>
    <div id="body"></div>
  </div>
  <div class="flycol" id="flycol">
    <div class="card fly" id="fly" role="menu" aria-label="${e(labels.all)}">
      <label class="srch" id="srch">${ICONS.search}<input id="q" type="text" spellcheck="false" autocomplete="off" placeholder="${e(labels.search)}" aria-label="${e(labels.search)}"><button class="x" id="qx" type="button" tabindex="-1">${ICONS.clear}</button></label>
      <div class="flist" id="flist"></div>
    </div>
  </div>
</div>
<script>
(() => {
  const L = ${jsJson(labels)};
  const I = ${jsJson(ICONS)};
  const PAD = ${PAD};
  let S = ${jsJson(input.state)};
  let nonce = 0;
  const send = (cmd, arg) => { document.title = 'tp|' + (++nonce) + '|' + cmd + '|' + (arg || ''); };
  const $ = (id) => document.getElementById(id);
  const root = $('root'), panel = $('panel'), body = $('body'), fly = $('fly'), flycol = $('flycol'), flist = $('flist'), q = $('q'), srch = $('srch');
  let flyOpen = false, flyTimer = 0, lastH = 0, allRow = null;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const ic = (svg, cls) => { const n = el('span', cls || 'ic'); n.innerHTML = svg; return n; };

  function action(svg, label, cmd, opts) {
    const b = el('button', 'row' + (opts && opts.cls ? ' ' + opts.cls : ''));
    b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.append(ic(svg), el('span', 'lbl', label));
    if (opts && opts.trail) b.append(ic(opts.trail, 'trail'));
    if (opts && opts.disabled) b.disabled = true;
    if (cmd) b.addEventListener('click', () => send(cmd));
    b.addEventListener('mouseenter', () => scheduleFly(!!(opts && opts.fly)));
    return b;
  }

  function tunnelRow(t, inFly) {
    const row = el('div', 'trow s-' + t.status);
    const up = t.status === 'active' || t.status === 'starting';
    const btn = el('button', 'tbtn');
    btn.type = 'button'; btn.setAttribute('role', 'menuitemcheckbox'); btn.setAttribute('aria-checked', String(up));
    btn.title = t.name + (t.detail ? ' — ' + t.detail : '') + '\\n' + (up ? L.clickStop : L.clickStart);
    const st = el('span', 'st'); st.append(el('span', 'dot'), ic(up ? I.miniStop : I.miniPlay, 'act'));
    const tx = el('span', 'tx'); tx.append(el('span', 'nm', t.name));
    if (t.status === 'error' && t.detail) tx.append(el('span', 'sub', t.detail));
    else if (t.status === 'starting') tx.append(el('span', 'sub', L.connecting));
    btn.append(st, tx);
    if (inFly && t.name !== t.port) btn.append(el('span', 'port', t.port));
    btn.addEventListener('click', () => send('toggle', t.id));
    const star = el('button', 'star' + (t.pinned ? ' on' : ''));
    star.type = 'button'; star.innerHTML = I.star;
    star.title = t.pinned ? L.unpin : L.pin; star.setAttribute('aria-label', star.title); star.setAttribute('aria-pressed', String(t.pinned));
    star.addEventListener('click', (ev) => { ev.stopPropagation(); send('pin', t.id); });
    row.append(btn, star);
    if (!inFly) row.addEventListener('mouseenter', () => scheduleFly(false));
    return row;
  }

  function render() {
    body.textContent = '';
    allRow = null;
    const top = el('div', 'sec');
    top.append(action(I.open, L.open, 'open', { trail: I.ext }));
    if (S.themeReset) top.append(action(I.palette, L.themeReset, 'theme-reset', { cls: 'c-acc' }));
    body.append(top);

    const tun = el('div', 'sec');
    if (S.locked) {
      tun.append(action(I.lock, L.unlock, 'unlock', { cls: 'c-acc' }));
    } else if (S.total === 0) {
      const h = el('div', 'hdr'); h.append(ic(I.tunnels), el('span', 'lbl', L.tunnels)); tun.append(h, el('div', 'note', L.noTunnels));
    } else {
      const h = el('div', 'hdr');
      const pill = el('span', 'pill' + (S.running > 0 ? ' live' : ''), S.running + '/' + S.total + (L.summary ? ' ' + L.summary : ''));
      h.append(ic(I.tunnels), el('span', 'lbl', L.tunnels), pill);
      tun.append(h);
      if (S.primary.length) { const list = el('div', 'list'); for (const t of S.primary) list.append(tunnelRow(t, false)); tun.append(list); }
      if (S.pinHint) tun.append(el('div', 'note', L.pinHint));
      allRow = action(I.layers, L.all, null, { trail: I.chevron, fly: true });
      allRow.setAttribute('aria-haspopup', 'menu');
      allRow.classList.toggle('on', flyOpen);
      allRow.addEventListener('click', () => setFly(!flyOpen, true));
      allRow.addEventListener('keydown', (ev) => { if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') { ev.preventDefault(); setFly(true, true); } });
      tun.append(allRow);
    }
    body.append(tun);

    if (!S.locked && S.total > 0) {
      const bulk = el('div', 'sec');
      bulk.append(
        action(I.play, L.startAll, 'start-all', { cls: 'c-ok', disabled: !S.canStartAll }),
        action(I.stop, L.stopAll, 'stop-all', { cls: 'c-bad', disabled: !S.canStopAll }),
        action(I.restart, L.restartAll, 'restart-all', { cls: 'c-acc', disabled: !S.canRestartAll })
      );
      body.append(bulk);
    } else if (S.locked && S.canStopAll) {
      const bulk = el('div', 'sec'); bulk.append(action(I.stop, L.stopAll, 'stop-all', { cls: 'c-bad' })); body.append(bulk);
    }

    const end = el('div', 'sec'); end.append(action(I.power, L.quit, 'quit', { cls: 'c-quit' })); body.append(end);

    if (!allRow && flyOpen) setFly(false);
    renderFly();
    const hgt = Math.ceil(panel.getBoundingClientRect().height);
    if (hgt !== lastH) { lastH = hgt; send('size', hgt); }
    // Main đổi cỡ cửa sổ theo chiều cao mới → sự kiện resize đặt lại flyout lần nữa
    if (flyOpen) requestAnimationFrame(placeFly);
  }

  function renderFly() {
    const keep = flist.scrollTop;
    flist.textContent = '';
    const term = q.value.trim().toLowerCase();
    srch.classList.toggle('has', term.length > 0);
    const items = S.all.filter((t) => !term || t.name.toLowerCase().includes(term) || t.port.includes(term));
    if (!items.length) flist.append(el('div', 'empty', L.noMatch));
    for (const t of items) flist.append(tunnelRow(t, true));
    flist.scrollTop = keep;
    // Lọc làm flyout ngắn / dài ra: đặt lại để nó vẫn bám dòng "Tất cả tunnel"
    if (flyOpen) placeFly();
  }

  function placeFly() {
    if (!allRow) return;
    const r = allRow.getBoundingClientRect();
    const colTop = flycol.getBoundingClientRect().top;
    const maxH = innerHeight - PAD * 2;
    fly.style.maxHeight = maxH + 'px';
    const fh = fly.offsetHeight;
    const top = Math.max(PAD, Math.min(r.top - 10, innerHeight - PAD - fh));
    fly.style.top = (top - colTop) + 'px';
  }

  function setFly(open, focus) {
    clearTimeout(flyTimer);
    flyOpen = open && !!allRow;
    fly.classList.toggle('open', flyOpen);
    if (allRow) allRow.classList.toggle('on', flyOpen);
    if (flyOpen) { placeFly(); if (focus) q.focus(); }
  }

  function scheduleFly(open) {
    clearTimeout(flyTimer);
    if (open === flyOpen) return;
    flyTimer = setTimeout(() => setFly(open, false), open ? 140 : 260);
  }

  fly.addEventListener('mouseenter', () => clearTimeout(flyTimer));
  q.addEventListener('input', renderFly);
  $('qx').addEventListener('click', (ev) => { ev.preventDefault(); q.value = ''; renderFly(); q.focus(); });
  q.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { const b = flist.querySelector('.tbtn'); if (b) b.click(); }
  });
  // Bấm vào vùng trong suốt quanh panel = bấm ra ngoài menu
  root.addEventListener('mousedown', (ev) => { if (ev.target === root || ev.target === flycol) send('close'); });
  addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (flyOpen) { setFly(false); if (allRow) allRow.focus(); } else send('close');
  });
  addEventListener('resize', () => { if (flyOpen) placeFly(); });

  window.__tp = (next) => { S = next; render(); };
  render();
  requestAnimationFrame(() => panel.classList.add('in'));
})();
</script>
</body></html>`
}
