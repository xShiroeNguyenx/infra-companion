import type { UiLanguage } from './types'

/**
 * Popup "app vẫn đang chạy" khi ✕ thu cửa sổ vào khay — tự vẽ thay cho toast gốc của Windows.
 *
 * Vì sao không dùng `new Notification`: toast của hệ điều hành không đổi được màu, viền hay bố cục,
 * và ở bản chạy dev Windows ghi tên app là "Electron" kèm icon nguyên tử (AUMID dev chưa đăng ký
 * shortcut). Popup này là một cửa sổ nhỏ không viền ở góc màn hình, mang icon + màu theme của app.
 *
 * Trang không có preload, không Node, không IPC: nó báo cho main bằng cách đổi `document.title`
 * (`notice:open` / `notice:close`), main nghe `page-title-updated`. Hết thời gian thì trang tự báo
 * `close` — rê chuột vào hoặc ghim thì không.
 */

export type TrayNoticeTheme = 'dark' | 'light' | 'neon'

export interface TrayNoticeInput {
  theme: TrayNoticeTheme
  lang: UiLanguage
  appName: string
  /** `data:image/png;base64,…` của icon app (main thu nhỏ trước). Rỗng = bỏ icon. */
  iconDataUrl: string
  title: string
  body: string
  labels: { pin: string; unpin: string; close: string; open: string }
  /** Tự đóng sau bao lâu (ms) nếu không ghim / không rê chuột. */
  autoCloseMs: number
}

/** Tín hiệu trang gửi về main qua `document.title`. */
export const TRAY_NOTICE_OPEN = 'notice:open'
export const TRAY_NOTICE_CLOSE = 'notice:close'

/** Khoảng trong suốt quanh thẻ để vệt sáng (glow) không bị cắt ở mép cửa sổ. */
export const TRAY_NOTICE_PAD = 18
export const TRAY_NOTICE_WIDTH = 440

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** Chỉ nhận data URL ảnh PNG/JPEG/WebP — mọi thứ khác (http, javascript:…) bị bỏ. */
function safeImage(url: string): string | null {
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : null
}

/** Dùng chung với panel menu khay (`trayPanel.ts`), để hai cửa sổ của khay cùng một bảng màu. */
export const TRAY_THEMES: Record<TrayNoticeTheme, Record<string, string>> = {
  // Bảng màu lấy từ styles/main.css của renderer (biến --c-*), để popup khớp app.
  neon: {
    bg: 'linear-gradient(160deg, #241c55 0%, #14123a 62%, #0e0f27 100%)',
    border: 'rgba(139, 92, 246, 0.85)',
    glow: '0 0 16px 1px rgba(139, 92, 246, 0.55), 0 0 1px 1px rgba(167, 139, 250, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    divider: 'rgba(139, 92, 246, 0.28)',
    text: '#f1efff',
    muted: '#bdb8ec',
    accent: '#a78bfa',
    accentSoft: 'rgba(139, 92, 246, 0.16)',
    btnHover: 'rgba(139, 92, 246, 0.22)',
    wave: '1'
  },
  dark: {
    bg: 'linear-gradient(160deg, #161b26 0%, #0e121b 100%)',
    border: '#3f3f46',
    glow: '0 10px 28px -6px rgba(0, 0, 0, 0.7)',
    divider: '#27272a',
    text: '#e4e4e7',
    muted: '#a1a1aa',
    accent: '#3b82f6',
    accentSoft: 'rgba(37, 99, 235, 0.16)',
    btnHover: 'rgba(255, 255, 255, 0.08)',
    wave: '0'
  },
  light: {
    bg: 'linear-gradient(160deg, #ffffff 0%, #f3f4f6 100%)',
    border: '#c9cdd6',
    glow: '0 10px 26px -8px rgba(30, 41, 59, 0.35)',
    divider: '#dde0e6',
    text: '#22262d',
    muted: '#596070',
    accent: '#2f6fed',
    accentSoft: 'rgba(47, 111, 237, 0.12)',
    btnHover: 'rgba(0, 0, 0, 0.06)',
    wave: '0'
  }
}

const ICON_PIN =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>'
const ICON_CLOSE =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
const ICON_INFO =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 11v7"/><circle cx="12" cy="6.4" r="1.1" fill="currentColor" stroke="none"/></svg>'

