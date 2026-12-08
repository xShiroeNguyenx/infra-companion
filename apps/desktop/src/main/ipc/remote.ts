import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, ipcMain, net, powerSaveBlocker, type WebContents } from 'electron'
import {
  JsonDeviceStore,
  RemoteGateway,
  RemoteOpError,
  hashRemotePin,
  isRateLimitedLine,
  toRemoteDeviceDto,
  verifyRemotePin,
  type RemoteGatewayEvent,
  type RemoteIdentity,
  type RemotePairApproval,
  type RemoteSessionInfo
} from '@infra/core'
import {
  IPC,
  buildPairLink,
  exportPrivateKey,
  exportPublicKey,
  generateSigningKeyPair,
  importSigningPrivateKey,
  keyFingerprint,
  normalizeRemoteFixedUrl,
  normalizeRemoteSettings,
  randomToken,
  remoteVisibleHosts,
  resolveProduction,
  type RemoteDeviceDto,
  type RemoteErrorCode,
  type RemoteOfferDto,
  type RemotePairRequestDto,
  type RemotePhase,
  type RemoteSettingsDto,
  type RemoteSettingsInput,
  type RemoteStatusDto,
  type RemoteStoredSettings
} from '@infra/shared'
import { RemoteStartError, ensureCloudflared, probeHealth, startCloudflared, withTimeout, type CloudflaredRun } from '../remote/cloudflaredRunner'
import { createRemoteOps } from '../remote/ops'
import { RemoteListenError, startRemoteHttpServer, type RemoteHttpServer } from '../remote/server'
import { recordEvent } from './events'
import type { TerminalBridge } from './terminal'
import { getVault } from './vault'

/**
 * Điều khiển từ điện thoại — phần main (docs/PLAN-PHONE-REMOTE.md, giai đoạn 2): giữ cấu hình,
 * chạy server loopback + `cloudflared`, nối `RemoteGateway` (giao thức, ở core) với vault, hỏi
 * người ở máy khi có điện thoại xin ghép, giữ máy không ngủ khi đang bật.
 *
 * Cố ý:
 *  · KHÔNG gọi `touchActivity()` trong đường của điện thoại — giống MCP: thao tác từ xa không
 *    được giữ vault mở mãi. Vault khoá thì mọi phiên bị ngắt, điện thoại thấy "máy đang khoá".
 *  · Cấu hình nằm NGOÀI vault (đọc được khi vault khoá, không có bí mật). Khoá desktop, danh sách
 *    thiết bị và tunnel token nằm TRONG vault, mã hoá DEK.
 *  · Không mở khoá vault từ xa, không có đường nào trả mật khẩu/key về điện thoại.
 */

const URL_TIMEOUT_MS = 45_000
const HEALTH_TIMEOUT_MS = 90_000
const TICK_MS = 15_000
const VAULT_WAIT_MS = 3_000
const AUTH_FAIL_EVENT_GAP_MS = 60_000

function settingsPath(): string {
  return join(app.getPath('userData'), 'remote-settings.json')
}

function readSettings(): RemoteStoredSettings {
  try {
    return normalizeRemoteSettings(JSON.parse(readFileSync(settingsPath(), 'utf8')))
  } catch {
    return normalizeRemoteSettings(null)
  }
}

function writeSettings(value: RemoteStoredSettings): void {
  try {
    mkdirSync(dirname(settingsPath()), { recursive: true })
    writeFileSync(settingsPath(), JSON.stringify(value, null, 2), { mode: 0o600 })
  } catch (error) {
    console.error('[remote] cannot write settings', error instanceof Error ? error.message : error)
  }
}

