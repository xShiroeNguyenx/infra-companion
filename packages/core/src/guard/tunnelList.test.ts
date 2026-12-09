import { describe, expect, test } from 'vitest'
import {
  filterTunnels,
  isTunnelRunning,
  tunnelCounts,
  tunnelFullRoute,
  tunnelGlyph,
  tunnelHasOwnName,
  tunnelLocalAddress,
  tunnelName,
  tunnelOverview,
  tunnelTargetKey,
  SOCKS_TARGET,
  tunnelRoute,
  type TunnelListOptions,
  type TunnelRuleDto
} from '@infra/shared'

const rule = (over: Partial<TunnelRuleDto> & { id: string }): TunnelRuleDto => ({
  hostId: 'h1',
  type: 'L',
  label: '',
  bindHost: '127.0.0.1',
  bindPort: 3307,
  destHost: '10.20.30.40',
  destPort: 3306,
  autoStart: false,
  ...over
})

const rules: TunnelRuleDto[] = [
  rule({ id: 'db', label: 'Máy chủ DB', hostId: 'h1' }),
  rule({ id: 'redis', label: '', bindPort: 6380, destPort: 6379, hostId: 'h1' }),
  rule({ id: 'socks', type: 'D', label: 'SOCKS5 :1080', bindPort: 1080, destHost: null, destPort: null, hostId: 'h2' }),
  rule({ id: 'hook', type: 'R', label: 'Webhook dev', bindHost: '0.0.0.0', bindPort: 8080, destHost: '127.0.0.1', destPort: 3000, hostId: 'h2' }),
  rule({ id: 'kibana', label: 'Kibana', bindPort: 5601, destHost: '127.0.0.1', destPort: 5601, hostId: 'h3' })
]
const states = { db: { status: 'active' as const }, redis: { status: 'starting' as const }, kibana: { status: 'error' as const } }
const hostLabel = (id: string): string => ({ h1: 'app-01', h2: 'gate-01', h3: 'web-01' })[id] ?? '?'
const opts = (over: Partial<TunnelListOptions> = {}): TunnelListOptions => ({
  filter: 'all',
  query: '',
  types: [],
  hostIds: [],
  favIds: ['socks'],
  states,
  hostLabel,
  ...over
})
const ids = (list: TunnelRuleDto[]): string[] => list.map((r) => r.id)

describe('tunnel names and routes', () => {
  test('route matches the label the form writes when no name is given', () => {
    expect(tunnelRoute(rules[1])).toBe(':6380 → 10.20.30.40:6379')
    expect(tunnelRoute(rules[2])).toBe('SOCKS5 :1080')
  })

  test('the full route shows the bind address only when it is not loopback', () => {
    expect(tunnelFullRoute(rules[0])).toBe(':3307 → 10.20.30.40:3306')
    expect(tunnelFullRoute(rules[3])).toBe('0.0.0.0:8080 → 127.0.0.1:3000')
    expect(tunnelFullRoute({ ...rules[2], bindHost: '0.0.0.0' })).toBe('SOCKS5 0.0.0.0:1080')
  })

  test('an empty label falls back to the route', () => {
    expect(tunnelName(rules[1])).toBe(':6380 → 10.20.30.40:6379')
    expect(tunnelName(rules[0])).toBe('Máy chủ DB')
  })

  test('a label equal to the auto route is not an own name', () => {
    expect(tunnelHasOwnName(rules[0])).toBe(true)
    expect(tunnelHasOwnName(rules[1])).toBe(false)
    expect(tunnelHasOwnName(rules[2])).toBe(false)
  })
})

describe('isTunnelRunning', () => {
  test('active and starting count as running, the rest do not', () => {
    expect(isTunnelRunning('active')).toBe(true)
    expect(isTunnelRunning('starting')).toBe(true)
    expect(isTunnelRunning('error')).toBe(false)
    expect(isTunnelRunning('stopped')).toBe(false)
    expect(isTunnelRunning(undefined)).toBe(false)
  })
})

describe('tunnelLocalAddress', () => {
  test('local and SOCKS tunnels give the address they listen on', () => {
    expect(tunnelLocalAddress(rules[0])).toBe('127.0.0.1:3307')
    expect(tunnelLocalAddress(rules[2])).toBe('127.0.0.1:1080')
  })

  test('remote tunnels listen on the server, so there is nothing to paste locally', () => {
    expect(tunnelLocalAddress(rules[3])).toBeNull()
  })

  test('a wildcard bind is reached through loopback', () => {
    expect(tunnelLocalAddress({ type: 'L', bindHost: '0.0.0.0', bindPort: 9000 })).toBe('127.0.0.1:9000')
    expect(tunnelLocalAddress({ type: 'L', bindHost: '::', bindPort: 9000 })).toBe('127.0.0.1:9000')
    expect(tunnelLocalAddress({ type: 'L', bindHost: '', bindPort: 9000 })).toBe('127.0.0.1:9000')
  })

  test('an IPv6 bind address is bracketed', () => {
    expect(tunnelLocalAddress({ type: 'L', bindHost: '::1', bindPort: 9000 })).toBe('[::1]:9000')
  })
})

