/**
 * Sơ đồ hạ tầng — phần THUẦN dùng chung main/renderer: kiểu dữ liệu, dựng đồ thị từ những gì app
 * đã biết (host, lần quét `ss`, tunnel, replication, URL, đường tự vẽ), tính vùng ảnh hưởng khi một
 * node hỏng, bố cục theo tầng và mức trạng thái.
 *
 * Đặt ở `shared` vì renderer cần chạy `impactOf` ngay khi bấm "Giả sử hỏng" (không qua IPC) và
 * renderer không được import `@infra/core`. Test nằm ở `packages/core/src/infraMap/` (vitest chỉ
 * quét core). Lệnh quét + parser nằm ở core (`infraMap/connScan.ts`) vì chỉ main chạy chúng.
 *
 * Kế hoạch + các bẫy đã tính: docs/infra-map.md.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Kết quả quét một host (main → renderer)
// ─────────────────────────────────────────────────────────────────────────────

/** Trạng thái TCP được giữ lại. TIME-WAIT bị bỏ ngay trên server; các trạng thái đóng khác không có ích cho sơ đồ. */
export type ConnState = 'estab' | 'syn-sent' | 'close-wait'

export interface ScanListen {
  port: number
  /** Chỉ nghe trên loopback (127.0.0.1 / ::1): máy khác không nối vào được. */
  loopbackOnly: boolean
  /** Tên tiến trình khi `ss -p` đọc được (cùng user SSH hoặc root); null = không biết. */
  process: string | null
}

/** Một nhóm kết nối đã gộp (cùng hướng, cùng đầu kia, cùng trạng thái, cùng tiến trình). */
export interface ScanConn {
  /** in = máy khác nối vào cổng `localPort` của máy này; out = máy này nối tới `peerIp:peerPort`. */
  dir: 'in' | 'out'
  /** in: cổng service của máy này; out: 0. */
  localPort: number
  peerIp: string
  /** out: cổng service bên kia; in: 0. */
  peerPort: number
  state: ConnState
  count: number
  process: string | null
}

export interface ConnScanDto {
  /** IP của chính máy (`hostname -I`). */
  ips: string[]
  listens: ScanListen[]
  conns: ScanConn[]
  /** Tổng kết nối ESTAB vào cổng 80/443, kể cả phần IP không được liệt kê; null = không đọc được. */
  webTotal: number | null
  /** Output bị cắt (trần dòng / byte): sơ đồ có thể thiếu cạnh. */
  truncated: boolean
  /**
   * Lưu lượng trung bình theo nhóm kết nối giữa lần quét này và lần trước (byte từng socket của
   * `ss -ti`). null = chưa đo được: lần quét đầu (cần hai mốc), hoặc `ss` không in byte.
   */
  traffic?: TrafficGroup[] | null
  /** Khoảng thời gian lấy trung bình (ms). */
  trafficWindowMs?: number | null
  /** ok = có số; warming = mới có một mốc; unsupported = `ss` của máy không in byte từng kết nối. */
  trafficState?: 'ok' | 'warming' | 'unsupported'
  /** Quét bằng `sudo -n`: true = chạy được (thấy tên mọi tiến trình), false = sudo đòi mật khẩu → quét thường, null = không yêu cầu / không biết. */
  root?: boolean | null
  /**
   * TIME-WAIT chiều RA theo đầu kia (top 200). Client đóng kết nối sau mỗi request thì lúc quét
   * gần như không còn ESTAB: đây là bằng chứng phụ thuộc VẪN đang được dùng. Chỉ lịch sử kết nối
   * đọc nó, sơ đồ không vẽ cạnh từ nó. Không có = bản quét cũ / không đọc được.
   */
  outTimeWait?: Array<{ peerIp: string; peerPort: number; count: number }>
}

/** Lưu lượng của MỘT nhóm kết nối, nhìn từ máy báo cáo: tx = máy này gửi đi, rx = máy này nhận về (byte/giây). */
export interface TrafficGroup {
  dir: 'in' | 'out'
  localPort: number
  peerIp: string
  peerPort: number
  txBps: number
  rxBps: number
}

/** Kết nối RA từng ổn định nay không còn thấy (2 lần quét liên tiếp). */
export interface LostConnDto {
  peerIp: string
  peerPort: number
  process: string | null
  lostAt: number
  /** Số kết nối ESTAB lần cuối còn thấy. */
  lastCount: number
}

/** Sự kiện rút ra khi so lần quét này với lịch sử: báo ra trung tâm thông báo / khay. */
export type MapScanEventKind = 'lost' | 'recovered' | 'syn' | 'closewait'
export interface MapScanEvent {
  kind: MapScanEventKind
  hostId: string
  dir: 'in' | 'out'
  peerIp: string
  /** out: cổng bên kia; in: cổng của máy này. */
  port: number
  process: string | null
  count: number
  at: number
  /** Chỉ có ở 'recovered': lúc kết nối này bị ghi là mất. */
  lostAt?: number
}

export interface HostScanDto {
  hostId: string
  /** Lần thử gần nhất (thành công hay không). */
  attemptAt: number
  ok: boolean
  error: string | null
  /** Lần quét THÀNH CÔNG gần nhất — giữ lại khi lần sau lỗi để sơ đồ không trống trơn. */
  scanAt: number | null
  scan: ConnScanDto | null
  /** Cổng bắt đầu nghe trong 24 giờ qua (so với lần quét đầu tiên của host): gợi ý "service mới". */
  newPorts: number[]
  /** Kết nối ra từng ổn định nay đã mất (giữ 24 giờ, hoặc tới khi nối lại). */
  lost?: LostConnDto[]
}

/**
 * Sơ đồ hạ tầng đã cho người dùng thấy chưa. `false` = bản phát hành ẩn hết (danh mục công cụ, Ctrl+K,
 * công cụ AI/MCP, quét nền, bộ lọc nguồn "Sơ đồ" trong thông báo); `pnpm dev` vẫn thấy để thử tiếp.
 * Bật lên: đổi thành `true` + đưa ghi chú phát hành soạn sẵn ở docs/infra-map.md vào CHANGELOG.
 */
export const INFRA_MAP_RELEASED = true

/** Mở tab: mọi lần quét đã lưu + cấu hình sơ đồ. */
export interface InfraMapListDto {
  scans: HostScanDto[]
  config: InfraMapConfigDto
}

export interface InfraMapScanProgressDto {
  hostId: string
  done: number
  total: number
  /** Kết quả của host vừa quét xong (kể cả lượt quét nền do main tự chạy). */
  result?: HostScanDto
  /** Lượt quét nền (canh nền), không phải do user bấm. */
  background?: boolean
}

