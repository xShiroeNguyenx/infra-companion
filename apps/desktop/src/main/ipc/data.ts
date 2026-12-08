import { readFile, writeFile } from 'node:fs/promises'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { detectShells } from '@infra/core'
import {
  IPC,
  buildSnippetFile,
  planSnippetImport,
  type GroupInput,
  type HostInput,
  type KeyImportInput,
  type ShellProfile,
  type SnippetFileResult,
  type SnippetInput
} from '@infra/shared'
import { getVault, touchActivity } from './vault'

let shellsPromise: Promise<ShellProfile[]> | null = null

export function loadShells(): Promise<ShellProfile[]> {
  return (shellsPromise ??= detectShells())
}

/** CRUD hosts/groups/keys/history — mọi handler đều reset đồng hồ auto-lock. */
export function registerDataIpc(): void {
  ipcMain.handle(IPC.SHELLS_LIST, () => loadShells())

  ipcMain.handle(IPC.GROUPS_LIST, () => {
    touchActivity()
    return getVault().listGroups()
  })
  ipcMain.handle(IPC.GROUPS_SAVE, (_e, input: GroupInput) => {
    touchActivity()
    return getVault().saveGroup(input)
  })
  ipcMain.handle(IPC.GROUPS_DELETE, (_e, id: string) => {
    touchActivity()
    getVault().deleteGroup(id)
  })

  ipcMain.handle(IPC.HOSTS_LIST, () => {
    touchActivity()
    return getVault().listHosts()
  })
  ipcMain.handle(IPC.HOSTS_SAVE, (_e, input: HostInput) => {
    touchActivity()
    return getVault().saveHost(input)
  })
  ipcMain.handle(IPC.HOSTS_DELETE, (_e, id: string) => {
    touchActivity()
    getVault().deleteHost(id)
  })

  ipcMain.handle(IPC.KEYS_LIST, () => {
    touchActivity()
    return getVault().listKeys()
  })
  ipcMain.handle(IPC.KEYS_GENERATE, (_e, label: string) => {
    touchActivity()
    return getVault().generateKey(label)
  })
  ipcMain.handle(IPC.KEYS_IMPORT, (_e, input: KeyImportInput) => {
    touchActivity()
    return getVault().importKey(input)
  })
  ipcMain.handle(IPC.KEYS_DELETE, (_e, id: string) => {
    touchActivity()
    getVault().deleteKey(id)
  })

  ipcMain.handle(IPC.HISTORY_LIST, (_e, limit?: number) => {
    touchActivity()
    return getVault().listHistory(limit)
  })

  ipcMain.handle(IPC.SNIPPETS_LIST, () => {
    touchActivity()
    return getVault().listSnippets()
  })
  ipcMain.handle(IPC.SNIPPETS_SAVE, (_e, input: SnippetInput) => {
    touchActivity()
    return getVault().saveSnippet(input)
  })
  ipcMain.handle(IPC.SNIPPETS_DELETE, (_e, id: string) => {
    touchActivity()
    getVault().deleteSnippet(id)
  })

  /*
   * Xuất/nhập snippet ra file JSON — cùng khuôn với lịch sử lệnh. File là CHỮ THƯỜNG (không mã hoá):
   * để người dùng tự mang sang máy khác. Panel nói rõ điều đó ở tooltip nút Xuất, vì script đôi
   * khi chứa thứ không nên nằm trong một file ai cũng đọc được.
   */
  ipcMain.handle(IPC.SNIPPETS_EXPORT, async (): Promise<SnippetFileResult> => {
    touchActivity()
    if (getVault().state() !== 'unlocked') return { ok: false, count: 0, reason: 'locked' }
    const snippets = getVault().listSnippets()
    if (snippets.length === 0) return { ok: false, count: 0, reason: 'empty' }
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: 'Export snippets',
      defaultPath: `infra-snippets-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    }
    const pick = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (pick.canceled || !pick.filePath) return { ok: false, count: 0, reason: 'canceled' }
    try {
      await writeFile(pick.filePath, buildSnippetFile(snippets, Date.now()), 'utf8')
      return { ok: true, count: snippets.length, path: pick.filePath }
    } catch (error) {
      return { ok: false, count: 0, reason: 'io', message: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(IPC.SNIPPETS_IMPORT, async (): Promise<SnippetFileResult> => {
    touchActivity()
    if (getVault().state() !== 'unlocked') return { ok: false, count: 0, reason: 'locked' }
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: 'Import snippets',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile' as const]
    }
    const pick = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (pick.canceled || pick.filePaths.length === 0) return { ok: false, count: 0, reason: 'canceled' }
    let raw: string
    try {
      raw = await readFile(pick.filePaths[0]!, 'utf8')
    } catch (error) {
      return { ok: false, count: 0, reason: 'io', message: error instanceof Error ? error.message : String(error) }
    }
    const plan = planSnippetImport(raw, getVault().listSnippets())
    if (!plan.ok) return { ok: false, count: 0, reason: plan.reason }
    // Ghi từng dòng: một dòng lỗi (vault vừa khoá giữa chừng…) không làm mất các dòng đã ghi
    let count = 0
    for (const input of plan.toAdd) {
      try {
        getVault().saveSnippet(input)
        count++
      } catch {
        break
      }
    }
    return { ok: true, count, duplicates: plan.duplicates, invalid: plan.invalid + (plan.toAdd.length - count), path: pick.filePaths[0] }
  })
}
