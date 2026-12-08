import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { EventStore } from '@infra/core'
import { IPC, type AppEventDto, type AppEventInput, type AppEventQuery, type MarkerInput, type TriggerEventInput } from '@infra/shared'
import { overlayOnEvent } from '../overlay'

/**
 * Trung tâm thông báo + đánh dấu sự kiện — phần main.
 *
 * `recordEvent()` là lối ghi DUY NHẤT: monitoring (ipc/monitor.ts), replication, uptime watcher,
 * tunnel và theo dõi URL đều gọi nó, rồi nó bắn `EVENTS_NEW` tới mọi cửa sổ. Nhờ đó renderer chỉ
 * đăng ký một listener là biết mọi chuyện, và biểu đồ vẽ được cả alert lẫn marker của user từ
 * cùng một kho. Store mở lười (lần ghi/đọc đầu) và đóng lúc thoát.
 */

let store: EventStore | null = null

export function getEventStore(): EventStore {
  store ??= new EventStore(join(app.getPath('userData'), 'events.db'))
  return store
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

const listeners = new Set<(event: AppEventDto) => void>()

/** Nghe mọi sự kiện vừa ghi — điện thoại nhận báo động ngay mà không phải hỏi lại liên tục. */
export function onAppEvent(listener: (event: AppEventDto) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Ghi một sự kiện + báo mọi cửa sổ. Không bao giờ ném: lỗi ghi sổ không được phép làm hỏng alert thật. */
export function recordEvent(input: AppEventInput): AppEventDto | null {
  try {
    const dto = getEventStore().add(input)
    broadcast(IPC.EVENTS_NEW, dto)
    // Nhân vật ngoài desktop khi app đang ở khay (F70) — tự quyết có nói hay không, không ném
    overlayOnEvent(dto)
    for (const listener of listeners) {
      try {
        listener(dto)
      } catch (error) {
        console.error('[events] listener failed:', error instanceof Error ? error.message : error)
      }
    }
    return dto
  } catch (error) {
    console.error('[events] cannot record event:', error instanceof Error ? error.message : error)
    return null
  }
}

function notifyChanged(): void {
  try {
    broadcast(IPC.EVENTS_CHANGED, getEventStore().unreadCount())
  } catch {
    /* store lỗi — renderer giữ số cũ */
  }
}

export function registerEventsIpc(): () => void {
  ipcMain.handle(IPC.EVENTS_LIST, (_e, query?: AppEventQuery) => getEventStore().list(query ?? {}))
  ipcMain.handle(IPC.EVENTS_UNREAD, () => getEventStore().unreadCount())
  ipcMain.handle(IPC.EVENTS_ACK, (_e, id: number) => {
    getEventStore().ack(Number(id))
    notifyChanged()
  })
  ipcMain.handle(IPC.EVENTS_ACK_ALL, () => {
    getEventStore().ackAll()
    notifyChanged()
  })
  ipcMain.handle(IPC.EVENTS_DELETE, (_e, id: number) => {
    getEventStore().remove(Number(id))
    notifyChanged()
  })
  ipcMain.handle(IPC.EVENTS_ADD_MARKER, (_e, input: MarkerInput) => {
    const title = String(input?.title ?? '').trim()
    if (!title) return null
    return recordEvent({
      kind: 'marker',
      source: 'user',
      severity: 'info',
      hostId: input.hostId ?? null,
      title: title.slice(0, 200),
      ts: typeof input.ts === 'number' && Number.isFinite(input.ts) ? input.ts : undefined
    })
  })
  // F25 — mẫu báo động khớp output terminal. Renderer đã tự hạ nhiệt (1 lần/phút/mẫu/pane);
  // ở đây chỉ kiểm kiểu và cắt độ dài, vì đây vẫn là dữ liệu từ renderer.
  ipcMain.handle(IPC.EVENTS_ADD_TRIGGER, (_e, input: TriggerEventInput) => {
    const title = String(input?.title ?? '').trim()
    if (!title) return null
    return recordEvent({
      kind: 'alert',
      source: 'terminal',
      severity: 'warning',
      hostId: typeof input.hostId === 'string' && input.hostId !== '' ? input.hostId : null,
      title: title.slice(0, 200)
    })
  })
  ipcMain.handle(IPC.EVENTS_TIMELINE, (_e, hostId: string | null, fromTs: number, toTs: number) =>
    getEventStore().timeline(hostId ?? null, Number(fromTs), Number(toTs))
  )
  return () => {
    store?.close()
    store = null
  }
}
