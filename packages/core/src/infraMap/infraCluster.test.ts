import { describe, expect, it } from 'vitest'
import type { InfraGraph, MapEdge, MapNode, MapService } from '@infra/shared'
import {
  assignNode,
  buildClusterSvg,
  clusterImpact,
  impactOf,
  neighborhood,
  cleanInfraMapConfig,
  clusterInfraGraph,
  clusterMatrix,
  clustersForEnv,
  detectEnv,
  emptyClusterEdits,
  hostRoles,
  laneOfRoles,
  pruneClusterEdits,
  resetCluster
} from '@infra/shared'

// ── Dữ liệu mẫu (tên mẫu, xem CLAUDE.md §3) ──

const GROUPS = [
  { id: 'g-prod', name: 'Production', parentId: null, production: true },
  { id: 'g-stg', name: 'Staging', parentId: null },
  { id: 'g-misc', name: 'Misc', parentId: null }
]

const svc = (name: string, port: number): MapService => ({ name, port, guessed: false, clients: 0, isNew: false })

const node = (id: string, services: MapService[], groupId = 'g-prod', extra: Partial<MapNode> = {}): MapNode => ({
  id: `h:${id}`,
  kind: 'host',
  label: id,
  hostId: id,
  groupId,
  address: null,
  customKind: null,
  services,
  localLinks: [],
  peers: [],
  scanAt: 1000,
  scanError: null,
  scanTruncated: false,
  ...extra
})

const other = (id: string, kind: MapNode['kind'], label = id): MapNode => ({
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
})

const conn = (from: string, to: string, port: number, service: string, conns: number, extra: Partial<MapEdge> = {}): MapEdge => ({
  id: `conn:h:${from}>h:${to}>${port}`,
  from: `h:${from}`,
  to: `h:${to}`,
  kind: 'conn',
  port,
  service,
  conns,
  synSent: 0,
  closeWait: 0,
  label: null,
  refId: null,
  ...extra
})

const repl = (replica: string, master: string, name: string): MapEdge => ({
  id: `repl:p:${replica}`,
  from: `h:${replica}`,
  to: `h:${master}`,
  kind: 'repl',
  port: null,
  service: 'replication',
  conns: 0,
  synSent: 0,
  closeWait: 0,
  label: name,
  refId: 'p'
})

const APP = [svc('Tomcat', 8080), svc('Apache', 443), svc('node_exporter', 9100)]
const MYSQL = [svc('MySQL', 3306)]
const ES = [svc('Java', 9200), svc('Java', 9300)]

const range = (prefix: string, from: number, to: number): string[] => {
  const out: string[] = []
  for (let i = from; i <= to; i++) out.push(`${prefix}-${String(i).padStart(2, '0')}`)
  return out
}

/**
 * Hình của một hệ thống thật cỡ vừa: 5 máy ứng dụng, 2 cụm MySQL (mỗi cụm 1 master + 4 replica),
 * 6 máy Elasticsearch nói chuyện với nhau qua 9300, 1 máy ứng dụng staging gọi nhầm DB production.
 */
function fleet(): InfraGraph {
  const apps = range('app', 1, 5)
  const dbA = range('db', 1, 5)
  const dbB = range('db', 6, 10)
  const es = range('es', 1, 6)
  const nodes: MapNode[] = [
    other('internet', 'internet', 'Internet'),
    ...apps.map((a) => node(a, APP)),
    ...[...dbA, ...dbB].map((d) => node(d, MYSQL)),
    ...es.map((e) => node(e, ES)),
    node('app-08', APP, 'g-stg')
  ]
  const edges: MapEdge[] = []
  for (const a of apps) {
    edges.push({ ...conn('x', a, 443, 'web', 20), id: `conn:internet>h:${a}>web`, from: 'internet' })
    edges.push(conn(a, 'db-01', 3306, 'MySQL', 10))
    edges.push(conn(a, 'db-06', 3306, 'MySQL', 4))
    edges.push(conn(a, 'es-01', 9200, 'Elasticsearch', 2))
  }
  for (const r of dbA.slice(1)) {
    edges.push(conn(r, 'db-01', 3306, 'MySQL', 1))
    edges.push(repl(r, 'db-01', 'Main DB'))
  }
  for (const r of dbB.slice(1)) edges.push(conn(r, 'db-06', 3306, 'MySQL', 1))
  for (const e of es.slice(1)) edges.push(conn(e, 'es-01', 9300, 'Elasticsearch', 3))
  edges.push(conn('app-08', 'db-01', 3306, 'MySQL', 2))
  return { nodes, edges, suggestions: [] }
}

