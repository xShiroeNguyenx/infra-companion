import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type NodeChangeset,
  type XYPosition
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  buildInfraGraph,
  filterInfraGraph,
  hostMapStatus,
  impactOf,
  neighborhood,
  clusterImpact,
  buildClusterSvg,
  layoutEdgesOf,
  layoutInfraMap,
  mapEdgeTone,
  type HostDto,
  type MapCustomKind,
  type MapCluster,
  type MapEdge,
  type MapEdgeKind,
  type MapNode,
  MAP_CUSTOM_KINDS,
  effectiveJumpChain,
  clusterInfraGraph,
  clustersForEnv,
  pruneClusterEdits,
  emptyClusterEdits,
  type MapClusterEdits,
  type MapEnvFilter
} from '@infra/shared'
import { useDataStore } from '../../stores/data'
import { useHttpChecksStore } from '../../stores/httpChecks'
import { useInfraMapStore } from '../../stores/infraMap'
import { useInventoryStore } from '../../stores/inventory'
import { useMonitorStore } from '../../stores/monitor'
import { useReplicationStore } from '../../stores/replication'
import { useWatcherStore } from '../../stores/watcher'
import { errorMessage, useToastsStore } from '../../stores/toasts'
import { useT } from '../../i18n'
import { Button, Select, TextInput } from '../ui'
import { HostEditorModal } from '../HostEditorModal'
import { EDGE_TYPES, MapActiveContext, NODE_TYPES, type MapFlowEdge, type MapFlowNode } from './MapNodes'
import { MapDetail } from './MapDetail'
import { buildMapSvg, resolveCssColor, type SvgEdge, type SvgNode } from './mapSvg'
import {
  AUTO_RESCAN_MS,
  LARGE_MAP_NODES,
  MAX_ANIMATED_EDGES,
  FLOW_MS,
  edgeStyle,
  edgeText,
  nodeSize,
  FAR_ZOOM,
  CUSTOM_ICON,
  NODE_ICON,
  STATUS_COLOR,
  type HostStatusEntry,
  type ImpactMark
} from './mapView'
import { ClusterMatrix, type MapSelection } from './ClusterMatrix'
import { ClusterLanes } from './ClusterLanes'
import { ClusterDetail } from './ClusterDetail'
import { MAP_VIEW_MODES, TONE_COLOR, clusterName, type MapViewMode } from './clusterView'
import { ClusterImpact } from './ClusterImpact'

/**
 * Sơ đồ hạ tầng (docs/infra-map.md). Dựng đồ thị bằng `buildInfraGraph` (shared, có test) từ những
 * gì app đã biết + lần quét `ss`, lọc theo nhóm, tính vùng ảnh hưởng bằng `impactOf`, xếp bằng
 * `layoutInfraMap`, rồi giao cho React Flow vẽ.
 *
 * Hiệu năng (mục 5 của tài liệu): trạng thái host tính lại tối đa 5 giây/lần và chỉ khi tab đang
 * hiện; đồ thị chỉ dựng lại khi MỨC trạng thái đổi; chỉ vài đường có hiệu ứng chảy.
 */

type LayerKey = 'conn' | 'declared' | 'ssh' | 'manual'
const LAYER_OF: Record<MapEdgeKind, LayerKey> = { conn: 'conn', repl: 'declared', check: 'declared', jump: 'ssh', tunnel: 'ssh', manual: 'manual' }
const LAYER_KEYS: LayerKey[] = ['conn', 'declared', 'ssh', 'manual']

const GROUP_KEY = 'infra.infraMap.group'
const LAYERS_KEY = 'infra.infraMap.layers'
const AUTO_KEY = 'infra.infraMap.autoRescan'
const VIEW_KEY = 'infra.infraMap.view'
const ENV_KEY = 'infra.infraMap.env'
const ENV_FILTERS: readonly MapEnvFilter[] = ['prod', 'staging', 'all']

function readView(): MapViewMode {
  const v = localStorage.getItem(VIEW_KEY)
  // Mặc định là MA TRẬN: vẽ từng máy của một hệ thống thật là một búi dây (docs/infra-map.md)
  return MAP_VIEW_MODES.includes(v as MapViewMode) ? (v as MapViewMode) : 'matrix'
}

const KIND_ORDER: Record<MapNode['kind'], number> = { internet: 0, check: 1, custom: 2, host: 3, unknown: 4, external: 5 }

function readLayers(): Record<LayerKey, boolean> {
  const all = { conn: true, declared: true, ssh: true, manual: true }
  try {
    const raw = JSON.parse(localStorage.getItem(LAYERS_KEY) ?? 'null') as unknown
    if (raw && typeof raw === 'object') for (const k of LAYER_KEYS) if (typeof (raw as Record<string, unknown>)[k] === 'boolean') all[k] = (raw as Record<LayerKey, boolean>)[k]
  } catch {
    /* giá trị rác → mặc định */
  }
  return all
}

function saveLs(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* mất persist thì thôi */
  }
}

/** Mức trạng thái các host: tính lại tối đa 5 giây/lần, chỉ khi tab hiện; chỉ set state khi có MỨC đổi. */
function useHostStatuses(active: boolean): Record<string, HostStatusEntry> {
  const [map, setMap] = useState<Record<string, HostStatusEntry>>({})
  useEffect(() => {
    if (!active) return
    const compute = (): void => {
      const now = Date.now()
      const mon = useMonitorStore.getState().data
      const watch = useWatcherStore.getState()
      const out: Record<string, HostStatusEntry> = {}
      const ids = new Set([...Object.keys(mon), ...(watch.enabled ? Object.keys(watch.statuses) : [])])
      for (const id of ids) {
        out[id] = hostMapStatus({ sample: mon[id]?.sample ?? null, watcher: watch.enabled ? (watch.statuses[id] ?? null) : null }, now)
      }
      setMap((prev) => {
        const a = Object.keys(prev)
        if (a.length === Object.keys(out).length && a.every((k) => prev[k]?.status === out[k]?.status && prev[k]?.reason === out[k]?.reason)) return prev
        return out
      })
    }
    compute()
    const timer = setInterval(compute, 5000)
    return () => clearInterval(timer)
  }, [active])
  return map
}

function descendantsOf(groups: ReadonlyArray<{ id: string; parentId: string | null }>, rootId: string): Set<string> {
  const out = new Set<string>([rootId])
  let grew = true
  while (grew) {
    grew = false
    for (const g of groups) {
      if (g.parentId && out.has(g.parentId) && !out.has(g.id)) {
        out.add(g.id)
        grew = true
      }
    }
  }
  return out
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 10)
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

