import type { HostProtocol } from './types'
import { hostMatchesQuery, type HostLike } from './sidebarTree'

/**
 * Trang **Hosts** dạng bảng (theme Workbench): lọc theo nhóm ở cột trái, theo giao thức (chip),
 * theo trạng thái online, theo ô tìm; rồi sắp xếp. Hàm thuần để có test — trang chỉ việc vẽ.
 */

/** Phần của một host mà bảng cần — generic để không kéo cả `HostDto` vào. */
export interface HostTableRow extends HostLike {
  id: string
  protocol: HostProtocol
  lastConnectedAt: number | null
}

/** Thứ tự chip giao thức trên trang. */
export const HOST_PROTOCOLS: readonly HostProtocol[] = ['ssh', 'telnet', 'serial', 'vnc', 'rdp']

/**
 * Lọc theo cột nhóm: `'all'`, `'favorites'`, `'ungrouped'`, hoặc id của một nhóm. Id nhóm là UUID
 * nên không bao giờ trùng ba giá trị dành riêng.
 */
export type HostGroupFilter = 'all' | 'favorites' | 'ungrouped' | (string & {})

/** `unknown` = chưa có kết quả kiểm (theo dõi uptime đang tắt, hoặc vừa bật chưa tới lượt). */
export type HostStatus = 'online' | 'offline' | 'unknown'
export type HostStatusFilter = 'all' | HostStatus
export type HostSort = 'name-asc' | 'name-desc' | 'group' | 'recent'

export function hostStatus(check: { readonly ok: boolean } | undefined): HostStatus {
  if (!check) return 'unknown'
  return check.ok ? 'online' : 'offline'
}

export interface HostTableOptions {
  group: HostGroupFilter
  protocol: 'all' | HostProtocol
  status: HostStatusFilter
  query: string
  favIds: readonly string[]
  /** Id các nhóm còn tồn tại — host trỏ tới nhóm đã xoá được tính là chưa phân nhóm (như cột host). */
  groupIds: readonly string[]
  /** hostId → kết quả kiểm uptime gần nhất. */
  statuses: Readonly<Record<string, { readonly ok: boolean } | undefined>>
}

/** Host có thuộc mục `group` của cột trái không (không xét giao thức / trạng thái / ô tìm). */
export function hostInGroupFilter(
  host: Pick<HostTableRow, 'id' | 'groupId'>,
  group: HostGroupFilter,
  favIds: readonly string[],
  groupIds: readonly string[]
): boolean {
  if (group === 'all') return true
  if (group === 'favorites') return favIds.includes(host.id)
  const known = host.groupId !== null && groupIds.includes(host.groupId)
  if (group === 'ungrouped') return !known
  return host.groupId === group
}

/** Lọc đủ bốn tiêu chí. Giữ thứ tự đầu vào, không sửa mảng. */
export function filterHostTable<T extends HostTableRow>(hosts: readonly T[], opts: HostTableOptions): T[] {
  return hosts.filter(
    (h) =>
      hostInGroupFilter(h, opts.group, opts.favIds, opts.groupIds) &&
      (opts.protocol === 'all' || h.protocol === opts.protocol) &&
      (opts.status === 'all' || hostStatus(opts.statuses[h.id]) === opts.status) &&
      hostMatchesQuery(h, opts.query)
  )
}

/** Số host theo từng giao thức — chip chỉ hiện giao thức có ít nhất một host. */
export function hostProtocolCounts(hosts: readonly Pick<HostTableRow, 'protocol'>[]): Record<HostProtocol, number> {
  const counts = Object.fromEntries(HOST_PROTOCOLS.map((p) => [p, 0])) as Record<HostProtocol, number>
  for (const h of hosts) counts[h.protocol] = (counts[h.protocol] ?? 0) + 1
  return counts
}

const byLabel = (a: HostLike, b: HostLike): number =>
  a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' })

/**
 * Sắp xếp (không sửa mảng vào):
 * - `name-asc` / `name-desc`: theo tên, so số tự nhiên (`app-2` trước `app-10`);
 * - `group`: theo tên nhóm, host chưa phân nhóm xuống cuối, trong nhóm theo tên;
 * - `recent`: kết nối gần nhất trước, host chưa từng kết nối xuống cuối (theo tên).
 */
export function sortHostTable<T extends HostTableRow>(
  hosts: readonly T[],
  sort: HostSort,
  groupName: (groupId: string | null) => string | undefined
): T[] {
  const list = [...hosts]
  switch (sort) {
    case 'name-desc':
      return list.sort((a, b) => byLabel(b, a))
    case 'group':
      return list.sort((a, b) => {
        const ga = groupName(a.groupId)
        const gb = groupName(b.groupId)
        if (ga === undefined && gb !== undefined) return 1
        if (gb === undefined && ga !== undefined) return -1
        const byGroup = (ga ?? '').localeCompare(gb ?? '', undefined, { numeric: true, sensitivity: 'base' })
        return byGroup !== 0 ? byGroup : byLabel(a, b)
      })
    case 'recent':
      return list.sort((a, b) => {
        if (a.lastConnectedAt === b.lastConnectedAt) return byLabel(a, b)
        if (a.lastConnectedAt === null) return 1
        if (b.lastConnectedAt === null) return -1
        return b.lastConnectedAt - a.lastConnectedAt
      })
    default:
      return list.sort(byLabel)
  }
}

export type AgoUnit = 'minute' | 'hour' | 'day' | 'month' | 'year'

/**
 * "Bao lâu trước" của một mốc thời gian, theo đơn vị lớn nhất còn ≥ 1 — để vẽ bằng
 * `Intl.RelativeTimeFormat` theo ngôn ngữ đang dùng. Dưới 1 phút (hoặc mốc ở tương lai do lệch
 * đồng hồ) tính là 0 phút. `null` = chưa từng có mốc.
 */
export function agoParts(ts: number | null, now: number): { value: number; unit: AgoUnit } | null {
  if (ts === null || !Number.isFinite(ts)) return null
  const minutes = Math.max(0, Math.floor((now - ts) / 60_000))
  if (minutes < 60) return { value: minutes, unit: 'minute' }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { value: hours, unit: 'hour' }
  const days = Math.floor(hours / 24)
  if (days < 30) return { value: days, unit: 'day' }
  if (days < 365) return { value: Math.floor(days / 30), unit: 'month' }
  return { value: Math.floor(days / 365), unit: 'year' }
}
