import { PRODUCTION_TAG, normalizeHostTags } from './hostTags'
import {
  mapEdgeTone,
  type InfraGraph,
  type MapClusterEdits,
  type MapEdge,
  type MapEdgeKind,
  type MapEdgeTone,
  type MapEnv,
  type MapLane,
  type MapNode,
  type MapService
} from './infraMap'

/**
 * Sơ đồ hạ tầng theo CỤM (docs/infra-map.md mục "Cụm & ma trận").
 *
 * Vẽ từng máy thì một hệ thống thật (5 máy ứng dụng, 2 cụm DB mỗi cụm 1 master + 4 replica, 7 máy
 * Elasticsearch, cộng staging) thành một búi dây không ai đọc nổi, vì máy nào cũng nối với máy nào.
 * Người vận hành nghĩ theo cụm: "các máy ứng dụng gọi cụm DB 1". Nên app GỢI Ý cụm từ những gì đã
 * quét được, user sửa chỗ sai, và mọi đường nối giữa các máy được gộp thành một đường giữa hai cụm.
 *
 * Cách gợi ý (hàm thuần, có test):
 * - Cùng nhóm + cùng môi trường + cùng VAI TRÒ (ứng dụng / web / DB / cache / tìm kiếm / hàng đợi,
 *   rút từ service đang nghe) → cùng cụm. So vai trò chứ không so danh sách service: một máy ứng
 *   dụng chạy thêm node_exporter vẫn là máy ứng dụng.
 * - Máy dữ liệu tách tiếp theo nhóm máy nối với nhau (replication, cụm ES nói chuyện qua 9300): hai
 *   cụm MySQL độc lập cùng nhóm thành hai cụm. Máy dữ liệu đứng lẻ thì gom lại chung, không thành
 *   mười cụm một máy.
 * - Node không phải host: Internet, URL kiểm tra, IP chưa khai báo mỗi loại một cụm; node tự vẽ và
 *   dịch vụ bên ngoài giữ nguyên từng cái.
 */

export type MapRole = 'web' | 'app' | 'db' | 'cache' | 'search' | 'queue'
const DATA_ROLES: ReadonlySet<MapRole> = new Set(['db', 'cache', 'search', 'queue'])

const ROLE_BY_NAME: Readonly<Record<string, MapRole>> = {
  MySQL: 'db',
  MariaDB: 'db',
  PostgreSQL: 'db',
  MongoDB: 'db',
  MSSQL: 'db',
  Oracle: 'db',
  Cassandra: 'db',
  Redis: 'cache',
  Memcached: 'cache',
  Elasticsearch: 'search',
  Solr: 'search',
  RabbitMQ: 'queue',
  Kafka: 'queue',
  ZooKeeper: 'queue',
  Nginx: 'web',
  Apache: 'web',
  HAProxy: 'web',
  Squid: 'web',
  HTTP: 'web',
  HTTPS: 'web',
  Tomcat: 'app',
  'Tomcat AJP': 'app',
  'PHP-FPM': 'app',
  Node: 'app',
  Python: 'app',
  Gunicorn: 'app',
  'HTTP 8080': 'app',
  'HTTPS 8443': 'app',
  Kibana: 'app'
}

/** Java là tên tiến trình chung: Elasticsearch, Kafka, Tomcat đều là `java`. Cổng nói nó là gì. */
const JAVA_ROLE_BY_PORT: Readonly<Record<number, MapRole>> = { 9200: 'search', 9300: 'search', 9092: 'queue', 2181: 'queue' }
const JAVA_NAME_BY_PORT: Readonly<Record<number, string>> = { 9200: 'Elasticsearch', 9300: 'Elasticsearch', 9092: 'Kafka', 2181: 'ZooKeeper' }

/** Vai trò của một service; null = không nói gì về vai trò của máy (SSH, node_exporter, Postfix, cổng lạ…). */
export function serviceRole(s: Pick<MapService, 'name' | 'port'>): MapRole | null {
  if (s.name === 'Java') return JAVA_ROLE_BY_PORT[s.port] ?? 'app'
  return ROLE_BY_NAME[s.name] ?? null
}

/** Tên hiển thị của service khi gộp nhãn cụm: `java` trên 9200 là Elasticsearch. */
export function displayService(s: Pick<MapService, 'name' | 'port'>): string {
  return s.name === 'Java' ? (JAVA_NAME_BY_PORT[s.port] ?? 'Java') : s.name
}