export interface InfraMapExportResult {
  ok: boolean
  /** Người dùng đóng hộp chọn file — không phải lỗi, không cần báo. */
  canceled?: boolean
  path?: string
  message: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Cấu hình sơ đồ do user tạo (vị trí, node / đường tự vẽ) — lưu ở userData
// ─────────────────────────────────────────────────────────────────────────────

export type MapCustomKind = 'lb' | 'cdn' | 'firewall' | 'external' | 'other'
export const MAP_CUSTOM_KINDS: readonly MapCustomKind[] = ['lb', 'cdn', 'firewall', 'external', 'other']

export interface MapCustomNode {
  id: string
  label: string
  kind: MapCustomKind
}

/** Đường tự vẽ: `from` phụ thuộc `to` (from gọi to). */
export interface MapManualEdge {
  id: string
  from: string
  to: string
  label: string
}

/** Môi trường của một cụm: tách Production / Staging trên sơ đồ. `none` = không đoán được (Internet, URL…). */
export type MapEnv = 'prod' | 'staging' | 'none'
export const MAP_ENVS: readonly MapEnv[] = ['prod', 'staging', 'none']

/** Cột cố định của sơ đồ cụm, trái → phải: đường vào → ứng dụng → dữ liệu → bên ngoài. */
export type MapLane = 'entry' | 'app' | 'data' | 'external'
export const MAP_LANES: readonly MapLane[] = ['entry', 'app', 'data', 'external']

/**
 * Những gì user sửa so với cụm app gợi ý (`clusterInfraGraph`). Không lưu bản thân các cụm: cụm được
 * tính lại mỗi lần từ lần quét, chỉ phần user đè lên mới cần nhớ.
 */
export interface MapClusterEdits {
  /** node id → id cụm user chọn cho nó (đè gợi ý). Cụm `u:…` là cụm user tự tạo. */
  assign: Record<string, string>
  /** id cụm → tên user đặt. */
  names: Record<string, string>
  env: Record<string, MapEnv>
  lane: Record<string, MapLane>
}

export interface InfraMapConfigDto {
  positions: Record<string, { x: number; y: number }>
  customNodes: MapCustomNode[]
  manualEdges: MapManualEdge[]
  clusters: MapClusterEdits
  /**
   * Canh nền: main tự quét lại (2 phút/lần) host đang bật Monitoring VÀ đã từng quét sơ đồ thành
   * công, kể cả khi tab đóng, để phát hiện kết nối bị mất và báo ra khay.
   */
  watch: boolean
  /** Host được quét bằng `sudo -n` (không bao giờ hỏi mật khẩu) để thấy tên mọi tiến trình. */
  rootScan: string[]
}

const MAX_POSITIONS = 5000
const MAX_CUSTOM = 300
const MAX_MANUAL = 1000
const MAX_LABEL = 80
const ID_RE = /^[A-Za-z0-9:._@>\-[\]]{1,200}$/

export function emptyInfraMapConfig(): InfraMapConfigDto {
  return { positions: {}, customNodes: [], manualEdges: [], clusters: emptyClusterEdits(), watch: true, rootScan: [] }
}

export function emptyClusterEdits(): MapClusterEdits {
  return { assign: {}, names: {}, env: {}, lane: {} }
}

const MAX_CLUSTER_EDITS = 1000

function cleanClusterEdits(raw: unknown): MapClusterEdits {
  const out = emptyClusterEdits()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  const entries = (v: unknown): Array<[string, unknown]> => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v as Record<string, unknown>) : [])
  for (const [nodeId, clusterId] of entries(r.assign)) {
    if (Object.keys(out.assign).length >= MAX_POSITIONS) break
    const n = cleanId(nodeId)
    const c = cleanId(clusterId)
    if (n && c) out.assign[n] = c
  }
  for (const [id, name] of entries(r.names)) {
    if (Object.keys(out.names).length >= MAX_CLUSTER_EDITS) break
    const c = cleanId(id)
    const label = cleanLabel(name)
    if (c && label) out.names[c] = label
  }
  for (const [id, env] of entries(r.env)) {
    if (Object.keys(out.env).length >= MAX_CLUSTER_EDITS) break
    const c = cleanId(id)
    if (c && MAP_ENVS.includes(env as MapEnv)) out.env[c] = env as MapEnv
  }
  for (const [id, lane] of entries(r.lane)) {
    if (Object.keys(out.lane).length >= MAX_CLUSTER_EDITS) break
    const c = cleanId(id)
    if (c && MAP_LANES.includes(lane as MapLane)) out.lane[c] = lane as MapLane
  }
  return out
}

function cleanLabel(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_LABEL) : ''
}

function cleanId(v: unknown): string | null {
  return typeof v === 'string' && ID_RE.test(v) ? v : null
}

/**
 * Đọc cấu hình từ file / từ renderer: mọi thứ không đúng hình bị bỏ, có trần số lượng. File ở
 * userData ai cũng sửa tay được, và renderer là phía không tin cậy.
 */
