import { BrowserWindow } from 'electron'
import { IPC } from '@infra/shared'
import { recordEvent } from './events'

/** Tách khỏi `aiSkills.ts` để `mcp.ts` dùng được mà không thành vòng import. */

/** Báo mọi cửa sổ: danh sách skill / đề xuất vừa đổi. */
export function notifySkillsChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(IPC.AI_SKILLS_CHANGED)
  }
}

/** Ghi vào trung tâm thông báo. events.db KHÔNG mã hoá: chỉ ghi số đề xuất, không ghi tên hay nội dung skill. */
export function recordSkillProposals(count: number): void {
  recordEvent({
    kind: 'info',
    source: 'app',
    severity: 'info',
    hostId: null,
    title: `AI soạn ${count} đề xuất kỹ năng, chờ bạn duyệt`,
    detail: 'Mở Kỹ năng AI để xem thay đổi và chấp nhận hoặc bỏ. Không có gì được áp dụng khi chưa duyệt.'
  })
}