/**
 * Bộ vai trò đã chuẩn hoá của một máy. Có ứng dụng thì bỏ "web": Apache đứng trước Tomcat là
 * chuyện của máy ứng dụng, không làm nó khác máy ứng dụng chỉ chạy Tomcat.
 */
export function hostRoles(services: ReadonlyArray<Pick<MapService, 'name' | 'port'>>): MapRole[] {
  const set = new Set<MapRole>()
  for (const s of services) {
    const r = serviceRole(s)
    if (r) set.add(r)
  }
  if (set.has('app')) set.delete('web')
  const order: MapRole[] = ['web', 'app', 'db', 'cache', 'search', 'queue']
  return order.filter((r) => set.has(r))
}

const STAGING_RE = /(^|[^a-z])(stg|stage|staging|dev|develop|development|test|testing|uat|qa|sandbox|preprod|pre-prod)([^a-z]|$)/i
const PROD_RE = /(^|[^a-z])(prod|production|prd|live)([^a-z]|$)/i
const STAGING_TAGS: ReadonlySet<string> = new Set(['staging', 'development', 'test'])

export interface ClusterGroup {
  id: string
  name: string
  parentId: string | null
  production?: boolean
}

/**
 * Môi trường đoán từ tên host + tên các nhóm chứa nó + cờ "production" của nhóm. Tên staging thắng
 * cờ production: nhóm "Production" chứa thư mục con "staging" là chuyện có thật.
 *
 * Nhãn user tự gắn lên host (`tags`) thắng mọi phần đoán.
 */
