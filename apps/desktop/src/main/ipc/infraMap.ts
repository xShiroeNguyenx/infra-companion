import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Notification, type WebContents } from 'electron'
import {
  CONN_SCAN_MAX_BYTES,
  InfraMapStore,
  connScanCommand,
  execOnce,
  mapEventToAppEvent,
  mapNotificationText,
  parseConnScan,
  parseScanTraffic,
  pickMapWatchTargets,
  type McpInfraMapData
} from '@infra/core'
import {
  INFRA_MAP_RELEASED,
  IPC,
  buildInfraGraph,
  hostIpIndex,
  hostMapStatus,
  type HostScanDto,
  type InfraMapConfigDto,
  type InfraMapExportResult,
  type InfraMapListDto,
  type InfraMapScanProgressDto,
  type MapStatus
} from '@infra/shared'
import { NeedsDesktopError, makeHostKeyVerifier, makeKnownHostVerifier, prepareConnection } from './connection'
import { recordEvent } from './events'
import { httpCheckList } from './httpChecks'
import { latestInventory } from './inventory'
import { getLatestSample, monitoredHostIds } from './monitor'
import { readMonitorSettings } from './monitorSettings'
import { HARD_TIMEOUT_MESSAGE, HOST_HARD_TIMEOUT_MS, withHardTimeout } from './hardTimeout'
import { getVault, touchActivity } from './vault'
import { openMainWindow } from '../mainWindow'

/**
 * Sơ đồ hạ tầng — phần main: chạy lệnh quét (chỉ ĐỌC) trên từng host qua kênh exec riêng (xuyên
 * jump + login script, không đụng phiên terminal), parse thành bảng đã gộp, lưu `infra-map.json`.
 * Dựng đồ thị là việc của renderer (`buildInfraGraph` ở shared) — trừ bản cho MCP / Trợ lý AI ở cuối
 * file, vì những bên đó hỏi khi tab sơ đồ có thể đang đóng.
 *
 * Giới hạn để không làm nặng server (docs/infra-map.md mục 5): tối đa 4 host cùng lúc (quét nền: 2),
 * mỗi lệnh 30 giây, trần 1,5 MB output, và một host không bao giờ bị quét chồng hai lượt.
 */
const CONCURRENCY = 4
const EXEC_TIMEOUT_MS = 30_000
const MAX_HOSTS_PER_SCAN = 300

/** Quét nền: kiểm mỗi 30 giây xem host nào tới lượt (mỗi host tối đa 2 phút/lần, xem `pickMapWatchTargets`). */
const WATCH_TICK_MS = 30_000
const WATCH_CONCURRENCY = 2
/** Host cần người nhập mật khẩu / duyệt host key thì quét nền bỏ qua một lúc thay vì thử lại mỗi vòng. */
const WATCH_BLOCK_MS = 30 * 60_000

/** Ảnh SVG xuất ra: trần cho payload từ renderer (sơ đồ 300 node ~ vài trăm KB). */
const MAX_SVG_BYTES = 8 * 1024 * 1024

/** Bản phát hành: theo `INFRA_MAP_RELEASED`; chạy dev (`pnpm dev`) luôn bật để thử. */
export function infraMapEnabled(): boolean {
  return INFRA_MAP_RELEASED || !app.isPackaged
}

let store: InfraMapStore | null = null
function getStore(): InfraMapStore {
  store ??= new InfraMapStore(join(app.getPath('userData'), 'infra-map.json'))
  return store
}

/** Host đang được quét — lượt mới bỏ qua host này thay vì mở thêm một kết nối song song. */
const inFlight = new Set<string>()
/** hostId → mốc được thử lại quét nền (đang cần mật khẩu / host key chưa biết). */
const watchBlocked = new Map<string, number>()

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

/**
 * Quét một host. `sender` null = quét nền: không có ai để hỏi, nên thiếu mật khẩu hoặc host key
 * lạ thì DỪNG im lặng (trả null, không ghi lỗi đè lên lần quét tốt) và tạm bỏ host đó khỏi vòng nền.
 */