export function cleanInfraMapConfig(raw: unknown): InfraMapConfigDto {
  const out = emptyInfraMapConfig()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>

  if (r.positions && typeof r.positions === 'object') {
    let n = 0
    for (const [id, pos] of Object.entries(r.positions as Record<string, unknown>)) {
      if (n >= MAX_POSITIONS) break
      if (!cleanId(id) || !pos || typeof pos !== 'object') continue
      const { x, y } = pos as { x?: unknown; y?: unknown }
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue
      if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) continue
      out.positions[id] = { x: Math.round(x), y: Math.round(y) }
      n += 1
    }
  }

  if (Array.isArray(r.customNodes)) {
    const seen = new Set<string>()
    for (const item of r.customNodes) {
      if (out.customNodes.length >= MAX_CUSTOM) break
      if (!item || typeof item !== 'object') continue
      const c = item as Record<string, unknown>
      const id = cleanId(c.id)
      const label = cleanLabel(c.label)
      if (!id || !label || seen.has(id)) continue
      const kind = MAP_CUSTOM_KINDS.includes(c.kind as MapCustomKind) ? (c.kind as MapCustomKind) : 'other'
      seen.add(id)
      out.customNodes.push({ id, label, kind })
    }
  }

  if (Array.isArray(r.manualEdges)) {
    const seen = new Set<string>()
    for (const item of r.manualEdges) {
      if (out.manualEdges.length >= MAX_MANUAL) break
      if (!item || typeof item !== 'object') continue
      const e = item as Record<string, unknown>
      const id = cleanId(e.id)
      const from = cleanId(e.from)
      const to = cleanId(e.to)
      if (!id || !from || !to || from === to || seen.has(id)) continue
      seen.add(id)
      out.manualEdges.push({ id, from, to, label: cleanLabel(e.label) })
    }
  }
  out.clusters = cleanClusterEdits(r.clusters)
  if (r.watch === false) out.watch = false
  if (Array.isArray(r.rootScan)) {
    out.rootScan = [...new Set(r.rootScan.map(cleanId).filter((x): x is string => x !== null))].slice(0, MAX_CUSTOM * 10)
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// Địa chỉ IP & tên service
// ─────────────────────────────────────────────────────────────────────────────

function ipv4Parts(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every((p) => p <= 255) ? parts : null
}

export function isLoopbackIp(ip: string): boolean {
  const v4 = ipv4Parts(ip)
  if (v4) return v4[0] === 127
  return ip === '::1'
}

/** Dải nội bộ: RFC 1918, CGNAT 100.64/10, link-local, IPv6 ULA / link-local. */
export function isPrivateIp(ip: string): boolean {
  const v4 = ipv4Parts(ip)
  if (v4) {
    const [a, b] = v4 as [number, number, number, number]
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
  }
  const low = ip.toLowerCase()
  return /^f[cd][0-9a-f]{2}:/.test(low) || low.startsWith('fe80:')
}

export function isIpLiteral(s: string): boolean {
  return ipv4Parts(s) !== null || (s.includes(':') && /^[0-9a-fA-F:.]+$/.test(s))
}

/** Cổng không vẽ: 22 là chính phiên SSH của app (và các bước jump) — vẽ ra thì mọi máy đều "phụ thuộc" gate. */
export const MAP_IGNORED_PORTS: ReadonlySet<number> = new Set([22])

/** Cổng dồn thành một cạnh "web" từ Internet (80 và 443 thường cùng một service). */
const WEB_PORTS: ReadonlySet<number> = new Set([80, 443])

const PORT_SERVICES: Readonly<Record<number, string>> = {
  21: 'FTP',
  25: 'SMTP',
  53: 'DNS',
  80: 'HTTP',
  110: 'POP3',
  143: 'IMAP',
  389: 'LDAP',
  443: 'HTTPS',
  465: 'SMTPS',
  587: 'SMTP',
  636: 'LDAPS',
  873: 'rsync',
  993: 'IMAPS',
  995: 'POP3S',
  1433: 'MSSQL',
  1521: 'Oracle',
  2049: 'NFS',
  2181: 'ZooKeeper',
  2375: 'Docker',
  2376: 'Docker',
  3306: 'MySQL',
  3389: 'RDP',
  5432: 'PostgreSQL',
  5601: 'Kibana',
  5672: 'RabbitMQ',
  6379: 'Redis',
  6443: 'Kubernetes',
  8009: 'Tomcat AJP',
  8080: 'HTTP 8080',
  8443: 'HTTPS 8443',
  8983: 'Solr',
  9000: 'PHP-FPM',
  9042: 'Cassandra',
  9090: 'Prometheus',
  9092: 'Kafka',
  9100: 'node_exporter',
  9200: 'Elasticsearch',
  9300: 'Elasticsearch',
  11211: 'Memcached',
  15672: 'RabbitMQ',
  27017: 'MongoDB'
}

/** Tên tiến trình (comm, tối đa 15 ký tự) → tên service. So khớp theo tiền tố: `php-fpm7.4` vẫn là PHP-FPM. */
const PROCESS_SERVICES: ReadonlyArray<[prefix: string, name: string]> = [
  ['mysqld', 'MySQL'],
  ['mariadbd', 'MariaDB'],
  ['postgres', 'PostgreSQL'],
  ['redis-server', 'Redis'],
  ['memcached', 'Memcached'],
  ['httpd', 'Apache'],
  ['apache2', 'Apache'],
  ['nginx', 'Nginx'],
  ['haproxy', 'HAProxy'],
  ['php-fpm', 'PHP-FPM'],
  ['mongod', 'MongoDB'],
  ['beam.smp', 'RabbitMQ'],
  ['java', 'Java'],
  ['node', 'Node'],
  ['python', 'Python'],
  ['gunicorn', 'Gunicorn'],
  ['dockerd', 'Docker'],
  ['docker-proxy', 'Docker'],
  ['squid', 'Squid'],
  ['named', 'DNS'],
  ['master', 'Postfix'],
  ['sshd', 'SSH']
]

function processService(process: string | null): string | null {
  if (!process) return null
  const p = process.toLowerCase()
  for (const [prefix, name] of PROCESS_SERVICES) if (p.startsWith(prefix)) return name
  return null
}

/**
 * Tên service của một cổng. Có tên tiến trình thì dùng (chắc chắn); không thì đoán theo cổng
 * (`guessed: true`, giao diện phải nói rõ là đoán). Java trên cổng Tomcat quen thì gọi là Tomcat.
 */
export function serviceName(port: number, process: string | null): { name: string; guessed: boolean } {
  const byProcess = processService(process)
  if (byProcess) {
    if (byProcess === 'Java' && (port === 8080 || port === 8009 || port === 8005 || port === 8443)) return { name: 'Tomcat', guessed: false }
    return { name: byProcess, guessed: false }
  }
  const byPort = PORT_SERVICES[port]
  return byPort ? { name: byPort, guessed: true } : { name: `:${port}`, guessed: true }
}

/** Cổng có trong danh mục quen (để quyết định cổng không có client nào vẫn đáng hiện thành service). */
export function isKnownServicePort(port: number): boolean {
  return PORT_SERVICES[port] !== undefined
}

// ─────────────────────────────────────────────────────────────────────────────
// Đồ thị
// ─────────────────────────────────────────────────────────────────────────────

export type MapNodeKind = 'host' | 'unknown' | 'internet' | 'external' | 'custom' | 'check'

export interface MapService {
  port: number
  name: string
  /** Đoán theo cổng (không đọc được tên tiến trình). */
  guessed: boolean
  /** Số kết nối ESTAB đang vào cổng này (theo lần quét). */
  clients: number
  /** Cổng bắt đầu nghe trong 24 giờ qua. */
  isNew: boolean
}

/** Phụ thuộc NGAY TRONG một máy (Tomcat → MySQL cục bộ qua 127.0.0.1). */
export interface MapLocalLink {
  process: string | null
  port: number
  service: string
  count: number
  /** Kết nối trong máy từng ổn định nay đã mất (null = đang có). */
  lostAt?: number | null
}

export interface MapPeer {
  ip: string
  port: number
  count: number
}

export interface MapNode {
  id: string
  kind: MapNodeKind
  label: string
  hostId: string | null
  groupId: string | null
  /** Node `unknown` / tunnel đích: IP hoặc tên DNS. Host thật không mang địa chỉ (renderer đã có HostDto). */
  address: string | null
  customKind: MapCustomKind | null
  services: MapService[]
  localLinks: MapLocalLink[]
  /** Node gộp (Internet / dịch vụ ngoài): các IP bên trong, nhiều kết nối nhất trước. */
  peers: MapPeer[]
  scanAt: number | null
  scanError: string | null
  scanTruncated: boolean
  /** Quét bằng sudo: true chạy được, false sudo đòi mật khẩu (đã quét thường), null không yêu cầu. */
  scanRoot?: boolean | null
}

/**
 * - conn: kết nối thấy được qua `ss` (from = bên gọi, to = bên có service)
 * - manual: đường tự vẽ · repl: slave → master · check: URL → host
 * - jump: host → gate (đường SSH) · tunnel: host SSH → đích của tunnel
 */
export type MapEdgeKind = 'conn' | 'manual' | 'repl' | 'check' | 'jump' | 'tunnel'

export interface MapEdge {
  id: string
  from: string
  to: string
  kind: MapEdgeKind
  port: number | null
  service: string | null
  /** conn: số kết nối ESTAB (lấy bên báo nhiều hơn khi cả hai đầu cùng được quét). */
  conns: number
  synSent: number
  closeWait: number
  label: string | null
  /** id gốc: đường tự vẽ / cụm replication / tunnel / URL check. */
  refId: string | null
  /** conn: kết nối ổn định đã mất từ lúc này (không còn ESTAB ở cả hai đầu); null = bình thường. */
  lostAt?: number | null
  /** conn: lưu lượng trung bình (byte/giây) chiều from → to và to → from; null = chưa đo được. */
  txBps?: number | null
  rxBps?: number | null
}

/** IP nội bộ lạ có kết nối với host đã biết: gợi ý "Thêm làm host". */
export interface MapSuggestion {
  ip: string
  /** Các host đã thấy kết nối với IP này (để điền sẵn chuỗi jump khi thêm). */
  seenFrom: string[]
  ports: number[]
  conns: number
}

export interface InfraGraph {
  nodes: MapNode[]
  edges: MapEdge[]
  suggestions: MapSuggestion[]
}

export interface InfraGraphHost {
  id: string
  label: string
  groupId: string | null
  hostname: string
  protocol: string
  jumpChain: string[] | null
  loginSteps: readonly unknown[] | null
}

export interface InfraGraphInput {
  hosts: readonly InfraGraphHost[]
  groups?: ReadonlyArray<{ id: string; parentId: string | null; jumpChain: string[] | null }>
  scans: readonly HostScanDto[]
  /** IP theo Kiểm kê (`hostname -I`), cho host chưa quét sơ đồ. */
  inventoryIps?: Readonly<Record<string, readonly string[]>>
  tunnels?: ReadonlyArray<{ id: string; hostId: string; type: string; label: string; destHost: string | null; destPort: number | null }>
  replPairs?: ReadonlyArray<{ id: string; name: string; masterHostId: string | null; replicas: ReadonlyArray<{ hostId: string }> }>
  checks?: ReadonlyArray<{ id: string; label: string; url: string; resolveIp: string }>
  config?: InfraMapConfigDto
}

export const hostNodeId = (hostId: string): string => `h:${hostId}`
export const INTERNET_NODE_ID = 'internet'

/** Chuỗi jump hiệu lực: của host, không có thì của nhóm gần nhất có khai (giống `VaultService.resolveConnection`). */
export function effectiveJumpChain(
  host: Pick<InfraGraphHost, 'id' | 'groupId' | 'jumpChain'>,
  groups: ReadonlyArray<{ id: string; parentId: string | null; jumpChain: string[] | null }>
): string[] {
  if (host.jumpChain && host.jumpChain.length > 0) return host.jumpChain.filter((id) => id !== host.id)
  const byId = new Map(groups.map((g) => [g.id, g]))
  const seen = new Set<string>()
  let gid = host.groupId
  while (gid && !seen.has(gid)) {
    seen.add(gid)
    const g = byId.get(gid)
    if (!g) break
    if (g.jumpChain && g.jumpChain.length > 0) return g.jumpChain.filter((id) => id !== host.id)
    gid = g.parentId
  }
  return []
}

interface EdgeAcc {
  edge: MapEdge
  /** Theo host báo cáo: lấy MAX giữa hai đầu thay vì cộng (hai đầu nhìn cùng một kết nối). */
  sides: Map<string, { estab: number; synSent: number; closeWait: number }>
  /** Lưu lượng theo bên báo cáo, đã quy về chiều from → to (tx) / to → from (rx). */
  traffic: Map<string, { tx: number; rx: number }>
  lostAt: number | null
}

function emptyNode(id: string, kind: MapNodeKind, label: string): MapNode {
  return {
    id,
    kind,
    label,
    hostId: null,
    groupId: null,
    address: null,
    customKind: null,
    services: [],
    localLinks: [],
    peers: [],
    scanAt: null,
    scanError: null,
    scanTruncated: false
  }
}

function urlHostPort(url: string): { host: string; port: number } | null {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80
    return host ? { host, port } : null
  } catch {
    return null
  }
}

