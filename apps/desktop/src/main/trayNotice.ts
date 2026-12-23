import { join } from 'node:path'
import { app, BrowserWindow, nativeImage, screen } from 'electron'
import {
  TRAY_NOTICE_CLOSE,
  TRAY_NOTICE_OPEN,
  TRAY_NOTICE_PAD,
  TRAY_NOTICE_WIDTH,
  trayNoticeHtml,
  type TrayNoticeInput
} from '@infra/shared'

/**
 * Popup "app vẫn đang chạy" (xem `@infra/shared` trayNotice): một cửa sổ nhỏ không viền ở góc
 * màn hình — không lấy focus (đang gõ ở app khác thì vẫn gõ tiếp), không có nút trên taskbar.
 * Trang không preload, không Node: báo về đây bằng `document.title`.
 */

const MARGIN = 12
let current: BrowserWindow | null = null
let iconCache: string | null = null

/** Icon app thu về 64px rồi mới nhúng: file gốc 1024px ~1 MB, nhúng nguyên thì trang nặng vô ích. */
export function appIconDataUrl(): string {
  if (iconCache !== null) return iconCache
  const file = app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../build/icon.png')
  const img = nativeImage.createFromPath(file)
  iconCache = img.isEmpty() ? '' : img.resize({ width: 64, height: 64, quality: 'best' }).toDataURL()
  return iconCache
}

export interface ShowTrayNoticeOptions extends Omit<TrayNoticeInput, 'iconDataUrl'> {
  onOpen: () => void
}

/**
 * Hiện popup. Trả `false` nếu không dựng được cửa sổ (nơi gọi rơi về toast của hệ điều hành) —
 * thông báo này là lời nhắc duy nhất rằng app CHƯA tắt, mất nó là người dùng tưởng đã thoát.
 */
export function showTrayNotice(opts: ShowTrayNoticeOptions): boolean {
  try {
    current?.destroy()
    const { onOpen, ...input } = opts
    const html = trayNoticeHtml({ ...input, iconDataUrl: appIconDataUrl() })
    const work = screen.getPrimaryDisplay().workArea
    const width = TRAY_NOTICE_WIDTH + TRAY_NOTICE_PAD * 2
    const height = 220
    const win = new BrowserWindow({
      width,
      height,
      x: work.x + work.width - width - MARGIN + TRAY_NOTICE_PAD,
      y: work.y + work.height - height - MARGIN + TRAY_NOTICE_PAD,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      show: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, backgroundThrottling: false }
    })
    current = win
    win.setAlwaysOnTop(true, 'pop-up-menu')
    // Trang tĩnh: không cho điều hướng / mở cửa sổ mới đi đâu cả
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('page-title-updated', (e, title) => {
      e.preventDefault()
      if (title === TRAY_NOTICE_OPEN) onOpen()
      if (title === TRAY_NOTICE_OPEN || title === TRAY_NOTICE_CLOSE) win.destroy()
    })
    win.on('closed', () => {
      if (current === win) current = null
    })
    win.webContents.once('did-finish-load', () => {
      // Cao đúng bằng thẻ (chữ tiếng Nhật ngắn hơn tiếng Việt): phần trong suốt thừa vẫn chặn chuột
      void win.webContents
        .executeJavaScript('Math.ceil(document.getElementById("card").getBoundingClientRect().height)')
        .then((cardH: number) => {
          if (win.isDestroyed()) return
          const h = Math.min(400, Math.max(100, cardH + TRAY_NOTICE_PAD * 2))
          win.setBounds({ x: work.x + work.width - width - MARGIN + TRAY_NOTICE_PAD, y: work.y + work.height - h - MARGIN + TRAY_NOTICE_PAD, width, height: h })
          win.showInactive()
        })
        .catch(() => {
          if (!win.isDestroyed()) win.showInactive()
        })
    })
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    return true
  } catch {
    return false
  }
}

/** Mở lại cửa sổ chính thì popup không còn ý nghĩa. */
export function closeTrayNotice(): void {
  current?.destroy()
  current = null
}