/** Chuỗi JS an toàn để đặt trong <script>: JSON + chặn `</script>`. */
function js(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

/** Trang HTML hoàn chỉnh của popup — chuỗi tĩnh, mọi chữ đều đã escape. */
export function trayNoticeHtml(input: TrayNoticeInput): string {
  const c = TRAY_THEMES[input.theme] ?? TRAY_THEMES.dark
  const icon = safeImage(input.iconDataUrl)
  const e = escapeHtml
  const ms = Math.max(1000, Math.round(input.autoCloseMs))
  return `<!doctype html>
<html lang="${e(input.lang)}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>notice</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; background: transparent; overflow: hidden; user-select: none; }
  body { padding: ${TRAY_NOTICE_PAD}px; font-family: 'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, 'Yu Gothic UI', 'Meiryo', sans-serif; color: ${c.text}; }
  .card { position: relative; overflow: hidden; border-radius: 16px; border: 1px solid ${c.border}; background: ${c.bg}; box-shadow: ${c.glow};
          opacity: 0; transform: translateY(10px); transition: opacity .22s ease, transform .22s ease; }
  .card.in { opacity: 1; transform: none; }
  .card.out { opacity: 0; transform: translateY(6px); }
  .head { display: flex; align-items: center; gap: 10px; padding: 10px 10px 10px 16px; border-bottom: 1px solid ${c.divider}; }
  .head img { width: 20px; height: 20px; border-radius: 5px; }
  .app { flex: 1; font-size: 13px; font-weight: 600; letter-spacing: .1px; }
  .btn { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 7px; background: transparent; color: ${c.muted}; cursor: pointer; }
  .btn:hover { background: ${c.btnHover}; color: ${c.text}; }
  .btn[aria-pressed="true"] { color: ${c.accent}; background: ${c.accentSoft}; }
  .main { position: relative; z-index: 1; display: flex; gap: 14px; padding: 14px 18px 18px 16px; cursor: pointer; }
  .info { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; color: ${c.text};
          border: 1.5px solid ${c.accent}; background: ${c.accentSoft}; box-shadow: 0 0 14px -4px ${c.accent}; }
  .text { min-width: 0; border-left: 1px solid ${c.divider}; padding-left: 14px; }
  .title { margin: 0 0 4px; font-size: 15px; font-weight: 700; line-height: 1.3; }
  .body { margin: 0; font-size: 12.5px; line-height: 1.5; color: ${c.muted}; }
  .hint { margin-top: 6px; font-size: 11px; color: ${c.accent}; opacity: .9; }
  .wave { position: absolute; left: 0; bottom: 0; width: 62%; height: 58px; pointer-events: none; opacity: ${c.wave}; }
  .bar { position: absolute; left: 0; bottom: 0; height: 2px; width: 100%; background: ${c.accent}; opacity: .55; transform-origin: left; animation: shrink ${ms}ms linear forwards; }
  .card:hover .bar, .card.pinned .bar { animation-play-state: paused; }
  .card.pinned .bar { opacity: 0; }
  @keyframes shrink { from { transform: scaleX(1); } to { transform: scaleX(0); } }
</style></head>
<body>
<div class="card" id="card" role="alert">
  <svg class="wave" viewBox="0 0 300 58" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="wg" x1="0" x2="1"><stop offset="0" stop-color="#7c3aed" stop-opacity=".75"/><stop offset=".7" stop-color="#8b5cf6" stop-opacity=".18"/><stop offset="1" stop-color="#8b5cf6" stop-opacity="0"/></linearGradient></defs>
    <path d="M0 30 C 60 27, 110 37, 160 52 L 178 58 L 0 58 Z" fill="url(#wg)"/>
    <path d="M0 34 C 60 31, 110 41, 168 58" fill="none" stroke="#c4b5fd" stroke-opacity=".95" stroke-width="1.8"/>
  </svg>
  <div class="head">
    ${icon ? `<img src="${icon}" alt="">` : ''}
    <span class="app">${e(input.appName)}</span>
    <button class="btn" id="pin" type="button" aria-pressed="false" title="${e(input.labels.pin)}" aria-label="${e(input.labels.pin)}">${ICON_PIN}</button>
    <button class="btn" id="close" type="button" title="${e(input.labels.close)}" aria-label="${e(input.labels.close)}">${ICON_CLOSE}</button>
  </div>
  <div class="main" id="open" title="${e(input.labels.open)}">
    <div class="info">${ICON_INFO}</div>
    <div class="text">
      <p class="title">${e(input.title)}</p>
      <p class="body">${e(input.body)}</p>
      <div class="hint">${e(input.labels.open)} →</div>
    </div>
  </div>
  <div class="bar" id="bar"></div>
</div>
<script>
  const card = document.getElementById('card');
  const pin = document.getElementById('pin');
  const bar = document.getElementById('bar');
  let done = false;
  const send = (what) => {
    if (done) return;
    done = true;
    card.classList.add('out');
    setTimeout(() => { document.title = what; }, 160);
  };
  requestAnimationFrame(() => card.classList.add('in'));
  // Thanh tiến trình là đồng hồ: dừng khi rê chuột / ghim (CSS), hết là đóng
  bar.addEventListener('animationend', () => { if (!pin.classList.contains('on')) send(${js(TRAY_NOTICE_CLOSE)}); });
  pin.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const on = !pin.classList.contains('on');
    pin.classList.toggle('on', on);
    card.classList.toggle('pinned', on);
    pin.setAttribute('aria-pressed', String(on));
    const label = on ? ${js(input.labels.unpin)} : ${js(input.labels.pin)};
    pin.title = label;
    pin.setAttribute('aria-label', label);
  });
  document.getElementById('close').addEventListener('click', (ev) => { ev.stopPropagation(); send(${js(TRAY_NOTICE_CLOSE)}); });
  document.getElementById('open').addEventListener('click', () => send(${js(TRAY_NOTICE_OPEN)}));
  addEventListener('keydown', (ev) => { if (ev.key === 'Escape') send(${js(TRAY_NOTICE_CLOSE)}); });
</script>
</body></html>`
}
