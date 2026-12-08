import { describe, expect, test } from 'vitest'
import {
  REMOTE_DEFAULT_PORT,
  normalizeRemoteFixedUrl,
  normalizeRemoteSettings,
  remoteVisibleHosts
} from '../../../shared/src/remote'
import { buildPairLink, parseClientOpening, parseClientSealed, parsePairFragment, parseServerPlain } from '../../../shared/src/remoteWire'

const PUB = `B${'A'.repeat(86)}`
const NONCE = 'N'.repeat(43)
const SIG = 'S'.repeat(86)

describe('parseClientOpening', () => {
  test('accepts well-formed pair and auth messages', () => {
    expect(parseClientOpening(JSON.stringify({ t: 'pair', devicePub: PUB, name: 'Phone', nonceP: NONCE, mac: 'M'.repeat(43) }))).toEqual({
      t: 'pair',
      devicePub: PUB,
      name: 'Phone',
      nonceP: NONCE,
      mac: 'M'.repeat(43)
    })
    expect(
      parseClientOpening(JSON.stringify({ t: 'auth', deviceId: '6f1c2a54-1111-4c3b-9a7e-0123456789ab', nonceP: NONCE, ephP: PUB, sig: SIG }))
    ).toMatchObject({ t: 'auth' })
  })

  test('rejects wrong lengths, foreign characters, oversize input and unknown types', () => {
    const pair = { t: 'pair', devicePub: PUB, name: 'Phone', nonceP: NONCE, mac: 'M'.repeat(43) }
    expect(parseClientOpening(JSON.stringify({ ...pair, devicePub: PUB.slice(1) }))).toBeNull()
    expect(parseClientOpening(JSON.stringify({ ...pair, mac: `${'M'.repeat(42)}+` }))).toBeNull()
    expect(parseClientOpening(JSON.stringify({ ...pair, name: 'x'.repeat(201) }))).toBeNull()
    expect(parseClientOpening(JSON.stringify({ ...pair, t: 'hello' }))).toBeNull()
    expect(parseClientOpening(JSON.stringify({ t: 'auth', deviceId: '../../etc', nonceP: NONCE, ephP: PUB, sig: SIG }))).toBeNull()
    expect(parseClientOpening(`{"t":"pair","pad":"${'x'.repeat(5000)}"}`)).toBeNull()
    expect(parseClientOpening('[1,2]')).toBeNull()
    expect(parseClientOpening('not json')).toBeNull()
    expect(parseClientOpening(42)).toBeNull()
  })
})

describe('parseClientSealed / parseServerPlain', () => {
  test('requests need a safe integer id and a lowercase op name', () => {
    expect(parseClientSealed({ t: 'req', id: 7, op: 'hosts.list' })).toEqual({ t: 'req', id: 7, op: 'hosts.list' })
    expect(parseClientSealed({ t: 'req', id: 7, op: 'term.write', args: { d: 'ls\r' } })).toMatchObject({ args: { d: 'ls\r' } })
    expect(parseClientSealed({ t: 'req', id: -1, op: 'x' })).toBeNull()
    expect(parseClientSealed({ t: 'req', id: 1.5, op: 'x' })).toBeNull()
    expect(parseClientSealed({ t: 'req', id: 1, op: 'Hosts' })).toBeNull()
    expect(parseClientSealed({ t: 'req', id: 1, op: '__proto__' })).toBeNull()
    expect(parseClientSealed({ t: 'pin', pin: '1'.repeat(65) })).toBeNull()
    expect(parseClientSealed({ t: 'bye', extra: 1 })).toEqual({ t: 'bye' })
    expect(parseClientSealed(null)).toBeNull()
  })

  test('the phone only accepts known server messages', () => {
    expect(parseServerPlain('{"t":"locked"}')).toEqual({ t: 'locked' })
    expect(parseServerPlain('{"t":"pair-ok","deviceId":"short"}')).toBeNull()
    expect(parseServerPlain('{"t":"surprise"}')).toBeNull()
  })
})

describe('pair link', () => {
  test('the secret travels in the fragment and round-trips', () => {
    const link = buildPairLink('https://abc.trycloudflare.com/', NONCE, 'F'.repeat(16))
    expect(link).toBe(`https://abc.trycloudflare.com/#pair=${NONCE}&fp=${'F'.repeat(16)}`)
    const url = new URL(link)
    expect(url.search).toBe('')
    expect(parsePairFragment(url.hash)).toEqual({ secret: NONCE, fingerprint: 'F'.repeat(16) })
  })

  test('malformed fragments give null', () => {
    expect(parsePairFragment('')).toBeNull()
    expect(parsePairFragment(`#pair=${NONCE}`)).toBeNull()
    expect(parsePairFragment(`#pair=short&fp=${'F'.repeat(16)}`)).toBeNull()
    expect(parsePairFragment(`#pair=${NONCE}&fp=bad fp!`)).toBeNull()
  })
})

describe('remote settings', () => {
  test('anything odd falls back to the safe default: off, quick mode, no host visible', () => {
    expect(normalizeRemoteSettings(null)).toEqual({ enabled: false, mode: 'quick', port: REMOTE_DEFAULT_PORT, fixedUrl: '', binaryPath: '', hosts: {} })
    expect(normalizeRemoteSettings({ enabled: 'yes', mode: 'tor', port: 80, hosts: { a: 'root', b: 'hidden', c: 'ask' } })).toEqual({
      enabled: false,
      mode: 'quick',
      port: REMOTE_DEFAULT_PORT,
      fixedUrl: '',
      binaryPath: '',
      hosts: { c: 'ask' }
    })
  })

  test('the fixed address must be a bare https origin', () => {
    expect(normalizeRemoteFixedUrl('https://remote.example.com/')).toBe('https://remote.example.com')
    expect(normalizeRemoteFixedUrl('https://remote.example.com:8443')).toBe('https://remote.example.com:8443')
    expect(normalizeRemoteFixedUrl('http://remote.example.com')).toBeNull()
    expect(normalizeRemoteFixedUrl('https://remote.example.com/app')).toBeNull()
    expect(normalizeRemoteFixedUrl('https://user:pw@remote.example.com')).toBeNull()
    expect(normalizeRemoteFixedUrl('https://remote.example.com/?x=1')).toBeNull()
    expect(normalizeRemoteFixedUrl('remote.example.com')).toBeNull()
  })

  test('only hosts the user opened up are visible, with their level and production flag', () => {
    const hosts = [
      { id: 'h1', label: 'app-01', groupId: 'g1' },
      { id: 'h2', label: 'app-02', groupId: null },
      { id: 'h3', label: 'web-01', groupId: null }
    ]
    expect(remoteVisibleHosts(hosts, { h1: 'data', h3: 'auto' }, (h) => h.groupId === 'g1')).toEqual([
      { id: 'h1', label: 'app-01', access: 'data', production: true },
      { id: 'h3', label: 'web-01', access: 'auto', production: false }
    ])
  })
})
