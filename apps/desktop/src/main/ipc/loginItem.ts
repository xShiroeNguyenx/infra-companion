import { app, ipcMain } from 'electron'
import { IPC, type LoginItemDto } from '@infra/shared'

/**
 * Settings → Ứng dụng → "Khởi động cùng hệ thống".
 *
 * Nguồn sự thật là hệ điều hành (`getLoginItemSettings`), không phải localStorage: user có thể
 * tắt mục này trong Task Manager → Startup, và app phải hiện đúng điều đó.
 *
 * `setLoginItemSettings` không báo lỗi khi thất bại (vd bị chính sách máy chặn), nên sau khi đặt
 * luôn đọc lại và trả về trạng thái THẬT — renderer so với giá trị muốn đặt để báo cho user.
 */
function readState(): LoginItemDto {
  // Bản chạy từ `pnpm dev` là electron.exe trần: đăng ký nó thì lần đăng nhập sau mở ra một
  // cửa sổ Electron trống, không phải app. Linux không có API này.
  if (!app.isPackaged) return { supported: false, reason: 'dev', openAtLogin: false }
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return { supported: false, reason: 'platform', openAtLogin: false }
  }
  return { supported: true, openAtLogin: app.getLoginItemSettings().openAtLogin }
}

export function registerLoginItemIpc(): void {
  ipcMain.handle(IPC.APP_LOGIN_ITEM_GET, () => readState())
  ipcMain.handle(IPC.APP_LOGIN_ITEM_SET, (_event, on: unknown) => {
    const state = readState()
    if (!state.supported || typeof on !== 'boolean') return state
    app.setLoginItemSettings({ openAtLogin: on })
    return readState()
  })
}
