/**
 * Định tuyến output terminal từ main process về đúng xterm instance.
 * Chỉ đăng ký MỘT listener IPC toàn cục; dữ liệu đến trước khi terminal mount
 * (giữa create và xterm.open) được buffer lại và flush khi subscribe.
 */
type DataHandler = (data: string) => void

const handlers = new Map<string, DataHandler>()
const pending = new Map<string, string[]>()
let busStarted = false

function ensureBus(): void {
  if (busStarted) return
  busStarted = true
  window.infra.terminal.onData((event) => {
    const handler = handlers.get(event.sessionId)
    if (handler) {
      handler(event.data)
    } else {
      const queue = pending.get(event.sessionId) ?? []
      queue.push(event.data)
      pending.set(event.sessionId, queue)
    }
  })
}

export function subscribeTermData(sessionId: string, handler: DataHandler): () => void {
  ensureBus()
  handlers.set(sessionId, handler)
  const queued = pending.get(sessionId)
  if (queued) {
    pending.delete(sessionId)
    for (const chunk of queued) handler(chunk)
  }
  return () => {
    handlers.delete(sessionId)
  }
}

export function clearTermSession(sessionId: string): void {
  handlers.delete(sessionId)
  pending.delete(sessionId)
  snapshots.delete(sessionId)
}

/**
 * Ảnh chụp buffer xterm (chuỗi serialize) — khôi phục scrollback khi pane bị
 * remount lúc gộp/tách tab (React không reparent được cây con giữa 2 tab).
 */
const snapshots = new Map<string, string>()

export function saveTermSnapshot(sessionId: string, data: string): void {
  snapshots.set(sessionId, data)
}

/** Lấy và xoá snapshot (chỉ dùng 1 lần cho lần mount kế tiếp). */
export function takeTermSnapshot(sessionId: string): string | undefined {
  const snapshot = snapshots.get(sessionId)
  snapshots.delete(sessionId)
  return snapshot
}

/**
 * Đọc chữ đang có trong terminal của một phiên — Trợ lý AI dùng để gửi kèm "vài chục dòng cuối"
 * khi user bật tuỳ chọn đó. Pane đăng ký lúc mount, gỡ lúc unmount; phiên không có pane đang
 * hiện (tab đã đóng) thì không đọc được, trả `null`.
 */
type TermReader = (maxLines: number) => string
const readers = new Map<string, TermReader>()

export function registerTermReader(sessionId: string, reader: TermReader): () => void {
  readers.set(sessionId, reader)
  return () => {
    if (readers.get(sessionId) === reader) readers.delete(sessionId)
  }
}

export function readTermTail(sessionId: string, maxLines: number): string | null {
  return readers.get(sessionId)?.(maxLines) ?? null
}

/** Đủ phần của xterm `Terminal` để đọc buffer — không kéo cả kiểu của xterm vào đây. */
interface BufferSource {
  buffer: {
    active: {
      baseY: number
      cursorY: number
      getLine(row: number): { translateToString(trimRight?: boolean): string; isWrapped: boolean } | undefined
    }
  }
}

/**
 * `maxLines` dòng cuối tính tới dòng con trỏ, nối lại các dòng bị wrap (một dòng log dài tràn
 * ba hàng là MỘT dòng), bỏ dòng trống cuối.
 */
export function readBufferTail(term: BufferSource, maxLines: number): string {
  const buf = term.buffer.active
  const last = buf.baseY + buf.cursorY
  const lines: string[] = []
  // Đọc dư hàng để còn chỗ nối wrap; đủ `maxLines` dòng logic thì thôi
  for (let row = last; row >= 0 && lines.length <= maxLines; row--) {
    let text = buf.getLine(row)?.translateToString(true) ?? ''
    while (row > 0 && buf.getLine(row)?.isWrapped) {
      row--
      text = (buf.getLine(row)?.translateToString(false) ?? '') + text
    }
    lines.unshift(text.replace(/\s+$/, ''))
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.slice(-maxLines).join('\n')
}
