import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import type { Client, SFTPWrapper } from 'ssh2'
import type { FileEntryDto, TransferEvent } from '@infra/shared'
import { establishChain, type ChainEndpoint } from '../connection/establish'
import { stripPasswordPrompts, type LoginExecPlan } from '../connection/loginScript'
import { feedLoginPasswords } from '../connection/passwordFeed'
import type { HostKeyVerifier } from '../connection/types'
import { openSftpOverExec } from './sftpOverExec'
import { SESSION_CLOSED_CODE } from './transferQueue'

export const SESSION_CLOSED_MESSAGE = 'Phiên SFTP đã đóng'

/** Số ký tự cuối của stdout/stderr giữ lại từ một lệnh `exec`. */
const EXEC_OUTPUT_KEEP = 16_384

/** Một file đã quét xong, sẵn sàng vào hàng đợi truyền. */
export interface PlannedTransfer {
  /** Đường dẫn nguồn (remote nếu download, local nếu upload). */
  source: string
  /** Đường dẫn đích đầy đủ của file. */
  target: string
  label: string
  total: number
}

export interface SftpServiceEvents {
  transfer: [TransferEvent]
  closed: [sessionId: string]
}

interface SftpSession {
  id: string
  client: Client
  sftp: SFTPWrapper
  closeChain: () => void
}

/** Quản lý các phiên SFTP (mỗi phiên 1 kết nối SSH riêng, đi qua jump chain nếu có). */
export class SftpService extends EventEmitter<SftpServiceEvents> {
  private readonly sessions = new Map<string, SftpSession>()

  /**
   * @param viaExec nếu có: mở SFTP của máy nội bộ bằng cách exec lệnh này (build bởi
   *   planSftpExecFromLoginSteps, vd `ssh <opts> <đích> -s sftp`) trên máy cuối của chain
   *   (gate) — dùng cho host chỉ vào được khi đứng trên gate.
   */
  async open(
    chain: ChainEndpoint[],
    verifyHostKey: HostKeyVerifier,
    viaExec?: LoginExecPlan
  ): Promise<{ sessionId: string; home: string }> {
    const { client, closeAll } = await establishChain(chain, verifyHostKey)
    const id = randomUUID()
    try {
      const sftp = viaExec
        ? await openSftpOverExec(client, viaExec)
        : await new Promise<SFTPWrapper>((resolve, reject) => {
            client.sftp((error, wrapper) => (error ? reject(error) : resolve(wrapper)))
          })
      const session: SftpSession = { id, client, sftp, closeChain: closeAll }
      this.sessions.set(id, session)
      const cleanup = (): void => {
        if (this.sessions.delete(id)) this.emit('closed', id)
      }
      client.on('close', cleanup)
      // kênh SFTP chết riêng (viaExec: ssh nội bộ đứt nhưng gate còn sống) → vẫn phải dọn session
      sftp.on('close', cleanup)
      const home = await this.realpath(id, '.')
      return { sessionId: id, home }
    } catch (error) {
      // mở SFTP/realpath fail sau khi chain đã nối — phải đóng chain, không thì leak kết nối
      this.sessions.delete(id)
      closeAll()
      throw error
    }
  }