export function detectEnv(label: string, groupId: string | null, groups: ReadonlyArray<ClusterGroup>, tags?: readonly string[]): MapEnv {
  const own = normalizeHostTags(tags)
  if (own.includes(PRODUCTION_TAG)) return 'prod'
  if (own.some((tag) => STAGING_TAGS.has(tag))) return 'staging'
  const byId = new Map(groups.map((g) => [g.id, g]))
  const chain: ClusterGroup[] = []
  let cur = groupId ? byId.get(groupId) : undefined
  while (cur && chain.length < 32 && !chain.includes(cur)) {
    chain.push(cur)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  const names = [label, ...chain.map((g) => g.name)]
  if (names.some((n) => STAGING_RE.test(n))) return 'staging'
  if (chain.some((g) => g.production) || names.some((n) => PROD_RE.test(n))) return 'prod'
  return 'none'
}

/** Cột của một máy theo vai trò. Máy chỉ có web: là đường vào, trừ khi chính nó gọi xuống tầng dữ liệu. */
export function laneOfRoles(roles: readonly MapRole[], callsData: boolean): MapLane {
  if (roles.includes('app')) return 'app'
  if (roles.some((r) => DATA_ROLES.has(r))) return 'data'
  if (roles.includes('web')) return callsData ? 'app' : 'entry'
  return 'app'
}

export type MapClusterKind = 'hosts' | 'internet' | 'checks' | 'unknown' | 'custom' | 'external'
/** Cụm không có tên dùng được → renderer dịch nhãn theo loại này. */
export type MapClusterFallback = 'internet' | 'checks' | 'unknown' | 'unscanned' | 'other' | 'new'

export interface MapCluster {
  id: string
  /** Tên user đặt, không thì tên gợi ý; '' = renderer dùng `fallback`. */
  label: string
  fallback: MapClusterFallback | null
  /** Tên nhóm chung của các máy (phụ đề), null nếu máy rải nhiều nhóm. */
  groupName: string | null
  named: boolean
  kind: MapClusterKind
  env: MapEnv
  lane: MapLane
  nodeIds: string[]
  hostIds: string[]
  roles: MapRole[]
  /** Service đại diện, nhiều máy chạy nhất trước. */
  services: string[]
  /** Số máy chưa quét thành công lần nào. */
  unscanned: number
  /** Replication bên trong cụm (node id): master = bên được trỏ tới, replica = bên trỏ đi. */
  repl: { masters: string[]; replicas: string[] } | null
  /** Có máy user chuyển vào / ra, hoặc tên / môi trường / cột user tự đặt. */
  edited: boolean
}

export interface MapClusterLink {
  id: string
  from: string
  to: string
  edgeIds: string[]
  /** Tổng kết nối ESTAB của các đường conn bên trong. */
  conns: number
  services: string[]
  kinds: MapEdgeKind[]
  /** Màu xấu nhất trong các đường gộp: một đường lỗi là cả cụm-đường phải nổi lên. */
  tone: MapEdgeTone
  /** Số đường không ổn (tone khác ok). */
  bad: number
  lost: number
  /** Nối Production ↔ Staging: thường là cấu hình nhầm (staging đọc DB production…). */
  crossEnv: boolean
}

export interface MapClusterInternal {
  edges: number
  conns: number
  tone: MapEdgeTone
  bad: number
}

export interface ClusterView {
  clusters: MapCluster[]
  links: MapClusterLink[]
  internal: Record<string, MapClusterInternal>
  /** node id → id cụm đang hiện. */
  clusterOf: Record<string, string>
  /** node id → id cụm app gợi ý (để biết "chuyển về cụm gợi ý" là xoá phần đè). */
  suggestedOf: Record<string, string>
}

export interface ClusterInput {
  groups?: ReadonlyArray<ClusterGroup>
  edits?: MapClusterEdits
  /** Màu một đường (renderer truyền vào để tính cả trạng thái host đích). Mặc định: coi đích ổn. */
  toneOf?: (e: MapEdge) => MapEdgeTone
  /** Nhãn user gắn trên host, để biết môi trường mà không phải đoán theo tên. */
  tagsOf?: (hostId: string) => readonly string[] | undefined
}

/** Loại cạnh gộp vào cụm: phụ thuộc của service. Jump/tunnel là đường quản trị, vào sơ đồ cụm chỉ thêm rối. */
export const CLUSTER_EDGE_KINDS: ReadonlySet<MapEdgeKind> = new Set(['conn', 'manual', 'check', 'repl'])

const TONE_RANK: Readonly<Record<MapEdgeTone, number>> = { ok: 0, warn: 1, lost: 2, down: 3 }
export const worseTone = (a: MapEdgeTone, b: MapEdgeTone): MapEdgeTone => (TONE_RANK[b] > TONE_RANK[a] ? b : a)

const ID_SAFE = /[^A-Za-z0-9:._@\-]/g
const MAX_ID = 190

/** FNV-1a 32 bit: id cụm quá dài (nhóm + vai trò + host) thì băm cho lọt trần 200 ký tự của cấu hình. */
function fnv(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

function clusterId(raw: string): string {
  const id = `a:${raw.replace(ID_SAFE, '-')}`
  return id.length <= MAX_ID ? id : `a:${fnv(raw)}`
}

/** Thứ tự vai trò khi đặt tên cụm theo cột của nó. */
const ROLE_PRIORITY: Readonly<Record<MapLane, readonly MapRole[]>> = {
  entry: ['web', 'app', 'db', 'cache', 'search', 'queue'],
  app: ['app', 'web', 'db', 'cache', 'search', 'queue'],
  data: ['db', 'search', 'cache', 'queue', 'app', 'web'],
  external: ['web', 'app', 'db', 'cache', 'search', 'queue']
}

const LANE_RANK: Readonly<Record<MapLane, number>> = { entry: 0, app: 1, data: 2, external: 3 }
/** Trong một cột: Internet → URL → node tự vẽ → máy → dịch vụ ngoài → IP lạ. */
const KIND_RANK: Readonly<Record<MapClusterKind, number>> = { internet: 0, checks: 1, custom: 2, hosts: 3, external: 4, unknown: 5 }
const ENV_RANK: Readonly<Record<MapEnv, number>> = { prod: 0, staging: 1, none: 2 }
/** Hoà phiếu thì nghiêng về cột giữa: cụm lẫn máy ứng dụng với máy dữ liệu vẫn là cụm ứng dụng. */
const LANE_TIE: readonly MapLane[] = ['app', 'data', 'entry', 'external']

function majority<T extends string>(values: readonly T[], tieOrder: readonly T[], fallback: T): T {
  if (values.length === 0) return fallback
  const count = new Map<T, number>()
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1)
  let best = fallback
  let bestN = -1
  for (const v of tieOrder) {
    const n = count.get(v) ?? 0
    if (n > bestN) {
      best = v
      bestN = n
    }
  }
  return best
}

interface HostFacts {
  node: MapNode
  env: MapEnv
  roles: MapRole[]
  lane: MapLane
  key: string
}

/** Gom một mảng node theo thành phần liên thông của các cạnh giữa chúng. */
function components(ids: readonly string[], edges: readonly MapEdge[]): string[][] {
  const inSet = new Set(ids)
  const parent = new Map(ids.map((id) => [id, id]))
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    let c = x
    while (parent.get(c) !== r) {
      const next = parent.get(c)!
      parent.set(c, r)
      c = next
    }
    return r
  }
  for (const e of edges) {
    if (!inSet.has(e.from) || !inSet.has(e.to)) continue
    const a = find(e.from)
    const b = find(e.to)
    if (a !== b) parent.set(a, b)
  }
  const out = new Map<string, string[]>()
  for (const id of ids) {
    const r = find(id)
    const list = out.get(r) ?? []
    list.push(id)
    out.set(r, list)
  }
  return [...out.values()]
}