/**
 * Dựng đồ thị. Thứ tự node/cạnh ổn định (theo thứ tự host rồi thứ tự phát hiện) để React Flow
 * không xếp lại DOM giữa hai lần dựng.
 */
/**
 * IP → host: chỉ IP đúng MỘT host nhận (bridge Docker 172.17.0.1 có ở mọi máy chạy Docker). Nguồn
 * IP của một host: lần quét sơ đồ, Kiểm kê, và hostname nếu là IP (trừ host vào bằng login script —
 * hostname khi đó là địa chỉ GATE). Dùng chung cho đồ thị và câu cảnh báo ở main.
 */
export function hostIpIndex(
  hosts: ReadonlyArray<Pick<InfraGraphHost, 'id' | 'hostname' | 'loginSteps'>>,
  scans: readonly HostScanDto[],
  inventoryIps?: Readonly<Record<string, readonly string[]>>
): { ownIps: Map<string, Set<string>>; ipToHost: (ip: string) => string | null } {
  const scanByHost = new Map(scans.map((s) => [s.hostId, s]))
  const owners = new Map<string, Set<string>>()
  const claim = (ip: string, hostId: string): void => {
    if (!ip || isLoopbackIp(ip)) return
    const set = owners.get(ip) ?? new Set<string>()
    set.add(hostId)
    owners.set(ip, set)
  }
  const ownIps = new Map<string, Set<string>>()
  for (const h of hosts) {
    const mine = new Set<string>()
    for (const ip of scanByHost.get(h.id)?.scan?.ips ?? []) mine.add(ip)
    for (const ip of inventoryIps?.[h.id] ?? []) mine.add(ip)
    if (!h.loginSteps?.length && isIpLiteral(h.hostname)) mine.add(h.hostname)
    ownIps.set(h.id, mine)
    for (const ip of mine) claim(ip, h.id)
  }
  return {
    ownIps,
    ipToHost: (ip) => {
      const set = owners.get(ip)
      return set && set.size === 1 ? [...set][0]! : null
    }
  }
}