  close(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    this.sessions.delete(sessionId)
    session.closeChain()
  }

  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id)
  }

  realpath(sessionId: string, remotePath: string): Promise<string> {
    const { sftp } = this.require(sessionId)
    return new Promise((resolve, reject) => {
      sftp.realpath(remotePath, (error, resolved) => (error ? reject(error) : resolve(resolved)))
    })
  }

  list(sessionId: string, remotePath: string): Promise<FileEntryDto[]> {
    const { sftp } = this.require(sessionId)
    return new Promise((resolve, reject) => {
      sftp.readdir(remotePath, (error, entries) => {
        if (error) return reject(error)
        resolve(
          entries
            // OpenSSH trả cả "." và ".." — phải loại, không thì delete/download đệ quy leo lên thư mục cha
            .filter((entry) => entry.filename !== '.' && entry.filename !== '..')
            .map((entry) => {
              const mode = entry.attrs.mode ?? 0
              return {
                name: entry.filename,
                kind: kindFromMode(mode),
                size: entry.attrs.size ?? 0,
                mtimeMs: (entry.attrs.mtime ?? 0) * 1000,
                mode: (mode & 0o7777).toString(8).padStart(3, '0')
              }
            })
        )
      })
    })
  }

  mkdir(sessionId: string, remotePath: string): Promise<void> {
    const { sftp } = this.require(sessionId)
    return new Promise((resolve, reject) => {
      sftp.mkdir(remotePath, (error) => (error ? reject(error) : resolve()))
    })
  }

  rename(sessionId: string, from: string, to: string): Promise<void> {
    const { sftp } = this.require(sessionId)
    return new Promise((resolve, reject) => {
      sftp.rename(from, to, (error) => (error ? reject(error) : resolve()))
    })
  }

  chmod(sessionId: string, remotePath: string, mode: string): Promise<void> {
    const { sftp } = this.require(sessionId)
    // parseInt('79', 8) trả 7 chứ không NaN — phải validate cả chuỗi
    if (!/^[0-7]{3,4}$/.test(mode.trim())) return Promise.reject(new Error('Mode phải là số octal, vd 755'))
    const parsed = Number.parseInt(mode.trim(), 8)
    return new Promise((resolve, reject) => {
      sftp.chmod(remotePath, parsed, (error) => (error ? reject(error) : resolve()))
    })
  }

  async delete(sessionId: string, remotePath: string, isDir: boolean): Promise<void> {
    const { sftp } = this.require(sessionId)
    if (!isDir) {
      return new Promise((resolve, reject) => {
        sftp.unlink(remotePath, (error) => (error ? reject(error) : resolve()))
      })
    }
    // Xoá đệ quy thư mục
    const entries = await this.list(sessionId, remotePath)
    for (const entry of entries) {
      await this.delete(sessionId, joinRemote(remotePath, entry.name), entry.kind === 'dir')
    }
    return new Promise((resolve, reject) => {
      sftp.rmdir(remotePath, (error) => (error ? reject(error) : resolve()))
    })
  }

  /**
   * Quét một file/thư mục remote thành danh sách FILE cần tải về `localDir`, gọi `add` cho từng
   * file ngay khi thấy (hàng đợi bắt đầu truyền trong lúc còn đang quét). Thư mục local được
   * tạo luôn ở bước này, nên thư mục rỗng vẫn hiện ra ở đích dù không có file nào để truyền.
   */
  async planDownload(
    sessionId: string,
    remotePath: string,
    localDir: string,
    add: (file: PlannedTransfer) => void
  ): Promise<void> {
    const stat = await this.stat(sessionId, remotePath)
    await this.planDownloadEntry(sessionId, remotePath, stat.kind, stat.size, localDir, add)
  }

  private async planDownloadEntry(
    sessionId: string,
    remotePath: string,
    kind: FileEntryDto['kind'],
    size: number,
    localDir: string,
    add: (file: PlannedTransfer) => void
  ): Promise<void> {
    // Tên file Linux hợp lệ có thể chứa "\" — trên Windows path.join coi đó là separator
    // → server độc có thể ghi file RA NGOÀI thư mục download. Phải chặn trước khi ghi.
    const entryName = safeLocalName(baseName(remotePath))
    if (kind === 'symlink') {
      // readdir trả lstat: phải stat theo link mới biết nó trỏ tới file hay thư mục
      const target = await this.stat(sessionId, remotePath)
      return this.planDownloadEntry(sessionId, remotePath, target.kind, target.size, localDir, add)
    }
    if (kind === 'dir') {
      const localTarget = path.join(localDir, entryName)
      await fsp.mkdir(localTarget, { recursive: true })
      for (const entry of await this.list(sessionId, remotePath)) {
        await this.planDownloadEntry(sessionId, joinRemote(remotePath, entry.name), entry.kind, entry.size, localTarget, add)
      }
      return
    }
    // socket, fifo, thiết bị: không phải thứ tải về được
    if (kind !== 'file') return
    add({
      source: remotePath,
      target: path.join(localDir, entryName),
      label: `${entryName} ← ${remotePath}`,
      total: size
    })
  }

  /** Như `planDownload` nhưng theo chiều local → remote; thư mục remote được tạo ở bước này. */
  async planUpload(
    sessionId: string,
    localPath: string,
    remoteDir: string,
    add: (file: PlannedTransfer) => void
  ): Promise<void> {
    const entryName = path.basename(localPath)
    const stat = await fsp.stat(localPath)
    const remoteTarget = joinRemote(remoteDir, entryName)
    if (stat.isDirectory()) {
      await this.mkdirIgnoreExists(sessionId, remoteTarget)
      for (const child of await fsp.readdir(localPath)) {
        await this.planUpload(sessionId, path.join(localPath, child), remoteTarget, add)
      }
      return
    }
    if (!stat.isFile()) return
    add({ source: localPath, target: remoteTarget, label: `${entryName} → ${remoteDir}`, total: stat.size })
  }

  /**
   * Truyền ĐÚNG MỘT file tới đường dẫn đích đầy đủ — đơn vị công việc của hàng đợi. Không tự
   * phát sự kiện: tiến độ đi qua `onProgress`, lỗi đi qua reject, hàng đợi lo phần còn lại.
   */
  transferFile(
    sessionId: string,
    direction: 'download' | 'upload',
    source: string,
    target: string,
    onProgress: (transferred: number) => void
  ): Promise<void> {
    const { sftp } = this.require(sessionId)
    return new Promise<void>((resolve, reject) => {
      const done = (error?: Error | null): void => (error ? reject(error) : resolve())
      const options = { step: (transferred: number) => onProgress(transferred) }
      if (direction === 'download') sftp.fastGet(source, target, options, done)
      else sftp.fastPut(source, target, options, done)
    })
  }

  /** Upload đè 1 file (dùng cho edit-with-local-editor). */
  async uploadFileTo(sessionId: string, localFile: string, remoteFile: string, kind: TransferEvent['kind'] = 'edit-upload'): Promise<void> {
    const { sftp } = this.require(sessionId)
    const stat = await fsp.stat(localFile)
    const transferId = randomUUID()
    await this.trackTransfer(transferId, kind, `${baseName(remoteFile)} → ${remoteFile}`, stat.size, (progress) => {
      return new Promise<void>((resolve, reject) => {
        sftp.fastPut(localFile, remoteFile, { step: (transferred) => progress(transferred) }, (error) =>
          error ? reject(error) : resolve()
        )
      })
    })
  }

  /** Tải 1 file remote về đúng đường dẫn local chỉ định (dùng cho edit). */
  async downloadFileTo(sessionId: string, remoteFile: string, localFile: string): Promise<void> {
    const { sftp } = this.require(sessionId)
    await fsp.mkdir(path.dirname(localFile), { recursive: true })
    await new Promise<void>((resolve, reject) => {
      sftp.fastGet(remoteFile, localFile, (error) => (error ? reject(error) : resolve()))
    })
  }

  /**
   * Chạy MỘT lệnh trên kết nối SSH của phiên (không mở kết nối mới, không hỏi lại mật khẩu) và
   * thu stdout/stderr/mã thoát. Với host vào bằng login script, kết nối này dừng ở gate — nơi
   * gọi phải bọc lệnh bằng `planExecAsLoginUser` trước (mật khẩu su/sudo đi kèm plan, nạp qua stdin).
   *
   * Quá `timeoutMs` thì đóng kênh và reject; lệnh trên server CÓ THỂ còn chạy tiếp (sshd không
   * luôn giết tiến trình con khi kênh đóng) — thông báo lỗi nói rõ điều đó.
   */
  exec(
    sessionId: string,
    plan: LoginExecPlan,
    timeoutMs: number
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const { client } = this.require(sessionId)
    return new Promise((resolve, reject) => {
      client.exec(plan.command, (error, stream) => {
        if (error) return reject(error)
        void feedLoginPasswords(stream, plan.passwords, { endStdin: true })
        let stdout = ''
        let stderr = ''
        let code: number | null = null
        let settled = false
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          stream.close()
          reject(new Error(`Quá ${Math.round(timeoutMs / 60_000)} phút chưa xong — đã ngừng chờ. Lệnh có thể vẫn đang chạy trên server.`))
        }, timeoutMs)
        // Giới hạn phần giữ lại: tar -v hay unzip không -q có thể in hàng trăm MB
        const keep = (current: string, chunk: Buffer): string => (current + chunk.toString('utf8')).slice(-EXEC_OUTPUT_KEEP)
        stream.on('data', (chunk: Buffer) => {
          stdout = keep(stdout, chunk)
        })
        stream.stderr.on('data', (chunk: Buffer) => {
          stderr = keep(stderr, chunk)
        })
        stream.on('exit', (exitCode: number | null) => {
          code = exitCode
        })
        stream.on('close', () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve({ code, stdout, stderr: stripPasswordPrompts(stderr) })
        })
      })
    })
  }

  async stat(sessionId: string, remotePath: string): Promise<{ kind: FileEntryDto['kind']; size: number }> {
    const { sftp } = this.require(sessionId)
    return new Promise((resolve, reject) => {
      sftp.stat(remotePath, (error, stats) => {
        if (error) return reject(error)
        // sftp.stat đi theo symlink nên isSymbolicLink() không bao giờ true ở đây —
        // giữ stat (không lstat) để download symlink-tới-thư-mục vẫn xử lý như thư mục
        resolve({
          kind: stats.isDirectory() ? 'dir' : 'file',
          size: stats.size ?? 0
        })
      })
    })
  }

  private async mkdirIgnoreExists(sessionId: string, remotePath: string): Promise<void> {
    try {
      await this.mkdir(sessionId, remotePath)
    } catch (error) {
      // chỉ nuốt lỗi khi thư mục đã tồn tại thật — permission denied phải nổi lên rõ ràng
      const existing = await this.stat(sessionId, remotePath).catch(() => null)
      if (!existing || existing.kind !== 'dir') throw error
    }
  }

  private async trackTransfer(
    id: string,
    kind: TransferEvent['kind'],
    label: string,
    total: number,
    run: (progress: (transferred: number) => void) => Promise<void>
  ): Promise<void> {
    let lastEmit = 0
    const emitProgress = (transferred: number, status: TransferEvent['status'], error?: string): void => {
      this.emit('transfer', { id, kind, label, transferred, total, status, error })
    }
    emitProgress(0, 'running')
    try {
      await run((transferred) => {
        const now = Date.now()
        if (now - lastEmit > 100) {
          lastEmit = now
          emitProgress(transferred, 'running')
        }
      })
      emitProgress(total, 'done')
    } catch (error) {
      emitProgress(0, 'error', error instanceof Error ? error.message : String(error))
      throw error
    }
  }

  private require(sessionId: string): SftpSession {
    const session = this.sessions.get(sessionId)
    // gắn mã để hàng đợi truyền biết thử lại trên phiên này là vô ích
    if (!session) throw Object.assign(new Error(SESSION_CLOSED_MESSAGE), { code: SESSION_CLOSED_CODE })
    return session
  }
}

function kindFromMode(mode: number): FileEntryDto['kind'] {
  const type = mode & fs.constants.S_IFMT
  if (type === fs.constants.S_IFDIR) return 'dir'
  if (type === fs.constants.S_IFLNK) return 'symlink'
  if (type === fs.constants.S_IFREG) return 'file'
  return 'other'
}

function joinRemote(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`
}

function baseName(remotePath: string): string {
  const idx = remotePath.lastIndexOf('/')
  return idx >= 0 ? remotePath.slice(idx + 1) : remotePath
}

/** Chặn tên remote có thể thoát khỏi thư mục đích khi ghi xuống máy local (Windows coi "\" là separator). */
function safeLocalName(name: string): string {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new Error(`Tên file remote không an toàn để ghi xuống máy: "${name}"`)
  }
  return name
}