function broadcast(channel: string, payload?: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

const netFetch = (url: string): Promise<Response> => net.fetch(url, { cache: 'no-store' })

export function registerRemoteIpc(mainWindow: () => BrowserWindow | null, terminals: TerminalBridge): () => void {
  let settings = readSettings()
  let phase: RemotePhase = 'off'
  let error: RemoteErrorCode | null = null
  let errorDetail: string | null = null
  let progress: number | null = null
  let publicUrl: string | null = null
  let publicHost: string | null = null
  let healthToken = randomToken()
  let gateway: RemoteGateway | null = null
  let http: RemoteHttpServer | null = null
  let tunnel: CloudflaredRun | null = null
  let blockerId: number | null = null
  let tickTimer: NodeJS.Timeout | null = null
  let vaultTimer: NodeJS.Timeout | null = null
  /** Tăng mỗi lần bật/tắt: lần khởi động cũ còn đang chạy dở thấy số khác là tự bỏ. */
  let runId = 0
  let identityCache: RemoteIdentity | null = null
  let fingerprint: string | null = null
  let lastAuthFailEvent = 0
  let progressPushedAt = 0
  const pendingPairs = new Map<string, { resolve: (approved: boolean) => void; request: RemotePairApproval }>()

  /** Cửa sổ CHÍNH — nơi vẽ hộp duyệt (cùng lý do với MCP: cửa sổ phụ không có hộp hỏi). */
  const mainSender = (): WebContents | null => {
    const win = mainWindow()
    return win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null
  }

  const vaultUnlocked = (): boolean => getVault().state() === 'unlocked'

  const devices = new JsonDeviceStore(
    () => getVault().getRemoteDevicesJson(),
    (json) => getVault().setRemoteDevicesJson(json),
    () => broadcast(IPC.REMOTE_DEVICES_EVENT)
  )

  const status = (): RemoteStatusDto => ({
    enabled: settings.enabled,
    phase,
    mode: settings.mode,
    url: phase === 'ready' || phase === 'starting' ? publicUrl : null,
    error,
    errorDetail,
    progress,
    sessions: (gateway?.sessions() ?? []).map((s) => ({
      deviceId: s.deviceId,
      deviceName: s.deviceName,
      startedAt: s.startedAt,
      lastActiveAt: s.lastActiveAt
    })),
    offerExpiresAt: gateway?.offerExpiresAt() ?? null,
    fingerprint
  })

  const pushStatus = (): void => broadcast(IPC.REMOTE_STATUS_EVENT, status())

  const setPhase = (next: RemotePhase, code: RemoteErrorCode | null = null, detail: string | null = null): void => {
    phase = next
    error = code
    errorDetail = detail
    if (next !== 'downloading') progress = null
    pushStatus()
  }

  /** Khoá danh tính của desktop — sinh lần đầu, cất trong vault (khoá riêng mã hoá DEK). */
  const identity = async (): Promise<RemoteIdentity | null> => {
    if (!vaultUnlocked()) {
      identityCache = null
      return null
    }
    if (identityCache) return identityCache
    const vault = getVault()
    let stored = vault.getRemoteIdentity()
    if (!stored) {
      const pair = await generateSigningKeyPair(true)
      stored = { publicKey: await exportPublicKey(pair.publicKey), privateKeyPkcs8: await exportPrivateKey(pair.privateKey) }
      vault.setRemoteIdentity(stored.publicKey, stored.privateKeyPkcs8)
    }
    identityCache = { publicKey: stored.publicKey, privateKey: await importSigningPrivateKey(stored.privateKeyPkcs8) }
    fingerprint = await keyFingerprint(stored.publicKey)
    return identityCache
  }

  const finishPair = (requestId: string, approved: boolean): void => {
    const entry = pendingPairs.get(requestId)
    if (!entry) return
    pendingPairs.delete(requestId)
    entry.resolve(approved)
    broadcast(IPC.REMOTE_PAIR_RESOLVED_EVENT, requestId)
  }

  const approvePairing = (request: RemotePairApproval, signal: AbortSignal): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      const target = mainSender()
      if (!target || signal.aborted) {
        resolve(false)
        return
      }
      pendingPairs.set(request.requestId, { resolve, request })
      signal.addEventListener('abort', () => finishPair(request.requestId, false), { once: true })
      const dto: RemotePairRequestDto = { ...request }
      target.send(IPC.REMOTE_PAIR_REQUEST_EVENT, dto)
      const win = mainWindow()
      if (win && !win.isDestroyed() && !win.isVisible()) win.show()
    })

  const hostsForPhone = (): ReturnType<typeof remoteVisibleHosts> => {
    const vault = getVault()
    const groups = new Map(vault.listGroups().map((g) => [g.id, g]))
    return remoteVisibleHosts(vault.listHosts(), settings.hosts, (host) =>
      resolveProduction(
        host.groupId,
        (id) => groups.get(id)?.production === true,
        (id) => groups.get(id)?.parentId ?? null
      )
    )
  }

  const ops = createRemoteOps({
    bridge: terminals,
    mainSender,
    visibleHosts: hostsForPhone,
    broadcast: (name, data, filter) => gateway?.broadcast(name, data, filter)
  })

  /** Thao tác điện thoại gọi được (danh sách đầy đủ ở `remote/ops.ts`). */
  const handle = async (session: RemoteSessionInfo, op: string, args: unknown): Promise<unknown> => {
    if (!vaultUnlocked()) throw new RemoteOpError('locked')
    switch (op) {
      case 'ping':
        return { now: Date.now() }
      case 'status':
        return { desktop: hostname(), device: session.deviceName }
      default:
        return ops.handle(session, op, args)
    }
  }

  const onEvent = (event: RemoteGatewayEvent): void => {
    switch (event.kind) {
      case 'paired':
        recordEvent({ kind: 'info', source: 'remote', severity: 'info', title: `Đã ghép điện thoại "${event.deviceName}"` })
        break
      case 'pair-denied':
        if (event.reason === 'bad-mac' || event.reason === 'exhausted') {
          recordEvent({
            kind: 'alert',
            source: 'remote',
            severity: 'warning',
            title: 'Từ chối một yêu cầu ghép: mã QR không đúng',
            detail: event.reason === 'exhausted' ? 'Lời mời đã bị huỷ sau nhiều lần sai.' : null
          })
        }
        break
      case 'auth-fail': {
        // Ai đó gõ cửa liên tục thì chỉ ghi một dòng mỗi phút, không làm ngập trung tâm thông báo
        const now = Date.now()
        if (now - lastAuthFailEvent < AUTH_FAIL_EVENT_GAP_MS) break
        lastAuthFailEvent = now
        recordEvent({
          kind: 'alert',
          source: 'remote',
          severity: 'warning',
          title: 'Một thiết bị không được ghép đã thử kết nối',
          detail: event.reason === 'bad-signature' ? 'Chữ ký không khớp thiết bị đã ghép.' : 'Thiết bị không có trong danh sách.'
        })
        break
      }
      case 'pin-bad':
        recordEvent({
          kind: 'alert',
          source: 'remote',
          severity: 'warning',
          title: `Sai PIN trên "${event.deviceName}"`,
          detail: `Còn ${event.left} lần sai trước khi thiết bị bị thu hồi${event.lockedUntil ? '; đang khoá 15 phút' : ''}.`
        })
        break
      case 'auto-revoked':
        ops.deviceRevoked(event.deviceId)
        recordEvent({
          kind: 'alert',
          source: 'remote',
          severity: 'critical',
          title: `Đã tự thu hồi "${event.deviceName}" vì sai PIN quá nhiều lần`
        })
        break
      case 'session-start':
        recordEvent({ kind: 'info', source: 'remote', severity: 'info', title: `"${event.session.deviceName}" bắt đầu điều khiển` })
        break
      case 'session-end':
        ops.sessionEnded(event.session)
        recordEvent({ kind: 'info', source: 'remote', severity: 'info', title: `"${event.session.deviceName}" đã ngắt`, detail: event.reason })
        break
    }
  }

  // ── Bật / tắt ──────────────────────────────────────────────────────────────────────────────

  const stopRuntime = async (): Promise<void> => {
    if (vaultTimer) clearTimeout(vaultTimer)
    vaultTimer = null
    if (tickTimer) clearInterval(tickTimer)
    tickTimer = null
    gateway?.closeAll('shutdown')
    gateway = null
    for (const id of [...pendingPairs.keys()]) finishPair(id, false)
    tunnel?.stop()
    tunnel = null
    const server = http
    http = null
    await server?.close()
    if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
    blockerId = null
    publicUrl = null
    publicHost = null
  }

  const tick = (): void => {
    if (!gateway) return
    if (!vaultUnlocked()) {
      identityCache = null
      if (gateway.connectionCount() > 0) gateway.closeAll('locked')
    }
    gateway.tick()
    pushStatus()
  }

  const start = async (): Promise<void> => {
    const myRun = ++runId
    await stopRuntime()
    if (myRun !== runId) return
    if (!vaultUnlocked()) {
      // Không có khoá desktop thì không ký được lời chào; chờ người dùng (hoặc tự mở) mở vault
      setPhase('waiting-vault')
      vaultTimer = setTimeout(() => {
        if (myRun === runId && settings.enabled) void start()
      }, VAULT_WAIT_MS)
      return
    }
    try {
      setPhase('starting')
      await identity()
      const gw = new RemoteGateway({
        identity,
        devices,
        approvePairing,
        hashPin: hashRemotePin,
        verifyPin: verifyRemotePin,
        handle,
        desktopName: () => hostname(),
        onEvent,
        onChange: pushStatus
      })
      gateway = gw
      healthToken = randomToken()
      http = await startRemoteHttpServer({
        port: settings.port,
        gateway: gw,
        publicHost: () => publicHost,
        healthToken: () => healthToken,
        // Trang điện thoại build ra `out/remote-web` (vite.remote.config.ts), cạnh `out/main`
        webRoot: join(__dirname, '../remote-web')
      })
      if (myRun !== runId) return

      let binary: string
      if (settings.binaryPath) {
        if (!existsSync(settings.binaryPath)) throw new RemoteStartError('binary-missing', settings.binaryPath)
        binary = settings.binaryPath
      } else {
        setPhase('downloading')
        progress = 0
        binary = await ensureCloudflared(join(app.getPath('userData'), 'bin'), netFetch, (fraction) => {
          progress = fraction
          const now = Date.now()
          if (now - progressPushedAt > 250) {
            progressPushedAt = now
            pushStatus()
          }
        })
        if (myRun !== runId) return
        setPhase('starting')
      }

      let token: string | undefined
      if (settings.mode === 'fixed') {
        if (!settings.fixedUrl) throw new RemoteStartError('no-fixed-url')
        token = getVault().getRemoteTunnelToken()
        if (!token) throw new RemoteStartError('no-token')
        publicUrl = settings.fixedUrl
        publicHost = new URL(settings.fixedUrl).host
      }

      const emptyConfig = join(app.getPath('userData'), 'remote', 'cloudflared-empty.yml')
      mkdirSync(dirname(emptyConfig), { recursive: true })
      writeFileSync(emptyConfig, '')
      const run = startCloudflared({ binary, emptyConfigPath: emptyConfig, mode: settings.mode, port: http.port, token })
      tunnel = run
      run.onUnexpectedExit((detail) => {
        if (myRun !== runId || tunnel !== run) return
        recordEvent({ kind: 'alert', source: 'remote', severity: 'warning', title: 'Đường hầm Cloudflare đã dừng', detail })
        void stopRuntime().then(() => {
          if (myRun === runId) setPhase('error', isRateLimitedLine(detail) ? 'rate-limited' : 'exited', detail)
        })
      })
      const lastLog = (): string | null => run.logs.at(-1) ?? null

      if (settings.mode === 'quick') {
        publicUrl = await withTimeout(run.url, URL_TIMEOUT_MS, 'no-url', lastLog)
        publicHost = new URL(publicUrl).host
        pushStatus()
      }
      await withTimeout(run.registered, URL_TIMEOUT_MS, 'no-url', lastLog)
      if (myRun !== runId || !publicUrl) return
      // "Tiến trình sống + đã in địa chỉ" chưa có nghĩa là điện thoại vào được: tự gọi qua tunnel
      await probeHealth(publicUrl, healthToken, netFetch, HEALTH_TIMEOUT_MS)
      if (myRun !== runId) return

      blockerId = powerSaveBlocker.start('prevent-app-suspension')
      tickTimer = setInterval(tick, TICK_MS)
      tickTimer.unref()
      setPhase('ready')
      recordEvent({ kind: 'info', source: 'remote', severity: 'info', title: 'Đã bật điều khiển từ điện thoại' })
    } catch (caught) {
      if (myRun !== runId) return
      const code: RemoteErrorCode =
        caught instanceof RemoteStartError ? caught.code : caught instanceof RemoteListenError ? (caught.code === 'port-busy' ? 'port-busy' : 'internal') : 'internal'
      const detail =
        caught instanceof RemoteStartError ? caught.detail : caught instanceof Error ? caught.message : String(caught)
      if (code === 'internal') console.error('[remote] start failed:', caught)
      await stopRuntime()
      if (myRun === runId) setPhase('error', code, detail)
    }
  }

  const disable = async (): Promise<void> => {
    runId++
    await stopRuntime()
    // Tắt hẳn = đóng cả terminal do điện thoại mở. Khởi động lại đường hầm (đổi cấu hình) thì không:
    // điện thoại nối lại là thấy phiên cũ.
    ops.closeAll()
    setPhase('off')
  }

  // ── IPC ────────────────────────────────────────────────────────────────────────────────────

  const settingsDto = (): RemoteSettingsDto => {
    const { enabled: _enabled, ...rest } = settings
    let hasToken = false
    try {
      hasToken = vaultUnlocked() && getVault().hasRemoteTunnelToken()
    } catch {
      hasToken = false
    }
    return { ...rest, hasToken }
  }

  ipcMain.handle(IPC.REMOTE_STATUS, () => status())

  ipcMain.handle(IPC.REMOTE_SETTINGS_GET, () => settingsDto())

  ipcMain.handle(IPC.REMOTE_SETTINGS_SAVE, async (_event, input: RemoteSettingsInput) => {
    const next = normalizeRemoteSettings({ ...input, enabled: settings.enabled })
    // Địa chỉ cố định sai dạng: báo rõ thay vì lặng lẽ lưu chuỗi rỗng
    if (input.mode === 'fixed' && input.fixedUrl && !normalizeRemoteFixedUrl(input.fixedUrl)) throw new Error('remote:bad-fixed-url')
    if (typeof input.token === 'string') {
      if (!vaultUnlocked()) throw new Error('remote:vault-locked')
      getVault().setRemoteTunnelToken(input.token.trim())
    }
    const restart =
      settings.enabled &&
      (next.mode !== settings.mode ||
        next.port !== settings.port ||
        next.fixedUrl !== settings.fixedUrl ||
        next.binaryPath !== settings.binaryPath ||
        (typeof input.token === 'string' && next.mode === 'fixed'))
    settings = next
    writeSettings(settings)
    ops.accessChanged()
    if (restart) void start()
    return settingsDto()
  })

  ipcMain.handle(IPC.REMOTE_ENABLE, () => {
    settings = { ...settings, enabled: true }
    writeSettings(settings)
    void start()
    return status()
  })

  ipcMain.handle(IPC.REMOTE_DISABLE, async () => {
    settings = { ...settings, enabled: false }
    writeSettings(settings)
    await disable()
    return status()
  })

  ipcMain.handle(IPC.REMOTE_OFFER_CREATE, async (): Promise<RemoteOfferDto> => {
    if (!gateway || phase !== 'ready' || !publicUrl) throw new Error('remote:not-ready')
    const id = await identity()
    if (!id || !fingerprint) throw new Error('remote:vault-locked')
    const offer = gateway.createOffer()
    return { link: buildPairLink(publicUrl, offer.secret, fingerprint), expiresAt: offer.expiresAt, fingerprint }
  })

  ipcMain.handle(IPC.REMOTE_OFFER_CANCEL, () => {
    gateway?.cancelOffer()
  })

  ipcMain.handle(IPC.REMOTE_PAIR_DECIDE, (_event, requestId: unknown, approve: unknown) => {
    if (typeof requestId === 'string') finishPair(requestId, approve === true)
  })

  ipcMain.handle(IPC.REMOTE_DEVICES, (): RemoteDeviceDto[] => {
    if (!vaultUnlocked()) return []
    const online = new Set((gateway?.sessions() ?? []).map((s) => s.deviceId))
    const now = Date.now()
    return devices.list().map((d) => toRemoteDeviceDto(d, online.has(d.id), now))
  })

  ipcMain.handle(IPC.REMOTE_DEVICE_REVOKE, (_event, id: unknown) => {
    if (typeof id !== 'string') return
    const record = devices.get(id)
    devices.remove(id)
    gateway?.disconnectDevice(id, 'revoked')
    ops.deviceRevoked(id)
    if (record) recordEvent({ kind: 'info', source: 'remote', severity: 'info', title: `Đã thu hồi "${record.name}"` })
    pushStatus()
  })

  ipcMain.handle(IPC.REMOTE_KICK, () => {
    for (const session of gateway?.sessions() ?? []) gateway?.disconnectDevice(session.deviceId, 'kicked')
    pushStatus()
  })

  // Bật sẵn từ lần trước → bật lại khi app mở (chờ vault nếu cần)
  if (settings.enabled) void start()

  return () => {
    runId++
    ops.dispose()
    void stopRuntime()
  }
}
