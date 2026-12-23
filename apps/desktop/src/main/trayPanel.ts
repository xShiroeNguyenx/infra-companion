import { BrowserWindow, screen } from 'electron'
import {
  parseTrayPanelCommand,
  trayPanelHtml,
  trayPanelLayout,
  type TrayNoticeTheme,
  type TrayPanelCommand,
  type TrayPanelLayout,
  type TrayPanelState,
  type UiLanguage
} from '@infra/shared'
import { appIconDataUrl } from './trayNotice'

/**
 * Cửa sổ của menu khay tự vẽ (trang ở `@infra/shared` trayPanel). File này chỉ lo cửa sổ: đặt sát
 * con trỏ, co theo chiều cao panel trang báo về, đóng khi mất focus. Lệnh của user chuyển nguyên
 * cho `onCommand` (tray.ts quyết định làm gì).
 */

/** Mất focus sớm hơn mốc này sau khi hiện = Windows trả focus về khay lúc nhả chuột, không phải user bấm ra ngoài. */
const EARLY_BLUR_MS = 300

interface OpenPanel {
  win: BrowserWindow
  cursor: { x: number; y: number }
  work: Electron.Rectangle
  shownAt: number
}

let current: OpenPanel | null = null

export interface OpenTrayPanelOptions {
  theme: TrayNoticeTheme
  lang: UiLanguage
  state: TrayPanelState
  onCommand: (cmd: Exclude<TrayPanelCommand, { cmd: 'size' }>) => void
}

function place(p: OpenPanel, panelH: number): TrayPanelLayout {
  const layout = trayPanelLayout(p.cursor, p.work, panelH)
  p.win.setBounds({ x: layout.x, y: layout.y, width: layout.width, height: layout.height })
  return layout
}

function reveal(p: OpenPanel): void {
  if (p.win.isDestroyed() || p.shownAt > 0) return
  p.shownAt = Date.now()
  p.win.show()
  p.win.focus()
}

/**
 * Mở panel ở vị trí con trỏ. Trả `false` nếu không dựng được cửa sổ: nơi gọi rơi về menu gốc, vì
 * menu khay là đường duy nhất để thoát hẳn app khi cửa sổ chính đang ẩn.
 */
export function openTrayPanel(opts: OpenTrayPanelOptions): boolean {
  try {
    closeTrayPanel()
    const cursor = screen.getCursorScreenPoint()
    const work = screen.getDisplayNearestPoint(cursor).workArea
    const first = trayPanelLayout(cursor, work, 0)
    const html = trayPanelHtml({
      theme: opts.theme,
      lang: opts.lang,
      appName: 'Infra Companion',
      iconDataUrl: appIconDataUrl(),
      flySide: first.flySide,
      vAlign: first.vAlign,
      state: opts.state
    })
    const win = new BrowserWindow({
      x: first.x,
      y: first.y,
      width: first.width,
      height: first.height,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, backgroundThrottling: false }
    })
    const p: OpenPanel = { win, cursor, work, shownAt: 0 }
    current = p
    win.setAlwaysOnTop(true, 'pop-up-menu')
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('page-title-updated', (e, title) => {
      e.preventDefault()
      const cmd = parseTrayPanelCommand(title)
      if (!cmd || win.isDestroyed()) return
      if (cmd.cmd === 'size') {
        place(p, cmd.height)
        reveal(p)
        return
      }
      if (cmd.cmd === 'close') {
        closeTrayPanel()
        return
      }
      opts.onCommand(cmd)
    })
    win.on('blur', () => {
      if (win.isDestroyed()) return
      if (p.shownAt > 0 && Date.now() - p.shownAt < EARLY_BLUR_MS) {
        win.focus()
        return
      }
      closeTrayPanel()
    })
    win.on('closed', () => {
      if (current === p) current = null
    })
    // Trang không báo được chiều cao (script lỗi) → vẫn hiện với cỡ mặc định, đừng để chuột phải "không làm gì"
    setTimeout(() => reveal(p), 1500)
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    return true
  } catch (err) {
    console.error('[tray] panel failed', err)
    closeTrayPanel()
    return false
  }
}

/** Đẩy trạng thái mới vào panel đang mở (tunnel vừa đổi trạng thái, ghim vừa đổi). */
export function updateTrayPanel(state: TrayPanelState): void {
  const win = current?.win
  if (!win || win.isDestroyed()) return
  void win.webContents.executeJavaScript(`window.__tp && window.__tp(${JSON.stringify(state)})`).catch(() => undefined)
}

export function isTrayPanelOpen(): boolean {
  return current !== null && !current.win.isDestroyed()
}

export function closeTrayPanel(): void {
  const p = current
  current = null
  if (p && !p.win.isDestroyed()) p.win.destroy()
}