async function scanOne(sender: WebContents | null, hostId: string): Promise<HostScanDto | null> {
  // Trần cứng: không có nó, một bước nối treo giữ `inFlight` mãi và host đó không bao giờ được quét lại
  return withHardTimeout(scanOneUnbounded(sender, hostId), HOST_HARD_TIMEOUT_MS, () => getStore().record(hostId, { ok: false, error: HARD_TIMEOUT_MESSAGE }))
}

async function scanOneUnbounded(sender: WebContents | null, hostId: string): Promise<HostScanDto | null> {
  const root = getStore().getConfig().rootScan.includes(hostId)
  let keyRejected = false
  try {
    const prepared = await prepareConnection(sender, hostId)
    const verifier = sender ? makeHostKeyVerifier(sender) : makeKnownHostVerifier(() => (keyRejected = true))
    const res = await execOnce(prepared.chain, connScanCommand({ root }), verifier, {
      loginSteps: prepared.loginSteps,
      timeoutMs: EXEC_TIMEOUT_MS,
      maxOutputBytes: CONN_SCAN_MAX_BYTES
    })
    if (keyRejected) {
      watchBlocked.set(hostId, Date.now() + WATCH_BLOCK_MS)
      return null
    }
    if (!res.stdout.includes('@@ss')) {
      const error = res.error ?? (res.stderr.trim().slice(0, 300) || 'Không chạy được lệnh quét')
      return getStore().record(hostId, { ok: false, error })
    }
    const scan = parseConnScan(res.stdout, { root })
    const traffic = parseScanTraffic(res.stdout, scan.listens)
    if (res.truncated) {
      scan.truncated = true
      // Output bị cắt có thể cắt giữa đoạn @@ti → mốc byte lần này không đủ, đừng tính socket mới từ nó
      traffic.truncated = true
    }
    return getStore().record(hostId, { ok: true, scan, traffic, knownIps: knownPeerIps() })
  } catch (error) {
    if (error instanceof NeedsDesktopError) {
      watchBlocked.set(hostId, Date.now() + WATCH_BLOCK_MS)
      return null
    }
    return getStore().record(hostId, { ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}

function knownSshHosts(): Set<string> {
  return new Set(
    getVault()
      .listHosts()
      .filter((h) => h.protocol === 'ssh')
      .map((h) => h.id)
  )
}

function inventoryIps(): Record<string, string[]> {
  try {
    return Object.fromEntries(latestInventory().map((r) => [r.hostId, r.facts.ipv4]))
  } catch {
    return {}
  }
}

/**
 * Mọi IP thuộc về host trong vault (IP host tự khai khi quét, inventory, hostname là IP). Kết nối ra
 * chỉ bị báo "mất" khi đầu kia là IP nội bộ hoặc nằm trong tập này — IP internet xoay vòng theo DNS
 * (Google, CDN) thì không (xem `watchesLoss`). Vault khoá → undefined = chưa biết, theo dõi như cũ.
 */
function knownPeerIps(): ReadonlySet<string> | undefined {
  const vault = getVault()
  if (vault.state() !== 'unlocked') return undefined
  const { ownIps } = hostIpIndex(vault.listHosts(), getStore().list(), inventoryIps())
  const all = new Set<string>()
  for (const ips of ownIps.values()) for (const ip of ips) all.add(ip)
  return all
}

/**
 * Sự kiện rút ra từ các lần quét vừa ghi (mất kết nối, nối lại, không trả lời, CLOSE-WAIT) → trung
 * tâm thông báo, và một thông báo khay (gộp lại khi nhiều) nếu người dùng bật thông báo hệ điều hành.
 */
function dispatchMapEvents(): void {
  const events = getStore().drainEvents()
  if (events.length === 0) return
  const vault = getVault()
  const hosts = vault.state() === 'unlocked' ? vault.listHosts() : []
  const labelOf = new Map(hosts.map((h) => [h.id, h.label]))
  const { ipToHost } = hostIpIndex(hosts, getStore().list(), inventoryIps())
  const recorded = events.map((e) => {
    const peerId = ipToHost(e.peerIp)
    const input = mapEventToAppEvent(e, { host: labelOf.get(e.hostId) ?? e.hostId, peer: peerId ? (labelOf.get(peerId) ?? null) : null })
    recordEvent(input)
    return input
  })
  const text = mapNotificationText(recorded)
  if (text && readMonitorSettings().osNotify && Notification.isSupported()) {
    const notification = new Notification({ title: 'Infra Companion — sơ đồ hạ tầng', body: text })
    notification.on('click', openMainWindow)
    notification.show()
  }
}

/** Chạy một lượt quét (bấm tay hoặc nền). Tiến độ + kết quả từng host gửi tới MỌI cửa sổ. */
/** Các lượt quét BẤM TAY đang chạy, để nút Dừng cắt được. Quét nền không đăng ký (không có nút nào dừng nó). */
interface ScanRun {
  stopped: boolean
  stop: () => void
  whenStopped: Promise<null>
}
const manualRuns = new Set<ScanRun>()

async function runScan(ids: string[], sender: WebContents | null, concurrency: number): Promise<HostScanDto[]> {
  const background = sender === null
  let stop = (): void => {}
  const run: ScanRun = {
    stopped: false,
    stop: () => {
      run.stopped = true
      stop()
    },
    whenStopped: new Promise<null>((resolve) => {
      stop = () => resolve(null)
    })
  }
  if (!background) manualRuns.add(run)
  for (const id of ids) inFlight.add(id)
  const results: HostScanDto[] = []
  const queue = [...ids]
  let done = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      if (run.stopped) return
      const hostId = queue.shift()
      if (hostId === undefined) return
      let result: HostScanDto | null = null
      try {
        // Dừng giữa chừng: bỏ việc đang chờ (kết nối treo không tự dừng), không ghi kết quả của máy đó
        result = await Promise.race([scanOne(sender, hostId), run.whenStopped])
      } finally {
        inFlight.delete(hostId)
      }
      if (run.stopped && !result) return
      done += 1
      if (result) results.push(result)
      const progress: InfraMapScanProgressDto = {
        hostId,
        done,
        total: ids.length,
        ...(result ? { result } : {}),
        ...(background ? { background: true } : {})
      }
      broadcast(IPC.INFRAMAP_PROGRESS, progress)
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker))
  } finally {
    manualRuns.delete(run)
    // Máy chưa kịp lấy khỏi hàng đợi không còn "đang quét"
    for (const id of ids) inFlight.delete(id)
    if (ids.length > 0) {
      try {
        getStore().flush()
      } catch (error) {
        console.error('[infra-map] cannot write store:', error instanceof Error ? error.message : error)
      }
      dispatchMapEvents()
    }
  }
  return results
}