export function buildInfraGraph(input: InfraGraphInput): InfraGraph {
  const config = input.config ?? emptyInfraMapConfig()
  const hosts = input.hosts
  const hostIds = new Set(hosts.map((h) => h.id))
  const scanByHost = new Map(input.scans.filter((s) => hostIds.has(s.hostId)).map((s) => [s.hostId, s]))

  const { ownIps, ipToHost } = hostIpIndex(hosts, [...scanByHost.values()], input.inventoryIps)
  const names = new Map<string, Set<string>>()
  for (const h of hosts) {
    if (h.loginSteps?.length || isIpLiteral(h.hostname) || !h.hostname) continue
    const key = h.hostname.toLowerCase()
    const set = names.get(key) ?? new Set<string>()
    set.add(h.id)
    names.set(key, set)
  }
  const resolveAddress = (addr: string): string | null => {
    if (isIpLiteral(addr)) return ipToHost(addr)
    const set = names.get(addr.toLowerCase())
    return set && set.size === 1 ? [...set][0]! : null
  }

  const nodes = new Map<string, MapNode>()
  const edges = new Map<string, EdgeAcc>()
  const suggestions = new Map<string, { seenFrom: Set<string>; ports: Set<number>; conns: number }>()

  // ── Node host ──
  for (const h of hosts) {
    const node = emptyNode(hostNodeId(h.id), 'host', h.label)
    node.hostId = h.id
    node.groupId = h.groupId
    const rec = scanByHost.get(h.id)
    if (rec) {
      node.scanAt = rec.scanAt
      node.scanError = rec.ok ? null : rec.error
      node.scanTruncated = rec.scan?.truncated ?? false
      node.scanRoot = rec.scan?.root ?? null
    }
    nodes.set(node.id, node)
  }

  const ensureNode = (id: string, make: () => MapNode): MapNode => {
    const cur = nodes.get(id)
    if (cur) return cur
    const node = make()
    nodes.set(id, node)
    return node
  }

  const addConnEdge = (
    reporter: string,
    from: string,
    to: string,
    portKey: number | 'web',
    service: string,
    state: ConnState,
    count: number
  ): void => {
    const id = `conn:${from}>${to}>${portKey}`
    let acc = edges.get(id)
    if (!acc) {
      acc = {
        edge: {
          id,
          from,
          to,
          kind: 'conn',
          port: portKey === 'web' ? null : portKey,
          service,
          conns: 0,
          synSent: 0,
          closeWait: 0,
          label: null,
          refId: null
        },
        sides: new Map(),
        traffic: new Map(),
        lostAt: null
      }
      edges.set(id, acc)
    }
    if (count === 0) return
    const side = acc.sides.get(reporter) ?? { estab: 0, synSent: 0, closeWait: 0 }
    if (state === 'estab') side.estab += count
    else if (state === 'syn-sent') side.synSent += count
    else side.closeWait += count
    acc.sides.set(reporter, side)
  }

  const addPeer = (node: MapNode, ip: string, port: number, count: number): void => {
    const cur = node.peers.find((p) => p.ip === ip && p.port === port)
    if (cur) cur.count += count
    else node.peers.push({ ip, port, count })
  }

  const suggest = (ip: string, fromHost: string, port: number, count: number): void => {
    const s = suggestions.get(ip) ?? { seenFrom: new Set<string>(), ports: new Set<number>(), conns: 0 }
    s.seenFrom.add(fromHost)
    s.ports.add(port)
    s.conns += count
    suggestions.set(ip, s)
  }

  const unknownNode = (ip: string): MapNode =>
    ensureNode(`ip:${ip}`, () => {
      const n = emptyNode(`ip:${ip}`, 'unknown', ip)
      n.address = ip
      return n
    })

  /** Đích của một kết nối RA (đã biết là không trong máy) → id node; null = chính nó. Không tạo node. */
  const outTargetId = (hostId: string, ip: string, port: number): string | null => {
    const target = ipToHost(ip)
    if (target) return target === hostId ? null : hostNodeId(target)
    return isPrivateIp(ip) ? `ip:${ip}` : `ext:${port}`
  }
  /** Như `outTargetId` nhưng tạo node máy lạ / dịch vụ ngoài nếu chưa có. */
  const outTarget = (hostId: string, ip: string, port: number): string | null => {
    const id = outTargetId(hostId, ip, port)
    if (id?.startsWith('ip:')) unknownNode(ip)
    else if (id?.startsWith('ext:')) ensureNode(id, () => emptyNode(id, 'external', serviceName(port, null).name))
    return id
  }

  // ── Kết nối từ lần quét ──
  for (const h of hosts) {
    const rec = scanByHost.get(h.id)
    const scan = rec?.scan
    if (!scan) continue
    const self = hostNodeId(h.id)
    const node = nodes.get(self)!
    const mine = ownIps.get(h.id) ?? new Set<string>()
    const listenProc = new Map(scan.listens.map((l) => [l.port, l.process]))
    const clients = new Map<number, number>()

    for (const c of scan.conns) {
      if (c.dir === 'out') {
        if (MAP_IGNORED_PORTS.has(c.peerPort)) continue
        const local = isLoopbackIp(c.peerIp) || mine.has(c.peerIp)
        if (local) {
          if (c.state !== 'estab') continue
          const svc = serviceName(c.peerPort, listenProc.get(c.peerPort) ?? null).name
          const cur = node.localLinks.find((l) => l.process === c.process && l.port === c.peerPort)
          if (cur) cur.count += c.count
          else node.localLinks.push({ process: c.process, port: c.peerPort, service: svc, count: c.count })
          continue
        }
        const svc = serviceName(c.peerPort, null).name
        const target = ipToHost(c.peerIp)
        if (target && target !== h.id) {
          addConnEdge(h.id, self, hostNodeId(target), c.peerPort, svc, c.state, c.count)
        } else if (isPrivateIp(c.peerIp)) {
          unknownNode(c.peerIp)
          addConnEdge(h.id, self, `ip:${c.peerIp}`, c.peerPort, svc, c.state, c.count)
          suggest(c.peerIp, h.id, c.peerPort, c.count)
        } else if (!target) {
          const ext = ensureNode(`ext:${c.peerPort}`, () => emptyNode(`ext:${c.peerPort}`, 'external', svc))
          addPeer(ext, c.peerIp, c.peerPort, c.count)
          addConnEdge(h.id, self, ext.id, c.peerPort, svc, c.state, c.count)
        }
      } else {
        if (MAP_IGNORED_PORTS.has(c.localPort)) continue
        if (c.state === 'estab') clients.set(c.localPort, (clients.get(c.localPort) ?? 0) + c.count)
        if (isLoopbackIp(c.peerIp) || mine.has(c.peerIp)) continue // đầu "out" của cùng máy đã ghi
        const svc = serviceName(c.localPort, listenProc.get(c.localPort) ?? null).name
        const source = ipToHost(c.peerIp)
        if (source && source !== h.id) {
          addConnEdge(h.id, hostNodeId(source), self, c.localPort, svc, c.state, c.count)
        } else if (isPrivateIp(c.peerIp)) {
          unknownNode(c.peerIp)
          addConnEdge(h.id, `ip:${c.peerIp}`, self, c.localPort, svc, c.state, c.count)
          suggest(c.peerIp, h.id, c.localPort, c.count)
        } else if (!source) {
          const web = WEB_PORTS.has(c.localPort)
          const inet = ensureNode(INTERNET_NODE_ID, () => emptyNode(INTERNET_NODE_ID, 'internet', 'Internet'))
          addPeer(inet, c.peerIp, c.localPort, c.count)
          addConnEdge(h.id, INTERNET_NODE_ID, self, web ? 'web' : c.localPort, web ? 'Web' : svc, c.state, c.count)
        }
      }
    }

    // Phần kết nối web không được liệt kê (ngoài top IP) — không biết từ đâu, quy về Internet
    if (scan.webTotal !== null) {
      const listedAll = scan.conns
        .filter((c) => c.dir === 'in' && c.state === 'estab' && WEB_PORTS.has(c.localPort))
        .reduce((sum, c) => sum + c.count, 0)
      const rest = scan.webTotal - listedAll
      if (rest > 0) {
        ensureNode(INTERNET_NODE_ID, () => emptyNode(INTERNET_NODE_ID, 'internet', 'Internet'))
        addConnEdge(h.id, INTERNET_NODE_ID, self, 'web', 'Web', 'estab', rest)
      }
      // Tổng thật của cổng web (kể cả phần không liệt kê) cho chip service
      const webPorts = scan.listens.filter((l) => WEB_PORTS.has(l.port) && !l.loopbackOnly).map((l) => l.port)
      if (rest > 0 && webPorts.length > 0) {
        const p = webPorts.includes(443) ? 443 : webPorts[0]!
        clients.set(p, (clients.get(p) ?? 0) + rest)
      }
    }
    // Kết nối ra đã mất: vẫn là phụ thuộc (bên kia hỏng thì chính nó mới là thứ cần thấy)
    for (const l of rec?.lost ?? []) {
      if (MAP_IGNORED_PORTS.has(l.peerPort)) continue
      if (isLoopbackIp(l.peerIp) || mine.has(l.peerIp)) {
        const svc = serviceName(l.peerPort, listenProc.get(l.peerPort) ?? null).name
        const cur = node.localLinks.find((x) => x.process === l.process && x.port === l.peerPort)
        if (cur) continue // vẫn đang có
        node.localLinks.push({ process: l.process, port: l.peerPort, service: svc, count: 0, lostAt: l.lostAt })
        continue
      }
      const to = outTarget(h.id, l.peerIp, l.peerPort)
      if (!to) continue
      const svc = serviceName(l.peerPort, null).name
      addConnEdge(h.id, self, to, l.peerPort, svc, 'estab', 0)
      const acc = edges.get(`conn:${self}>${to}>${l.peerPort}`)!
      acc.lostAt = Math.max(acc.lostAt ?? 0, l.lostAt)
    }

    // Lưu lượng: quy về chiều của cạnh (from → to = tx). Kết nối vào: máy này là "to" nên đảo chiều.
    for (const g of scan.traffic ?? []) {
      let edgeId: string | null = null
      let flip = false
      if (g.dir === 'out') {
        if (MAP_IGNORED_PORTS.has(g.peerPort) || isLoopbackIp(g.peerIp) || mine.has(g.peerIp)) continue
        const to = outTargetId(h.id, g.peerIp, g.peerPort)
        if (to) edgeId = `conn:${self}>${to}>${g.peerPort}`
      } else {
        if (MAP_IGNORED_PORTS.has(g.localPort) || isLoopbackIp(g.peerIp) || mine.has(g.peerIp)) continue
        const source = ipToHost(g.peerIp)
        const from = source && source !== h.id ? hostNodeId(source) : isPrivateIp(g.peerIp) ? `ip:${g.peerIp}` : INTERNET_NODE_ID
        const portKey = from === INTERNET_NODE_ID && WEB_PORTS.has(g.localPort) ? 'web' : g.localPort
        edgeId = `conn:${from}>${self}>${portKey}`
        flip = true
      }
      const acc = edgeId ? edges.get(edgeId) : undefined
      if (!acc) continue
      const t = acc.traffic.get(h.id) ?? { tx: 0, rx: 0 }
      t.tx += flip ? g.rxBps : g.txBps
      t.rx += flip ? g.txBps : g.rxBps
      acc.traffic.set(h.id, t)
    }

    // Service của host: cổng nghe ra ngoài có client, hoặc là cổng/tiến trình quen
    const newPorts = new Set(rec?.newPorts ?? [])
    const seenPorts = new Set<number>()
    for (const l of scan.listens) {
      if (l.loopbackOnly || MAP_IGNORED_PORTS.has(l.port) || seenPorts.has(l.port)) continue
      const n = clients.get(l.port) ?? 0
      const name = serviceName(l.port, l.process)
      if (n === 0 && !isKnownServicePort(l.port) && name.guessed) continue
      seenPorts.add(l.port)
      node.services.push({ port: l.port, name: name.name, guessed: name.guessed, clients: n, isNew: newPorts.has(l.port) })
    }
    node.services.sort((a, b) => b.clients - a.clients || a.port - b.port)
    node.localLinks.sort((a, b) => b.count - a.count)
  }

  // ── Đường khai báo ──
  const groups = input.groups ?? []
  const plainEdge = (id: string, from: string, to: string, kind: MapEdgeKind, extra: Partial<MapEdge> = {}): void => {
    if (from === to || edges.has(id)) return
    edges.set(id, {
      edge: { id, from, to, kind, port: null, service: null, conns: 0, synSent: 0, closeWait: 0, label: null, refId: null, ...extra },
      sides: new Map(),
      traffic: new Map(),
      lostAt: null
    })
  }

  for (const h of hosts) {
    const chain = effectiveJumpChain(h, groups).filter((id) => hostIds.has(id))
    if (chain.length === 0) continue
    // host → hop cuối, hop sau → hop trước (gate đầu tiên đứng trên cùng)
    const path = [...chain, h.id]
    for (let i = path.length - 1; i > 0; i--) {
      const from = hostNodeId(path[i]!)
      const to = hostNodeId(path[i - 1]!)
      plainEdge(`jump:${from}>${to}`, from, to, 'jump')
    }
  }

  for (const t of input.tunnels ?? []) {
    if (t.type !== 'L' || !hostIds.has(t.hostId) || !t.destHost) continue
    const dest = t.destHost.trim()
    if (!dest || dest === 'localhost' || isLoopbackIp(dest)) continue
    const from = hostNodeId(t.hostId)
    const target = resolveAddress(dest)
    let to: string
    if (target) to = hostNodeId(target)
    else {
      to = isIpLiteral(dest) ? `ip:${dest}` : `dns:${dest.toLowerCase()}`
      ensureNode(to, () => {
        const n = emptyNode(to, 'unknown', dest)
        n.address = dest
        return n
      })
    }
    plainEdge(`tun:${t.id}`, from, to, 'tunnel', {
      port: t.destPort,
      service: t.destPort ? serviceName(t.destPort, null).name : null,
      label: t.label || null,
      refId: t.id
    })
  }

  for (const pair of input.replPairs ?? []) {
    if (!pair.masterHostId || !hostIds.has(pair.masterHostId)) continue
    for (const r of pair.replicas) {
      if (!hostIds.has(r.hostId) || r.hostId === pair.masterHostId) continue
      const from = hostNodeId(r.hostId)
      const to = hostNodeId(pair.masterHostId)
      plainEdge(`repl:${pair.id}:${r.hostId}`, from, to, 'repl', { label: pair.name || null, refId: pair.id, service: 'replication' })
    }
  }

  for (const check of input.checks ?? []) {
    const hp = urlHostPort(check.url)
    if (!hp) continue
    const target = (check.resolveIp && ipToHost(check.resolveIp.trim())) || resolveAddress(hp.host)
    if (!target) continue // không ghép được về host nào thì không vẽ (tránh node trôi nổi)
    const id = `chk:${check.id}`
    ensureNode(id, () => {
      const n = emptyNode(id, 'check', check.label || hp.host)
      n.address = hp.host
      return n
    })
    plainEdge(`chk:${check.id}`, id, hostNodeId(target), 'check', { port: hp.port, service: hp.port === 443 ? 'HTTPS' : 'HTTP', refId: check.id })
  }

  for (const c of config.customNodes) {
    const id = `c:${c.id}`
    ensureNode(id, () => {
      const n = emptyNode(id, 'custom', c.label)
      n.customKind = c.kind
      return n
    })
  }

  for (const m of config.manualEdges) {
    if (!nodes.has(m.from) || !nodes.has(m.to)) continue
    plainEdge(`man:${m.id}`, m.from, m.to, 'manual', { label: m.label || null, refId: m.id })
  }

  // ── Chốt số liệu cạnh conn ──
  const outEdges: MapEdge[] = []
  for (const acc of edges.values()) {
    if (acc.edge.kind === 'conn') {
      let estab = 0
      let syn = 0
      let cw = 0
      for (const s of acc.sides.values()) {
        estab = Math.max(estab, s.estab)
        syn = Math.max(syn, s.synSent)
        cw = Math.max(cw, s.closeWait)
      }
      acc.edge.conns = estab
      acc.edge.synSent = syn
      acc.edge.closeWait = cw
      // Hai đầu nhìn cùng các kết nối → lấy MAX theo từng chiều, không cộng
      if (acc.traffic.size > 0) {
        let tx = 0
        let rx = 0
        for (const t of acc.traffic.values()) {
          tx = Math.max(tx, t.tx)
          rx = Math.max(rx, t.rx)
        }
        acc.edge.txBps = Math.round(tx)
        acc.edge.rxBps = Math.round(rx)
      } else {
        acc.edge.txBps = null
        acc.edge.rxBps = null
      }
      // Một đầu báo mất nhưng đầu kia vẫn thấy kết nối → chưa phải mất (lệch thời điểm quét)
      acc.edge.lostAt = acc.lostAt !== null && estab === 0 ? acc.lostAt : null
    }
    outEdges.push(acc.edge)
  }

  for (const n of nodes.values()) n.peers.sort((a, b) => b.count - a.count || a.ip.localeCompare(b.ip))

  const outSuggestions: MapSuggestion[] = [...suggestions.entries()]
    .map(([ip, s]) => ({ ip, seenFrom: [...s.seenFrom], ports: [...s.ports].sort((a, b) => a - b), conns: s.conns }))
    .sort((a, b) => b.conns - a.conns || a.ip.localeCompare(b.ip))

  return { nodes: [...nodes.values()], edges: outEdges, suggestions: outSuggestions }
}

