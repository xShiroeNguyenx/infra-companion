import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { execOnce, type ExecOnceResult } from '@infra/core'
import {
  IPC,
  PROCESS_MAX,
  countServiceTones,
  isValidPid,
  parseProcessDetail,
  parseProcessScan,
  parseServiceScan,
  processDetailCommand,
  processScanCommand,
  serviceActionCommand,
  serviceLogsCommand,
  serviceScanCommand,
  sortProcesses,
  trendPointFrom,
  type HostExecResultDto,
  type ProcDetailResultDto,
  type ProcListResultDto,
  type ServiceActionDto,
  type ServiceListResultDto
} from '@infra/shared'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { recordServiceTrend, serviceTrendOf } from './serviceTrend'
import { touchActivity } from './vault'
import { recordDailyActivity } from './dailyReport'

/** Bọc chuỗi trong nháy đơn cho shell — đường dẫn file người dùng nhập có thể chứa ký tự đặc biệt. */
function shq(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

/** Trần đọc file: 1MB — đủ cho config, tránh nuốt cả file log khổng lồ. */
const READ_FILE_MAX_BYTES = 1_048_576

/** Chạy 1 lệnh trên host qua kênh exec riêng (login-script aware) — dùng chung F33/F34. */
async function runOnHost(
  event: IpcMainInvokeEvent,
  hostId: string,
  command: string,
  timeoutMs = 30_000
): Promise<ExecOnceResult> {
  touchActivity()
  const prepared = await prepareConnection(event.sender, hostId)
  return execOnce(prepared.chain, command, makeHostKeyVerifier(event.sender), {
    loginSteps: prepared.loginSteps,
    timeoutMs
  })
}

function toExecDto(res: ExecOnceResult): HostExecResultDto {
  return { ok: res.status === 'done' && (res.code ?? 0) === 0, stdout: res.stdout, stderr: res.stderr, error: res.error }
}

/**
 * F33 (process viewer) + F34 (systemd manager): mọi lệnh chạy qua kênh exec riêng như Bulk/AI
 * chẩn đoán — KHÔNG đụng phiên terminal đang mở; xuyên được login-script gate (deriveExec).
 * Lệnh ghi (kill, systemctl start/stop/restart/enable/disable/daemon-reload) LUÔN đi sau confirm ở renderer; main validate
 * tham số (pid số, unit theo pattern, action whitelist) để không thành generic-exec.
 */
export function registerHostToolsIpc(): void {
  ipcMain.handle(IPC.HTOOLS_PROCS, async (event, hostId: string, sortBy: 'cpu' | 'mem'): Promise<ProcListResultDto> => {
    recordDailyActivity('processes', { hostIds: [hostId] })
    // Lấy CẢ MÁY (kèm PID cha): cây cha–con và tổng theo user chỉ đúng khi có đủ. Sắp xếp và cắt
    // làm bằng hàm thuần ở `@infra/shared` thay vì `--sort | head` trên server. Cùng lượt đọc luôn
    // OS / uptime / /proc/stat / RAM / đĩa cho đầu trang (processScanCommand).
    const res = await runOnHost(event, hostId, processScanCommand())
    if (res.status === 'error') return { ok: false, processes: [], total: 0, error: res.error }
    const { processes: all, host } = parseProcessScan(res.stdout)
    if (all.length === 0 && res.stderr.trim()) return { ok: false, processes: [], total: 0, error: res.stderr.trim() }
    return { ok: true, processes: sortProcesses(all, sortBy === 'mem' ? 'mem' : 'cpu').slice(0, PROCESS_MAX), total: all.length, host }
  })

  ipcMain.handle(
    IPC.HTOOLS_KILL,
    async (event, hostId: string, pid: number, signal: 'TERM' | 'KILL'): Promise<HostExecResultDto> => {
      if (!Number.isInteger(pid) || pid <= 1) return { ok: false, stdout: '', stderr: '', error: 'PID không hợp lệ' }
      const sig = signal === 'KILL' ? 'KILL' : 'TERM'
      return toExecDto(await runOnHost(event, hostId, `kill -${sig} ${pid}`))
    }
  )

  ipcMain.handle(IPC.HTOOLS_PROC_DETAIL, async (event, hostId: string, pid: number): Promise<ProcDetailResultDto> => {
    // Chỉ đọc; PID kiểm ở đây (đi thẳng vào dòng lệnh) — processDetailCommand trả null nếu sai.
    const cmd = isValidPid(pid) ? processDetailCommand(pid) : null
    if (!cmd) return { ok: false, error: 'PID không hợp lệ' }
    const res = await runOnHost(event, hostId, cmd)
    if (res.status === 'error') return { ok: false, error: res.error }
    const detail = parseProcessDetail(res.stdout)
    if (!detail) return { ok: false, error: res.stderr.trim() || 'Tiến trình không còn chạy' }
    return { ok: true, detail }
  })

  ipcMain.handle(IPC.HTOOLS_SERVICES, async (event, hostId: string): Promise<ServiceListResultDto> => {
    recordDailyActivity('services', { hostIds: [hostId] })
    // Một lệnh lấy cả service lẫn OS / uptime / load / RAM / ổ đĩa (xem serviceScanCommand).
    const res = await runOnHost(event, hostId, serviceScanCommand())
    if (res.status === 'error') return { ok: false, services: [], error: res.error, trend: serviceTrendOf(hostId) }
    const { host, services } = parseServiceScan(res.stdout)
    if (services.length === 0) {
      const detail = res.stderr.trim() || res.stdout.replace(/^@@[A-Z]+$/gm, '').trim().slice(0, 300)
      return { ok: false, services: [], error: detail || 'Không có output — server không dùng systemd?', trend: serviceTrendOf(hostId) }
    }
    const trend = recordServiceTrend(hostId, trendPointFrom(Date.now(), countServiceTones(services), host))
    return { ok: true, services, host, trend }
  })

  ipcMain.handle(
    IPC.HTOOLS_SERVICE_ACTION,
    async (event, hostId: string, unit: string, action: ServiceActionDto): Promise<HostExecResultDto> => {
      // Danh sách thao tác cố định + kiểm tên unit nằm ở serviceActionCommand (có test).
      const cmd = serviceActionCommand(action, unit)
      if (!cmd) return { ok: false, stdout: '', stderr: '', error: 'Thao tác hoặc tên service không hợp lệ' }
      return toExecDto(await runOnHost(event, hostId, cmd, 60_000))
    }
  )

  ipcMain.handle(IPC.HTOOLS_SERVICE_LOGS, async (event, hostId: string, unit: string): Promise<HostExecResultDto> => {
    recordDailyActivity('logs', { hostIds: [hostId], detail: typeof unit === 'string' ? unit.slice(0, 60) : null })
    const cmd = serviceLogsCommand(unit)
    if (!cmd) return { ok: false, stdout: '', stderr: '', error: 'Tên service không hợp lệ' }
    return toExecDto(await runOnHost(event, hostId, cmd))
  })

  // F49 — đọc nội dung file để so sánh config. `test -f` chặn thư mục/thiết bị; `head -c` cắt trần
  // để không nuốt cả file log lớn. Đường dẫn shq nên an toàn với ký tự đặc biệt/khoảng trắng.
  ipcMain.handle(IPC.HTOOLS_READ_FILE, async (event, hostId: string, path: string): Promise<HostExecResultDto> => {
    const p = (path ?? '').trim()
    if (!p) return { ok: false, stdout: '', stderr: '', error: 'Chưa nhập đường dẫn file' }
    const q = shq(p)
    const cmd = `if [ -f ${q} ]; then head -c ${READ_FILE_MAX_BYTES} -- ${q}; else echo "__NOFILE__" 1>&2; fi`
    const res = await runOnHost(event, hostId, cmd)
    if (res.status === 'error') return { ok: false, stdout: '', stderr: '', error: res.error }
    if (res.stderr.includes('__NOFILE__'))
      return { ok: false, stdout: '', stderr: '', error: `Không tìm thấy file (hoặc không phải file thường): ${p}` }
    if ((res.code ?? 0) !== 0 && !res.stdout)
      return { ok: false, stdout: '', stderr: res.stderr, error: res.stderr.trim() || 'Không đọc được file' }
    return { ok: true, stdout: res.stdout, stderr: res.stderr }
  })
}