/**
 * Quét nền: host đang bật Monitoring, đã từng quét sơ đồ thành công (người dùng đã chủ động dùng
 * sơ đồ với host đó), đang trả lời Monitoring, và đã quá 2 phút từ lần thử trước. Không quét nền
 * khi vault khoá, khi người dùng tắt "Canh nền", và không giữ vault mở (không gọi `touchActivity`).
 */
let watchRunning = false
async function watchTick(): Promise<void> {
  if (watchRunning) return
  const s = getStore()
  if (!s.getConfig().watch) return
  const vault = getVault()
  if (vault.state() !== 'unlocked') return
  const now = Date.now()
  const ssh = knownSshHosts()
  const ids = pickMapWatchTargets(
    monitoredHostIds().map((id) => ({
      hostId: id,
      ssh: ssh.has(id),
      inFlight: inFlight.has(id),
      blockedUntil: watchBlocked.get(id) ?? null,
      monitorOk: getLatestSample(id)?.ok === true,
      last: s.lastAttempt(id)
    })),
    now
  )
  if (ids.length === 0) return
  watchRunning = true
  try {
    await runScan(ids, null, WATCH_CONCURRENCY)
  } catch (error) {
    console.error('[infra-map] background scan failed:', error instanceof Error ? error.message : error)
  } finally {
    watchRunning = false
  }
}