// ─────────────────────────────────────────────────────────────────────────────
// Ảnh hưởng dây chuyền
// ─────────────────────────────────────────────────────────────────────────────

/** Loại cạnh là quan hệ PHỤ THUỘC của service. Jump/tunnel là đường của người quản trị → không tính. */
export const IMPACT_EDGE_KINDS: ReadonlySet<MapEdgeKind> = new Set(['conn', 'manual', 'check', 'repl'])

/**
 * Chế độ tập trung một máy: các node trong `hops` bước quanh `centerId`, tính CẢ HAI chiều của mọi
 * loại cạnh (máy gọi nó, máy nó gọi, gate đứng trước nó). Có `centerId` thì luôn có trong kết quả;
 * không có node đó (đã bị xoá / bị lọc) thì rỗng, để nơi gọi tự thoát chế độ tập trung.
 */
export function neighborhood(graph: Pick<InfraGraph, 'nodes' | 'edges'>, centerId: string, hops: number): Set<string> {
  if (!graph.nodes.some((n) => n.id === centerId)) return new Set()
  const adj = new Map<string, string[]>()
  const link = (a: string, b: string): void => {
    const list = adj.get(a)
    if (list) list.push(b)
    else adj.set(a, [b])
  }
  for (const e of graph.edges) {
    link(e.from, e.to)
    link(e.to, e.from)
  }
  const seen = new Set([centerId])
  let frontier = [centerId]
  for (let step = 0; step < Math.max(0, hops) && frontier.length > 0; step++) {
    const next: string[] = []
    for (const id of frontier) {
      for (const other of adj.get(id) ?? []) {
        if (seen.has(other)) continue
        seen.add(other)
        next.push(other)
      }
    }
    frontier = next
  }
  return seen
}

export interface ImpactResult {
  /** Node bị ảnh hưởng (không gồm node hỏng) → độ sâu: 1 = phụ thuộc trực tiếp. */
  nodes: Map<string, number>
  /** Cạnh nằm trên đường lan của ảnh hưởng. */
  edges: Set<string>
}

