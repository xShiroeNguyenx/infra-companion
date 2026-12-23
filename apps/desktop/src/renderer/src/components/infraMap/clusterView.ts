import type { MapCluster, MapClusterLink, MapEdgeTone, MapLane, MapStatus } from '@infra/shared'
import type { useT } from '../../i18n'
import type { HostStatusEntry } from './mapView'

/**
 * Phần trình bày của sơ đồ cụm (ma trận + cột). Logic gom cụm ở `@infra/shared/infraCluster` (có
 * test); file này chỉ đổi kết quả ra chữ / màu.
 */

type T = ReturnType<typeof useT>

export type MapViewMode = 'matrix' | 'lanes' | 'hosts'
export const MAP_VIEW_MODES: readonly MapViewMode[] = ['matrix', 'lanes', 'hosts']

export function clusterName(c: Pick<MapCluster, 'label' | 'fallback'>, t: T): string {
  if (c.label) return c.label
  return t(`imap.cl.fallback.${c.fallback ?? 'new'}`)
}

export const CLUSTER_ICON: Record<MapCluster['kind'], string> = {
  hosts: '🗄️',
  internet: '🌍',
  checks: '🌐',
  unknown: '❔',
  custom: '🧩',
  external: '☁️'
}

/** Icon cụm máy theo vai trò chính, để nhìn cột là biết cụm nào là DB, cụm nào là tìm kiếm. */
export function clusterIcon(c: Pick<MapCluster, 'kind' | 'roles'>): string {
  // IP chưa khai báo mà được gọi qua MySQL / Elasticsearch… thì mang icon của vai trò đó
  if (c.kind !== 'hosts' && !(c.kind === 'unknown' && c.roles.length > 0)) return CLUSTER_ICON[c.kind]
  if (c.roles.includes('app')) return '⚙️'
  if (c.roles.includes('db')) return '🛢️'
  if (c.roles.includes('search')) return '🔎'
  if (c.roles.includes('cache')) return '⚡'
  if (c.roles.includes('queue')) return '📨'
  if (c.roles.includes('web')) return '🌐'
  return '🖥️'
}

export const LANE_KEYS: readonly MapLane[] = ['entry', 'app', 'data', 'external']

/** Màu đường / viền ô theo tình trạng xấu nhất (biến CSS của theme). ok = màu nhấn, nhạt. */
export const TONE_COLOR: Record<MapEdgeTone, string> = {
  ok: 'var(--color-accent)',
  warn: 'var(--color-warning)',
  lost: 'var(--color-danger)',
  down: 'var(--color-danger)'
}

/** Dấu đi kèm màu: không để màu là thứ duy nhất nói "có vấn đề". */
export const TONE_MARK: Record<MapEdgeTone, string> = { ok: '', warn: '▲', lost: '✕', down: '✕' }

/**
 * Độ đậm ô ma trận / độ dày đường theo số kết nối, thang log: 2 kết nối với 2000 kết nối vẫn phân
 * biệt được mà ô lớn nhất không nuốt hết thang. Trả 0..1.
 */
export function connScale(conns: number, max: number): number {
  if (conns <= 0 || max <= 0) return 0
  return Math.log1p(conns) / Math.log1p(max)
}

/** Nền ô: một màu (màu nhấn) từ nhạt tới đậm, trộn trên nền panel — không dùng accent-soft (màu nhấn tự chọn làm nó đặc). */
export function cellBackground(conns: number, max: number): string {
  const pct = conns > 0 ? Math.round(14 + 46 * connScale(conns, max)) : 6
  return `color-mix(in srgb, var(--c-accent) ${pct}%, var(--c-panel))`
}

export function fmtConns(n: number): string {
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

/** Chữ ngắn trong ô khi đường không có số kết nối (URL kiểm tra, đường tự vẽ, replication khai báo). */
export function linkShort(l: Pick<MapClusterLink, 'conns' | 'kinds'>, t: T): string {
  if (l.conns > 0) return fmtConns(l.conns)
  if (l.kinds.includes('check')) return t('imap.mx.kind.check')
  if (l.kinds.includes('repl')) return t('imap.mx.kind.repl')
  if (l.kinds.includes('manual')) return t('imap.mx.kind.manual')
  return '0'
}

export interface ClusterHealth {
  ok: number
  warn: number
  down: number
  unknown: number
}

export function clusterHealth(c: Pick<MapCluster, 'hostIds'>, statuses: Record<string, HostStatusEntry>): ClusterHealth {
  const h = { ok: 0, warn: 0, down: 0, unknown: 0 }
  for (const id of c.hostIds) {
    const st: MapStatus = statuses[id]?.status ?? 'unknown'
    if (st === 'ok') h.ok += 1
    else if (st === 'warn' || st === 'crit') h.warn += 1
    else if (st === 'down') h.down += 1
    else h.unknown += 1
  }
  return h
}
