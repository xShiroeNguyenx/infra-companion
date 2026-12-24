import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { execOnce, type ExecOnceResult } from '@infra/core'
import {
  IPC,
  classifyDockerError,
  dockerActionCommand,
  dockerDiskCommand,
  dockerFollowCommand,
  dockerListCommand,
  dockerLogsCommand,
  parseDockerDisk,
  parseDockerList,
  type DockerActionDto,
  type DockerDiskResultDto,
  type DockerListResultDto,
  type HostExecResultDto,
  type LogTailStartResult
} from '@infra/shared'
import { startLogStream } from './logTail'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { touchActivity } from './vault'
import { recordDailyActivity } from './dailyReport'

/** Chạy 1 lệnh trên host qua kênh exec riêng (login-script aware) — cùng đường với F33/F34. */
async function runOnHost(event: IpcMainInvokeEvent, hostId: string, command: string, timeoutMs: number): Promise<ExecOnceResult> {
  touchActivity()
  const prepared = await prepareConnection(event.sender, hostId)
  return execOnce(prepared.chain, command, makeHostKeyVerifier(event.sender), {
    loginSteps: prepared.loginSteps,
    timeoutMs
  })
}

function refused(error: string): HostExecResultDto {
  return { ok: false, stdout: '', stderr: '', error }
}

function toExecDto(res: ExecOnceResult): HostExecResultDto {
  return { ok: res.status === 'done' && (res.code ?? 0) === 0, stdout: res.stdout, stderr: res.stderr, error: res.error }
}

/**
 * F06 — trình duyệt Docker. Mọi lệnh chạy qua kênh exec riêng như Processes/Services: không đụng
 * phiên terminal đang mở, xuyên được jump host và login script.
 *
 * Renderer KHÔNG gửi lệnh: nó gửi (host, container, hành động) và main dựng lệnh bằng các hàm
 * thuần ở `@infra/shared` — tên container qua `isDockerRef`, hành động qua whitelist — để kênh
 * này không thành generic-exec. start/stop/restart luôn đi sau hộp xác nhận ở renderer.
 */
export function registerDockerIpc(): void {
  ipcMain.handle(IPC.DOCKER_LIST, async (event, hostId: string, sudo: boolean): Promise<DockerListResultDto> => {
    recordDailyActivity('docker', { hostIds: [hostId] })
    // `docker stats --no-stream` lấy mẫu ~2 giây rồi mới in, nên trần thời gian rộng hơn F33/F34
    const res = await runOnHost(event, hostId, dockerListCommand(sudo === true), 45_000)
    if (res.status === 'error') return { ok: false, containers: [], error: res.error, errorCode: 'other' }
    const { containers, message, info, images, volumes, networks } = parseDockerList(res.stdout)
    if (containers.length > 0) return { ok: true, containers, info, images, volumes, networks }
    // Không có container nào: phân biệt "máy trống" (docker trả lời, không có dòng nào) với
    // "docker không chạy được" (có thông báo lỗi). Để lẫn hai ca là báo "0 container" cho một
    // máy mà mình không hề đọc được.
    const detail = (message || res.stderr).trim()
    if (!detail) return { ok: true, containers: [], info, images, volumes, networks }
    return { ok: false, containers: [], error: detail.slice(0, 500), errorCode: classifyDockerError(detail) }
  })

  ipcMain.handle(
    IPC.DOCKER_ACTION,
    async (event, hostId: string, ref: string | string[], action: DockerActionDto, sudo: boolean): Promise<HostExecResultDto> => {
      // Nhiều container (cả compose project / các dòng đã tích) đi chung MỘT lệnh: Docker tự làm song song
      const refs = Array.isArray(ref) ? ref.map((r) => String(r ?? '')) : String(ref ?? '')
      const command = dockerActionCommand(refs, action, sudo === true)
      if (!command) return refused('Invalid container name or action')
      // `docker stop` chờ tới 10 giây rồi mới kill; restart là stop + start
      return toExecDto(await runOnHost(event, hostId, command, 90_000))
    }
  )

  ipcMain.handle(
    IPC.DOCKER_LOGS,
    async (event, hostId: string, ref: string, tail: number, sudo: boolean): Promise<HostExecResultDto> => {
      const command = dockerLogsCommand(String(ref ?? ''), Number(tail), sudo === true)
      if (!command) return refused('Invalid container name')
      return toExecDto(await runOnHost(event, hostId, command, 30_000))
    }
  )

  // `docker logs -f`: dòng về qua LOG_TAIL_EVENT, dừng bằng LOG_TAIL_STOP — kỷ luật dọn dẹp ở
  // `startLogStream`.
  ipcMain.handle(
    IPC.DOCKER_FOLLOW,
    async (event, hostId: string, ref: string, tail: number, sudo: boolean): Promise<LogTailStartResult> => {
      const command = dockerFollowCommand(String(ref ?? ''), Number(tail), sudo === true)
      if (!command) return { ok: false, error: 'Invalid container name' }
      return startLogStream(event, hostId, command)
    }
  )

  ipcMain.handle(IPC.DOCKER_DISK, async (event, hostId: string, sudo: boolean): Promise<DockerDiskResultDto> => {
    // `docker system df` phải cộng dung lượng từng volume — máy nhiều volume lớn có thể mất hàng chục giây
    const res = await runOnHost(event, hostId, dockerDiskCommand(sudo === true), 90_000)
    if (res.status === 'error') return { ok: false, usage: [], images: [], error: res.error, errorCode: 'other' }
    const { usage, images, message } = parseDockerDisk(res.stdout)
    if (usage.length > 0) return { ok: true, usage, images }
    const detail = (message || res.stderr).trim()
    return { ok: false, usage: [], images: [], error: detail.slice(0, 500) || 'docker system df returned nothing', errorCode: classifyDockerError(detail) }
  })
}