const byMember = (view: ReturnType<typeof clusterInfraGraph>, nodeId: string) => view.clusters.find((c) => c.id === view.clusterOf[nodeId])!

describe('vai trò, môi trường, cột', () => {
  it('Java nói vai trò bằng cổng; có ứng dụng thì bỏ web; service không nói gì về vai trò bị bỏ qua', () => {
    expect(hostRoles(ES)).toEqual(['search'])
    expect(hostRoles(APP)).toEqual(['app'])
    expect(hostRoles([svc('Nginx', 443)])).toEqual(['web'])
    expect(hostRoles([svc('SSH', 22), svc('node_exporter', 9100), svc(':4567', 4567)])).toEqual([])
    expect(hostRoles([svc('Java', 9092)])).toEqual(['queue'])
  })

  it('tên staging thắng cờ production; không có dấu hiệu nào thì không đoán', () => {
    expect(detectEnv('app-01', 'g-prod', GROUPS)).toBe('prod')
    expect(detectEnv('app-stg-01', 'g-prod', GROUPS)).toBe('staging')
    expect(detectEnv('app-01', 'g-stg', GROUPS)).toBe('staging')
    expect(detectEnv('app-01', 'g-misc', GROUPS)).toBe('none')
    expect(detectEnv('web-prd-02', null, GROUPS)).toBe('prod')
    // "latest" chứa "test" nhưng không phải một từ riêng
    expect(detectEnv('latest-01', 'g-misc', GROUPS)).toBe('none')
  })

  it('nhóm con kế thừa môi trường của nhóm cha', () => {
    const groups = [...GROUPS, { id: 'g-web', name: 'Web', parentId: 'g-prod' }]
    expect(detectEnv('web-01', 'g-web', groups)).toBe('prod')
  })

  it('máy chỉ có web là đường vào, trừ khi chính nó gọi xuống dữ liệu', () => {
    expect(laneOfRoles(['web'], false)).toBe('entry')
    expect(laneOfRoles(['web'], true)).toBe('app')
    expect(laneOfRoles(['db'], false)).toBe('data')
    expect(laneOfRoles(['app', 'db'], false)).toBe('app')
    expect(laneOfRoles([], false)).toBe('app')
  })
})