/**
 * Sơ đồ cho MCP / Trợ lý AI: dựng đúng như renderer dựng (cùng `buildInfraGraph`), trạng thái host
 * lấy từ Monitoring. Chiếu xuống những gì AI được thấy (bỏ địa chỉ, ẩn host chưa chia sẻ) là việc
 * của `projectInfraMap` ở core. null = vault khoá hoặc chưa quét host nào.
 */
export function infraMapForMcp(): McpInfraMapData | null {
  const vault = getVault()
  if (vault.state() !== 'unlocked') return null
  const s = getStore()
  const scans = s.list()
  if (!scans.some((r) => r.scan)) return null
  const hosts = vault.listHosts().filter((h) => h.protocol !== 'serial')
  const graph = buildInfraGraph({
    hosts: hosts.map((h) => ({ id: h.id, label: h.label, groupId: h.groupId, hostname: h.hostname, protocol: h.protocol, jumpChain: h.jumpChain, loginSteps: h.loginSteps })),
    groups: vault.listGroups(),
    scans,
    inventoryIps: inventoryIps(),
    tunnels: vault.listTunnels(),
    replPairs: vault.listReplPairs(),
    checks: httpCheckList(),
    config: s.getConfig()
  })
  const now = Date.now()
  const statuses: Record<string, MapStatus> = {}
  for (const h of hosts) statuses[h.id] = hostMapStatus({ sample: getLatestSample(h.id) ?? null }, now).status
  return { graph, statuses }
}

export function registerInfraMapIpc(): () => void {
  ipcMain.handle(IPC.INFRAMAP_LIST, (): InfraMapListDto => {
    const s = getStore()
    let scans = s.list()
    // Host đã xoá khỏi vault thì không trả về nữa (kho không biết lúc host bị xoá)
    if (getVault().state() === 'unlocked') {
      const ids = new Set(getVault().listHosts().map((h) => h.id))
      scans = scans.filter((r) => ids.has(r.hostId))
    }
    return { scans, config: s.getConfig() }
  })

  ipcMain.handle(IPC.INFRAMAP_SCAN, async (event, hostIds: unknown): Promise<HostScanDto[]> => {
    touchActivity()
    const known = knownSshHosts()
    const ids = (Array.isArray(hostIds) ? hostIds : [])
      .filter((x): x is string => typeof x === 'string' && known.has(x) && !inFlight.has(x))
      .slice(0, MAX_HOSTS_PER_SCAN)
    // Người dùng đã tự bấm quét (có hộp hỏi mật khẩu / host key) → cho quét nền thử lại host đó
    for (const id of ids) watchBlocked.delete(id)
    return runScan(ids, event.sender, CONCURRENCY)
  })

  ipcMain.handle(IPC.INFRAMAP_CANCEL, (): void => {
    for (const run of manualRuns) run.stop()
  })

  ipcMain.handle(IPC.INFRAMAP_SAVE_CONFIG, (_e, config: unknown): InfraMapConfigDto => getStore().saveConfig(config))

  ipcMain.handle(IPC.INFRAMAP_EXPORT_SVG, async (_e, svg: unknown, name: unknown): Promise<InfraMapExportResult> => {
    if (typeof svg !== 'string' || !svg.startsWith('<svg') || Buffer.byteLength(svg, 'utf8') > MAX_SVG_BYTES) {
      return { ok: false, message: 'Ảnh sơ đồ không hợp lệ' }
    }
    const safe = typeof name === 'string' ? name.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 60) : ''
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: 'Xuất sơ đồ hạ tầng ra SVG',
      defaultPath: `infra-map${safe ? `-${safe}` : ''}-${new Date().toISOString().slice(0, 10)}.svg`,
      filters: [{ name: 'SVG', extensions: ['svg'] }]
    }
    const pick = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true, message: 'Đã huỷ' }
    try {
      await writeFile(pick.filePath, svg, 'utf8')
      return { ok: true, path: pick.filePath, message: `Đã lưu ${pick.filePath}` }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })

  // Tính năng đang ẩn thì không quét nền (người dùng không thấy, không tắt được)
  if (!infraMapEnabled()) return () => {}
  const timer = setInterval(() => void watchTick(), WATCH_TICK_MS)
  timer.unref()
  return () => clearInterval(timer)
}
