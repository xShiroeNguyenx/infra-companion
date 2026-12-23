import { join } from 'node:path'
import { app, ipcMain, Menu, nativeImage, Notification, Tray, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import {
  IPC,
  trayMenuModel,
  trayPanelState,
  trayRestartAllTargets,
  trayStartAllTargets,
  trayStrings,
  trayTooltip,
  type TrayMenuItem,
  type TrayPanelCommand,
  type TrayPrefsDto,
  type TunnelRuleDto
} from '@infra/shared'
import { getTunnelService, onTunnelRulesChanged, startTunnelById } from './ipc/tunnels'
import { getVault } from './ipc/vault'
import { showTrayNotice } from './trayNotice'
import { closeTrayPanel, isTrayPanelOpen, openTrayPanel, updateTrayPanel } from './trayPanel'

/**
 * F53 — icon khay hệ thống + "đóng cửa sổ là thu vào khay".
 *
 * Vì sao cần: tunnel, uptime watcher, monitoring đều sống ở MAIN process, nhưng trước đây bấm ✕
 * là app thoát và kéo theo tất cả — người dùng cả chục tunnel DB mỗi ngày phải để cửa sổ mở suốt.
 * Nay ✕ chỉ **ẩn** cửa sổ (renderer vẫn chạy, xterm vẫn giữ scrollback, không unmount gì);
 * icon khay giữ đường quay lại và một menu bật/tắt tunnel không cần mở app. Thoát hẳn nằm ở
 * menu khay (và vẫn đi qua `before-quit` để dọn dẹp như cũ).
 *
 * Phần "menu hiện gì" là hàm thuần ở `@infra/shared` (`trayMenuModel`) — có test; file này chỉ
 * nối nó vào Electron.
 */

interface TrayDeps {
  getWindow: () => BrowserWindow | null
  showWindow: () => void
  quit: () => void
}

let tray: Tray | null = null
let deps: TrayDeps | null = null
let prefs: TrayPrefsDto = { closeToTray: true, language: 'vi', pinnedTunnelIds: [], theme: 'dark' }
let hiddenNoticeShown = false

const isDev = !app.isPackaged

/** Icon khay: Windows dùng .ico đa cỡ (hệ chọn 16px); mac/linux dùng PNG thu về cỡ khay. */
function trayImage(): Electron.NativeImage {
  if (process.platform === 'win32') {
    return nativeImage.createFromPath(isDev ? join(__dirname, '../../build/icon.ico') : join(process.resourcesPath, 'icon.ico'))
  }
  const png = nativeImage.createFromPath(isDev ? join(__dirname, '../../build/icon.png') : join(process.resourcesPath, 'icon.png'))
  if (png.isEmpty()) return png
  // mac menu bar ~18px, khay Linux thường 22px; không đưa ảnh 512px thẳng vào — vài DE vẽ nguyên cỡ.
  return png.resize({ width: process.platform === 'darwin' ? 18 : 22 })
}

/** Vault khoá → null: menu không liệt kê rule (bật cần credential), chỉ hiện dòng ghi chú. */
function rulesOrNull(): TunnelRuleDto[] | null {
  try {
    const vault = getVault()
    return vault.state() === 'unlocked' ? vault.listTunnels() : null
  } catch {
    return null
  }
}

function toggleTunnel(ruleId: string, running: boolean): void {
  const service = getTunnelService()
  if (running) {
    service.stop(ruleId)
    return
  }
  const win = deps?.getWindow()
  if (!win || win.isDestroyed()) return
  // Lỗi thật đã đi vào state (TunnelService nuốt) và lên menu ở lần dựng sau; catch chỉ để
  // `prepareConnection` ném (host đã xoá) không thành unhandledRejection.
  void startTunnelById(win.webContents, ruleId).catch((err: unknown) => {
    console.error('[tray] start tunnel failed', err)
  })
}

/** Một mục model → một mục Electron. Tách ra vì submenu phải dựng bằng chính nó (đệ quy). */
function toTemplate(item: TrayMenuItem): MenuItemConstructorOptions {
  switch (item.kind) {
    case 'open':
      return { label: item.label, click: () => deps?.showWindow() }
    case 'separator':
      return { type: 'separator' }
    case 'tunnels-header':
    case 'note':
      return { label: item.label, enabled: false }
    case 'tunnel':
      return {
        label: item.label,
        type: 'checkbox',
        checked: item.checked,
        click: () => toggleTunnel(item.ruleId, item.checked)
      }
    case 'submenu':
      return { label: item.label, submenu: item.items.map(toTemplate) }
    case 'stop-all':
      // Dừng KHÔNG cần vault mở (không đọc credential) → luôn bấm được, kể cả khi menu đang khoá.
      return { label: item.label, click: () => getTunnelService().stopAll() }
    case 'unlock':
      return { label: item.label, click: () => requestUnlock() }
    case 'theme-reset':
      return { label: item.label, click: () => requestThemeReset() }
    case 'quit':
      return { label: item.label, click: () => deps?.quit() }
  }
}

/** Hiện cửa sổ rồi bảo renderer mở màn nhập master password (main không tự mở khoá được). */
function requestUnlock(): void {
  deps?.showWindow()
  const win = deps?.getWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IPC.APP_UNLOCK_REQUESTED)
}