describe('clusterInfraGraph — cụm gợi ý', () => {
  const view = clusterInfraGraph(fleet(), { groups: GROUPS })

  it('5 máy ứng dụng production thành MỘT cụm, staging tách riêng', () => {
    const app = byMember(view, 'h:app-01')
    expect(app.nodeIds).toHaveLength(5)
    expect(app).toMatchObject({ env: 'prod', lane: 'app', kind: 'hosts', roles: ['app'] })
    // Cột ứng dụng: service vai trò ứng dụng đứng trước web
    expect(app.services.slice(0, 2)).toEqual(['Tomcat', 'Apache'])
    const stg = byMember(view, 'h:app-08')
    expect(stg.id).not.toBe(app.id)
    expect(stg.env).toBe('staging')
  })

  it('hai cụm MySQL cùng nhóm tách theo máy nối với nhau; replication khai báo đặt tên cụm', () => {
    const a = byMember(view, 'h:db-01')
    const b = byMember(view, 'h:db-06')
    expect(a.id).not.toBe(b.id)
    expect(a.nodeIds).toHaveLength(5)
    expect(b.nodeIds).toHaveLength(5)
    expect(a.label).toBe('Main DB')
    expect(a.repl).toEqual({ masters: ['h:db-01'], replicas: ['h:db-02', 'h:db-03', 'h:db-04', 'h:db-05'] })
    expect(b.label).toBe('MySQL')
    expect(b.lane).toBe('data')
  })

  it('cụm Elasticsearch (java 9200/9300): nối nội bộ là số liệu của cụm, không thành đường', () => {
    const es = byMember(view, 'h:es-01')
    expect(es.nodeIds).toHaveLength(6)
    expect(es.label).toBe('Elasticsearch')
    expect(view.internal[es.id]).toMatchObject({ edges: 5, conns: 15, tone: 'ok' })
    expect(view.links.some((l) => l.from === es.id && l.to === es.id)).toBe(false)
  })

  it('đường gộp: cộng kết nối, mang theo id các đường gốc', () => {
    const app = byMember(view, 'h:app-01')
    const db = byMember(view, 'h:db-01')
    const link = view.links.find((l) => l.from === app.id && l.to === db.id)!
    expect(link.conns).toBe(50)
    expect(link.edgeIds).toHaveLength(5)
    expect(link.services).toEqual(['MySQL'])
    expect(link.crossEnv).toBe(false)
    // Cả hệ thống 23 máy chỉ còn vài đường
    expect(view.links.length).toBeLessThanOrEqual(6)
  })

  it('staging gọi DB production → đánh dấu nối chéo môi trường', () => {
    const stg = byMember(view, 'h:app-08')
    const link = view.links.find((l) => l.from === stg.id)!
    expect(link.crossEnv).toBe(true)
  })

  it('một đường lỗi làm cả đường gộp đổi màu', () => {
    const g = fleet()
    const e = g.edges.find((x) => x.from === 'h:app-03' && x.to === 'h:db-06')!
    e.synSent = 2
    const v = clusterInfraGraph(g, { groups: GROUPS })
    const link = v.links.find((l) => l.edgeIds.includes(e.id))!
    expect(link.tone).toBe('warn')
    expect(link.bad).toBe(1)
  })

  it('máy dữ liệu đứng lẻ gom chung, không thành mỗi máy một cụm', () => {
    const g: InfraGraph = {
      nodes: [node('cache-01', [svc('Redis', 6379)]), node('cache-02', [svc('Redis', 6379)]), node('cache-03', [svc('Redis', 6379)])],
      edges: [],
      suggestions: []
    }
    const v = clusterInfraGraph(g, { groups: GROUPS })
    expect(v.clusters).toHaveLength(1)
    expect(v.clusters[0]).toMatchObject({ label: 'Redis', lane: 'data' })
  })

  it('máy dữ liệu lẻ cạnh một cụm thật: cụm thật riêng, máy lẻ gom riêng', () => {
    const g: InfraGraph = {
      nodes: [node('db-01', MYSQL), node('db-02', MYSQL), node('db-03', MYSQL), node('db-04', MYSQL), node('db-05', MYSQL)],
      edges: [conn('db-02', 'db-01', 3306, 'MySQL', 1), conn('db-04', 'db-03', 3306, 'MySQL', 1)],
      suggestions: []
    }
    const v = clusterInfraGraph(g, { groups: GROUPS })
    expect(v.clusters).toHaveLength(3)
    expect(byMember(v, 'h:db-05').nodeIds).toEqual(['h:db-05'])
    expect(v.clusters.map((c) => c.label).sort()).toEqual(['MySQL #1', 'MySQL #2', 'MySQL #3'])
  })

  it('máy chưa quét gom theo nhóm; tên nhóm là phụ đề, không làm tên cụm', () => {
    const g: InfraGraph = { nodes: [node('app-01', [], 'g-misc', { scanAt: null }), node('app-02', [], 'g-misc', { scanAt: null })], edges: [], suggestions: [] }
    const v = clusterInfraGraph(g, { groups: GROUPS })
    expect(v.clusters).toHaveLength(1)
    expect(v.clusters[0]).toMatchObject({ label: '', unscanned: 2, fallback: 'unscanned', groupName: 'Misc' })
  })

  it('máy đã quét mà không có service nói lên vai trò: gọi theo service nó có, không có gì thì là "máy khác"', () => {
    const g: InfraGraph = {
      nodes: [node('gate-01', [svc('SSH', 22)], 'g-prod'), node('web-01', [svc('Postfix', 25), svc(':4567', 4567)], 'g-misc')],
      edges: [],
      suggestions: []
    }
    const v = clusterInfraGraph(g, { groups: GROUPS })
    expect(byMember(v, 'h:gate-01')).toMatchObject({ label: '', fallback: 'other' })
    expect(byMember(v, 'h:web-01')).toMatchObject({ label: 'Postfix', fallback: null })
  })

  it('cùng tên khác môi trường: không thêm hậu tố (nhãn PROD / STG đã phân biệt)', () => {
    const g: InfraGraph = { nodes: [node('es-01', ES, 'g-prod'), node('es-11', ES, 'g-stg')], edges: [], suggestions: [] }
    const v = clusterInfraGraph(g, { groups: GROUPS })
    expect(v.clusters.map((c) => [c.label, c.env])).toEqual([
      ['Elasticsearch', 'prod'],
      ['Elasticsearch', 'staging']
    ])
  })

  it('node không phải host: Internet / URL / IP lạ mỗi loại một cụm, đứng đúng cột', () => {
    const g: InfraGraph = {
      nodes: [other('internet', 'internet'), other('chk:1', 'check'), other('chk:2', 'check'), other('ip:10.20.30.40', 'unknown'), other('ext:443', 'external', 'HTTPS')],
      edges: [],
      suggestions: []
    }
    const v = clusterInfraGraph(g)
    expect(v.clusters.map((c) => [c.kind, c.lane, c.nodeIds.length])).toEqual([
      ['internet', 'entry', 1],
      ['checks', 'entry', 2],
      ['external', 'external', 1],
      ['unknown', 'external', 1]
    ])
    expect(v.clusters.find((c) => c.kind === 'external')!.label).toBe('HTTPS')
  })

  it('nhãn trùng ở hai nhóm khác nhau cùng môi trường: thêm tên nhóm thay vì đánh số', () => {
    const groups = [...GROUPS, { id: 'g-shop', name: 'Shop', parentId: null, production: true }]
    const g: InfraGraph = { nodes: [node('app-01', APP, 'g-prod'), node('app-02', APP, 'g-shop')], edges: [], suggestions: [] }
    const v = clusterInfraGraph(g, { groups })
    expect(v.clusters.map((c) => c.label).sort()).toEqual(['Tomcat + Apache · Production', 'Tomcat + Apache · Shop'])
  })

  it('id cụm gợi ý ổn định giữa các lần quét và lọt qua cleanInfraMapConfig', () => {
    const a = clusterInfraGraph(fleet(), { groups: GROUPS })
    const b = clusterInfraGraph(fleet(), { groups: GROUPS })
    expect(a.clusterOf).toEqual(b.clusterOf)
    const assign = Object.fromEntries(Object.entries(a.clusterOf).map(([n, c]) => [n, c]))
    const cleaned = cleanInfraMapConfig({ clusters: { assign } })
    expect(cleaned.clusters.assign).toEqual(assign)
  })
})

