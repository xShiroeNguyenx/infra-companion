import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { execOnce, type ExecOnceResult } from '@infra/core'
import {
  IPC,
  classifyDockerError,
  dockerActionCommand,
  dockerListCommand,
  dockerLogsCommand,
  parseDockerList,
  type DockerActionDto,
  type DockerListResultDto,
  type HostExecResultDto
} from '@infra/shared'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { touchActivity } from './vault'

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
    // `docker stats --no-stream` lấy mẫu ~2 giây rồi mới in, nên trần thời gian rộng hơn F33/F34
    const res = await runOnHost(event, hostId, dockerListCommand(sudo === true), 45_000)
    if (res.status === 'error') return { ok: false, containers: [], error: res.error, errorCode: 'other' }
    const { containers, message } = parseDockerList(res.stdout)
    if (containers.length > 0) return { ok: true, containers }
    // Không có container nào: phân biệt "máy trống" (docker trả lời, không có dòng nào) với
    // "docker không chạy được" (có thông báo lỗi). Để lẫn hai ca là báo "0 container" cho một
    // máy mà mình không hề đọc được.
    const detail = (message || res.stderr).trim()
    if (!detail) return { ok: true, containers: [] }
    return { ok: false, containers: [], error: detail.slice(0, 500), errorCode: classifyDockerError(detail) }
  })

  ipcMain.handle(
    IPC.DOCKER_ACTION,
    async (event, hostId: string, ref: string, action: DockerActionDto, sudo: boolean): Promise<HostExecResultDto> => {
      const command = dockerActionCommand(String(ref ?? ''), action, sudo === true)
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
}