function InfraMapInner({ active }: { active: boolean }) {
  const t = useT()
  const rf = useReactFlow<MapFlowNode, MapFlowEdge>()
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const tunnels = useDataStore((s) => s.tunnels)
  const replPairs = useReplicationStore((s) => s.pairs)
  const checks = useHttpChecksStore((s) => s.checks)
  const invRows = useInventoryStore((s) => s.rows)
  const scans = useInfraMapStore((s) => s.scans)
  const config = useInfraMapStore((s) => s.config)
  const loaded = useInfraMapStore((s) => s.loaded)
  const progress = useInfraMapStore((s) => s.progress)
  const saveConfig = useInfraMapStore((s) => s.saveConfig)

  // ── Nạp dữ liệu một lần ──
  useEffect(() => {
    void useInfraMapStore.getState().load()
    const off = window.infra.infraMap.onProgress((p) => useInfraMapStore.getState().applyProgress(p))
    if (!useReplicationStore.getState().loaded) void useReplicationStore.getState().loadPairs()
    if (!useHttpChecksStore.getState().loaded) void useHttpChecksStore.getState().load()
    if (!useInventoryStore.getState().loaded) void useInventoryStore.getState().load()
    return off
  }, [])

  // ── Nhóm / lớp / tự quét ──
  const [groupSel, setGroupSel] = useState<string | null>(() => localStorage.getItem(GROUP_KEY))
  useEffect(() => {
    if (groups.length === 0 && hosts.length === 0) return
    if (groupSel === 'all' || (groupSel && groups.some((g) => g.id === groupSel))) return
    // Mặc định: nhóm production đầu tiên → nhóm đầu tiên → tất cả (fleet nhỏ)
    const pick = groups.find((g) => g.production && !g.parentId) ?? groups.find((g) => !g.parentId)
    setGroupSel(pick && hosts.length > 40 ? pick.id : 'all')
  }, [groups, hosts.length, groupSel])
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>(readLayers)
  const [autoRescan, setAutoRescan] = useState(() => localStorage.getItem(AUTO_KEY) !== '0')
  const groupSet = useMemo(() => (groupSel && groupSel !== 'all' ? descendantsOf(groups, groupSel) : null), [groupSel, groups])

  // ── Đồ thị ──
  const fullGraph = useMemo(
    () =>
      buildInfraGraph({
        hosts: hosts
          .filter((h) => h.protocol !== 'serial')
          .map((h) => ({ id: h.id, label: h.label, groupId: h.groupId, hostname: h.hostname, protocol: h.protocol, jumpChain: h.jumpChain, loginSteps: h.loginSteps })),
        groups,
        scans: Object.values(scans),
        inventoryIps: Object.fromEntries(invRows.map((r) => [r.hostId, r.facts.ipv4])),
        tunnels,
        replPairs,
        checks,
        config
      }),
    [hosts, groups, scans, invRows, tunnels, replPairs, checks, config]
  )
  const { graph: groupGraph, outside } = useMemo(() => filterInfraGraph(fullGraph, groupSet), [fullGraph, groupSet])
  // Chế độ tập trung: chỉ HIỂN THỊ máy đang xem và hàng xóm 1–2 bước. Ảnh hưởng dây chuyền vẫn tính
  // trên cả sơ đồ (`groupGraph`) — nếu tính trên phần đã cắt thì "nếu X hỏng" sẽ báo thiếu.
  const [focus, setFocus] = useState<{ nodeId: string; hops: 1 | 2 } | null>(null)
  const focusIds = useMemo(() => (focus ? neighborhood(groupGraph, focus.nodeId, focus.hops) : null), [groupGraph, focus])
  const focusActive = focus !== null && focusIds !== null && focusIds.size > 0
  const graph = useMemo(
    () =>
      focusActive && focusIds
        ? { ...groupGraph, nodes: groupGraph.nodes.filter((n) => focusIds.has(n.id)), edges: groupGraph.edges.filter((e) => focusIds.has(e.from) && focusIds.has(e.to)) }
        : groupGraph,
    [groupGraph, focusActive, focusIds]
  )
  const groupNodeById = useMemo(() => new Map(groupGraph.nodes.map((n) => [n.id, n])), [groupGraph])
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph])
  const label = useCallback((id: string): string => nodeById.get(id)?.label ?? fullGraph.nodes.find((n) => n.id === id)?.label ?? id, [nodeById, fullGraph])
  const groupColor = useMemo(() => new Map(groups.map((g) => [g.id, g.color])), [groups])

  const statuses = useHostStatuses(active)
  const statusOf = useCallback((nodeId: string) => {
    const n = nodeById.get(nodeId)
    return n?.hostId ? (statuses[n.hostId]?.status ?? 'unknown') : 'unknown'
  }, [nodeById, statuses])

  // ── Ảnh hưởng: giả lập (user bấm) thắng hỏng thật ──
  const [simulated, setSimulated] = useState<Set<string>>(() => new Set())
  const autoFailed = useMemo(() => groupGraph.nodes.filter((n) => n.hostId && statuses[n.hostId]?.status === 'down').map((n) => n.id), [groupGraph, statuses])
  const simList = useMemo(() => [...simulated].filter((id) => groupNodeById.has(id)), [simulated, groupNodeById])
  const failed = simList.length > 0 ? simList : autoFailed
  const failedKey = failed.join('|')
  // Kết nối ổn định vừa mất cũng là một chỗ hỏng: bên gọi (và ai phụ thuộc nó) bị ảnh hưởng. Đang giả
  // lập thì chỉ tính máy user chọn, để câu trả lời 'nếu X hỏng' không lẫn với chuyện đang xảy ra.
  const lostEdges = useMemo(() => groupGraph.edges.filter((e) => e.kind === 'conn' && e.lostAt), [groupGraph])
  const failedEdgeIds = simList.length > 0 ? [] : lostEdges.map((e) => e.id)
  const failedEdgeKey = failedEdgeIds.join('|')
  const impact = useMemo(() => impactOf(groupGraph, failed, failedEdgeIds), [groupGraph, failedKey, failedEdgeKey])
  const failedSet = useMemo(() => new Set(failed), [failedKey])

  // ── Cụm (ma trận / theo cột): app gợi ý, user sửa — phần sửa nằm trong cấu hình sơ đồ ──
  const [viewMode, setViewModeRaw] = useState<MapViewMode>(readView)
  // Cấu hình từ main bản cũ (pnpm dev chỉ HMR renderer) chưa có trường này: thiếu thì coi như chưa sửa gì
  const clusterEdits = useMemo(() => config.clusters ?? emptyClusterEdits(), [config.clusters])
  // Nhãn của host (production, staging…) nói môi trường chắc hơn là đoán theo tên máy
  const tagsOf = useCallback((hostId: string) => hosts.find((h) => h.id === hostId)?.tags ?? undefined, [hosts])
  const clusterView = useMemo(
    () => clusterInfraGraph(graph, { groups, tagsOf, edits: clusterEdits, toneOf: (e) => mapEdgeTone(e, statusOf(e.to)) }),
    [graph, groups, tagsOf, clusterEdits, statusOf]
  )
  const [envSel, setEnvSel] = useState<MapEnvFilter | null>(() => {
    const v = localStorage.getItem(ENV_KEY)
    return ENV_FILTERS.includes(v as MapEnvFilter) ? (v as MapEnvFilter) : null
  })
  // Chưa chọn lần nào: có cụm production thì mở production (staging nằm riêng), không thì tất cả
  const envFilter: MapEnvFilter = envSel ?? (clusterView.clusters.some((c) => c.env === 'prod') ? 'prod' : 'all')
  const visibleClusters = useMemo(() => clustersForEnv(clusterView, envFilter), [clusterView, envFilter])
  const impactRows = useMemo(() => clusterImpact(clusterView, failedSet, impact.nodes), [clusterView, failedSet, impact])
  const [clusterSel, setClusterSel] = useState<MapSelection>(null)
  const clusterSelValid =
    clusterSel !== null &&
    (clusterSel.kind === 'cluster' ? clusterView.clusters.some((c) => c.id === clusterSel.id) : clusterView.links.some((l) => l.id === clusterSel.id))
  const saveClusterEdits = useCallback(
    (next: MapClusterEdits) => {
      // Dọn theo CẢ sơ đồ (không chỉ nhóm đang lọc), kẻo phần sửa của nhóm khác bị xoá oan
      const full = clusterInfraGraph(fullGraph, { groups, tagsOf, edits: next })
      void saveConfig({ clusters: pruneClusterEdits(next, full) })
    },
    [fullGraph, groups, tagsOf, saveConfig]
  )

  // ── Bố cục: chỉ tính lại khi CẤU TRÚC đổi (node + cạnh xếp tầng), không phải khi số liệu đổi ──
  const layoutEdges = useMemo(() => layoutEdgesOf(graph.edges), [graph])
  const structureKey = useMemo(
    () => JSON.stringify([graph.nodes.map((n) => n.id), layoutEdges.map((e) => `${e.from}>${e.to}`)]),
    [graph, layoutEdges]
  )
  const layoutPos = useMemo(() => {
    const groupName = new Map(groups.map((g) => [g.id, g.name]))
    return layoutInfraMap(
      graph.nodes.map((n) => ({ id: n.id, ...nodeSize(n), order: `${KIND_ORDER[n.kind]}|${n.groupId ? (groupName.get(n.groupId) ?? '') : ''}|${n.label.toLowerCase()}` })),
      layoutEdges
    )
  }, [structureKey])

  // ── Chọn ──
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  // Thu nhỏ quá mức đọc được → ẩn nhãn trên đường bằng một class CSS. Chỉ đổi state khi vượt ngưỡng,
  // không bắt từng đường nghe mức zoom (sẽ vẽ lại 200 đường mỗi khung hình khi cuộn chuột).
  const [far, setFar] = useState(false)
  const farRef = useRef(false)
  const onMove = useCallback((_e: unknown, vp: { zoom: number }) => {
    const f = vp.zoom < FAR_ZOOM
    if (f !== farRef.current) {
      farRef.current = f
      setFar(f)
    }
  }, [])
  const [showSuggestions, setShowSuggestions] = useState(false)

  // ── Node cho React Flow ──
  const livePos = useRef<Record<string, XYPosition>>({})
  const dimMode = failed.length > 0
  const flowNodes = useMemo<MapFlowNode[]>(
    () =>
      graph.nodes.map((n) => {
        const size = nodeSize(n)
        const depth = impact.nodes.get(n.id)
        const mark: ImpactMark = failedSet.has(n.id) ? 'failed' : depth === 1 ? 'direct' : depth !== undefined ? 'indirect' : null
        return {
          id: n.id,
          type: n.kind === 'host' ? 'host' : 'other',
          position: livePos.current[n.id] ?? config.positions[n.id] ?? layoutPos[n.id] ?? { x: 0, y: 0 },
          width: size.width,
          height: size.height,
          selected: n.id === selectedId,
          deletable: false,
          data: {
            node: n,
            status: n.hostId ? (statuses[n.hostId] ?? null) : null,
            impact: mark,
            simulated: simList.length > 0,
            outside: outside.has(n.id),
            dim: dimMode && mark === null,
            groupColor: n.groupId ? (groupColor.get(n.groupId) ?? null) : null
          }
        }
      }),
    [graph, impact, failedSet, config.positions, layoutPos, selectedId, statuses, simList.length, outside, dimMode, groupColor]
  )
  const [rfNodes, setRfNodes] = useState<MapFlowNode[]>([])
  useEffect(() => setRfNodes(flowNodes), [flowNodes])

  const onNodesChange = useCallback((changes: NodeChangeset<MapFlowNode>) => {
    for (const c of changes.getByType('position')) if (c.position) livePos.current[c.id] = c.position
    setRfNodes((nds) => changes.applyTo(nds))
  }, [])

  const onNodeDragStop = useCallback(
    (_e: unknown, _node: MapFlowNode, nodes: MapFlowNode[]) => {
      const positions = { ...useInfraMapStore.getState().config.positions }
      for (const n of nodes) positions[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
      void saveConfig({ positions })
    },
    [saveConfig]
  )

  // ── Đường cho React Flow ──
  const visibleEdges = useMemo(() => graph.edges.filter((e) => layers[LAYER_OF[e.kind]]), [graph, layers])
  // Đường chảy CHỈ trong FLOW_MS sau khi tập đường cần chú ý đổi (máy vừa hỏng, bấm "Giả sử hỏng",
  // chọn node, quay lại tab) rồi đứng yên. Đo bằng harness: chỉ 5 đường chảy liên tục đã tốn ~1% CPU
  // renderer + ~8,5% CPU tiến trình GPU, vì Chromium vẽ lại cả lớp đường mỗi khung hình
  // (docs/infra-map.md mục 5). Sau đó vùng ảnh hưởng vẫn nổi nhờ màu + nét đậm, không tốn gì.
  const flowIds = useMemo(() => {
    if (prefersReducedMotion()) return [] as string[]
    const wantsFlow = (e: MapEdge): boolean =>
      impact.edges.has(e.id) ||
      mapEdgeTone(e, statusOf(e.to)) !== 'ok' ||
      (selectedId !== null && (e.from === selectedId || e.to === selectedId) && e.kind !== 'jump')
    const ids = visibleEdges.filter(wantsFlow).map((e) => e.id)
    return ids.length <= MAX_ANIMATED_EDGES ? ids : []
  }, [visibleEdges, statusOf, impact, selectedId])
  const flowKey = flowIds.join('|')
  const [flowOn, setFlowOn] = useState(false)
  useEffect(() => {
    if (!flowKey || !active) {
      setFlowOn(false)
      return
    }
    setFlowOn(true)
    const timer = setTimeout(() => setFlowOn(false), FLOW_MS)
    return () => clearTimeout(timer)
  }, [flowKey, active])

  const flowEdges = useMemo<MapFlowEdge[]>(() => {
    const tone = (e: MapEdge) => mapEdgeTone(e, statusOf(e.to))
    const animate = new Set(flowOn ? flowIds : [])
    // Mọi đường ở z-index 0 (DƯỚI node, React Flow đặt đường z>0 lên TRÊN node → đè chữ). Thứ tự vẽ:
    // SSH/tunnel trước, đường thường, rồi đường trong vùng ảnh hưởng/đang chọn ở trên cùng.
    const rank = (e: MapEdge): number =>
      impact.edges.has(e.id) || e.id === selectedEdgeId ? 2 : e.kind === 'jump' || e.kind === 'tunnel' ? 0 : 1
    const ordered = [...visibleEdges].sort((a, b) => rank(a) - rank(b))
    return ordered.map((e) => {
      const tn = tone(e)
      const inImpact = impact.edges.has(e.id)
      const dim = dimMode && !inImpact
      const style = edgeStyle(e, tn, inImpact, dim)
      return {
        id: e.id,
        source: e.from,
        target: e.to,
        type: 'map',
        animated: animate.has(e.id),
        selected: e.id === selectedEdgeId,
        deletable: e.kind === 'manual',
        style,
        markerEnd: e.kind === 'jump' ? undefined : { type: MarkerType.ArrowClosed, width: 14, height: 14, color: String(style.stroke ?? 'var(--color-accent)') },
        data: {
          edge: e,
          tone: tn,
          inImpact,
          text: edgeText(e),
          sh: nodeSize({ kind: nodeById.get(e.from)?.kind ?? 'host' }).height,
          th: nodeSize({ kind: nodeById.get(e.to)?.kind ?? 'host' }).height
        }
      }
    })
  }, [visibleEdges, statusOf, impact, selectedEdgeId, dimMode, nodeById, flowOn, flowIds])

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<MapFlowEdge>) => {
      const removed = new Set(changes.getByType('remove').map((c) => c.id))
      if (removed.size === 0) return
      const cfg = useInfraMapStore.getState().config
      const manualEdges = cfg.manualEdges.filter((m) => !removed.has(`man:${m.id}`))
      if (manualEdges.length !== cfg.manualEdges.length) void saveConfig({ manualEdges })
    },
    [saveConfig]
  )

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return
      const cfg = useInfraMapStore.getState().config
      if (cfg.manualEdges.some((m) => m.from === c.source && m.to === c.target)) return
      void saveConfig({ manualEdges: [...cfg.manualEdges, { id: randomId(), from: c.source, to: c.target, label: '' }] })
    },
    [saveConfig]
  )

  // ── Quét ──
  const sshHostIds = useMemo(() => {
    const ssh = new Set(hosts.filter((h) => h.protocol === 'ssh').map((h) => h.id))
    return graph.nodes.filter((n) => n.kind === 'host' && n.hostId && ssh.has(n.hostId) && !outside.has(n.id)).map((n) => n.hostId!)
  }, [graph, hosts, outside])
  const scanTargets = useRef<string[]>([])
  scanTargets.current = sshHostIds
  const scanNow = useCallback((ids: string[]) => void useInfraMapStore.getState().scan(ids), [])
  const everScanned = sshHostIds.some((id) => scans[id]?.scanAt)

  useEffect(() => {
    if (!active || !autoRescan) return
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      const st = useInfraMapStore.getState()
      if (st.progress) return
      const now = Date.now()
      // Chỉ host đã quét thành công trước đó: host cần hỏi mật khẩu / host key thì không bật hộp thoại mỗi 2 phút
      const ids = scanTargets.current.filter((id) => {
        const s = st.scans[id]
        return s !== undefined && s.ok && now - s.attemptAt > AUTO_RESCAN_MS - 10_000
      })
      if (ids.length > 0) void st.scan(ids)
    }, AUTO_RESCAN_MS)
    return () => clearInterval(timer)
  }, [active, autoRescan])

  // ── Khung nhìn: vừa khung khi đổi nhóm / lần đầu có node ──
  // React Flow chỉ được dựng ở chế độ "Từng máy" → mỗi lần quay lại phải căn lại khung nhìn.
  const fittedFor = useRef<string | null>(null)
  const pendingCenter = useRef<string | null>(null)
  useEffect(() => {
    if (!active || viewMode !== 'hosts' || rfNodes.length === 0) return
    const key = `${groupSel ?? ''}|${focusActive ? `${focus?.nodeId}:${focus?.hops}` : ''}`
    const target = pendingCenter.current
    if (target) {
      // Đến từ sơ đồ cụm (bấm một máy): nhảy thẳng tới máy đó thay vì nhìn toàn cảnh
      pendingCenter.current = null
      fittedFor.current = key
      const n = rfNodes.find((x) => x.id === target)
      if (n) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => void rf.setCenter(n.position.x + (n.width ?? 0) / 2, n.position.y + (n.height ?? 0) / 2, { zoom: 1, duration: 0 }))
        )
        return
      }
    }
    if (fittedFor.current === key) return
    fittedFor.current = key
    requestAnimationFrame(() => void rf.fitView({ padding: 0.15, maxZoom: 1.1 }))
  }, [active, rfNodes, groupSel, rf, viewMode, focusActive, focus])

  const setViewMode = useCallback((v: MapViewMode) => {
    setViewModeRaw(v)
    saveLs(VIEW_KEY, v)
    if (v !== 'hosts') fittedFor.current = null
  }, [])
  const openHostInMap = useCallback(
    (nodeId: string) => {
      pendingCenter.current = nodeId
      fittedFor.current = null
      setSelectedId(nodeId)
      setSelectedEdgeId(null)
      setShowSuggestions(false)
      setViewMode('hosts')
    },
    [setViewMode]
  )

  // ── Node tự thêm ──
  const canvasRef = useRef<HTMLDivElement>(null)
  const [adding, setAdding] = useState<{ label: string; kind: MapCustomKind } | null>(null)
  const addCustom = (): void => {
    if (!adding || !adding.label.trim()) return
    const id = randomId()
    const rect = canvasRef.current?.getBoundingClientRect()
    const center = rect ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 3 }) : { x: 0, y: 0 }
    const cfg = useInfraMapStore.getState().config
    void saveConfig({
      customNodes: [...cfg.customNodes, { id, label: adding.label.trim(), kind: adding.kind }],
      positions: { ...cfg.positions, [`c:${id}`]: { x: Math.round(center.x - 116), y: Math.round(center.y) } }
    })
    setAdding(null)
    setSelectedId(`c:${id}`)
  }

  // ── Thêm host từ IP lạ: điền sẵn theo host đã thấy kết nối với nó ──
  const [draft, setDraft] = useState<HostDto | null>(null)
  const addHostFromIp = (ip: string): void => {
    const seen = fullGraph.suggestions.find((s) => s.ip === ip)?.seenFrom[0]
    const tunnelFrom = fullGraph.edges.find((e) => e.kind === 'tunnel' && e.to === `ip:${ip}`)?.from.slice(2)
    const observer = hosts.find((h) => h.id === (seen ?? tunnelFrom)) ?? null
    const chain = observer ? effectiveJumpChain(observer, groups) : []
    setDraft({
      id: '',
      groupId: observer?.groupId ?? null,
      label: ip,
      protocol: 'ssh',
      hostname: ip,
      port: 22,
      username: observer?.username ?? null,
      authType: observer?.authType ?? null,
      keyId: observer?.keyId ?? null,
      hasPassword: false,
      secretRef: null,
      favorite: false,
      lastConnectedAt: null,
      jumpChain: chain.length > 0 ? chain : null,
      env: null,
      startupSnippetId: null,
      agentForward: false,
      tmux: false,
      notes: null,
      hasTotp: false,
      loginSteps: null
    })
  }

  // ── Xuất SVG: cả sơ đồ (không chỉ phần đang thấy), đúng vị trí + kiểu đường đang hiện ──
  const exportSvg = async (): Promise<void> => {
    if (viewMode !== 'hosts') return exportClusterSvg()
    const card = resolveCssColor('var(--color-elevated)', '#ffffff')
    const ringColor = resolveCssColor('var(--color-warning)', '#d97706')
    const dangerColor = resolveCssColor('var(--color-danger)', '#dc2626')
    const pos = new Map(rfNodes.map((n) => [n.id, n.position]))
    const svgNodes = new Map<string, SvgNode>()
    for (const n of graph.nodes) {
      const p = pos.get(n.id)
      if (!p) continue
      const size = nodeSize(n)
      const depth = impact.nodes.get(n.id)
      const st = n.hostId ? (statuses[n.hostId]?.status ?? 'unknown') : null
      const sub =
        n.kind === 'host'
          ? n.services.map((x) => x.name + (x.guessed ? '?' : '')).join(' · ') || (n.scanAt ? t('imap.noServices') : t('imap.notScanned'))
          : n.kind === 'custom'
            ? t(`imap.kind.${n.customKind ?? 'other'}`)
            : n.kind === 'unknown'
              ? t('imap.sub.unknown')
              : n.kind === 'internet' || n.kind === 'external'
                ? t(n.kind === 'internet' ? 'imap.sub.internet' : 'imap.sub.external', { ips: n.peers.length, n: n.peers.reduce((a, p) => a + p.count, 0) })
                : (n.address ?? '')
      svgNodes.set(n.id, {
        x: p.x,
        y: p.y,
        w: size.width,
        h: size.height,
        title: n.label,
        sub,
        icon: n.kind === 'host' ? null : n.kind === 'custom' ? (CUSTOM_ICON[n.customKind ?? 'other'] ?? '🧩') : NODE_ICON[n.kind],
        dot: st ? resolveCssColor(STATUS_COLOR[st], '#888888') : null,
        dashed: n.kind === 'unknown',
        ring: failedSet.has(n.id) ? dangerColor : depth !== undefined ? ringColor : null
      })
    }
    const svgEdges: SvgEdge[] = flowEdges.map((e) => ({
      from: e.source,
      to: e.target,
      stroke: resolveCssColor(String(e.style?.stroke ?? 'var(--color-accent)'), '#3b82f6'),
      width: Number(e.style?.strokeWidth ?? 1.5),
      dash: e.style?.strokeDasharray ? String(e.style.strokeDasharray) : null,
      opacity: Number(e.style?.opacity ?? 1) * Number(e.style?.strokeOpacity ?? 1),
      text: e.data?.text ?? null,
      arrow: e.markerEnd !== undefined
    }))
    const groupName = groupSel && groupSel !== 'all' ? (groups.find((g) => g.id === groupSel)?.name ?? '') : ''
    const caption = `${t('imap.exportCaption')}${groupName ? ` — ${groupName}` : ''} · ${new Date().toLocaleString()}`
    const svg = buildMapSvg(
      svgNodes,
      svgEdges,
      {
        bg: resolveCssColor('var(--color-app)', '#f8fafc'),
        card,
        border: resolveCssColor('var(--color-edge-strong)', '#94a3b8'),
        text: resolveCssColor('var(--color-content)', '#0f172a'),
        muted: resolveCssColor('var(--color-muted)', '#64748b')
      },
      caption
    )
    try {
      const r = await window.infra.infraMap.exportSvg(svg, groupName)
      if (r.ok) useToastsStore.getState().push(t('imap.exported', { path: r.path ?? '' }), 'info')
      else if (!r.canceled) useToastsStore.getState().push(r.message)
    } catch (error) {
      useToastsStore.getState().push(errorMessage(error))
    }
  }

  /** Xuất sơ đồ CỤM đang xem (ma trận / theo cột đều ra cùng một bản vẽ theo cột), đúng tập cụm đang lọc môi trường. */
  const exportClusterSvg = async (): Promise<void> => {
    const failedClusters = new Set(impactRows.filter((r) => r.failed > 0).map((r) => r.clusterId))
    const affectedClusters = new Set(impactRows.filter((r) => r.failed === 0).map((r) => r.clusterId))
    const envName = envFilter === 'all' ? '' : t(`imap.env.${envFilter}`)
    const caption = `${t('imap.exportCaption')}${envName ? ` — ${envName}` : ''} · ${new Date().toLocaleString()}`
    const svg = buildClusterSvg(
      clusterView,
      visibleClusters,
      {
        bg: resolveCssColor('var(--color-app)', '#f8fafc'),
        card: resolveCssColor('var(--color-elevated)', '#ffffff'),
        border: resolveCssColor('var(--color-edge-strong)', '#94a3b8'),
        text: resolveCssColor('var(--color-content)', '#0f172a'),
        muted: resolveCssColor('var(--color-muted)', '#64748b'),
        tone: {
          ok: resolveCssColor(TONE_COLOR.ok, '#3b82f6'),
          warn: resolveCssColor(TONE_COLOR.warn, '#d97706'),
          lost: resolveCssColor(TONE_COLOR.lost, '#dc2626'),
          down: resolveCssColor(TONE_COLOR.down, '#dc2626')
        },
        failed: resolveCssColor('var(--color-danger)', '#dc2626'),
        affected: resolveCssColor('var(--color-warning)', '#d97706')
      },
      {
        nameOf: (c) => clusterName(c, t),
        subOf: (c) => `${c.kind === 'hosts' ? t('imap.cl.hosts', { n: c.hostIds.length }) : t('imap.cl.nodes', { n: c.nodeIds.length })}${c.services.length > 0 ? ` · ${c.services.slice(0, 3).join(' · ')}` : ''}`,
        laneLabel: (l) => t(`imap.lane.${l}`),
        caption,
        failedClusters,
        affectedClusters
      }
    )
    try {
      const r = await window.infra.infraMap.exportSvg(svg, envName)
      if (r.ok) useToastsStore.getState().push(t('imap.exported', { path: r.path ?? '' }), 'info')
      else if (!r.canceled) useToastsStore.getState().push(r.message)
    } catch (error) {
      useToastsStore.getState().push(errorMessage(error))
    }
  }

  // ── Tóm tắt ──
  const summary = useMemo(() => {
    const c = { ok: 0, warn: 0, down: 0, unknown: 0 }
    for (const n of graph.nodes) {
      if (n.kind !== 'host' || !n.hostId) continue
      const st = statuses[n.hostId]?.status ?? 'unknown'
      if (st === 'ok') c.ok += 1
      else if (st === 'warn' || st === 'crit') c.warn += 1
      else if (st === 'down') c.down += 1
      else c.unknown += 1
    }
    const badEdges = graph.edges.filter((e) => e.kind === 'conn' && mapEdgeTone(e, 'ok') === 'warn').length
    const lost = graph.edges.filter((e) => e.kind === 'conn' && e.lostAt).length
    const lastScan = Math.max(0, ...graph.nodes.map((n) => n.scanAt ?? 0))
    return { ...c, badEdges, lost, lastScan }
  }, [graph, statuses])

  const selectedNode = selectedId ? (nodeById.get(selectedId) ?? null) : null
  const selectedEdge = selectedEdgeId ? (graph.edges.find((e) => e.id === selectedEdgeId) ?? null) : null
  const panelOpen = showSuggestions || (viewMode === 'hosts' && (selectedNode !== null || selectedEdge !== null))
  const clusterPanelOpen = !showSuggestions && viewMode !== 'hosts' && clusterSelValid
  const edgeById = useMemo(() => new Map(graph.edges.map((e) => [e.id, e])), [graph])
  const scanning = progress !== null

  const toggleSim = (id: string): void =>
    setSimulated((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const clusterSimulated = (c: MapCluster): boolean => c.nodeIds.length > 0 && c.nodeIds.every((id) => simulated.has(id))
  const toggleSimCluster = (c: MapCluster): void =>
    setSimulated((prev) => {
      const next = new Set(prev)
      if (c.nodeIds.every((id) => next.has(id))) for (const id of c.nodeIds) next.delete(id)
      else for (const id of c.nodeIds) next.add(id)
      return next
    })
  const failedLabels = failed.map(label)

  return (
    <div className={`infra-map flex min-h-0 flex-1 flex-col ${far ? 'imap-far' : ''}`}>
      {/* Thanh công cụ */}
      <div className="border-edge flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-[12px]">
        <Select
          className="!w-52 !py-1 !text-[12px]"
          value={groupSel ?? 'all'}
          onChange={(e) => {
            setGroupSel(e.target.value)
            saveLs(GROUP_KEY, e.target.value)
            setSelectedId(null)
          }}
          aria-label={t('imap.group')}
        >
          <option value="all">{t('imap.allGroups')}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.parentId ? '  ↳ ' : ''}
              {g.name}
            </option>
          ))}
        </Select>
        <div className="icl-seg" role="radiogroup" aria-label={t('imap.viewTitle')}>
          {MAP_VIEW_MODES.map((v) => (
            <button key={v} type="button" role="radio" aria-checked={viewMode === v} className="icl-seg-btn" title={t(`imap.viewTip.${v}`)} onClick={() => setViewMode(v)}>
              {t(`imap.view.${v}`)}
            </button>
          ))}
        </div>
        {viewMode !== 'hosts' && (
          <div className="icl-seg" role="radiogroup" aria-label={t('imap.envFilter')}>
            {ENV_FILTERS.map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={envFilter === v}
                className="icl-seg-btn"
                onClick={() => {
                  setEnvSel(v)
                  saveLs(ENV_KEY, v)
                }}
              >
                {t(v === 'all' ? 'imap.env.all' : `imap.env.${v}`)}
              </button>
            ))}
          </div>
        )}
        {viewMode === 'hosts' && (
        <div className="flex items-center gap-2">
          {LAYER_KEYS.map((k) => (
            <label key={k} className="text-muted flex cursor-pointer items-center gap-1 select-none">
              <input
                type="checkbox"
                checked={layers[k]}
                onChange={(e) => {
                  const next = { ...layers, [k]: e.target.checked }
                  setLayers(next)
                  saveLs(LAYERS_KEY, JSON.stringify(next))
                }}
              />
              {t(`imap.layer.${k}`)}
            </label>
          ))}
        </div>
        )}
        <div className="flex-1" />
        <span className="text-muted">
          {scanning ? t('imap.scanning', { done: progress.done, total: progress.total }) : summary.lastScan ? t('imap.lastScanShort', { time: new Date(summary.lastScan).toLocaleTimeString() }) : ''}
        </span>
        <label className="text-muted flex cursor-pointer items-center gap-1 select-none" title={t('imap.autoTip')}>
          <input
            type="checkbox"
            checked={autoRescan}
            onChange={(e) => {
              setAutoRescan(e.target.checked)
              saveLs(AUTO_KEY, e.target.checked ? '1' : '0')
            }}
          />
          {t('imap.auto')}
        </label>
        <label className="text-muted flex cursor-pointer items-center gap-1 select-none" title={t('imap.watchTip')}>
          <input type="checkbox" checked={config.watch} onChange={(e) => void saveConfig({ watch: e.target.checked })} />
          {t('imap.watch')}
        </label>
        {viewMode === 'hosts' && (
          <>
            <Button className="!px-2 !py-1 !text-[12px]" onClick={() => setAdding({ label: '', kind: 'lb' })}>
              {t('imap.addNode')}
            </Button>
            <Button
              className="!px-2 !py-1 !text-[12px]"
              onClick={() => {
                livePos.current = {}
                void saveConfig({ positions: {} }).then(() => requestAnimationFrame(() => void rf.fitView({ padding: 0.15, maxZoom: 1.1 })))
              }}
              title={t('imap.relayoutTip')}
            >
              {t('imap.relayout')}
            </Button>
          </>
        )}
        <Button className="!px-2 !py-1 !text-[12px]" disabled={viewMode === 'hosts' ? graph.nodes.length === 0 : visibleClusters.size === 0} onClick={() => void exportSvg()} title={t('imap.exportTip')}>
          {t('imap.export')}
        </Button>
        {scanning && (
          <Button className="!px-2 !py-1 !text-[12px]" onClick={() => void window.infra.infraMap.cancelScan()}>
            {t('imap.stop')}
          </Button>
        )}
        <Button variant="primary" className="!px-2 !py-1 !text-[12px]" disabled={scanning || sshHostIds.length === 0} onClick={() => scanNow(sshHostIds)}>
          {t('imap.scan', { n: sshHostIds.length })}
        </Button>
      </div>

      {adding && (
        <form
          className="border-edge bg-elevated flex shrink-0 items-center gap-2 border-b px-3 py-2 text-[12px]"
          onSubmit={(e) => {
            e.preventDefault()
            addCustom()
          }}
        >
          <span className="text-muted">{t('imap.addNodeLabel')}</span>
          <TextInput className="!w-56 !py-1 !text-[12px]" autoFocus maxLength={80} value={adding.label} onChange={(e) => setAdding({ ...adding, label: e.target.value })} placeholder={t('imap.addNodePh')} />
          <Select className="!w-40 !py-1 !text-[12px]" value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value as MapCustomKind })}>
            {MAP_CUSTOM_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`imap.kind.${k}`)}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="primary" className="!px-2 !py-1 !text-[12px]" disabled={!adding.label.trim()}>
            {t('common.save')}
          </Button>
          <Button type="button" className="!px-2 !py-1 !text-[12px]" onClick={() => setAdding(null)}>
            {t('common.cancel')}
          </Button>
          <span className="text-muted">{t('imap.addNodeTip')}</span>
        </form>
      )}

      {failed.length > 0 && (
        <div
          className={`flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-[12px] ${
            simList.length > 0 ? 'border-danger/30 bg-danger/5 text-danger' : 'border-danger/40 bg-danger/10 text-danger'
          }`}
        >
          <span className="font-medium">
            {t(viewMode !== 'hosts' ? (simList.length > 0 ? 'imap.bannerSimCl' : 'imap.bannerDownCl') : simList.length > 0 ? 'imap.bannerSim' : 'imap.bannerDown', { nodes: failedLabels.slice(0, 3).join(', ') + (failedLabels.length > 3 ? '…' : ''), n: impact.nodes.size })}
          </span>
          {simList.length > 0 && (
            <button type="button" className="hover:bg-danger/10 rounded border border-current px-2 py-0.5" onClick={() => setSimulated(new Set())}>
              {t('imap.stopSim')}
            </button>
          )}
        </div>
      )}

      {focusActive && focus && (
        <div className="border-accent/30 bg-accent-soft/20 text-content flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-[12px]" data-focus-banner>
          <span className="min-w-0 flex-1 truncate font-medium">{t('imap.focusBanner', { node: label(focus.nodeId), hops: focus.hops, n: graph.nodes.length })}</span>
          {([1, 2] as const).map((h) => (
            <button
              key={h}
              type="button"
              className={`rounded border px-2 py-0.5 ${focus.hops === h ? 'border-accent text-accent' : 'border-edge hover:bg-hover'}`}
              onClick={() => setFocus({ nodeId: focus.nodeId, hops: h })}
            >
              {t('imap.focusHops', { n: h })}
            </button>
          ))}
          <button type="button" className="border-edge hover:bg-hover rounded border px-2 py-0.5" onClick={() => setFocus(null)}>
            {t('imap.unfocus')}
          </button>
        </div>
      )}

      {failed.length > 0 && viewMode !== 'hosts' && (
        <ClusterImpact view={clusterView} rows={impactRows} onSelect={(id) => setClusterSel({ kind: 'cluster', id })} />
      )}

      {failed.length === 0 && lostEdges.length > 0 && (
        <div className="border-danger/30 bg-danger/5 text-danger flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-[12px]">
          <span className="min-w-0 flex-1 truncate font-medium">
            {t('imap.bannerLost', {
              n: lostEdges.length,
              edges:
                lostEdges
                  .slice(0, 2)
                  .map((e) => `${label(e.from)} → ${label(e.to)}${e.service ? ` (${e.service})` : ''}`)
                  .join(', ') + (lostEdges.length > 2 ? '…' : ''),
              m: impact.nodes.size
            })}
          </span>
          <button
            type="button"
            className="hover:bg-danger/10 shrink-0 rounded border border-current px-2 py-0.5"
            onClick={() => {
              setShowSuggestions(false)
              if (viewMode !== 'hosts') {
                // Ở sơ đồ cụm: chọn đường gộp đang chứa kết nối vừa mất
                const link = clusterView.links.find((l) => l.edgeIds.includes(lostEdges[0]!.id))
                if (link) {
                  setClusterSel({ kind: 'link', id: link.id })
                  return
                }
              }
              setSelectedEdgeId(lostEdges[0]!.id)
              setSelectedId(null)
              if (viewMode !== 'hosts') setViewMode('hosts')
            }}
          >
            {t('imap.showLost')}
          </button>
        </div>
      )}

      {loaded && !everScanned && sshHostIds.length > 0 && (
        <div className="border-edge bg-accent/5 flex shrink-0 items-start gap-3 border-b px-3 py-2 text-[12px]">
          <div className="min-w-0 flex-1">
            <span className="text-content font-medium">{t('imap.introTitle')}</span>
            <span className="text-muted"> · {t('imap.introBody', { n: sshHostIds.length })}</span>
          </div>
          <Button variant="primary" className="shrink-0 !px-2 !py-1 !text-[12px]" disabled={scanning} onClick={() => scanNow(sshHostIds)}>
            {t('imap.scan', { n: sshHostIds.length })}
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {viewMode === 'matrix' && (
          <ClusterMatrix
            view={clusterView}
            visible={visibleClusters}
            statuses={statuses}
            selection={clusterSel}
            hideEnv={envFilter === 'all' ? null : envFilter}
            onSelect={(s) => {
              setClusterSel(s)
              setShowSuggestions(false)
            }}
          />
        )}
        {viewMode === 'lanes' && (
          <ClusterLanes
            view={clusterView}
            visible={visibleClusters}
            statuses={statuses}
            selection={clusterSel}
            hideEnv={envFilter === 'all' ? null : envFilter}
            labelOf={label}
            onSelect={(s) => {
              setClusterSel(s)
              setShowSuggestions(false)
            }}
            onOpenHost={openHostInMap}
          />
        )}
        {viewMode === 'hosts' && (
        <div ref={canvasRef} className="relative min-w-0 flex-1">
          <MapActiveContext.Provider value={active}>
            <ReactFlow<MapFlowNode, MapFlowEdge>
              nodes={rfNodes}
              edges={flowEdges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeDragStop={onNodeDragStop}
              onNodeClick={(_e, n) => {
                setSelectedId(n.id)
                setSelectedEdgeId(null)
                setShowSuggestions(false)
              }}
              onEdgeClick={(_e, e) => {
                setSelectedEdgeId(e.id)
                setSelectedId(null)
                setShowSuggestions(false)
              }}
              onPaneClick={() => {
                setSelectedId(null)
                setSelectedEdgeId(null)
              }}
              onMove={onMove}
              minZoom={0.15}
              maxZoom={2}
              onlyRenderVisibleElements={rfNodes.length > 80}
              deleteKeyCode={['Delete', 'Backspace']}
              connectionRadius={24}
            >
              <Background gap={22} size={1} />
              <Controls showInteractive={false} position="bottom-left" />
            </ReactFlow>
          </MapActiveContext.Provider>

          {loaded && graph.nodes.length === 0 && (
            <div className="text-muted absolute inset-0 flex items-center justify-center text-[13px]">{t('imap.empty')}</div>
          )}
        </div>
        )}

        {clusterPanelOpen && clusterSel && (
          <div className="border-edge bg-panel w-80 shrink-0 border-l">
            <ClusterDetail
              view={clusterView}
              selection={clusterSel}
              statuses={statuses}
              edits={clusterEdits}
              nodeOf={(id) => nodeById.get(id)}
              edgeOf={(id) => edgeById.get(id)}
              labelOf={label}
              onSaveEdits={saveClusterEdits}
              onSimulateCluster={toggleSimCluster}
              isSimulated={clusterSimulated}
              onSelect={setClusterSel}
              onOpenHost={openHostInMap}
              onClose={() => setClusterSel(null)}
            />
          </div>
        )}

        {panelOpen && (
          <div className="border-edge bg-panel w-80 shrink-0 border-l">
            <MapDetail
              node={selectedNode}
              edge={selectedNode ? null : selectedEdge}
              graph={graph}
              label={label}
              statuses={statuses}
              impactDepth={selectedNode ? (impact.nodes.get(selectedNode.id) ?? null) : null}
              isFailed={selectedNode ? failedSet.has(selectedNode.id) : false}
              isSimulated={selectedNode ? simulated.has(selectedNode.id) : false}
              suggestions={showSuggestions ? graph.suggestions : null}
              scanning={scanning}
              onSelect={(id) => {
                setSelectedId(id)
                setSelectedEdgeId(null)
                setShowSuggestions(false)
                const n = rfNodes.find((x) => x.id === id)
                if (n) void rf.setCenter(n.position.x + (n.width ?? 0) / 2, n.position.y + (n.height ?? 0) / 2, { zoom: Math.max(rf.getZoom(), 0.8), duration: 300 })
              }}
              onSimulate={toggleSim}
              isFocused={focus?.nodeId === selectedNode?.id && focusActive}
              onFocus={(id) => setFocus({ nodeId: id, hops: 1 })}
              onUnfocus={() => setFocus(null)}
              onScan={(hostId) => scanNow([hostId])}
              onAddHost={addHostFromIp}
              onRenameCustom={(cid, newLabel) => {
                const cfg = useInfraMapStore.getState().config
                void saveConfig({ customNodes: cfg.customNodes.map((c) => (c.id === cid ? { ...c, label: newLabel } : c)) })
              }}
              onDeleteCustom={(cid) => {
                const cfg = useInfraMapStore.getState().config
                const nodeKey = `c:${cid}`
                const positions = { ...cfg.positions }
                delete positions[nodeKey]
                void saveConfig({
                  customNodes: cfg.customNodes.filter((c) => c.id !== cid),
                  manualEdges: cfg.manualEdges.filter((m) => m.from !== nodeKey && m.to !== nodeKey),
                  positions
                })
                setSelectedId(null)
              }}
              onDeleteManual={(mid) => {
                const cfg = useInfraMapStore.getState().config
                void saveConfig({ manualEdges: cfg.manualEdges.filter((m) => m.id !== mid) })
                setSelectedEdgeId(null)
              }}
              onClose={() => {
                setSelectedId(null)
                setSelectedEdgeId(null)
                setShowSuggestions(false)
              }}
            />
          </div>
        )}
      </div>

      {/* Dải tóm tắt */}
      <div className="border-edge text-muted flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-1.5 text-[11px]">
        <span>
          <span className="bg-success mr-1 inline-block h-2 w-2 rounded-full" />
          {t('imap.sumOk', { n: summary.ok })}
        </span>
        <span>
          <span className="bg-warning mr-1 inline-block h-2 w-2 rounded-full" />
          {t('imap.sumWarn', { n: summary.warn })}
        </span>
        <span className={summary.down > 0 ? 'text-danger' : ''}>
          <span className="bg-danger mr-1 inline-block h-2 w-2 rounded-full" />
          {t('imap.sumDown', { n: summary.down })}
        </span>
        <span>
          <span className="bg-edge-strong mr-1 inline-block h-2 w-2 rounded-full" />
          {t('imap.sumUnknown', { n: summary.unknown })}
        </span>
        {summary.lost > 0 && <span className="text-danger">{t('imap.sumLost', { n: summary.lost })}</span>}
        {summary.badEdges > 0 && <span className="text-warning">{t('imap.sumBadEdges', { n: summary.badEdges })}</span>}
        {graph.suggestions.length > 0 && (
          <button
            type="button"
            className="text-accent hover:underline"
            onClick={() => {
              setShowSuggestions(true)
              setSelectedId(null)
              setSelectedEdgeId(null)
            }}
          >
            {t('imap.sumSuggest', { n: graph.suggestions.length })}
          </button>
        )}
        {graph.nodes.length > LARGE_MAP_NODES && <span className="text-warning">{t('imap.large', { n: graph.nodes.length })}</span>}
        <div className="flex-1" />
        {viewMode === 'hosts' && <span>{t('imap.legend')}</span>}
        {viewMode === 'lanes' && <span>{t('imap.cl.lanesLegend')}</span>}
        {viewMode === 'matrix' && <span>{t('imap.cl.clusterCount', { n: visibleClusters.size, links: clusterView.links.length })}</span>}
      </div>

      {draft && <HostEditorModal host={draft} prefill onClose={() => setDraft(null)} />}
    </div>
  )
}

export function InfraMapPanel({ active }: { active: boolean }) {
  return (
    <ReactFlowProvider>
      <InfraMapInner active={active} />
    </ReactFlowProvider>
  )
}