describe('clusterInfraGraph — DB không SSH vào được (theo dõi qua máy ứng dụng)', () => {
  // Hình thật hay gặp: máy ứng dụng không đọc được tên tiến trình (chỉ đoán theo cổng, kể cả một cổng
  // 9200 trông như Elasticsearch), DB / ES là IP chưa khai báo, và cặp replication được khai báo
  // trên chính các máy ứng dụng vì DB chỉ vào được qua chúng.
  const guess = (name: string, port: number): MapService => ({ ...svc(name, port), guessed: true })
  const AP = [guess('HTTPS', 443), guess('HTTP 8080', 8080), guess('Elasticsearch', 9200), guess('Memcached', 11211), guess('HTTP', 80)]
  const unknown = (ip: string): MapNode => ({ ...other(`ip:${ip}`, 'unknown', ip), address: ip })
  const toIp = (from: string, ip: string, port: number, service: string, conns: number): MapEdge => ({ ...conn(from, 'x', port, service, conns), id: `conn:h:${from}>ip:${ip}>${port}`, to: `ip:${ip}` })
  function apFleet(): InfraGraph {
    const apps = range('app', 1, 5)
    const dbIps = ['10.20.30.51', '10.20.30.52', '10.20.30.53', '10.20.30.54', '10.20.30.55']
    const esIps = ['10.20.30.61', '10.20.30.62']
    const edges: MapEdge[] = []
    for (const a of apps) {
      for (const ip of dbIps) edges.push(toIp(a, ip, 3306, 'MySQL', 10))
      for (const ip of esIps) edges.push(toIp(a, ip, 9200, 'Elasticsearch', 2))
      edges.push(toIp(a, '10.20.30.70', 9999, ':9999', 1))
    }
    for (const r of apps.slice(1)) edges.push({ ...repl(r, 'app-01', 'Monitor'), id: `repl:p:${r}` })
    return {
      nodes: [...apps.map((a) => node(a, AP)), ...[...dbIps, ...esIps, '10.20.30.70'].map(unknown)],
      edges,
      suggestions: []
    }
  }

  it('cụm ứng dụng không bị đặt tên theo cặp replication và không mọc master / replica', () => {
    const v = clusterInfraGraph(apFleet(), { groups: GROUPS })
    const app = byMember(v, 'h:app-01')
    expect(app.nodeIds).toHaveLength(5)
    expect(app.repl).toBeNull()
    expect(app.lane).toBe('app')
    // Tên theo service của vai trò ứng dụng, không theo cổng 9200 đoán là Elasticsearch
    expect(app.label).toMatch(/^HTTP 8080 \+ HTTPS?$/)
    expect(app.label).not.toContain('Elasticsearch')
  })

  it('IP lạ được gọi qua MySQL / Elasticsearch thành cụm ở cột dữ liệu, IP lạ khác ở bên ngoài', () => {
    const v = clusterInfraGraph(apFleet(), { groups: GROUPS })
    const db = byMember(v, 'ip:10.20.30.51')
    expect(db).toMatchObject({ kind: 'unknown', label: 'MySQL', lane: 'data', roles: ['db'], fallback: null })
    expect(db.nodeIds).toHaveLength(5)
    const es = byMember(v, 'ip:10.20.30.61')
    expect(es).toMatchObject({ label: 'Elasticsearch', lane: 'data' })
    expect(byMember(v, 'ip:10.20.30.70')).toMatchObject({ id: 'x:unknown', lane: 'external', fallback: 'unknown' })
    // Máy ứng dụng → cụm DB là MỘT đường
    const app = byMember(v, 'h:app-01')
    expect(v.links.find((l) => l.from === app.id && l.to === db.id)?.conns).toBe(250)
    // Lọc production vẫn thấy cụm DB chưa khai báo (nó nối với máy production)
    expect(clustersForEnv(v, 'prod').has(db.id)).toBe(true)
  })

  it('replication khai báo giữa hai máy DB chưa quét vẫn được tin', () => {
    const g: InfraGraph = {
      nodes: [node('db-01', [], 'g-prod', { scanAt: null }), node('db-02', [], 'g-prod', { scanAt: null })],
      edges: [repl('db-02', 'db-01', 'Main DB')],
      suggestions: []
    }
    const v = clusterInfraGraph(g, { groups: GROUPS })
    expect(v.clusters[0]).toMatchObject({ label: 'Main DB', repl: { masters: ['h:db-01'], replicas: ['h:db-02'] } })
  })
})