export function clusterInfraGraph(graph: InfraGraph, input: ClusterInput = {}): ClusterView {
  const groups = input.groups ?? []
  const edits = input.edits ?? { assign: {}, names: {}, env: {}, lane: {} }
  const toneOf = input.toneOf ?? ((e: MapEdge) => mapEdgeTone(e, 'ok'))
  const groupName = new Map(groups.map((g) => [g.id, g.name]))
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]))
  const depEdges = graph.edges.filter((e) => CLUSTER_EDGE_KINDS.has(e.kind))

  // ── 1. Đặc điểm từng máy ──
  const rolesOf = new Map<string, MapRole[]>()
  for (const n of graph.nodes) if (n.kind === 'host') rolesOf.set(n.id, hostRoles(n.services))
  const isDataNode = (id: string): boolean => (rolesOf.get(id) ?? []).some((r) => DATA_ROLES.has(r)) && !(rolesOf.get(id) ?? []).includes('app')
  const callsData = new Set<string>()
  for (const e of depEdges) if (e.kind === 'conn' && isDataNode(e.to)) callsData.add(e.from)

  const facts = new Map<string, HostFacts>()
  for (const n of graph.nodes) {
    if (n.kind !== 'host') continue
    const roles = rolesOf.get(n.id) ?? []
    const env = detectEnv(n.label, n.groupId, groups, n.hostId ? input.tagsOf?.(n.hostId) : undefined)
    const lane = laneOfRoles(roles, callsData.has(n.id))
    facts.set(n.id, { node: n, env, roles, lane, key: `${n.groupId ?? '-'}.${env}.${roles.join('-') || 'none'}` })
  }

  // ── 2. Cụm gợi ý ──
  const suggestedOf: Record<string, string> = {}
  const buckets = new Map<string, string[]>()
  for (const [id, f] of facts) {
    const list = buckets.get(f.key) ?? []
    list.push(id)
    buckets.set(f.key, list)
  }
  for (const [key, ids] of buckets) {
    const roles = facts.get(ids[0]!)!.roles
    const isData = roles.some((r) => DATA_ROLES.has(r)) && !roles.includes('app')
    const parts = isData ? components(ids, depEdges) : [ids]
    const groupsOfSize = parts.filter((p) => p.length > 1)
    if (!isData || groupsOfSize.length <= 1) {
      // Không tách được gì có nghĩa (0–1 cụm thật + các máy lẻ) → cả nhóm vai trò là một cụm
      for (const id of ids) suggestedOf[id] = clusterId(key)
      continue
    }
    for (const part of groupsOfSize) {
      const anchor = [...part].sort()[0]!.replace(/^h:/, '')
      for (const id of part) suggestedOf[id] = clusterId(`${key}@${anchor}`)
    }
    for (const part of parts) if (part.length === 1) suggestedOf[part[0]!] = clusterId(`${key}@rest`)
  }
  // IP lạ gom theo SERVICE mà máy của mình gọi tới nó: 8 IP được gọi qua cổng MySQL là "MySQL chưa
  // khai báo" ở cột dữ liệu, không lẫn với IP lạ khác trong một cụm "bên ngoài". Thường là DB / ES
  // không SSH vào được, hoặc host có trong danh sách mà app chưa biết IP nội bộ.
  const unknownSvc = new Map<string, { name: string; role: MapRole; conns: number }>()
  for (const e of depEdges) {
    if (e.kind !== 'conn' || !e.service || e.port === null || nodeById.get(e.to)?.kind !== 'unknown') continue
    const role = serviceRole({ name: e.service, port: e.port })
    if (!role) continue
    const cur = unknownSvc.get(e.to)
    if (!cur || e.conns > cur.conns) unknownSvc.set(e.to, { name: e.service, role, conns: e.conns })
  }
  for (const n of graph.nodes) {
    if (n.kind === 'host') continue
    const svc = n.kind === 'unknown' ? unknownSvc.get(n.id) : undefined
    suggestedOf[n.id] =
      n.kind === 'internet'
        ? 'x:internet'
        : n.kind === 'check'
          ? 'x:checks'
          : n.kind === 'unknown'
            ? svc
              ? `x:unknown:${svc.name.replace(ID_SAFE, '-')}`.slice(0, 200)
              : 'x:unknown'
            : `x:${n.id}`.slice(0, 200)
  }

  // ── 3. Áp phần user sửa ──
  const clusterOf: Record<string, string> = {}
  for (const n of graph.nodes) {
    const want = edits.assign[n.id]
    clusterOf[n.id] = want ?? suggestedOf[n.id]!
  }

  // ── 4. Dựng cụm ──
  const members = new Map<string, string[]>()
  for (const n of graph.nodes) {
    const c = clusterOf[n.id]!
    const list = members.get(c) ?? []
    list.push(n.id)
    members.set(c, list)
  }

  // Khai báo replication KHÔNG nói về cụm khi một đầu là máy ỨNG DỤNG: DB không SSH vào được thì cặp
  // replication được theo dõi QUA máy ứng dụng, khai báo trỏ vào máy ứng dụng — coi đó là replication
  // giữa các máy ứng dụng thì cụm ứng dụng bị đặt tên theo cặp và mọc nhãn master / replica. Máy chưa
  // quét (chưa biết vai trò) thì vẫn tin khai báo.
  const isAppNode = (id: string): boolean => (rolesOf.get(id) ?? []).includes('app')
  const replEdges = depEdges.filter((e) => e.kind === 'repl' && !isAppNode(e.from) && !isAppNode(e.to))
  const clusters: MapCluster[] = []
  for (const [id, ids] of members) {
    ids.sort((a, b) => (nodeById.get(a)!.label.localeCompare(nodeById.get(b)!.label) || a.localeCompare(b)))
    const nodes = ids.map((x) => nodeById.get(x)!)
    const hostNodes = nodes.filter((n) => n.kind === 'host')
    const first = nodes[0]!
    const kind: MapClusterKind =
      hostNodes.length > 0
        ? 'hosts'
        : first.kind === 'internet'
          ? 'internet'
          : first.kind === 'check'
            ? 'checks'
            : first.kind === 'unknown'
              ? 'unknown'
              : first.kind === 'custom'
                ? 'custom'
                : 'external'

    const unknownRoles = kind === 'unknown' ? [...new Set(ids.map((x) => unknownSvc.get(x)?.role).filter((r): r is MapRole => r !== undefined))] : []
    const hostLane = hostNodes.length > 0 ? majority(hostNodes.map((n) => facts.get(n.id)!.lane), LANE_TIE, 'app') : null

    const roleSet = new Set<MapRole>(unknownRoles)
    const svcStat = new Map<string, { count: number; role: MapRole; sure: boolean }>()
    for (const n of hostNodes) {
      for (const r of facts.get(n.id)!.roles) roleSet.add(r)
      const seen = new Set<string>()
      for (const s of n.services) {
        const role = serviceRole(s)
        if (!role) continue
        const name = displayService(s)
        if (seen.has(name)) continue
        seen.add(name)
        const st = svcStat.get(name) ?? { count: 0, role, sure: false }
        st.count += 1
        st.sure ||= !s.guessed
        svcStat.set(name, st)
      }
    }
    // Tên cụm theo service ĐÚNG VAI TRÒ của cột: cụm ứng dụng tên theo Tomcat / PHP-FPM chứ không theo
    // một cổng 9200 đoán là Elasticsearch; trong cùng vai trò, service đọc được tên tiến trình đứng trước
    const pri = ROLE_PRIORITY[hostLane ?? 'app']
    const services = [...svcStat.entries()]
      .sort((a, b) => pri.indexOf(a[1].role) - pri.indexOf(b[1].role) || b[1].count - a[1].count || Number(b[1].sure) - Number(a[1].sure) || a[0].localeCompare(b[0]))
      .map(([name]) => name)
    const roleOrder: MapRole[] = ['web', 'app', 'db', 'cache', 'search', 'queue']
    const roles = roleOrder.filter((r) => roleSet.has(r))

    const gids = new Set(hostNodes.map((n) => n.groupId))
    const gName = gids.size === 1 ? (groupName.get([...gids][0] ?? '') ?? null) : null

    const inCluster = new Set(ids)
    const masters = new Set<string>()
    const replicas = new Set<string>()
    let replName: string | null = null
    for (const e of replEdges) {
      if (!inCluster.has(e.from) || !inCluster.has(e.to)) continue
      masters.add(e.to)
      replicas.add(e.from)
      replName ??= e.label
    }

    const userName = edits.names[id] ?? null
    let label = ''
    let fallback: MapClusterFallback | null = null
    if (kind === 'hosts') {
      label = replName ?? services.slice(0, 2).join(' + ')
      if (!label) {
        // Không có service nói lên vai trò (gate, máy chạy việc nền…): KHÔNG lấy tên nhóm làm tên cụm —
        // một cụm tên "Production" chứa mỗi cái gate trông như cả môi trường production
        const others = [...new Set(hostNodes.flatMap((n) => n.services.map((s) => s.name)).filter((x) => x !== 'SSH' && !x.startsWith(':')))]
        if (id.startsWith('u:')) fallback = 'new'
        else if (others.length > 0) label = others.slice(0, 2).join(' + ')
        else fallback = hostNodes.every((n) => !n.scanAt) ? 'unscanned' : 'other'
      }
    } else if (kind === 'unknown' && !id.startsWith('u:')) {
      const names = [...new Set(ids.map((x) => unknownSvc.get(x)?.name).filter((x): x is string => x !== undefined))]
      if (names.length > 0) label = names.slice(0, 2).join(' + ')
      else fallback = 'unknown'
    } else if (kind === 'internet' || kind === 'checks' || kind === 'unknown') fallback = kind
    else label = first.label

    const env = edits.env[id] ?? (hostNodes.length > 0 ? majority(hostNodes.map((n) => facts.get(n.id)!.env), ['prod', 'staging', 'none'], 'none') : 'none')
    const autoLane: MapLane =
      kind === 'hosts'
        ? (hostLane ?? 'app')
        : kind === 'unknown' && unknownRoles.length > 0
          ? laneOfRoles(unknownRoles, false) === 'entry'
            ? 'app'
            : laneOfRoles(unknownRoles, false)
          : kind === 'internet' || kind === 'checks'
          ? 'entry'
          : kind === 'custom'
            ? first.customKind === 'external' || first.customKind === 'other'
              ? 'external'
              : 'entry'
            : 'external'
    const lane = edits.lane[id] ?? autoLane

    clusters.push({
      id,
      label: userName ?? label,
      fallback: userName ? null : fallback,
      groupName: gName,
      named: userName !== null,
      kind,
      env,
      lane,
      nodeIds: ids,
      hostIds: hostNodes.map((n) => n.hostId!).filter(Boolean),
      roles,
      services,
      unscanned: hostNodes.filter((n) => !n.scanAt).length,
      repl: masters.size > 0 ? { masters: [...masters].sort(), replicas: [...replicas].filter((r) => !masters.has(r)).sort() } : null,
      edited:
        userName !== null || edits.env[id] !== undefined || edits.lane[id] !== undefined || ids.some((x) => edits.assign[x] !== undefined && edits.assign[x] !== suggestedOf[x])
    })
  }

  // ── 5. Nhãn trùng: thêm tên nhóm, còn trùng thì đánh số theo thứ tự hiện ──
  disambiguate(clusters)

  // ── 6. Gộp đường ──
  const envOf = new Map(clusters.map((c) => [c.id, c.env]))
  const links = new Map<string, MapClusterLink & { svc: Set<string>; kindSet: Set<MapEdgeKind> }>()
  const internal: Record<string, MapClusterInternal> = {}
  for (const e of depEdges) {
    const cf = clusterOf[e.from]
    const ct = clusterOf[e.to]
    if (!cf || !ct) continue
    const tone = toneOf(e)
    if (cf === ct) {
      const acc = (internal[cf] ??= { edges: 0, conns: 0, tone: 'ok', bad: 0 })
      acc.edges += 1
      acc.conns += e.conns
      acc.tone = worseTone(acc.tone, tone)
      if (tone !== 'ok') acc.bad += 1
      continue
    }
    const id = `${cf}>${ct}`
    let acc = links.get(id)
    if (!acc) {
      const a = envOf.get(cf) ?? 'none'
      const b = envOf.get(ct) ?? 'none'
      acc = {
        id,
        from: cf,
        to: ct,
        edgeIds: [],
        conns: 0,
        services: [],
        kinds: [],
        tone: 'ok',
        bad: 0,
        lost: 0,
        crossEnv: a !== 'none' && b !== 'none' && a !== b,
        svc: new Set(),
        kindSet: new Set()
      }
      links.set(id, acc)
    }
    acc.edgeIds.push(e.id)
    acc.conns += e.conns
    if (e.service) acc.svc.add(e.service)
    acc.kindSet.add(e.kind)
    acc.tone = worseTone(acc.tone, tone)
    if (tone !== 'ok') acc.bad += 1
    if (e.lostAt) acc.lost += 1
  }
  const outLinks: MapClusterLink[] = [...links.values()].map(({ svc, kindSet, ...l }) => ({ ...l, services: [...svc].sort(), kinds: [...kindSet] }))
  outLinks.sort((a, b) => b.conns - a.conns || a.id.localeCompare(b.id))

  return { clusters: orderClusters(clusters), links: outLinks, internal, clusterOf, suggestedOf }
}