/** Theme plugin đang tô giao diện app (plugins v2 báo). */
let pluginThemeActive = false
let themeResetHandler: (() => void) | null = null

/** Plugin v2 báo theme plugin bật / tắt → khay hiện / ẩn "Dùng theme mặc định". */
export function setTrayPluginThemeActive(active: boolean): void {
  if (pluginThemeActive === active) return
  pluginThemeActive = active
  refresh()
}

/** Main ngừng phục vụ file theme ngay (không chờ renderer), rồi renderer gỡ theme. */
export function onTrayThemeReset(handler: () => void): void {
  themeResetHandler = handler
}

/**
 * Lối thoát khỏi một theme hỏng: CSS của theme che được mọi thứ trong cửa sổ, kể cả Cài đặt và
 * Command Palette, nhưng không chạm được menu khay của hệ điều hành.
 */
function requestThemeReset(): void {
  themeResetHandler?.()
  deps?.showWindow()
  const win = deps?.getWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IPC.APP_THEME_RESET_REQUESTED)
}

function buildMenu(): Menu {
  const model = trayMenuModel(rulesOrNull(), getTunnelService().states(), prefs.language, prefs.pinnedTunnelIds, pluginThemeActive)
  return Menu.buildFromTemplate(model.map(toTemplate))
}

/** Trạng thái panel khay tự vẽ, đọc tươi mỗi lần (vault có thể vừa khoá / mở). */
function panelState(): ReturnType<typeof trayPanelState> {
  return trayPanelState(rulesOrNull(), getTunnelService().states(), prefs.pinnedTunnelIds, pluginThemeActive)
}

/** Rule có thật trong vault đang mở: id từ trang panel chỉ mới được kiểm hình dạng. */
function knownRule(id: string): boolean {
  return rulesOrNull()?.some((r) => r.id === id) ?? false
}

/** Bật nhiều rule song song (mỗi tunnel một kết nối SSH riêng); lỗi thật đã vào state của từng rule. */
function startMany(ids: readonly string[]): void {
  for (const id of ids) toggleTunnel(id, false)
}

/**
 * Ghim / bỏ ghim một tunnel từ khay. Danh sách ghim thuộc renderer (localStorage), nên main đổi
 * tạm bản của mình để panel đổi ⭐ ngay, rồi báo renderer đổi bản thật; renderer gửi lại
 * `setTrayPrefs` như mọi lần đổi ghim khác.
 */
function togglePin(id: string): void {
  const has = prefs.pinnedTunnelIds.includes(id)
  prefs = { ...prefs, pinnedTunnelIds: has ? prefs.pinnedTunnelIds.filter((x) => x !== id) : [...prefs.pinnedTunnelIds, id] }
  const win = deps?.getWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IPC.APP_TRAY_PIN_TOGGLE, id)
  refresh()
}

/** Khởi động lại: dừng trước, đợi cổng cũ đóng hẳn rồi mới bật, kẻo rule L báo EADDRINUSE. */
const RESTART_GAP_MS = 400

function runPanelCommand(cmd: Exclude<TrayPanelCommand, { cmd: 'size' | 'close' }>): void {
  const service = getTunnelService()
  switch (cmd.cmd) {
    case 'open':
      closeTrayPanel()
      deps?.showWindow()
      return
    case 'quit':
      closeTrayPanel()
      deps?.quit()
      return
    case 'unlock':
      closeTrayPanel()
      requestUnlock()
      return
    case 'theme-reset':
      closeTrayPanel()
      requestThemeReset()
      return
    case 'toggle':
      if (knownRule(cmd.id)) toggleTunnel(cmd.id, service.isRunning(cmd.id))
      return
    case 'pin':
      if (knownRule(cmd.id)) togglePin(cmd.id)
      return
    case 'stop-all':
      service.stopAll()
      return
    case 'start-all': {
      const rules = rulesOrNull()
      if (rules) startMany(trayStartAllTargets(rules, service.states()))
      return
    }
    case 'restart-all': {
      const rules = rulesOrNull()
      if (!rules) return
      const ids = trayRestartAllTargets(rules, service.states())
      for (const id of ids) service.stop(id)
      setTimeout(() => startMany(ids), RESTART_GAP_MS)
      return
    }
  }
}