describe('user sửa cụm', () => {
  it('chuyển máy sang cụm mới, đặt tên, đổi môi trường — rồi trả về gợi ý', () => {
    const g = fleet()
    const base = clusterInfraGraph(g, { groups: GROUPS })
    let edits = assignNode(emptyClusterEdits(), base.suggestedOf, 'h:app-05', 'u:batch')
    edits = { ...edits, names: { 'u:batch': 'Batch' }, env: { 'u:batch': 'staging' } }
    const v = clusterInfraGraph(g, { groups: GROUPS, edits })
    const batch = byMember(v, 'h:app-05')
    expect(batch).toMatchObject({ id: 'u:batch', label: 'Batch', named: true, env: 'staging', edited: true })
    expect(byMember(v, 'h:app-01').nodeIds).toHaveLength(4)

    // Chuyển về đúng cụm gợi ý = xoá phần đè, không lưu một bản đè trùng gợi ý
    const back = assignNode(edits, base.suggestedOf, 'h:app-05', base.suggestedOf['h:app-05']!)
    expect(back.assign).toEqual({})

    const reset = resetCluster(edits, batch)
    expect(reset).toEqual(emptyClusterEdits())
  })

  it('gộp hai cụm DB bằng cách chuyển máy; cụm user đặt cột thì đứng cột đó', () => {
    const g = fleet()
    const base = clusterInfraGraph(g, { groups: GROUPS })
    const target = base.clusterOf['h:db-01']!
    let edits = emptyClusterEdits()
    for (const n of byMember(base, 'h:db-06').nodeIds) edits = assignNode(edits, base.suggestedOf, n, target)
    edits = { ...edits, lane: { [target]: 'external' } }
    const v = clusterInfraGraph(g, { groups: GROUPS, edits })
    const merged = byMember(v, 'h:db-06')
    expect(merged.id).toBe(target)
    expect(merged.nodeIds).toHaveLength(10)
    expect(merged.lane).toBe('external')
  })

  it('cleanInfraMapConfig giữ phần sửa hợp lệ, bỏ rác', () => {
    const c = cleanInfraMapConfig({
      clusters: {
        assign: { 'h:app-01': 'u:x', 'bad id': 'u:y', 'h:app-02': 42 },
        names: { 'u:x': '  Batch\u0007 ', 'u:z': '' },
        env: { 'u:x': 'staging', 'u:y': 'qa' },
        lane: { 'u:x': 'data', 'u:y': 'middle' }
      }
    })
    expect(c.clusters).toEqual({ assign: { 'h:app-01': 'u:x' }, names: { 'u:x': 'Batch' }, env: { 'u:x': 'staging' }, lane: { 'u:x': 'data' } })
    expect(cleanInfraMapConfig({}).clusters).toEqual(emptyClusterEdits())
  })

  it('dọn phần đè thừa: node đã mất, đè trùng gợi ý, tên của cụm không còn', () => {
    const g = fleet()
    const base = clusterInfraGraph(g, { groups: GROUPS })
    const edits = {
      assign: { 'h:gone': 'u:a', 'h:app-01': base.suggestedOf['h:app-01']!, 'h:app-02': 'u:b' },
      names: { 'u:b': 'B', 'u:dead': 'Dead' },
      env: {},
      lane: {}
    }
    const v = clusterInfraGraph(g, { groups: GROUPS, edits })
    expect(pruneClusterEdits(edits, v)).toEqual({ assign: { 'h:app-02': 'u:b' }, names: { 'u:b': 'B' }, env: {}, lane: {} })
  })
})

