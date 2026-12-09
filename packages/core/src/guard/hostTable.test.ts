import { describe, expect, test } from 'vitest'
import {
  agoParts,
  filterHostTable,
  hostInGroupFilter,
  hostProtocolCounts,
  hostStatus,
  sortHostTable,
  type HostTableOptions,
  type HostTableRow
} from '@infra/shared'

const h = (
  id: string,
  label: string,
  groupId: string | null,
  extra: Partial<HostTableRow> = {}
): HostTableRow => ({ id, label, hostname: '203.0.113.10', username: 'deploy', groupId, protocol: 'ssh', lastConnectedAt: null, ...extra })

const hosts: HostTableRow[] = [
  h('a', 'app-10', 'g1'),
  h('b', 'app-2', 'g1', { lastConnectedAt: 300 }),
  h('c', 'web-01', 'g2', { protocol: 'rdp', lastConnectedAt: 100 }),
  h('d', 'db-tunnel', null, { username: 'admin' }),
  h('e', 'gate-01', 'gone', { protocol: 'telnet' })
]

const base: HostTableOptions = {
  group: 'all',
  protocol: 'all',
  status: 'all',
  query: '',
  favIds: [],
  groupIds: ['g1', 'g2'],
  statuses: {}
}
const ids = (list: readonly HostTableRow[]) => list.map((x) => x.id)

describe('hostStatus', () => {
  test('no check yet is unknown, not offline', () => {
    expect(hostStatus(undefined)).toBe('unknown')
    expect(hostStatus({ ok: true })).toBe('online')
    expect(hostStatus({ ok: false })).toBe('offline')
  })
})

describe('hostInGroupFilter', () => {
  test('a host in a deleted group counts as ungrouped', () => {
    expect(hostInGroupFilter(hosts[4]!, 'ungrouped', [], base.groupIds)).toBe(true)
    expect(hostInGroupFilter(hosts[3]!, 'ungrouped', [], base.groupIds)).toBe(true)
    expect(hostInGroupFilter(hosts[0]!, 'ungrouped', [], base.groupIds)).toBe(false)
    expect(hostInGroupFilter(hosts[0]!, 'g1', [], base.groupIds)).toBe(true)
    expect(hostInGroupFilter(hosts[0]!, 'favorites', ['a'], base.groupIds)).toBe(true)
  })
})

describe('filterHostTable', () => {
  test('combines group, protocol, status and search', () => {
    expect(ids(filterHostTable(hosts, { ...base, group: 'g1' }))).toEqual(['a', 'b'])
    expect(ids(filterHostTable(hosts, { ...base, protocol: 'rdp' }))).toEqual(['c'])
    expect(ids(filterHostTable(hosts, { ...base, query: 'admin' }))).toEqual(['d'])
    const statuses = { a: { ok: true }, b: { ok: false } }
    expect(ids(filterHostTable(hosts, { ...base, statuses, status: 'online' }))).toEqual(['a'])
    expect(ids(filterHostTable(hosts, { ...base, statuses, status: 'offline' }))).toEqual(['b'])
    expect(ids(filterHostTable(hosts, { ...base, statuses, status: 'unknown' }))).toEqual(['c', 'd', 'e'])
    expect(ids(filterHostTable(hosts, { ...base, group: 'g1', statuses, status: 'online', query: 'app' }))).toEqual(['a'])
  })
})

describe('hostProtocolCounts', () => {
  test('counts every protocol, zero included', () => {
    expect(hostProtocolCounts(hosts)).toEqual({ ssh: 3, telnet: 1, serial: 0, vnc: 0, rdp: 1 })
  })
})

describe('sortHostTable', () => {
  const groupName = (id: string | null) => ({ g1: 'Production', g2: 'Prod cluster' } as Record<string, string>)[id ?? '']

  test('name sorts with natural numbers both ways', () => {
    expect(ids(sortHostTable(hosts, 'name-asc', groupName))).toEqual(['b', 'a', 'd', 'e', 'c'])
    expect(ids(sortHostTable(hosts, 'name-desc', groupName))).toEqual(['c', 'e', 'd', 'a', 'b'])
  })

  test('group puts ungrouped last, then sorts by name inside', () => {
    expect(ids(sortHostTable(hosts, 'group', groupName))).toEqual(['c', 'b', 'a', 'd', 'e'])
  })

  test('recent puts never-connected hosts last', () => {
    expect(ids(sortHostTable(hosts, 'recent', groupName))).toEqual(['b', 'c', 'a', 'd', 'e'])
  })

  test('does not mutate the input', () => {
    const before = ids(hosts)
    sortHostTable(hosts, 'name-desc', groupName)
    expect(ids(hosts)).toEqual(before)
  })
})

describe('agoParts', () => {
  const now = 1_000_000_000_000
  const min = 60_000
  test('picks the largest whole unit', () => {
    expect(agoParts(null, now)).toBeNull()
    expect(agoParts(Number.NaN, now)).toBeNull()
    expect(agoParts(now - 30_000, now)).toEqual({ value: 0, unit: 'minute' })
    expect(agoParts(now + 5 * min, now)).toEqual({ value: 0, unit: 'minute' })
    expect(agoParts(now - 59 * min, now)).toEqual({ value: 59, unit: 'minute' })
    expect(agoParts(now - 60 * min, now)).toEqual({ value: 1, unit: 'hour' })
    expect(agoParts(now - 25 * 60 * min, now)).toEqual({ value: 1, unit: 'day' })
    expect(agoParts(now - 45 * 24 * 60 * min, now)).toEqual({ value: 1, unit: 'month' })
    expect(agoParts(now - 800 * 24 * 60 * min, now)).toEqual({ value: 2, unit: 'year' })
  })
})
