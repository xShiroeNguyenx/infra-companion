import type { WebContents } from 'electron'
import { RemoteOpError, RemoteTerminalHub, decideRemoteCommand, type RemoteSessionInfo, type RemoteTermOwner } from '@infra/core'
import {
  REMOTE_TERM_KEYS,
  parseIdArgs,
  parseSidArgs,
  parseTermCmdArgs,
  parseTermInputArgs,
  parseTermKeyArgs,
  parseTermOpenArgs,
  parseTermRawArgs,
  parseTermSizedArgs,
  redactCommand,
  redactOutput,
  remoteCanControl,
  remoteCommandKeystrokes,
  remoteKeyAllowed,
  type AppEventDto,
  type RemoteAlarmItem,
  type RemoteHostAccess,
  type RemoteHostItem,
  type RemoteTermCmdResult,
  type RemoteTunnelItem,
  type TunnelRuleDto,
  type TunnelStateDto
} from '@infra/shared'
import { NeedsDesktopError } from '../ipc/connection'
import { getEventStore, onAppEvent, recordEvent } from '../ipc/events'
import { getLatestSample } from '../ipc/monitor'
import type { TerminalBridge } from '../ipc/terminal'
import { getTunnelService, startTunnelUnattended } from '../ipc/tunnels'
import { getVault } from '../ipc/vault'

/**
 * Thao tác điện thoại gọi được sau khi đăng nhập (giai đoạn 4 — docs/PLAN-PHONE-REMOTE.md §5).
 *
 * Mọi thao tác đọc lại mức truy cập của host NGAY lúc gọi: người ở máy hạ một host từ "điều khiển"
 * về "chỉ xem" thì lệnh kế tiếp từ điện thoại đã bị chặn, không cần ngắt phiên. Tên sự kiện ghi vào
 * trung tâm thông báo không có emoji (nguồn `remote` đã có icon riêng).
 */

export interface VisibleHost {
  id: string
  label: string
  access: RemoteHostAccess
  production: boolean
}

export interface RemoteOpsDeps {
  bridge: TerminalBridge
  /** Cửa sổ chính — chủ của các tab 📱. */
  mainSender(): WebContents | null
  /** Host điện thoại thấy được (đọc cấu hình mới nhất mỗi lần gọi). */
  visibleHosts(): VisibleHost[]
  /** Đẩy `evt` tới các kết nối đang sẵn sàng. */
  broadcast(name: string, data: unknown, filter?: (session: RemoteSessionInfo) => boolean): void
}

export interface RemoteOps {
  handle(session: RemoteSessionInfo, op: string, args: unknown): Promise<unknown>
  /** Kết nối đóng — phiên terminal vẫn chạy để điện thoại nối lại. */
  sessionEnded(session: RemoteSessionInfo): void
  /** Thiết bị bị thu hồi — đóng mọi terminal của nó. */
  deviceRevoked(deviceId: string): void
  /** Quyền theo host vừa đổi — host bị ẩn thì terminal tới nó đóng luôn. */
  accessChanged(): void
  /** Tắt tính năng — đóng mọi terminal do điện thoại mở. */
  closeAll(): void
  dispose(): void
}

const ALARM_LIST_LIMIT = 100

function bad(): never {
  throw new RemoteOpError('bad-args')
}

function ownerOf(session: RemoteSessionInfo): RemoteTermOwner {
  return { id: session.id, deviceId: session.deviceId, deviceName: session.deviceName }
}

/** Báo động điện thoại được thấy: chỉ của host đang chia sẻ, cộng cảnh báo của chính tính năng này. */
function alarmVisible(event: AppEventDto, visible: ReadonlySet<string>): boolean {
  if (event.kind !== 'alert' && event.kind !== 'recover') return false
  if (event.hostId) return visible.has(event.hostId)
  return event.source === 'remote'
}

