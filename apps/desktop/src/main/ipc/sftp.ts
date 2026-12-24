import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import {
  SESSION_CLOSED_MESSAGE,
  SftpService,
  TransferQueue,
  planExecAsLoginUser,
  planSftpExecFromLoginSteps,
  type PlannedTransfer
} from '@infra/core'
import {
  IPC,
  archiveFailureMessage,
  archiveFormatOf,
  extractToolOf,
  planCompress,
  planExtract,
  type ArchivePlan,
  type FileEntryDto,
  type SftpOpenResponse,
  type TransferEnqueueResult
} from '@infra/shared'
import { getVault, touchActivity } from './vault'
import { recordDailyActivity } from './dailyReport'
import { makeHostKeyVerifier, prepareConnection } from './connection'

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

/** SFTP + thao tác file system local cho pane trái. Trả về hàm dispose. */
export function registerSftpIpc(): () => void {
  const service = new SftpService()
  /** sessionId → các file local đang được watch cho edit-with-editor */
  const editWatchers = new Map<string, string[]>()

  // Mọi lượt truyền của màn SFTP đi qua MỘT hàng đợi: nó giới hạn số file chạy song song trên
  // mỗi phiên, tự thử lại lỗi tạm và đo tốc độ. Service chỉ còn lo truyền từng file.
  const queue = new TransferQueue({
    run: (job, onProgress) =>
      service.transferFile(
        job.sessionId,
        job.kind === 'download' ? 'download' : 'upload',
        job.source,
        job.target,
        onProgress
      )
  })
  queue.on('change', (snapshot) => broadcast(IPC.SFTP_QUEUE_EVENT, snapshot))

  /** Quét xong thì báo số file mới vào hàng và số file bị bỏ qua vì đã nằm sẵn trong hàng. */
  async function enqueue(
    sessionId: string,
    kind: 'download' | 'upload',
    plan: (add: (file: PlannedTransfer) => void) => Promise<void>
  ): Promise<TransferEnqueueResult> {
    const result: TransferEnqueueResult = { queued: 0, duplicates: 0 }
    await plan((file) => {
      if (queue.add({ sessionId, kind, ...file }).duplicate) result.duplicates += 1
      else result.queued += 1
    })
    return result
  }

  /**
   * Login script của từng phiên (đã có đủ secret) — cần để chạy lệnh nén/giải nén ở đúng máy
   * và đúng user mà phiên SFTP đang đứng. Chỉ nằm trong main, xoá khi phiên đóng.
   */
  const sessionLoginSteps = new Map<string, { send: string; secret?: boolean }[]>()

  /** Nén/giải nén có thể chạy lâu với thư mục lớn; quá mốc này thì ngừng chờ và báo rõ. */
  const ARCHIVE_TIMEOUT_MS = 30 * 60_000

  /** Chạy một kế hoạch nén/giải nén trên server; lỗi thì ném câu nói được nguyên nhân. */
  async function runArchivePlan(sessionId: string, plan: ArchivePlan, tool: 'tar' | 'unzip'): Promise<string> {
    const steps = sessionLoginSteps.get(sessionId) ?? []
    const exec = planExecAsLoginUser(steps, plan.command) ?? { command: plan.command, passwords: [] }
    const result = await service.exec(sessionId, exec, ARCHIVE_TIMEOUT_MS)
    // Mã thoát là thứ DUY NHẤT nói lệnh có thành công không — kênh exec đóng êm cả khi tar lỗi
    if (result.code !== 0) throw new Error(archiveFailureMessage(tool, result.code, result.stderr))
    return plan.output
  }

  service.on('closed', (sessionId) => {
    stopWatchers(sessionId)
    sessionLoginSteps.delete(sessionId)
    queue.closeSession(sessionId, SESSION_CLOSED_MESSAGE)
    broadcast(IPC.TERM_EXIT, { sessionId, exitCode: null, reason: 'Phiên SFTP đã đóng' })
  })

  function stopWatchers(sessionId: string): void {
    for (const file of editWatchers.get(sessionId) ?? []) {
      fs.unwatchFile(file)
    }
    editWatchers.delete(sessionId)
  }

  ipcMain.handle(IPC.SFTP_OPEN, async (event, hostId: string): Promise<SftpOpenResponse> => {
    touchActivity()
    const host = getVault().getHost(hostId)
    if (!host) throw new Error('Host không tồn tại')
    recordDailyActivity('sftp', { hostIds: [hostId] })
    const prepared = await prepareConnection(event.sender, hostId)
    // Host dùng login script kiểu "ssh <đích>" → SFTP đi qua exec `ssh -s sftp` trên gate
    const viaExec = planSftpExecFromLoginSteps(prepared.loginSteps) ?? undefined
    const { sessionId, home } = await service.open(
      prepared.chain,
      makeHostKeyVerifier(event.sender),
      viaExec
    )
    sessionLoginSteps.set(sessionId, prepared.loginSteps)
    return { sessionId, title: `SFTP — ${prepared.title}`, home }
  })

  ipcMain.on(IPC.SFTP_CLOSE, (_event, sessionId: string) => {
    stopWatchers(sessionId)
    sessionLoginSteps.delete(sessionId)
    // service.close() tự gỡ phiên trước khi ngắt nên KHÔNG phát 'closed' — phải báo hàng đợi ở đây
    queue.closeSession(sessionId, SESSION_CLOSED_MESSAGE)
    service.close(sessionId)
  })

  ipcMain.handle(IPC.SFTP_LIST, (_event, sessionId: string, remotePath: string) => {
    touchActivity()
    return service.list(sessionId, remotePath)
  })

  ipcMain.handle(IPC.SFTP_HOME, (_event, sessionId: string) => service.realpath(sessionId, '.'))

  ipcMain.handle(IPC.SFTP_MKDIR, (_event, sessionId: string, remotePath: string) =>
    service.mkdir(sessionId, remotePath)
  )

  ipcMain.handle(IPC.SFTP_RENAME, (_event, sessionId: string, from: string, to: string) =>
    service.rename(sessionId, from, to)
  )

  ipcMain.handle(IPC.SFTP_DELETE, (_event, sessionId: string, remotePath: string, isDir: boolean) =>
    service.delete(sessionId, remotePath, isDir)
  )

  ipcMain.handle(IPC.SFTP_CHMOD, (_event, sessionId: string, remotePath: string, mode: string) =>
    service.chmod(sessionId, remotePath, mode)
  )

  ipcMain.handle(IPC.SFTP_DOWNLOAD, (_event, sessionId: string, remotePath: string, localDir: string) => {
    touchActivity()
    return enqueue(sessionId, 'download', (add) => service.planDownload(sessionId, remotePath, localDir, add))
  })

  ipcMain.handle(IPC.SFTP_UPLOAD, (_event, sessionId: string, localPath: string, remoteDir: string) => {
    touchActivity()
    return enqueue(sessionId, 'upload', (add) => service.planUpload(sessionId, localPath, remoteDir, add))
  })

  // Edit-with-local-editor: tải về temp, mở bằng app mặc định, tự upload khi file đổi
  ipcMain.handle(IPC.SFTP_EDIT, async (_event, sessionId: string, remotePath: string) => {
    touchActivity()
    const rawName = remotePath.split('/').pop() ?? 'file'
    // ".." hoặc "\" trong tên có thể trỏ localFile ra ngoài thư mục temp
    const fileName = rawName === '.' || rawName === '..' || rawName.includes('\\') || rawName === '' ? 'file' : rawName
    const localFile = path.join(app.getPath('temp'), 'infra-companion-edit', sessionId, fileName)
    const watched = editWatchers.get(sessionId) ?? []
    const alreadyWatched = watched.includes(localFile)
    await service.downloadFileTo(sessionId, remotePath, localFile)
    const openError = await shell.openPath(localFile)
    if (openError) throw new Error(`Không mở được editor: ${openError}`)
    if (alreadyWatched) return // edit lần 2 cùng file — watcher đã có, không đăng ký trùng
    fs.watchFile(localFile, { interval: 1_000 }, (current, previous) => {
      if (current.mtimeMs === previous.mtimeMs) return
      // Lưu liên tiếp trong lúc bản trước chưa lên xong thì hàng đợi tự bỏ lượt trùng; lỗi hiện
      // ngay trong danh sách transfer của phiên
      const size = current.size
      queue.add({
        sessionId,
        kind: 'edit-upload',
        source: localFile,
        target: remotePath,
        label: `${fileName} → ${remotePath}`,
        total: size
      })
    })
    watched.push(localFile)
    editWatchers.set(sessionId, watched)
  })

  // ---- Nén / giải nén ngay trên server (F31) ----
  // Tên đầu ra do main tự chọn từ danh sách thư mục VỪA đọc (không tin danh sách phía renderer,
  // nó có thể đã cũ) để không bao giờ trùng một thứ đang có.

  ipcMain.handle(IPC.SFTP_COMPRESS, async (_event, sessionId: string, dir: string, name: string) => {
    touchActivity()
    const existing = (await service.list(sessionId, dir)).map((entry) => entry.name)
    return runArchivePlan(sessionId, planCompress(dir, name, existing), 'tar')
  })

  ipcMain.handle(IPC.SFTP_EXTRACT, async (_event, sessionId: string, dir: string, name: string) => {
    touchActivity()
    const format = archiveFormatOf(name)
    if (!format) throw new Error(`Không phải file nén được hỗ trợ: ${name}`)
    const existing = (await service.list(sessionId, dir)).map((entry) => entry.name)
    return runArchivePlan(sessionId, planExtract(dir, name, existing), extractToolOf(format))
  })

  // ---- Hàng đợi truyền ----

  ipcMain.handle(IPC.SFTP_QUEUE_GET, () => queue.snapshot())
  ipcMain.handle(IPC.SFTP_QUEUE_RETRY, (_event, jobId: string) => {
    touchActivity()
    queue.retry(jobId)
  })
  ipcMain.handle(IPC.SFTP_QUEUE_RETRY_FAILED, (_event, sessionId: string) => {
    touchActivity()
    queue.retryFailed(sessionId)
  })
  ipcMain.handle(IPC.SFTP_QUEUE_REMOVE, (_event, jobId: string) => {
    queue.remove(jobId)
  })
  ipcMain.handle(IPC.SFTP_QUEUE_CLEAR_FINISHED, (_event, sessionId: string) => {
    queue.clearFinished(sessionId)
  })

  // ---- File system local (pane trái) ----

  ipcMain.handle(IPC.FS_ROOTS, async (): Promise<string[]> => {
    if (process.platform !== 'win32') return ['/']
    const roots: string[] = []
    for (let code = 65; code <= 90; code++) {
      const drive = `${String.fromCharCode(code)}:\\`
      if (fs.existsSync(drive)) roots.push(drive)
    }
    return roots
  })

  ipcMain.handle(IPC.FS_HOME, () => os.homedir())

  ipcMain.handle(IPC.FS_LIST, async (_event, dirPath: string): Promise<FileEntryDto[]> => {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true })
    const result: FileEntryDto[] = []
    for (const entry of entries) {
      let size = 0
      let mtimeMs = 0
      try {
        const stat = await fsp.stat(path.join(dirPath, entry.name))
        size = stat.size
        mtimeMs = stat.mtimeMs
      } catch {
        // file hệ thống không stat được — vẫn hiển thị
      }
      result.push({
        name: entry.name,
        kind: entry.isDirectory() ? 'dir' : entry.isSymbolicLink() ? 'symlink' : entry.isFile() ? 'file' : 'other',
        size,
        mtimeMs
      })
    }
    return result
  })

  ipcMain.handle(IPC.FS_MKDIR, (_event, dirPath: string) => fsp.mkdir(dirPath))

  ipcMain.handle(IPC.FS_RENAME, (_event, from: string, to: string) => fsp.rename(from, to))

  ipcMain.handle(IPC.FS_DELETE, (_event, target: string) => fsp.rm(target, { recursive: true, force: true }))

  return () => {
    for (const sessionId of [...editWatchers.keys()]) stopWatchers(sessionId)
    queue.dispose()
    sessionLoginSteps.clear()
    service.closeAll()
  }
}
