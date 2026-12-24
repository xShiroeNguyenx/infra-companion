import { ipcMain, type WebContents } from 'electron'
import { collectDbLocks, execOnce, makeCliProbe, openDriverProbe, type ReplProbe } from '@infra/core'
import { IPC, type DbLockReportDto, type DbLocksScanInput } from '@infra/shared'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { ensureTunnelRunning } from './tunnels'
import { getVault, touchActivity } from './vault'
import { recordDailyActivity } from './dailyReport'

/**
 * "DB đang kẹt ở đâu" — main chỉ dựng đường vào MySQL rồi giao cho `collectDbLocks` (core, có test).
 *
 * Mọi thứ ở đây là ĐỌC. Lệnh KILL nằm trong báo cáo dưới dạng gợi ý, renderer chỉ cho chép.
 * Mật khẩu gõ tay đi một chiều renderer → main cho đúng lần quét này, không lưu ở đâu cả.
 */

const EXEC_TIMEOUT_MS = 30_000

function clampPort(port: unknown, fallback: number): number {
  const n = Number(port)
  return Number.isInteger(n) && n >= 1 && n <= 65_535 ? n : fallback
}

function clampLongSec(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(3600, Math.max(5, Math.round(n))) : 30
}

/** Địa chỉ để nối vào đầu local của tunnel. Bind mọi địa chỉ (`0.0.0.0`/`::`) thì vẫn nối qua loopback. */
function localEnd(bindHost: string | null | undefined): string {
  if (!bindHost || bindHost === '0.0.0.0' || bindHost === '::' || bindHost === '*') return '127.0.0.1'
  return bindHost
}

/** Chạy `mysql` CLI ngay trên host qua SSH (đi được cả host có jump/login-script). */
async function cliProbeOnHost(
  sender: WebContents,
  hostId: string,
  opts: { user?: string; password?: string; port: number; binary?: string }
): Promise<ReplProbe> {
  const prepared = await prepareConnection(sender, hostId)
  const verify = makeHostKeyVerifier(sender)
  // Có user riêng hoặc cổng lạ → nối TCP loopback; không thì để client tự dùng socket + ~/.my.cnf
  const viaTcp = !!opts.user || opts.port !== 3306
  return makeCliProbe({
    exec: (command) =>
      execOnce(prepared.chain, command, verify, { loginSteps: prepared.loginSteps, timeoutMs: EXEC_TIMEOUT_MS }),
    options: {
      binary: opts.binary || undefined,
      user: opts.user || undefined,
      password: opts.password,
      host: viaTcp ? '127.0.0.1' : undefined,
      port: viaTcp ? opts.port : undefined
    }
  })
}

async function openProbe(sender: WebContents, input: DbLocksScanInput): Promise<ReplProbe> {
  const cred = input.credential
  const binary = input.binary === 'mariadb' ? 'mariadb' : 'mysql'

  if (cred.kind === 'repl') {
    const vault = getVault()
    const pair = vault.getReplPair(cred.pairId)
    if (!pair) throw new Error('Cụm replication không còn tồn tại')
    const creds = vault.getReplCredentials(cred.pairId)
    const replica = cred.replicaId ? pair.replicas.find((r) => r.id === cred.replicaId) : null
    if (cred.replicaId && !replica) throw new Error('Máy slave này không còn trong cụm')
    const hostId = replica ? replica.hostId : pair.masterHostId
    if (!hostId) throw new Error('Cụm này không khai master')
    const tunnelId = replica ? replica.tunnelId : pair.masterTunnelId
    const port = replica ? replica.dbPort : pair.dbPort
    const c = replica ? (creds.replicas[replica.id] ?? creds.cluster) : creds.master

    if (tunnelId) {
      // Đầu này chỉ vào được qua tunnel đã lưu → nối mysql2 vào đầu local của tunnel
      if (!c.user) throw new Error('Đi qua tunnel thì cụm phải lưu user + mật khẩu MySQL')
      const rule = await ensureTunnelRunning(sender, tunnelId)
      return openDriverProbe({
        host: localEnd(rule.bindHost),
        port: rule.bindPort,
        user: c.user,
        password: c.password
      })
    }
    return cliProbeOnHost(sender, hostId, {
      user: c.user || undefined,
      password: c.user && c.password ? c.password : undefined,
      port,
      binary: pair.cliBinary || binary
    })
  }

  if (typeof input.tunnelId === 'string' && input.tunnelId !== '') {
    // Server SSH thường chỉ là chỗ đi qua, MySQL nằm ở máy DB phía sau → nối driver vào đầu local của tunnel
    if (cred.kind !== 'manual') throw new Error('Đi qua tunnel thì phải nhập user + mật khẩu MySQL')
    const user = String(cred.user ?? '').trim()
    if (!user) throw new Error('Thiếu user MySQL')
    const rule = await ensureTunnelRunning(sender, input.tunnelId)
    if (!rule.destPort) throw new Error(`Tunnel "${rule.label}" chưa khai cổng đích`)
    try {
      return await openDriverProbe({
        host: localEnd(rule.bindHost),
        port: rule.bindPort,
        user,
        password: String(cred.password ?? '')
      })
    } catch (e) {
      // sshd nhận kênh forward rồi mới nối tới đích, nên tunnel "đang chạy" vẫn có thể là đường cụt:
      // mysql2 chỉ thấy kết nối bị đóng. Nói rõ chỗ hỏng thay vì để câu "Connection lost" trơn.
      const msg = e instanceof Error ? e.message : String(e)
      if (/connection lost|ECONNRESET|closed the connection|handshake/i.test(msg)) {
        throw new Error(
          `Tunnel "${rule.label}" đang chạy nhưng không tới được MySQL ở ${rule.destHost ?? '?'}:${rule.destPort} (${msg}). ` +
            'Kiểm địa chỉ/cổng đích của tunnel, và MySQL có cho máy SSH đó nối vào không.'
        )
      }
      throw e
    }
  }

  if (typeof input.hostId !== 'string' || input.hostId === '') throw new Error('Chưa chọn host')
  const port = clampPort(input.port, 3306)
  if (cred.kind === 'manual') {
    const user = String(cred.user ?? '').trim()
    if (!user) throw new Error('Thiếu user MySQL')
    const password = String(cred.password ?? '')
    return cliProbeOnHost(sender, input.hostId, { user, password: password === '' ? undefined : password, port, binary })
  }
  return cliProbeOnHost(sender, input.hostId, { port, binary })
}

export function registerDbLocksIpc(): void {
  ipcMain.handle(IPC.DBLOCKS_SCAN, async (event, input: DbLocksScanInput): Promise<DbLockReportDto> => {
    touchActivity()
    if (!input || typeof input !== 'object' || !input.credential) throw new Error('Thiếu tham số quét')
    recordDailyActivity('db-locks', { hostIds: [input.hostId] })
    const probe = await openProbe(event.sender, input)
    try {
      return await collectDbLocks(probe, { longSec: clampLongSec(input.longSec) })
    } finally {
      probe.close()
    }
  })
}