/**
 * Hai cụm cùng tên trong CÙNG môi trường thì phải phân biệt được. Khác môi trường thì thôi: nhãn
 * PROD / STG đã nói chúng khác nhau, thêm "· Production" vào tên chỉ làm tên dài ra.
 */
function disambiguate(clusters: MapCluster[]): void {
  const keyOf = (c: MapCluster): string => `${c.env}|${c.label}`
  const byLabel = new Map<string, MapCluster[]>()
  for (const c of clusters) {
    if (!c.label || c.named || c.kind !== 'hosts') continue
    const list = byLabel.get(keyOf(c)) ?? []
    list.push(c)
    byLabel.set(keyOf(c), list)
  }
  for (const list of byLabel.values()) {
    if (list.length < 2) continue
    const groupsDiffer = new Set(list.map((c) => c.groupName)).size > 1
    if (groupsDiffer) for (const c of list) if (c.groupName && c.groupName !== c.label) c.label = `${c.label} · ${c.groupName}`
  }
  const again = new Map<string, MapCluster[]>()
  for (const c of clusters) {
    if (!c.label || c.named || c.kind !== 'hosts') continue
    const list = again.get(keyOf(c)) ?? []
    list.push(c)
    again.set(keyOf(c), list)
  }
  for (const list of again.values()) {
    if (list.length < 2) continue
    // Theo máy đầu tiên: thứ tự ổn định giữa các lần quét
    list.sort((a, b) => (a.nodeIds[0] ?? '').localeCompare(b.nodeIds[0] ?? ''))
    list.forEach((c, i) => (c.label = `${c.label} #${i + 1}`))
  }
}

