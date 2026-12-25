import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ConnScanDto, HostScanDto, InfraMapConfigDto, MapScanEvent, ScanConn, ScanListen, TrafficGroup } from '@infra/shared'
import { MAP_IGNORED_PORTS, cleanInfraMapConfig, emptyInfraMapConfig } from '@infra/shared'
import { cleanConnHistory, lostFromHistory, updateConnHistory, type ConnHistory } from './connHistory'
import { computeTraffic, type ParsedTraffic, type TrafficSnapshot } from './traffic'

/**
 * Kho của sơ đồ hạ tầng: lần quét GẦN NHẤT của từng host (đã gộp, không có dòng `ss` thô) và cấu
 * hình do user tạo (vị trí node, node / đường tự vẽ). Một file JSON ở userData (`infra-map.json`),
 * giống `http-checks.json`: không có bí mật nào, và là lựa chọn theo máy (chưa đồng bộ).
 *
 * Ghi theo lô: `record()` chỉ sửa bộ nhớ, `flush()` ghi file (main gọi sau mỗi đợt quét) — 50 host
 * là một lần ghi chứ không phải 50. Ghi qua file tạm rồi `rename` để mất điện giữa chừng không để
 * lại file nửa vời.
 */

/** "Cổng mới" giữ nhãn trong 24 giờ kể từ lần đầu thấy nó nghe. */
export const NEW_PORT_WINDOW_MS = 24 * 3600_000
const MAX_PORT_MEMORY = 500

interface StoredHost {
  hostId: string
  attemptAt: number
  ok: boolean
  error: string | null
  scanAt: number | null
  scan: ConnScanDto | null
  /** Lần quét thành công đầu tiên: cổng nghe từ lúc đó là "đã có", không phải "mới". */
  firstScanAt: number | null
  portFirstSeen: Record<string, number>
  /** Lịch sử kết nối qua các lần quét (phát hiện kết nối bị mất). */
  history: ConnHistory
}

interface StoredFile {
  version: 1
  hosts: Record<string, StoredHost>
  config: InfraMapConfigDto
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' ? v.slice(0, max) : null)

/** Bản quét đọc từ file (ai cũng sửa tay được): giữ đúng hình, bỏ phần sai. */
export function cleanConnScan(raw: unknown): ConnScanDto | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const ips = Array.isArray(r.ips) ? r.ips.map((x) => str(x, 64)).filter((x): x is string => !!x).slice(0, 64) : []
  const listens: ScanListen[] = []
  for (const l of Array.isArray(r.listens) ? r.listens.slice(0, 2000) : []) {
    if (!l || typeof l !== 'object') continue
    const o = l as Record<string, unknown>
    const port = num(o.port)
    if (port === null || port < 0 || port > 65_535) continue
    listens.push({ port, loopbackOnly: o.loopbackOnly === true, process: str(o.process, 32) })
  }
  const conns: ScanConn[] = []
  for (const c of Array.isArray(r.conns) ? r.conns.slice(0, 20_000) : []) {
    if (!c || typeof c !== 'object') continue
    const o = c as Record<string, unknown>
    const dir = o.dir === 'in' || o.dir === 'out' ? o.dir : null
    const state = o.state === 'estab' || o.state === 'syn-sent' || o.state === 'close-wait' ? o.state : null
    const peerIp = str(o.peerIp, 64)
    const count = num(o.count)
    if (!dir || !state || !peerIp || count === null || count <= 0) continue
    conns.push({
      dir,
      localPort: num(o.localPort) ?? 0,
      peerIp,
      peerPort: num(o.peerPort) ?? 0,
      state,
      count,
      process: str(o.process, 32)
    })
  }
  let traffic: TrafficGroup[] | null = null
  if (Array.isArray(r.traffic)) {
    traffic = []
    for (const g of r.traffic.slice(0, 20_000)) {
      if (!g || typeof g !== 'object') continue
      const o = g as Record<string, unknown>
      const dir = o.dir === 'in' || o.dir === 'out' ? o.dir : null
      const peerIp = str(o.peerIp, 64)
      const txBps = num(o.txBps)
      const rxBps = num(o.rxBps)
      if (!dir || !peerIp || txBps === null || rxBps === null || txBps < 0 || rxBps < 0) continue
      traffic.push({ dir, localPort: num(o.localPort) ?? 0, peerIp, peerPort: num(o.peerPort) ?? 0, txBps, rxBps })
    }
  }
  const trafficState = r.trafficState === 'ok' || r.trafficState === 'warming' || r.trafficState === 'unsupported' ? r.trafficState : undefined
  return {
    ips,
    listens,
    conns,
    webTotal: num(r.webTotal),
    truncated: r.truncated === true,
    traffic,
    trafficWindowMs: num(r.trafficWindowMs),
    ...(trafficState ? { trafficState } : {}),
    root: r.root === true ? true : r.root === false ? false : null
  }
}

function cleanStoredHost(hostId: string, raw: unknown): StoredHost | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const attemptAt = num(r.attemptAt)
  if (attemptAt === null) return null
  const portFirstSeen: Record<string, number> = {}
  if (r.portFirstSeen && typeof r.portFirstSeen === 'object') {
    for (const [k, v] of Object.entries(r.portFirstSeen as Record<string, unknown>).slice(0, MAX_PORT_MEMORY)) {
      const n = num(v)
      if (/^\d{1,5}$/.test(k) && n !== null) portFirstSeen[k] = n
    }
  }
  return {
    hostId,
    attemptAt,
    ok: r.ok === true,
    error: str(r.error, 500),
    scanAt: num(r.scanAt),
    scan: cleanConnScan(r.scan),
    firstScanAt: num(r.firstScanAt),
    portFirstSeen,
    history: cleanConnHistory(r.history)
  }
}