/**
 * Node nào bị ảnh hưởng khi các node `failed` hỏng: đi NGƯỢC cạnh phụ thuộc (ai gọi node hỏng thì
 * bị ảnh hưởng, rồi ai gọi node đó…). BFS nên độ sâu là đường ngắn nhất; vòng lặp không làm treo.
 */
export function impactOf(graph: Pick<InfraGraph, 'edges'>, failed: Iterable<string>, failedEdges: Iterable<string> = []): ImpactResult {
  const consumers = new Map<string, MapEdge[]>()
  for (const e of graph.edges) {
    if (!IMPACT_EDGE_KINDS.has(e.kind)) continue
    const list = consumers.get(e.to)
    if (list) list.push(e)
    else consumers.set(e.to, [e])
  }
  const failedSet = new Set(failed)
  const depth = new Map<string, number>()
  const onPath = new Set<string>()
  // Đường hỏng (kết nối bị mất): bên GỌI bị ảnh hưởng trực tiếp (độ sâu 1), rồi lan tiếp như node
  const byId = new Map(graph.edges.map((e) => [e.id, e]))
  let seeds: string[] = []
  for (const id of failedEdges) {
    const e = byId.get(id)
    if (!e || !IMPACT_EDGE_KINDS.has(e.kind)) continue
    onPath.add(e.id)
    if (failedSet.has(e.from) || depth.has(e.from)) continue
    depth.set(e.from, 1)
    seeds.push(e.from)
  }
  let frontier = [...failedSet]
  let level = 0
  while (frontier.length > 0 || seeds.length > 0) {
    level += 1
    const next: string[] = []
    if (level === 2) {
      // node gieo từ đường hỏng có độ sâu 1 → lan cùng lượt với node độ sâu 1 khác
      frontier.push(...seeds)
      seeds = []
    }
    for (const id of frontier) {
      for (const e of consumers.get(id) ?? []) {
        onPath.add(e.id)
        if (failedSet.has(e.from) || depth.has(e.from)) continue
        depth.set(e.from, level)
        next.push(e.from)
      }
    }
    frontier = next
  }
  return { nodes: depth, edges: onPath }
}

// ─────────────────────────────────────────────────────────────────────────────
// Trạng thái
// ─────────────────────────────────────────────────────────────────────────────

export type MapStatus = 'ok' | 'warn' | 'crit' | 'down' | 'unknown'
export type MapStatusReason = 'monitor' | 'monitor-down' | 'monitor-stale' | 'watch-up' | 'watch-down' | 'none'

/** Không có số đo mới quá lâu (Monitoring đo 3 giây/lần, watchdog 10 giây) = coi như mất. */
export const MAP_SAMPLE_STALE_MS = 15_000
/** Watcher đo 60 giây/lần; quá 3 phút không có kết quả thì không dùng nữa. */
export const MAP_WATCH_STALE_MS = 180_000

export interface MapStatusInput {
  sample?: { ok: boolean; ts: number; cpuPct: number | null; memUsedPct: number | null; diskUsedPct: number | null } | null
  watcher?: { ok: boolean; ts: number } | null
}

/**
 * Mức trạng thái của host trên sơ đồ. Ưu tiên Monitoring (có số đo thật), rồi watcher (chỉ biết
 * còn mở cổng SSH). Không có gì thì `unknown` — "chưa biết" mà tô đỏ thì bật sơ đồ lên là cả fleet cháy.
 */
export function hostMapStatus(input: MapStatusInput, now: number): { status: MapStatus; reason: MapStatusReason } {
  const s = input.sample
  if (s) {
    if (!s.ok) return { status: 'down', reason: 'monitor-down' }
    if (now - s.ts > MAP_SAMPLE_STALE_MS) return { status: 'down', reason: 'monitor-stale' }
    const peak = Math.max(s.cpuPct ?? 0, s.memUsedPct ?? 0, s.diskUsedPct ?? 0)
    return { status: peak >= 90 ? 'crit' : peak >= 80 ? 'warn' : 'ok', reason: 'monitor' }
  }
  const w = input.watcher
  if (w && now - w.ts <= MAP_WATCH_STALE_MS) return w.ok ? { status: 'ok', reason: 'watch-up' } : { status: 'down', reason: 'watch-down' }
  return { status: 'unknown', reason: 'none' }
}

export type MapEdgeTone = 'ok' | 'warn' | 'lost' | 'down'

/** CLOSE-WAIT dồn tới mức này mới đáng nói: vài cái lẻ tẻ là chuyện thường của connection pool. */
export const MAP_CLOSE_WAIT_WARN = 20
/** Kết nối mất mà không nối lại: sơ đồ thôi theo dõi sau chừng này, nên sau đó không còn sự kiện nối lại nào. */
export const MAP_LOST_FORGET_MS = 24 * 3600_000

export function mapEdgeTone(edge: Pick<MapEdge, 'synSent' | 'closeWait' | 'lostAt'>, toStatus: MapStatus): MapEdgeTone {
  if (toStatus === 'down') return 'down'
  if (edge.lostAt) return 'lost'
  if (edge.synSent > 0 || edge.closeWait >= MAP_CLOSE_WAIT_WARN) return 'warn'
  return 'ok'
}

// ─────────────────────────────────────────────────────────────────────────────
// Lọc theo nhóm
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Giữ host thuộc `groupIds` (null = mọi host), cộng mọi node nối TRỰC TIẾP với chúng: DB ở nhóm khác
 * vẫn phải hiện, không thì vùng ảnh hưởng bị cắt cụt đúng chỗ quan trọng. Host nhóm khác được giữ
 * vì nối trực tiếp thì nằm trong `outside`. Node tự vẽ không có đường nào vẫn hiện (user vừa thêm).
 */