/** Thứ tự cụm: theo cột (vào → ứng dụng → dữ liệu → ngoài), loại, môi trường, rồi tên. */
export function orderClusters(clusters: readonly MapCluster[]): MapCluster[] {
  return [...clusters].sort(
    (a, b) =>
      LANE_RANK[a.lane] - LANE_RANK[b.lane] ||
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      ENV_RANK[a.env] - ENV_RANK[b.env] ||
      (a.label || '\uffff').localeCompare(b.label || '\uffff') ||
      a.id.localeCompare(b.id)
  )
}

export type MapEnvFilter = MapEnv | 'all'

/**
 * Cụm hiện ở một môi trường: cụm của môi trường đó + cụm không thuộc môi trường nào (Internet, URL,
 * dịch vụ ngoài) + cụm môi trường KHÁC mà có đường nối chéo tới, để cảnh báo nối chéo không bị lọc mất.
 */
export function clustersForEnv(view: Pick<ClusterView, 'clusters' | 'links'>, env: MapEnvFilter): Set<string> {
  if (env === 'all') return new Set(view.clusters.map((c) => c.id))
  const base = new Set(view.clusters.filter((c) => c.env === env || c.env === 'none').map((c) => c.id))
  const envOf = new Map(view.clusters.map((c) => [c.id, c.env]))
  const out = new Set(base)
  for (const l of view.links) {
    if (!l.crossEnv) continue
    if (envOf.get(l.from) === env) out.add(l.to)
    if (envOf.get(l.to) === env) out.add(l.from)
  }
  // Cụm "không môi trường" chỉ giữ khi nó nối với thứ đang hiện: dịch vụ ngoài của staging không lọt sang production
  for (const c of view.clusters) {
    if (c.env !== 'none' || c.kind === 'hosts') continue
    const touches = view.links.some((l) => (l.from === c.id && out.has(l.to) && envOf.get(l.to) !== 'none') || (l.to === c.id && out.has(l.from) && envOf.get(l.from) !== 'none'))
    if (!touches) out.delete(c.id)
  }
  return out
}

