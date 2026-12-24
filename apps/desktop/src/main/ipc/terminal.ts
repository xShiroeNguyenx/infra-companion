import { shell, ipcMain, type WebContents } from 'electron'
import { SessionManager, listSerialPorts } from '@infra/core'
import {
  IPC,
  type RemoteTerminalEventDto,
  type SessionStatus,
  type RecordingInfoDto,
  type SessionLogState,
  type SessionRecordState,
  type TerminalCreateRequest,
  type TerminalCreateResponse
} from '@infra/shared'
import { askRenderer } from './prompts'
import { getVault, touchActivity } from './vault'
import { recordDailyActivity } from './dailyReport'
import { loadShells } from './data'
import { makeHostKeyVerifier, makeKnownHostVerifier, prepareConnection } from './connection'
import { sessionLogger } from './sessionLog'
import { recorder } from './recording'

/** Nghe mọi phiên (điện thoại tự lọc phiên của mình). */
export interface TerminalListener {
  data?(sessionId: string, data: string): void
  status?(sessionId: string, status: SessionStatus, detail: string | undefined): void
  /** `closed-desktop` = người ở máy đóng tab (hoặc cửa sổ nạp lại). */
  exit?(sessionId: string, reason: string | null): void
}

/** Cầu nối cho Plugin host + điện thoại: nghe output, gửi input, biết phiên đang active. */
export interface TerminalBridge {
  /** Plugin host gắn sink để nhận mọi output (host tự gate theo subscriber). */
  setOutputSink(fn: ((sessionId: string, data: string) => void) | null): void
  /** Gửi text vào 1 phiên (như khi user gõ). */
  write(sessionId: string, data: string): void
  /** Phiên terminal đang active (renderer báo qua TERM_SET_ACTIVE). */
  getActiveSessionId(): string | null
  /**
   * Phiên SSH do điện thoại mở. Chủ là cửa sổ chính, nên nó hiện thành tab 📱 và nhận output như mọi
   * tab. KHÔNG hỏi gì trên desktop: thiếu mật khẩu → `NeedsDesktopError`; host key lạ/đổi → từ chối
   * và báo qua `onHostKeyReject`.
   */
  openRemoteSsh(input: {
    owner: WebContents
    hostId: string
    cols: number
    rows: number
    deviceName: string
    onHostKeyReject: (sessionId: string, kind: 'unknown' | 'mismatch') => void
  }): Promise<{ sessionId: string; title: string }>
  /** Đổi cỡ phiên của điện thoại (desktop không được đổi — xem TERM_RESIZE). */
  resizeRemote(sessionId: string, cols: number, rows: number): void
  /** Điện thoại đóng phiên. */
  killRemote(sessionId: string, reason: string): void
  onSession(listener: TerminalListener): () => void
}

/**
 * Nối SessionManager với IPC. Output stream về đúng WebContents đã tạo phiên.
 * Trả về hàm dispose + bridge cho Plugin host.
 */