describe('ma trận & lọc môi trường', () => {
  const view = clusterInfraGraph(fleet(), { groups: GROUPS })

  it('hàng = cụm gọi, cột = cụm được gọi, theo thứ tự cột vào → ứng dụng → dữ liệu', () => {
    const m = clusterMatrix(view, clustersForEnv(view, 'all'))
    expect(m.rows[0]!.kind).toBe('internet')
    expect(m.rows.map((r) => r.lane)).toEqual([...m.rows.map((r) => r.lane)].sort((a, b) => ['entry', 'app', 'data', 'external'].indexOf(a) - ['entry', 'app', 'data', 'external'].indexOf(b)))
    expect(m.cols.every((c) => c.kind === 'hosts')).toBe(true)
    expect(m.maxConns).toBe(100)
    const app = byMember(view, 'h:app-01')
    const db = byMember(view, 'h:db-01')
    expect(m.cells.get(`${app.id}>${db.id}`)?.conns).toBe(50)
  })

  it('lọc production vẫn giữ cụm staging có nối chéo tới, để cảnh báo không bị lọc mất', () => {
    const stg = byMember(view, 'h:app-08')
    const prod = clustersForEnv(view, 'prod')
    expect(prod.has(stg.id)).toBe(true)
    expect(prod.has(byMember(view, 'h:app-01').id)).toBe(true)
    const staging = clustersForEnv(view, 'staging')
    expect(staging.has(byMember(view, 'h:db-01').id)).toBe(true)
    expect(staging.has(byMember(view, 'h:app-01').id)).toBe(false)
    // Internet chỉ nối với máy production → không lọt sang khung staging
    expect(staging.has('x:internet')).toBe(false)
  })
})