describe('tunnelGlyph', () => {
  test('picks the icon from the type, then the destination port', () => {
    expect(tunnelGlyph(rules[0])).toBe('db')
    expect(tunnelGlyph(rules[1])).toBe('db')
    expect(tunnelGlyph(rules[2])).toBe('socks')
    expect(tunnelGlyph(rules[3])).toBe('remote')
    expect(tunnelGlyph(rules[4])).toBe('web')
    expect(tunnelGlyph({ type: 'L', destPort: 2222 })).toBe('forward')
  })
})

describe('tunnelCounts', () => {
  test('counts running, stopped (errors included), favourites and errors', () => {
    expect(tunnelCounts(rules, states, ['socks', 'db'])).toEqual({ all: 5, running: 2, stopped: 3, favorites: 2, errors: 1 })
  })

  test('a favourite id with no tunnel is not counted', () => {
    expect(tunnelCounts(rules, {}, ['gone']).favorites).toBe(0)
  })
})

describe('filterTunnels', () => {
  test('all keeps the input order', () => {
    expect(ids(filterTunnels(rules, opts()))).toEqual(['db', 'redis', 'socks', 'hook', 'kibana'])
  })

  test('chips filter by running, favourites and errors', () => {
    expect(ids(filterTunnels(rules, opts({ filter: 'running' })))).toEqual(['db', 'redis'])
    expect(ids(filterTunnels(rules, opts({ filter: 'favorites' })))).toEqual(['socks'])
    expect(ids(filterTunnels(rules, opts({ filter: 'errors' })))).toEqual(['kibana'])
  })

  test('search ignores case and Vietnamese diacritics', () => {
    expect(ids(filterTunnels(rules, opts({ query: 'may chu' })))).toEqual(['db'])
    expect(ids(filterTunnels(rules, opts({ query: 'MÁY' })))).toEqual(['db'])
  })

  test('search matches host label, port and destination', () => {
    expect(ids(filterTunnels(rules, opts({ query: 'gate-01' })))).toEqual(['socks', 'hook'])
    expect(ids(filterTunnels(rules, opts({ query: '6380' })))).toEqual(['redis'])
    expect(ids(filterTunnels(rules, opts({ query: '10.20.30.40' })))).toEqual(['db', 'redis'])
  })

  test('every search word must match', () => {
    expect(ids(filterTunnels(rules, opts({ query: 'app-01 6379' })))).toEqual(['redis'])
    expect(ids(filterTunnels(rules, opts({ query: 'app-01 kibana' })))).toEqual([])
  })

  test('type and host filters combine with the chip', () => {
    expect(ids(filterTunnels(rules, opts({ types: ['D', 'R'] })))).toEqual(['socks', 'hook'])
    expect(ids(filterTunnels(rules, opts({ hostIds: ['h1'], filter: 'running' })))).toEqual(['db', 'redis'])
    expect(ids(filterTunnels(rules, opts({ hostIds: ['h3'], types: ['L'] })))).toEqual(['kibana'])
  })
})

describe('tunnelOverview / tunnelTargetKey', () => {
  test('đếm host, cổng ở máy này, đích và tự bật', () => {
    const list: TunnelRuleDto[] = [
      rule({ id: 'a', hostId: 'h1', bindPort: 3307, destHost: '10.20.30.40', destPort: 3306, autoStart: true }),
      rule({ id: 'b', hostId: 'h1', bindPort: 3308, destHost: '10.20.30.40', destPort: 3306 }),
      rule({ id: 'c', hostId: 'h2', type: 'D', bindPort: 1080, destHost: null, destPort: null }),
      rule({ id: 'd', hostId: 'h2', type: 'R', bindPort: 3307, destHost: 'localhost', destPort: 8080, autoStart: true })
    ]
    expect(tunnelOverview(list)).toEqual({ hosts: 2, localPorts: 3, targets: 2, autoStart: 2 })
    expect(tunnelOverview([])).toEqual({ hosts: 0, localPorts: 0, targets: 0, autoStart: 0 })
  })

  test('SOCKS gom về một nút; host đích không phân biệt hoa thường', () => {
    expect(tunnelTargetKey({ type: 'D', destHost: null, destPort: null })).toBe(SOCKS_TARGET)
    expect(tunnelTargetKey({ type: 'L', destHost: ' DB.example.com ', destPort: 5432 })).toBe('db.example.com:5432')
  })

  test('lọc "stopped" gồm cả tunnel lỗi, bỏ tunnel đang mở', () => {
    const states = { a: { status: 'active' as const }, b: { status: 'error' as const }, c: { status: 'starting' as const } }
    const list = [rule({ id: 'a' }), rule({ id: 'b' }), rule({ id: 'c' }), rule({ id: 'd' })]
    const got = filterTunnels(list, { filter: 'stopped', query: '', types: [], hostIds: [], favIds: [], states, hostLabel: () => '' })
    expect(got.map((r) => r.id)).toEqual(['b', 'd'])
  })
})