export function registerTerminalIpc(): { dispose: () => void; bridge: TerminalBridge } {
  const manager = new SessionManager()
  const owners = new Map<string, WebContents>()
  /** Sink cho Plugin host (null khi chưa có plugin system). */
  let outputSink: ((sessionId: string, data: string) => void) | null = null
  /** Phiên terminal đang được focus ở renderer (cho plugin api.terminal.getActiveSessionId). */
  let activeSessionId: string | null = null
  /** sessionId → thông tin để ghi history khi kết nối thành công lần đầu */
  const pendingHistory = new Map<string, { target: string; hostId: string | null }>()
  /** sessionId → kích thước terminal hiện tại (cho header asciicast khi ghi hình) */
  const dims = new Map<string, { cols: number; rows: number }>()
  /** Phiên do điện thoại mở — cỡ terminal theo điện thoại, desktop không đổi được. */
  const remoteSessions = new Set<string>()
  const listeners = new Set<TerminalListener>()
  const emitExit = (sessionId: string, reason: string | null): void => {
    remoteSessions.delete(sessionId)
    for (const l of listeners) l.exit?.(sessionId, reason)
  }

  const killSessionsOf = (sender: WebContents): void => {
    for (const [sessionId, owner] of [...owners]) {
      if (owner !== sender) continue
      emitExit(sessionId, 'closed-desktop')
      sessionLogger.stop(sessionId)
      recorder.stop(sessionId)
      dims.delete(sessionId)
      manager.kill(sessionId)
      owners.delete(sessionId)
      pendingHistory.delete(sessionId)
      if (activeSessionId === sessionId) activeSessionId = null
    }
  }

  // Renderer reload (mất hết sessionId) hoặc đóng cửa sổ không quit app:
  // không dọn thì PTY/SSH + write stream log/.cast chạy mồ côi tới khi thoát app
  const watchedSenders = new WeakSet<WebContents>()
  const watchSender = (sender: WebContents): void => {
    if (watchedSenders.has(sender)) return
    watchedSenders.add(sender)
    sender.once('destroyed', () => killSessionsOf(sender))
    sender.on('did-navigate', () => killSessionsOf(sender))
  }

  manager.on('data', (sessionId, data) => {
    sessionLogger.append(sessionId, data) // tee ra file log (text thuần) nếu đang bật
    recorder.append(sessionId, data) // tee ra .cast (raw + thời gian) nếu đang ghi hình
    if (outputSink) outputSink(sessionId, data) // tee cho plugin (host tự gate theo subscriber)
    for (const l of listeners) l.data?.(sessionId, data)
    const owner = owners.get(sessionId)
    if (owner && !owner.isDestroyed()) owner.send(IPC.TERM_DATA, { sessionId, data })
  })

  manager.on('exit', (sessionId, exitCode, reason) => {
    sessionLogger.stop(sessionId)
    recorder.stop(sessionId)
    dims.delete(sessionId)
    const owner = owners.get(sessionId)
    owners.delete(sessionId)
    pendingHistory.delete(sessionId)
    if (activeSessionId === sessionId) activeSessionId = null
    if (owner && !owner.isDestroyed()) owner.send(IPC.TERM_EXIT, { sessionId, exitCode, reason })
    emitExit(sessionId, reason ?? (exitCode !== null ? `exit ${exitCode}` : null))
  })

  manager.on('status', (sessionId, status, detail) => {
    const owner = owners.get(sessionId)
    if (owner && !owner.isDestroyed()) owner.send(IPC.TERM_STATUS, { sessionId, status, detail })
    for (const l of listeners) l.status?.(sessionId, status, detail)
    if (status === 'connected') {
      const entry = pendingHistory.get(sessionId)
      if (entry) {
        pendingHistory.delete(sessionId)
        try {
          getVault().addHistory(entry.target, entry.hostId)
          recordDailyActivity('terminal', { hostIds: [entry.hostId], hostLabels: entry.hostId ? [] : [entry.target] })
          if (entry.hostId) getVault().touchHostConnected(entry.hostId)
        } catch {
          // vault vừa bị khoá — bỏ qua, không chặn phiên
        }
      }
    }
  })

  ipcMain.handle(
    IPC.TERM_CREATE,
    async (event, req: TerminalCreateRequest): Promise<TerminalCreateResponse> => {
      touchActivity()

      if (req.kind === 'local') {
        const shells = await loadShells()
        const profile = shells.find((s) => s.id === req.profileId) ?? shells[0]
        if (!profile) throw new Error('Không tìm thấy shell nào trên máy')
        const sessionId = manager.createLocal(profile, req.cols, req.rows, req.cwd, req.env)
        owners.set(sessionId, event.sender)
        watchSender(event.sender)
        return { sessionId, kind: 'local', title: profile.label }
      }

      // ---- Saved host: protocol quyết định ssh/telnet/serial ----
      const verifyHostKey = makeHostKeyVerifier(event.sender)

      if (req.hostId) {
        const host = getVault().getHost(req.hostId)
        if (!host) throw new Error('Host không tồn tại')

        if (host.protocol === 'telnet') {
          const sessionId = manager.createTelnet(host.hostname, host.port || 23, req.cols, req.rows)
          owners.set(sessionId, event.sender)
          watchSender(event.sender)
          pendingHistory.set(sessionId, { target: `telnet://${host.hostname}:${host.port || 23}`, hostId: host.id })
          return { sessionId, kind: 'telnet', title: host.label, subtitle: `telnet ${host.hostname}:${host.port || 23}` }
        }

        if (host.protocol === 'serial') {
          const sessionId = manager.createSerial(host.hostname, host.port || 9600, req.cols, req.rows)
          owners.set(sessionId, event.sender)
          watchSender(event.sender)
          pendingHistory.set(sessionId, { target: `serial:${host.hostname}@${host.port || 9600}`, hostId: host.id })
          return { sessionId, kind: 'serial', title: host.label, subtitle: `${host.hostname} @ ${host.port || 9600} baud` }
        }

        const prepared = await prepareConnection(event.sender, req.hostId)
        const sessionId = manager.createSsh(
          {
            chain: prepared.chain,
            env: prepared.env,
            startupScript: prepared.startupScript,
            agentForward: prepared.agentForward,
            tmux: prepared.tmux,
            loginSteps: prepared.loginSteps,
            totpSecret: prepared.totpSecret,
            verifyHostKey
          },
          req.cols,
          req.rows
        )
        owners.set(sessionId, event.sender)
        watchSender(event.sender)
        pendingHistory.set(sessionId, { target: prepared.historyTarget, hostId: req.hostId })
        return { sessionId, kind: 'ssh', title: prepared.title, subtitle: prepared.subtitle }
      }

      if (req.quickTarget) {
        const parsed = parseQuickTarget(req.quickTarget)
        if (!parsed) throw new Error('Định dạng không hợp lệ — dùng user@host hoặc user@host:port')
        const password = await askRenderer<string | null>(event.sender, IPC.PROMPT_PASSWORD, {
          target: `${parsed.username}@${parsed.host}`
        })
        if (!password) throw new Error('Đã huỷ kết nối')
        const sessionId = manager.createSsh(
          { chain: [{ ...parsed, password }], verifyHostKey },
          req.cols,
          req.rows
        )
        owners.set(sessionId, event.sender)
        watchSender(event.sender)
        pendingHistory.set(sessionId, { target: `${parsed.username}@${parsed.host}:${parsed.port}`, hostId: null })
        return {
          sessionId,
          kind: 'ssh',
          title: `${parsed.username}@${parsed.host}`,
          subtitle: `${parsed.username}@${parsed.host}:${parsed.port}`
        }
      }

      throw new Error('Thiếu hostId hoặc quickTarget')
    }
  )

  ipcMain.on(IPC.TERM_WRITE, (_event, sessionId: string, data: string) => {
    manager.write(sessionId, data)
  })

  ipcMain.on(IPC.TERM_RESIZE, (_event, sessionId: string, cols: number, rows: number) => {
    // Phiên của điện thoại: PTY theo cỡ điện thoại. Tab 📱 đã không gửi resize, đây là chốt chặn
    // thứ hai — cửa sổ desktop to hơn mà đổi cỡ PTY thì mọi thứ trên điện thoại vỡ dòng.
    if (remoteSessions.has(sessionId)) return
    dims.set(sessionId, { cols, rows })
    manager.resize(sessionId, cols, rows)
  })

  ipcMain.on(IPC.TERM_KILL, (_event, sessionId: string) => {
    if (owners.has(sessionId)) emitExit(sessionId, 'closed-desktop')
    sessionLogger.stop(sessionId)
    recorder.stop(sessionId)
    dims.delete(sessionId)
    manager.kill(sessionId)
    owners.delete(sessionId)
    if (activeSessionId === sessionId) activeSessionId = null
  })

  ipcMain.on(IPC.TERM_SET_ACTIVE, (_event, sessionId: string | null) => {
    activeSessionId = sessionId
  })

  ipcMain.handle(IPC.TERM_LOG_TOGGLE, (_event, sessionId: string, title: string): SessionLogState => {
    return sessionLogger.toggle(sessionId, title)
  })

  ipcMain.on(IPC.TERM_LOG_OPEN_FOLDER, () => {
    void shell.openPath(sessionLogger.logDir())
  })

  ipcMain.handle(IPC.TERM_RECORD_TOGGLE, (_event, sessionId: string, title: string): SessionRecordState => {
    const d = dims.get(sessionId) ?? { cols: 80, rows: 24 }
    return recorder.toggle(sessionId, title, d.cols, d.rows)
  })

  ipcMain.handle(IPC.REC_LIST, (): RecordingInfoDto[] => recorder.list())
  ipcMain.handle(IPC.REC_READ, (_e, name: string) => recorder.read(name))
  ipcMain.handle(IPC.REC_DELETE, (_e, name: string) => recorder.delete(name))
  ipcMain.on(IPC.REC_OPEN_FOLDER, () => {
    void shell.openPath(recorder.dir())
  })

  ipcMain.handle(IPC.SERIAL_LIST, () => listSerialPorts())

  const bridge: TerminalBridge = {
    setOutputSink: (fn) => {
      outputSink = fn
    },
    write: (sessionId, data) => manager.write(sessionId, data),
    getActiveSessionId: () => activeSessionId,
    openRemoteSsh: async ({ owner, hostId, cols, rows, deviceName, onHostKeyReject }) => {
      const host = getVault().getHost(hostId)
      if (!host) throw new Error('host-missing')
      if (host.protocol !== 'ssh') throw new Error('not-ssh')
      const prepared = await prepareConnection(null, hostId)
      let sessionId = ''
      const verifyHostKey = makeKnownHostVerifier((kind) => onHostKeyReject(sessionId, kind))
      sessionId = manager.createSsh(
        {
          chain: prepared.chain,
          env: prepared.env,
          startupScript: prepared.startupScript,
          agentForward: prepared.agentForward,
          tmux: prepared.tmux,
          loginSteps: prepared.loginSteps,
          totpSecret: prepared.totpSecret,
          verifyHostKey
        },
        cols,
        rows
      )
      owners.set(sessionId, owner)
      watchSender(owner)
      remoteSessions.add(sessionId)
      dims.set(sessionId, { cols, rows })
      // Gửi NGAY, cùng lượt với createSsh: trạng thái/output của phiên tới sau sự kiện này
      const opened: RemoteTerminalEventDto = {
        type: 'opened',
        sessionId,
        hostId,
        title: prepared.title,
        subtitle: prepared.subtitle,
        deviceName,
        cols,
        rows
      }
      if (!owner.isDestroyed()) owner.send(IPC.REMOTE_TERMINAL_EVENT, opened)
      return { sessionId, title: prepared.title }
    },
    resizeRemote: (sessionId, cols, rows) => {
      if (!remoteSessions.has(sessionId)) return
      dims.set(sessionId, { cols, rows })
      manager.resize(sessionId, cols, rows)
      const owner = owners.get(sessionId)
      const event: RemoteTerminalEventDto = { type: 'resized', sessionId, cols, rows }
      if (owner && !owner.isDestroyed()) owner.send(IPC.REMOTE_TERMINAL_EVENT, event)
    },
    killRemote: (sessionId, reason) => {
      const owner = owners.get(sessionId)
      sessionLogger.stop(sessionId)
      recorder.stop(sessionId)
      dims.delete(sessionId)
      manager.kill(sessionId)
      owners.delete(sessionId)
      pendingHistory.delete(sessionId)
      remoteSessions.delete(sessionId)
      if (activeSessionId === sessionId) activeSessionId = null
      // `kill` không chắc phát 'exit' (shell có thể không kịp gửi exit-status) → tự báo tab 📱
      if (owner && !owner.isDestroyed()) owner.send(IPC.TERM_EXIT, { sessionId, exitCode: null, reason })
    },
    onSession: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }

  const dispose = (): void => {
    sessionLogger.stopAll()
    recorder.stopAll()
    manager.disposeAll()
    owners.clear()
  }

  return { dispose, bridge }
}

export function parseQuickTarget(
  input: string
): { username: string; host: string; port: number } | null {
  const match = /^([^@\s]+)@(\[[0-9a-fA-F:]+\]|[^:\s]+)(?::(\d{1,5}))?$/.exec(input.trim())
  if (!match) return null
  const port = match[3] ? Number(match[3]) : 22
  if (port < 1 || port > 65_535) return null
  return { username: match[1]!, host: match[2]!.replace(/^\[|\]$/g, ''), port }
}