export function filterInfraGraph(graph: InfraGraph, groupIds: ReadonlySet<string> | null): { graph: InfraGraph; outside: Set<string> } {
  if (groupIds === null) return { graph, outside: new Set() }
  const core = new Set(graph.nodes.filter((n) => n.kind === 'host' && n.groupId !== null && groupIds.has(n.groupId)).map((n) => n.id))
  const keep = new Set(core)
  const outside = new Set<string>()
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  for (const e of graph.edges) {
    const a = core.has(e.from)
    const b = core.has(e.to)
    if (!a && !b) continue
    const other = a ? e.to : e.from
    if (keep.has(other)) continue
    keep.add(other)
    if (byId.get(other)?.kind === 'host') outside.add(other)
  }
  const connected = new Set<string>()
  for (const e of graph.edges) {
    connected.add(e.from)
    connected.add(e.to)
  }
  for (const n of graph.nodes) if (n.kind === 'custom' && !connected.has(n.id)) keep.add(n.id)
  // Node tự vẽ / gộp chỉ nối với node đã giữ qua một node không phải host (vd LB → Internet) vẫn giữ
  for (const e of graph.edges) {
    if (keep.has(e.from) && !keep.has(e.to) && byId.get(e.to)?.kind !== 'host' && byId.get(e.from)?.kind !== 'host') keep.add(e.to)
    if (keep.has(e.to) && !keep.has(e.from) && byId.get(e.from)?.kind !== 'host' && byId.get(e.to)?.kind !== 'host') keep.add(e.from)
  }
  return {
    graph: {
      nodes: graph.nodes.filter((n) => keep.has(n.id)),
      edges: graph.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
      suggestions: graph.suggestions.filter((s) => s.seenFrom.some((h) => keep.has(hostNodeId(h))))
    },
    outside
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Bố cục theo tầng
// ─────────────────────────────────────────────────────────────────────────────

export interface LayoutNode {
  id: string
  width: number
  height: number
  /** Khoá sắp xếp ban đầu trong một tầng (vd "nhóm/tên") — để bố cục ổn định giữa các lần chạy. */
  order: string
}

export interface LayoutEdge {
  from: string
  to: string
}

export interface LayoutOptions {
  gapX?: number
  gapY?: number
  /** Tầng đông hơn số này thì gập thành nhiều hàng (hàng lẻ lệch nửa ô để đường đi thẳng xuống lọt qua khe). */
  maxPerRow?: number
}

/**
 * Cạnh dùng để xếp tầng: phụ thuộc (bên gọi ở trên); replication xếp master TRÊN slave (ngược
 * chiều phụ thuộc) vì đó là cách người vận hành quen nhìn một cụm. Jump/tunnel không tham gia:
 * tham gia thì gate thành "đáy" của mọi thứ.
 */
export function layoutEdgesOf(edges: readonly MapEdge[]): LayoutEdge[] {
  const out: LayoutEdge[] = []
  for (const e of edges) {
    if (e.kind === 'repl') out.push({ from: e.to, to: e.from })
    else if (e.kind === 'conn' || e.kind === 'manual' || e.kind === 'check') out.push({ from: e.from, to: e.to })
  }
  return out
}

/**
 * Bố cục kiểu Sugiyama rút gọn: phá vòng bằng DFS, xếp tầng theo đường dài nhất, giảm đường cắt
 * nhau bằng barycenter (4 lượt lên/xuống), rồi đặt toạ độ căn giữa từng tầng. Node không có cạnh
 * xếp tầng nào đặt lưới riêng phía dưới. THUẦN + tất định: cùng đầu vào luôn ra cùng toạ độ.
 * Trả về toạ độ góc trên-trái.
 */
export function layoutInfraMap(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: LayoutOptions = {}
): Record<string, { x: number; y: number }> {
  const gapX = opts.gapX ?? 48
  const gapY = opts.gapY ?? 90
  const maxPerRow = Math.max(2, opts.maxPerRow ?? 10)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const sorted = [...nodes].sort((a, b) => a.order.localeCompare(b.order) || a.id.localeCompare(b.id))

  // Cạnh hợp lệ, bỏ trùng + tự nối
  const succ = new Map<string, string[]>()
  const pairSeen = new Set<string>()
  for (const e of edges) {
    if (e.from === e.to || !byId.has(e.from) || !byId.has(e.to)) continue
    const key = `${e.from}\u0000${e.to}`
    if (pairSeen.has(key)) continue
    pairSeen.add(key)
    const list = succ.get(e.from)
    if (list) list.push(e.to)
    else succ.set(e.from, [e.to])
  }
  for (const list of succ.values()) list.sort((a, b) => (byId.get(a)!.order + a).localeCompare(byId.get(b)!.order + b))

  const connected = new Set<string>()
  for (const [from, list] of succ) {
    connected.add(from)
    for (const to of list) connected.add(to)
  }

  // Phá vòng: DFS lặp, cạnh tới node đang trên ngăn xếp (xám) bị bỏ
  const color = new Map<string, 0 | 1 | 2>()
  const dag = new Map<string, string[]>()
  for (const start of sorted) {
    if (!connected.has(start.id) || color.get(start.id)) continue
    const stack: Array<{ id: string; i: number }> = [{ id: start.id, i: 0 }]
    color.set(start.id, 1)
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!
      const list = succ.get(top.id) ?? []
      if (top.i >= list.length) {
        color.set(top.id, 2)
        stack.pop()
        continue
      }
      const next = list[top.i++]!
      const c = color.get(next) ?? 0
      if (c === 1) continue // cạnh ngược → bỏ
      const kept = dag.get(top.id)
      if (kept) kept.push(next)
      else dag.set(top.id, [next])
      if (c === 0) {
        color.set(next, 1)
        stack.push({ id: next, i: 0 })
      }
    }
  }

  // Xếp tầng: đường dài nhất từ nguồn (Kahn)
  const preds = new Map<string, string[]>()
  const indeg = new Map<string, number>()
  for (const id of connected) indeg.set(id, 0)
  for (const [from, list] of dag) {
    for (const to of list) {
      indeg.set(to, (indeg.get(to) ?? 0) + 1)
      const p = preds.get(to)
      if (p) p.push(from)
      else preds.set(to, [from])
    }
  }
  const rank = new Map<string, number>()
  const queue = sorted.filter((n) => connected.has(n.id) && indeg.get(n.id) === 0).map((n) => n.id)
  for (const id of queue) rank.set(id, 0)
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi]!
    for (const to of dag.get(id) ?? []) {
      rank.set(to, Math.max(rank.get(to) ?? 0, (rank.get(id) ?? 0) + 1))
      const d = (indeg.get(to) ?? 1) - 1
      indeg.set(to, d)
      if (d === 0) queue.push(to)
    }
  }

  const layers: string[][] = []
  for (const n of sorted) {
    if (!connected.has(n.id)) continue
    const r = rank.get(n.id) ?? 0
    ;(layers[r] ??= []).push(n.id)
  }

  // Giảm đường cắt nhau: barycenter theo vị trí tương đối của hàng xóm ở các tầng khác
  const pos = new Map<string, number>()
  const updatePos = (layer: string[]): void => layer.forEach((id, i) => pos.set(id, layer.length > 1 ? i / (layer.length - 1) : 0.5))
  layers.forEach(updatePos)
  const neighborsDown = preds
  const neighborsUp = dag
  for (let iter = 0; iter < 4; iter++) {
    const down = iter % 2 === 0
    const order = down ? layers.map((_, i) => i) : layers.map((_, i) => layers.length - 1 - i)
    for (const li of order) {
      const layer = layers[li]
      if (!layer || layer.length < 2) continue
      const keyed = layer.map((id, i) => {
        const ns = (down ? neighborsDown.get(id) : neighborsUp.get(id)) ?? []
        const vals = ns.map((n) => pos.get(n)).filter((v): v is number => v !== undefined)
        return { id, i, key: vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : (pos.get(id) ?? 0.5) }
      })
      keyed.sort((a, b) => a.key - b.key || a.i - b.i)
      layers[li] = keyed.map((k) => k.id)
      updatePos(layers[li]!)
    }
  }

  const out: Record<string, { x: number; y: number }> = {}
  let y = 0
  for (const layer of layers) {
    if (!layer || layer.length === 0) continue
    const rows: string[][] = []
    for (let i = 0; i < layer.length; i += maxPerRow) rows.push(layer.slice(i, i + maxPerRow))
    rows.forEach((row, ri) => {
      const widths = row.map((id) => byId.get(id)!.width)
      const total = widths.reduce((a, b) => a + b, 0) + gapX * (row.length - 1)
      const shift = ri % 2 === 1 ? (Math.max(...widths) + gapX) / 2 : 0
      let x = -total / 2 + shift
      let maxH = 0
      row.forEach((id, i) => {
        out[id] = { x: Math.round(x), y: Math.round(y) }
        x += widths[i]! + gapX
        maxH = Math.max(maxH, byId.get(id)!.height)
      })
      y += maxH + (ri < rows.length - 1 ? Math.round(gapY / 2) : gapY)
    })
  }

  // Node không có cạnh: lưới phía dưới
  const isolated = sorted.filter((n) => !connected.has(n.id))
  if (isolated.length > 0) {
    const cols = Math.max(4, Math.ceil(Math.sqrt(isolated.length * 2)))
    const cellW = Math.max(...isolated.map((n) => n.width)) + gapX
    const cellH = Math.max(...isolated.map((n) => n.height)) + gapX / 2
    const rowWidth = Math.min(cols, isolated.length) * cellW - gapX
    const top = layers.length > 0 ? y + gapY / 2 : 0
    isolated.forEach((n, i) => {
      out[n.id] = { x: Math.round(-rowWidth / 2 + (i % cols) * cellW), y: Math.round(top + Math.floor(i / cols) * cellH) }
    })
  }
  return out
}