/** Chuột phải icon khay: panel tự vẽ; dựng hỏng thì rơi về menu gốc (đường duy nhất để Thoát khi cửa sổ ẩn). */
function openMenu(): void {
  if (!tray || tray.isDestroyed()) return
  if (isTrayPanelOpen()) {
    closeTrayPanel()
    return
  }
  const opened = openTrayPanel({
    theme: prefs.theme ?? 'dark',
    lang: prefs.language,
    state: panelState(),
    onCommand: (cmd) => {
      if (cmd.cmd !== 'close') runPanelCommand(cmd)
    }
  })
  if (!opened) tray.popUpContextMenu(buildMenu())
}

/** Dựng lại tooltip + menu (Linux: gán menu tĩnh vì AppIndicator không phát sự kiện click). */
function refresh(): void {
  if (!tray || tray.isDestroyed()) return
  tray.setToolTip(trayTooltip(rulesOrNull(), getTunnelService().states(), prefs.language))
  if (process.platform === 'linux') tray.setContextMenu(buildMenu())
  else if (isTrayPanelOpen()) updateTrayPanel(panelState())
}

export function createTray(d: TrayDeps): void {
  deps = d
  const image = trayImage()
  if (image.isEmpty()) {
    // Thiếu icon (build lỗi) → không có khay; `shouldHideOnClose` trả false nên ✕ vẫn thoát như cũ,
    // không được để user "đóng cửa sổ mà không có đường quay lại".
    console.error('[tray] icon not found — tray disabled')
    return
  }
  tray = new Tray(image)
  // Windows/mac: dựng menu MỚI ngay lúc bấm để trạng thái tunnel luôn tươi (không setContextMenu,
  // nếu không Windows tự mở menu cũ song song với menu ta popup).
  tray.on('right-click', () => openMenu())
  tray.on('click', () => {
    if (process.platform === 'darwin') openMenu()
    else {
      closeTrayPanel()
      deps?.showWindow()
    }
  })
  tray.on('double-click', () => deps?.showWindow())

  getTunnelService().on('state', refresh)
  onTunnelRulesChanged(refresh)
  ipcMain.on(IPC.APP_TRAY_PREFS, (_event, next: TrayPrefsDto) => {
    prefs = {
      closeToTray: typeof next?.closeToTray === 'boolean' ? next.closeToTray : prefs.closeToTray,
      language: next?.language === 'en' || next?.language === 'ja' || next?.language === 'vi' ? next.language : prefs.language,
      pinnedTunnelIds: Array.isArray(next?.pinnedTunnelIds)
        ? next.pinnedTunnelIds.filter((x): x is string => typeof x === 'string')
        : prefs.pinnedTunnelIds,
      theme: next?.theme === 'light' || next?.theme === 'neon' || next?.theme === 'dark' ? next.theme : prefs.theme
    }
    refresh()
  })
  refresh()
}

/** Ngôn ngữ giao diện renderer đang dùng (renderer đẩy lên cùng tuỳ chọn khay). Plugin v2 đọc qua `app.info`. */
export function uiLanguage(): 'vi' | 'en' | 'ja' {
  return prefs.language
}

/** ✕ cửa sổ chính có nên ẩn thay vì đóng không: cần user bật tuỳ chọn VÀ khay đang thật sự tồn tại. */
export function shouldHideOnClose(): boolean {
  return prefs.closeToTray && tray !== null && !tray.isDestroyed()
}

/** Lần ẩn ĐẦU trong mỗi phiên: một thông báo nói app còn chạy và thoát ở đâu — kẻo tưởng đã tắt. */
export function notifyHiddenOnce(): void {
  if (hiddenNoticeShown) return
  hiddenNoticeShown = true
  const s = trayStrings(prefs.language)
  // Popup tự vẽ (icon + màu theme của app); dựng hỏng thì rơi về toast của hệ điều hành
  const shown = showTrayNotice({
    theme: prefs.theme ?? 'dark',
    lang: prefs.language,
    appName: 'Infra Companion',
    title: s.hiddenTitle,
    body: s.hiddenBody,
    labels: { pin: s.noticePin, unpin: s.noticeUnpin, close: s.noticeClose, open: s.noticeOpen },
    autoCloseMs: 9000,
    onOpen: () => deps?.showWindow()
  })
  if (shown || !Notification.isSupported()) return
  const n = new Notification({ title: s.hiddenTitle, body: s.hiddenBody, silent: true })
  n.on('click', () => deps?.showWindow())
  n.show()
}