export interface ClusterImpactRow {
  clusterId: string
  /** Máy trong cụm đang hỏng (hoặc đang được giả sử hỏng). */
  failed: number
  /** Máy trong cụm bị ảnh hưởng dây chuyền (không tính máy hỏng). */
  affected: number
  total: number
  /** Độ sâu nhỏ nhất của máy bị ảnh hưởng (1 = phụ thuộc trực tiếp); 0 khi chỉ có máy hỏng. */
  depth: number
}

/**
 * "Giả sử hỏng" nhìn theo CỤM: cụm nào có máy hỏng, cụm nào bị kéo theo và bao nhiêu máy trong đó.
 * Tính từ kết quả `impactOf` ở mức máy (nguồn sự thật duy nhất) rồi gộp, không tự tính lại lan truyền.
 * Xếp: cụm có máy hỏng trước, rồi theo độ sâu (gần nguồn trước), rồi tỷ lệ máy bị ảnh hưởng.
 */
export function clusterImpact(view: Pick<ClusterView, 'clusters'>, failed: ReadonlySet<string>, affected: ReadonlyMap<string, number>): ClusterImpactRow[] {
  const rows: ClusterImpactRow[] = []
  for (const c of view.clusters) {
    let f = 0
    let a = 0
    let depth = Number.POSITIVE_INFINITY
    for (const id of c.nodeIds) {
      if (failed.has(id)) f += 1
      else {
        const d = affected.get(id)
        if (d !== undefined) {
          a += 1
          depth = Math.min(depth, d)
        }
      }
    }
    if (f === 0 && a === 0) continue
    rows.push({ clusterId: c.id, failed: f, affected: a, total: c.nodeIds.length, depth: Number.isFinite(depth) ? depth : 0 })
  }
  return rows.sort(
    (x, y) =>
      Number(y.failed > 0) - Number(x.failed > 0) ||
      (x.depth || 99) - (y.depth || 99) ||
      y.affected / Math.max(1, y.total) - x.affected / Math.max(1, x.total) ||
      x.clusterId.localeCompare(y.clusterId)
  )
}