describe('đợt 6 — tập trung một máy, giả sử hỏng theo cụm, xuất SVG cụm', () => {
  const graph = fleet()
  const view = clusterInfraGraph(graph, { groups: GROUPS })

  it('neighborhood: 1 bước = máy gọi nó + máy nó gọi; nhiều bước đi xa hơn; node lạ → rỗng', () => {
    const one = neighborhood(graph, 'h:db-01', 1)
    expect(one.has('h:db-01')).toBe(true)
    expect(one.has('h:db-02')).toBe(true) // replica nối tới master
    expect(one.has('h:app-01')).toBe(true) // máy ứng dụng gọi DB
    expect(one.has('h:es-01')).toBe(false) // cụm khác, không nối tới db-01
    const two = neighborhood(graph, 'h:db-01', 2)
    expect(two.size).toBeGreaterThan(one.size)
    for (const id of one) expect(two.has(id)).toBe(true)
    expect(neighborhood(graph, 'h:khong-co', 2).size).toBe(0)
    expect([...neighborhood(graph, 'h:db-01', 0)]).toEqual(['h:db-01'])
  })

  it('clusterImpact: cụm có máy hỏng đứng đầu, rồi cụm bị kéo theo với đúng số máy', () => {
    const db = byMember(view, 'h:db-01')
    const app = byMember(view, 'h:app-01')
    const failed = new Set(db.nodeIds)
    const impact = impactOf(graph, failed)
    const rows = clusterImpact(view, failed, impact.nodes)
    expect(rows[0]).toMatchObject({ clusterId: db.id, failed: 5, affected: 0, total: 5 })
    const appRow = rows.find((r) => r.clusterId === app.id)
    expect(appRow).toMatchObject({ failed: 0, affected: 5, total: 5, depth: 1 })
    // cụm không liên quan thì không xuất hiện
    expect(rows.some((r) => r.clusterId === byMember(view, 'h:es-01').id)).toBe(false)
  })

  it('clusterImpact: không ai hỏng → không có dòng nào', () => {
    expect(clusterImpact(view, new Set(), new Map())).toEqual([])
  })

  const colors = {
    bg: '#fff',
    card: '#fafafa',
    border: '#999',
    text: '#111',
    muted: '#666',
    tone: { ok: '#0a0', warn: '#fa0', lost: '#f60', down: '#d00' },
    failed: '#d00',
    affected: '#f80'
  }

  it('buildClusterSvg: đủ cụm và đường, escape tên, tô viền cụm hỏng', () => {
    const visible = new Set(view.clusters.map((c) => c.id))
    const db = byMember(view, 'h:db-01')
    const svg = buildClusterSvg(view, visible, colors, {
      nameOf: (c) => (c.id === db.id ? 'Main <DB> & "co"' : c.label || c.id),
      subOf: (c) => `${c.hostIds.length} hosts`,
      laneLabel: (l) => l,
      caption: 'Cluster map',
      failedClusters: new Set([db.id])
    })
    expect(svg.startsWith('<svg ')).toBe(true)
    expect(svg.endsWith('</svg>')).toBe(true)
    expect(svg).toContain('Main &lt;DB&gt; &amp; &quot;co&quot;')
    expect(svg).not.toContain('<DB>')
    expect(svg).toContain(`stroke="${colors.failed}" stroke-width="2.5"`)
    // một <path> cho mỗi đường gộp đang hiện (+ 4 path của marker)
    const drawn = (svg.match(/<path d="M[\d.\- ]+C/g) ?? []).length
    expect(drawn).toBe(view.links.filter((l) => l.from !== l.to).length)
  })

  it('buildClusterSvg: chỉ vẽ cụm trong tập đang hiện; đường nối ra ngoài tập bị bỏ', () => {
    const app = byMember(view, 'h:app-01')
    const svg = buildClusterSvg(view, new Set([app.id]), colors, { nameOf: (c) => c.label || c.id, subOf: () => '', laneLabel: (l) => l, caption: 'x' })
    expect((svg.match(/<rect x="\d+" y="\d+" width="230"/g) ?? []).length).toBe(1)
    expect(svg).not.toMatch(/<path d="M[\d.\- ]+C/)
  })
})