/**
 * `traffic`: socket của đoạn `@@ti` (không có = không đo lưu lượng lần này).
 * `knownIps`: IP của các host trong vault — chỉ kết nối tới IP nội bộ hoặc IP này mới bị báo "mất"
 * (xem `watchesLoss`); không có = chưa biết, theo dõi mọi IP.
 */
export type ScanOutcome =
  | { ok: true; scan: ConnScanDto; traffic?: ParsedTraffic | null; knownIps?: ReadonlySet<string> }
  | { ok: false; error: string }

export class InfraMapStore {
  private hosts = new Map<string, StoredHost>()
  private config: InfraMapConfigDto = emptyInfraMapConfig()
  /** Mốc byte lần quét trước của từng host — chỉ trong bộ nhớ (xem traffic.ts). */
  private trafficSnapshots = new Map<string, TrafficSnapshot>()
  /** Sự kiện chờ main lấy đi (`drainEvents`) để báo ra khay / trung tâm thông báo. */
  private pendingEvents: MapScanEvent[] = []

  constructor(private readonly path: string) {
    this.load()
  }

  private load(): void {
    if (!existsSync(this.path)) return
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<StoredFile>
      if (raw.hosts && typeof raw.hosts === 'object') {
        for (const [id, h] of Object.entries(raw.hosts)) {
          const clean = cleanStoredHost(id, h)
          if (clean) this.hosts.set(id, clean)
        }
      }
      this.config = cleanInfraMapConfig(raw.config)
    } catch {
      // File hỏng: bắt đầu lại từ trống. Lần ghi sau sẽ thay nó — lần quét kế tiếp dựng lại được hết.
      this.hosts.clear()
      this.config = emptyInfraMapConfig()
    }
  }

  flush(): void {
    const data: StoredFile = { version: 1, hosts: Object.fromEntries(this.hosts), config: this.config }
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, JSON.stringify(data), 'utf8')
    renameSync(tmp, this.path)
  }

  private toDto(h: StoredHost, now: number): HostScanDto {
    const newPorts: number[] = []
    if (h.scan && h.firstScanAt !== null) {
      for (const l of h.scan.listens) {
        if (MAP_IGNORED_PORTS.has(l.port)) continue
        const seen = h.portFirstSeen[String(l.port)]
        if (seen !== undefined && seen > h.firstScanAt && now - seen < NEW_PORT_WINDOW_MS) newPorts.push(l.port)
      }
    }
    return {
      hostId: h.hostId,
      attemptAt: h.attemptAt,
      ok: h.ok,
      error: h.error,
      scanAt: h.scanAt,
      scan: h.scan,
      newPorts,
      lost: lostFromHistory(h.history)
    }
  }

  list(now: number = Date.now()): HostScanDto[] {
    return [...this.hosts.values()].map((h) => this.toDto(h, now))
  }

  /**
   * Ghi kết quả một lần quét (chưa ghi file — gọi `flush()` sau cả lô). Lần lỗi giữ lại bản quét
   * thành công trước đó để sơ đồ không trống trơn chỉ vì một lần SSH chập chờn.
   */
  record(hostId: string, outcome: ScanOutcome, now: number = Date.now()): HostScanDto {
    const prev = this.hosts.get(hostId)
    const h: StoredHost = prev ?? {
      hostId,
      attemptAt: now,
      ok: false,
      error: null,
      scanAt: null,
      scan: null,
      firstScanAt: null,
      portFirstSeen: {},
      history: {}
    }
    h.attemptAt = now
    if (outcome.ok) {
      const scan: ConnScanDto = { ...outcome.scan }
      if (outcome.traffic) {
        const t = computeTraffic(this.trafficSnapshots.get(hostId) ?? null, outcome.traffic, now)
        this.trafficSnapshots.set(hostId, t.snapshot)
        scan.traffic = t.groups
        scan.trafficWindowMs = t.windowMs
        scan.trafficState = t.state
      }
      const updated = updateConnHistory(h.history, scan, hostId, now, { knownIps: outcome.knownIps })
      h.history = updated.history
      this.pendingEvents.push(...updated.events)
      h.ok = true
      h.error = null
      h.scan = scan
      h.scanAt = now
      const firstTime = h.firstScanAt === null
      if (firstTime) h.firstScanAt = now
      for (const l of outcome.scan.listens) {
        const key = String(l.port)
        if (h.portFirstSeen[key] === undefined && Object.keys(h.portFirstSeen).length < MAX_PORT_MEMORY) h.portFirstSeen[key] = now
      }
    } else {
      h.ok = false
      h.error = outcome.error.slice(0, 500)
    }
    this.hosts.set(hostId, h)
    return this.toDto(h, now)
  }

  remove(hostId: string): void {
    this.hosts.delete(hostId)
    this.trafficSnapshots.delete(hostId)
  }

  /** Lấy (và xoá) các sự kiện rút ra từ những lần `record()` vừa rồi. */
  drainEvents(): MapScanEvent[] {
    const out = this.pendingEvents
    this.pendingEvents = []
    return out
  }

  /** Lần thử quét gần nhất của host (để canh nền không quét chồng lên lần user vừa bấm). */
  lastAttempt(hostId: string): { attemptAt: number; ok: boolean; everOk: boolean } | null {
    const h = this.hosts.get(hostId)
    return h ? { attemptAt: h.attemptAt, ok: h.ok, everOk: h.scanAt !== null } : null
  }

  getConfig(): InfraMapConfigDto {
    return this.config
  }

  /** Lưu cấu hình (đã làm sạch) và ghi file ngay. */
  saveConfig(raw: unknown): InfraMapConfigDto {
    this.config = cleanInfraMapConfig(raw)
    this.flush()
    return this.config
  }
}