export function createRemoteOps(deps: RemoteOpsDeps): RemoteOps {
  /** sessionId → host key bị từ chối, để báo điện thoại lý do thật thay vì "mất kết nối". */
  const hostKeyRejected = new Map<string, 'unknown' | 'mismatch'>()

  const hub = new RemoteTerminalHub({
    create: async ({ hostId, cols, rows, owner }) => {
      const window = deps.mainSender()
      if (!window) throw new RemoteOpError('no-window')
      try {
        const opened = await deps.bridge.openRemoteSsh({
          owner: window,
          hostId,
          cols,
          rows,
          deviceName: owner.deviceName,
          onHostKeyReject: (sessionId, kind) => hostKeyRejected.set(sessionId, kind)
        })
        return { sid: opened.sessionId, title: opened.title }
      } catch (error) {
        throw mapConnectError(error)
      }
    },
    write: (sid, data) => deps.bridge.write(sid, data),
    resize: (sid, cols, rows) => deps.bridge.resizeRemote(sid, cols, rows),
    kill: (sid) => deps.bridge.killRemote(sid, 'remote-closed'),
    push: (connId, name, data) => deps.broadcast(name, data, (s) => s.id === connId),
    pushDevice: (deviceId, name, data) => deps.broadcast(name, data, (s) => s.deviceId === deviceId)
  })

  const offSession = deps.bridge.onSession({
    data: (sid, data) => hub.onData(sid, data),
    status: (sid, status) => hub.onStatus(sid, status),
    exit: (sid, reason) => {
      const rejected = hostKeyRejected.get(sid)
      hostKeyRejected.delete(sid)
      hub.onExit(sid, rejected ? `host-key-${rejected}` : reason)
    }
  })

  const visibleMap = (): Map<string, VisibleHost> => new Map(deps.visibleHosts().map((h) => [h.id, h]))

  const visible = (hostId: string): VisibleHost => {
    const host = visibleMap().get(hostId)
    if (!host) throw new RemoteOpError('no-access')
    return host
  }

  const controllable = (hostId: string): VisibleHost => {
    const host = visible(hostId)
    if (!remoteCanControl(host.access)) throw new RemoteOpError('view-only')
    return host
  }

  // ── Host ────────────────────────────────────────────────────────────────────────────────

  const hostsList = (): RemoteHostItem[] => {
    const vault = getVault()
    const hosts = new Map(vault.listHosts().map((h) => [h.id, h]))
    const groups = new Map(vault.listGroups().map((g) => [g.id, g.name]))
    return deps.visibleHosts().map((v) => {
      const host = hosts.get(v.id)
      const sample = getLatestSample(v.id)
      return {
        id: v.id,
        label: v.label,
        access: v.access,
        production: v.production,
        group: host?.groupId ? (groups.get(host.groupId) ?? null) : null,
        canTerminal: remoteCanControl(v.access) && host?.protocol === 'ssh',
        metrics: sample
          ? {
              ts: sample.ts,
              ok: sample.ok,
              cpuPct: sample.cpuPct,
              memUsedPct: sample.memUsedPct,
              diskUsedPct: sample.diskUsedPct,
              load1: sample.load1,
              cpuCount: sample.cpuCount
            }
          : null
      }
    })
  }

  // ── Tunnel ──────────────────────────────────────────────────────────────────────────────

  const tunnelItem = (rule: TunnelRuleDto, host: VisibleHost, state: TunnelStateDto | undefined): RemoteTunnelItem => ({
    id: rule.id,
    label: rule.label || `:${rule.bindPort}`,
    type: rule.type,
    bindPort: rule.bindPort,
    hostId: rule.hostId,
    hostLabel: host.label,
    status: state?.status ?? 'stopped',
    detail: state?.detail ? redactOutput(state.detail).text : null,
    canControl: remoteCanControl(host.access)
  })

  const tunnelsList = (): RemoteTunnelItem[] => {
    const hosts = visibleMap()
    const states = new Map(getTunnelService().states().map((s) => [s.ruleId, s]))
    const out: RemoteTunnelItem[] = []
    for (const rule of getVault().listTunnels()) {
      const host = hosts.get(rule.hostId)
      if (host) out.push(tunnelItem(rule, host, states.get(rule.id)))
    }
    return out
  }

  const tunnelRule = (id: string): { rule: TunnelRuleDto; host: VisibleHost } => {
    const rule = getVault().getTunnel(id)
    if (!rule) throw new RemoteOpError('no-tunnel')
    return { rule, host: controllable(rule.hostId) }
  }

  const onTunnelState = (state: TunnelStateDto): void => {
    try {
      const rule = getVault().getTunnel(state.ruleId)
      const host = rule ? visibleMap().get(rule.hostId) : undefined
      if (rule && host) deps.broadcast('tunnel', tunnelItem(rule, host, state))
    } catch {
      // vault vừa khoá — điện thoại cũng sắp bị ngắt
    }
  }
  getTunnelService().on('state', onTunnelState)

  // ── Báo động ────────────────────────────────────────────────────────────────────────────

  const toAlarm = (event: AppEventDto, hosts: Map<string, VisibleHost>): RemoteAlarmItem => ({
    id: event.id,
    ts: event.ts,
    kind: event.kind,
    source: event.source,
    severity: event.severity,
    hostId: event.hostId,
    hostLabel: event.hostId ? (hosts.get(event.hostId)?.label ?? null) : null,
    title: event.title,
    detail: event.detail ? redactOutput(event.detail).text : null
  })

  const alarmsList = (): RemoteAlarmItem[] => {
    const hosts = visibleMap()
    const ids = new Set(hosts.keys())
    return getEventStore()
      .list({ limit: 500 })
      .filter((e) => alarmVisible(e, ids))
      .slice(0, ALARM_LIST_LIMIT)
      .map((e) => toAlarm(e, hosts))
  }

  const offAlarm = onAppEvent((event) => {
    try {
      const hosts = visibleMap()
      if (alarmVisible(event, new Set(hosts.keys()))) deps.broadcast('alarm', toAlarm(event, hosts))
    } catch {
      // vault khoá → không đọc được danh sách host; điện thoại cũng đang bị ngắt
    }
  })

  // ── Ghi sổ ──────────────────────────────────────────────────────────────────────────────

  const note = (session: RemoteSessionInfo, hostId: string | null, title: string, detail?: string, warn = false): void => {
    recordEvent({
      kind: 'info',
      source: 'remote',
      severity: warn ? 'warning' : 'info',
      hostId,
      title: `"${session.deviceName}" ${title}`,
      detail: detail ?? null
    })
  }

  // ── Điều phối ───────────────────────────────────────────────────────────────────────────

  const handle = async (session: RemoteSessionInfo, op: string, args: unknown): Promise<unknown> => {
    const owner = ownerOf(session)
    switch (op) {
      case 'hosts.list':
        return hostsList()

      case 'term.list':
        return hub.list(session.deviceId)

      case 'term.open': {
        const a = parseTermOpenArgs(args) ?? bad()
        const host = controllable(a.hostId)
        const result = await hub.open(owner, a.hostId, a.cols, a.rows)
        note(session, host.id, `mở terminal tới ${host.label}`)
        return result
      }

      case 'term.attach': {
        const a = parseSidArgs(args) ?? bad()
        visible(hub.get(owner, a.sid).hostId)
        return hub.attach(owner, a.sid)
      }

      case 'term.detach': {
        const a = parseSidArgs(args) ?? bad()
        hub.detach(owner, a.sid)
        return null
      }

      case 'term.resize': {
        const a = parseTermSizedArgs(args) ?? bad()
        return hub.resize(owner, a.sid, a.cols, a.rows)
      }

      case 'term.cmd': {
        const a = parseTermCmdArgs(args) ?? bad()
        const info = hub.get(owner, a.sid)
        const host = visible(info.hostId)
        const decision = decideRemoteCommand({
          access: host.access,
          production: host.production,
          hostLabel: host.label,
          command: a.command,
          confirmed: a.confirmed,
          typed: a.typed
        })
        if (decision.action === 'invalid') throw new RemoteOpError('bad-command')
        if (decision.action === 'denied') throw new RemoteOpError(decision.reason)
        if (decision.action === 'confirm') {
          const reply: RemoteTermCmdResult = { result: 'confirm', reason: decision.reason, typePhrase: decision.typePhrase }
          return reply
        }
        hub.write(owner, a.sid, remoteCommandKeystrokes(decision.command))
        note(session, host.id, `chạy lệnh trên ${host.label}`, redactCommand(decision.command).text)
        const reply: RemoteTermCmdResult = { result: 'sent' }
        return reply
      }

      case 'term.key': {
        const a = parseTermKeyArgs(args) ?? bad()
        const info = hub.get(owner, a.sid)
        controllable(info.hostId)
        if (!remoteKeyAllowed(a.key, info.raw)) throw new RemoteOpError('raw-off')
        hub.write(owner, a.sid, REMOTE_TERM_KEYS[a.key])
        return null
      }

      case 'term.input': {
        const a = parseTermInputArgs(args) ?? bad()
        const info = hub.get(owner, a.sid)
        controllable(info.hostId)
        if (!info.raw) throw new RemoteOpError('raw-off')
        hub.write(owner, a.sid, a.data)
        return null
      }

      case 'term.raw': {
        const a = parseTermRawArgs(args) ?? bad()
        const info = hub.get(owner, a.sid)
        const host = a.on ? controllable(info.hostId) : visible(info.hostId)
        const next = hub.setRaw(owner, a.sid, a.on)
        if (a.on !== info.raw) {
          note(session, host.id, a.on ? `bật gõ trực tiếp trên ${host.label}` : `tắt gõ trực tiếp trên ${host.label}`, undefined, a.on)
        }
        return next
      }

      case 'term.close': {
        const a = parseSidArgs(args) ?? bad()
        hub.close(owner, a.sid)
        return null
      }

      case 'tunnels.list':
        return tunnelsList()

      case 'tunnels.start': {
        const a = parseIdArgs(args) ?? bad()
        const { rule, host } = tunnelRule(a.id)
        let started: Awaited<ReturnType<typeof startTunnelUnattended>>
        try {
          started = await startTunnelUnattended(rule.id)
        } catch (error) {
          throw mapConnectError(error)
        }
        if (started.hostKeyRejected) throw new RemoteOpError(`host-key-${started.hostKeyRejected}`)
        note(session, host.id, `bật tunnel ${rule.label || `:${rule.bindPort}`}`)
        return tunnelItem(rule, host, started.state)
      }

      case 'tunnels.stop': {
        const a = parseIdArgs(args) ?? bad()
        const { rule, host } = tunnelRule(a.id)
        getTunnelService().stop(rule.id)
        note(session, host.id, `tắt tunnel ${rule.label || `:${rule.bindPort}`}`)
        return tunnelItem(rule, host, getTunnelService().states().find((s) => s.ruleId === rule.id))
      }

      case 'alarms.list':
        return alarmsList()

      default:
        throw new RemoteOpError('unknown-op')
    }
  }

  return {
    handle,
    sessionEnded: (session) => hub.detachConnection(session.id),
    deviceRevoked: (deviceId) => hub.closeDevice(deviceId),
    accessChanged: () => {
      try {
        hub.retainHosts(new Set(deps.visibleHosts().map((h) => h.id)))
      } catch {
        // vault khoá — lần mở khoá sau sẽ kiểm lại ở từng thao tác
      }
    },
    closeAll: () => hub.closeAll(),
    dispose: () => {
      hub.closeAll()
      offSession()
      offAlarm()
      getTunnelService().off('state', onTunnelState)
    }
  }
}

/** Lỗi khi mở kết nối từ điện thoại → mã điện thoại hiểu được (lỗi lạ vẫn ném nguyên để ghi log). */
function mapConnectError(error: unknown): unknown {
  if (error instanceof RemoteOpError) return error
  if (error instanceof NeedsDesktopError) return new RemoteOpError(`needs-${error.need}`)
  if (error instanceof Error && (error.message === 'not-ssh' || error.message === 'host-missing' || error.message === 'tunnel-missing')) {
    return new RemoteOpError(error.message)
  }
  return error
}