export interface ClusterMatrix {
  /** Cụm gọi đi (hàng), theo `orderClusters`. */
  rows: MapCluster[]
  /** Cụm được gọi (cột). */
  cols: MapCluster[]
  cells: Map<string, MapClusterLink>
  maxConns: number
}

/** Ma trận cụm gọi × cụm được gọi, chỉ những cụm có đường trong tập đang hiện. */
export function clusterMatrix(view: Pick<ClusterView, 'clusters' | 'links'>, visible: ReadonlySet<string>): ClusterMatrix {
  const cells = new Map<string, MapClusterLink>()
  const from = new Set<string>()
  const to = new Set<string>()
  let maxConns = 0
  for (const l of view.links) {
    if (!visible.has(l.from) || !visible.has(l.to)) continue
    cells.set(l.id, l)
    from.add(l.from)
    to.add(l.to)
    maxConns = Math.max(maxConns, l.conns)
  }
  const ordered = orderClusters(view.clusters)
  return { rows: ordered.filter((c) => from.has(c.id)), cols: ordered.filter((c) => to.has(c.id)), cells, maxConns }
}

/** Chuyển một node sang cụm khác; chuyển về đúng cụm gợi ý thì xoá phần đè (để cụm gợi ý tự theo dữ liệu mới). */
export function assignNode(edits: MapClusterEdits, suggestedOf: Readonly<Record<string, string>>, nodeId: string, clusterId: string): MapClusterEdits {
  const assign = { ...edits.assign }
  if (suggestedOf[nodeId] === clusterId) delete assign[nodeId]
  else assign[nodeId] = clusterId
  return { ...edits, assign }
}

/** Trả một cụm về đúng như app gợi ý: bỏ tên / môi trường / cột đặt tay và đưa các máy đã chuyển về chỗ cũ. */
export function resetCluster(edits: MapClusterEdits, cluster: Pick<MapCluster, 'id' | 'nodeIds'>): MapClusterEdits {
  const assign = { ...edits.assign }
  for (const n of cluster.nodeIds) delete assign[n]
  for (const [n, c] of Object.entries(assign)) if (c === cluster.id) delete assign[n]
  const names = { ...edits.names }
  const env = { ...edits.env }
  const lane = { ...edits.lane }
  delete names[cluster.id]
  delete env[cluster.id]
  delete lane[cluster.id]
  return { assign, names, env, lane }
}

/** Phần đè trỏ tới cụm không còn máy nào / node không còn tồn tại: dọn khi lưu để cấu hình không phình mãi. */
export function pruneClusterEdits(edits: MapClusterEdits, view: Pick<ClusterView, 'clusters' | 'suggestedOf'>): MapClusterEdits {
  const live = new Set(view.clusters.map((c) => c.id))
  const assign: Record<string, string> = {}
  for (const [n, c] of Object.entries(edits.assign)) if (view.suggestedOf[n] !== undefined && view.suggestedOf[n] !== c) assign[n] = c
  const keep = <T>(rec: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([id]) => live.has(id)))
  return { assign, names: keep(edits.names), env: keep(edits.env), lane: keep(edits.lane) }
}
