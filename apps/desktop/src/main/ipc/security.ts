import { ipcMain, type WebContents } from 'electron'
import { SECURITY_COMMAND, buildScan, describeExecFailure, execOnce } from '@infra/core'
import { IPC, type SecurityProgressDto, type SecurityScanDto } from '@infra/shared'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { touchActivity } from './vault'

/**
 * F38 — Kiểm an ninh nhanh cả fleet. MỘT lệnh chỉ-đọc mỗi host qua kênh exec riêng (xuyên
 * login-script), parse thành danh sách việc cần làm. Không lệnh ghi nào chạy trên host, và kết
 * quả KHÔNG lưu đĩa: nó là ảnh chụp lúc quét, để trong phiên là đủ — lưu lại chỉ tạo thêm một
 * file chứa "máy nào đang hở cổng gì", đúng thứ không nên nằm sẵn trên máy.
 */
const CONCURRENCY = 4
const EXEC_TIMEOUT_MS = 60_000
/**
 * Trần CỨNG cho cả một máy, tính từ lúc bắt đầu nối. `EXEC_TIMEOUT_MS` chỉ phủ lệnh exec; còn bước
 * dựng kết nối (hộp hỏi host key, mật khẩu, TOTP, login script) có thể treo vô hạn — và khi đó cả
 * lượt quét treo theo, nút Quét xám mãi. Quá trần thì coi máy đó là lỗi và đi tiếp.
 */
const HOST_HARD_TIMEOUT_MS = 120_000

/** Lượt quét đang chạy → hàm dừng nó. */
const running = new Map<string, () => void>()

function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(onTimeout()), ms)
    work.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e))
    )
  })
}

async function scanOne(sender: WebContents, hostId: string): Promise<SecurityScanDto> {
  const now = Date.now()
  try {
    const prepared = await prepareConnection(sender, hostId)
    const res = await execOnce(prepared.chain, SECURITY_COMMAND, makeHostKeyVerifier(sender), {
      loginSteps: prepared.loginSteps,
      timeoutMs: EXEC_TIMEOUT_MS
    })
    // Lệnh gồm nhiều mục, mục nào thiếu quyền thì rỗng — có dấu `@@` là đã chạy được
    if (!res.stdout.includes('@@')) {
      return { hostId, collectedAt: now, ok: false, error: describeExecFailure(res.stderr) ?? describeExecFailure(res.error) ?? res.error ?? res.stderr.trim() ?? 'không chạy được lệnh', score: 0, findings: [] }
    }
    return buildScan(hostId, res.stdout, now)
  } catch (error) {
    return { hostId, collectedAt: now, ok: false, error: error instanceof Error ? error.message : String(error), score: 0, findings: [] }
  }
}

export function registerSecurityIpc(): void {
  ipcMain.handle(IPC.SECURITY_CANCEL, (_event, scanId: string): void => {
    running.get(scanId)?.()
  })

  ipcMain.handle(IPC.SECURITY_SCAN, async (event, hostIds: string[], scanId?: string): Promise<SecurityScanDto[]> => {
    touchActivity()
    const ids = Array.isArray(hostIds) ? hostIds.filter((x): x is string => typeof x === 'string') : []
    const results: SecurityScanDto[] = []
    let done = 0
    let cancelled = false
    const queue = [...ids]
    const worker = async (): Promise<void> => {
      for (;;) {
        const hostId = queue.shift()
        if (hostId === undefined || cancelled) return
        const result = await withTimeout(scanOne(event.sender, hostId), HOST_HARD_TIMEOUT_MS, () => ({
          hostId,
          collectedAt: Date.now(),
          ok: false,
          error: 'quá thời gian chờ (kết nối không hoàn tất — đang chờ hộp xác nhận hoặc máy không phản hồi?)',
          score: 0,
          findings: []
        }))
        // Máy xong SAU khi bị dừng: bỏ kết quả, không để nó chen vào danh sách đã trả về
        if (cancelled) return
        results.push(result)
        done += 1
        const progress: SecurityProgressDto = { scanId, hostId, done, total: ids.length }
        if (!event.sender.isDestroyed()) event.sender.send(IPC.SECURITY_PROGRESS, progress)
      }
    }
    // Dừng = trả NGAY phần đã có; các máy đang nối dở tự chạy nốt trong nền rồi bị bỏ kết quả
    const stopped = new Promise<void>((resolve) => {
      if (scanId) running.set(scanId, () => ((cancelled = true), (queue.length = 0), resolve()))
    })
    try {
      await Promise.race([Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker)), stopped])
    } finally {
      if (scanId) running.delete(scanId)
    }
    return [...results]
  })
}
