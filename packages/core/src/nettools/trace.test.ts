import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { httpQuickCheck, isSafeHostArg, parseTraceroute, toHttpUrl, tracerouteCommand, traceroute } from './trace'

describe('parseTraceroute', () => {
  test('Windows tracert -d: times before the address, "<1 ms" counts as 1, timeouts are null', () => {
    const out = [
      'Tracing route to 203.0.113.10 over a maximum of 20 hops',
      '',
      '  1    <1 ms    <1 ms    <1 ms  10.20.30.1',
      '  2     *        *        *     Request timed out.',
      '  3    12 ms    11 ms    13 ms  203.0.113.10',
      '',
      'Trace complete.'
    ].join('\r\n')
    expect(parseTraceroute(out)).toEqual([
      { hop: 1, address: '10.20.30.1', ms: [1, 1, 1] },
      { hop: 2, address: null, ms: [null, null, null] },
      { hop: 3, address: '203.0.113.10', ms: [12, 11, 13] }
    ])
  })

  test('Unix traceroute -n: address first, decimal times', () => {
    const out = ['traceroute to example.com (203.0.113.10), 20 hops max, 60 byte packets', ' 1  10.20.30.1  0.512 ms  0.433 ms  0.401 ms', ' 2  * * *', ' 3  203.0.113.10  9.871 ms *  10.2 ms'].join('\n')
    expect(parseTraceroute(out)).toEqual([
      { hop: 1, address: '10.20.30.1', ms: [0.512, 0.433, 0.401] },
      { hop: 2, address: null, ms: [null, null, null] },
      { hop: 3, address: '203.0.113.10', ms: [9.871, 10.2, null] }
    ])
  })

  test('tracepath -n: repeated hop lines keep the first one with an address', () => {
    const out = [' 1?: [LOCALHOST]                      pmtu 1500', ' 1:  10.20.30.1                                            0.410ms', ' 1:  10.20.30.1                                            0.390ms', ' 2:  203.0.113.10                                          8.120ms reached'].join('\n')
    expect(parseTraceroute(out)).toEqual([
      { hop: 1, address: '10.20.30.1', ms: [0.41] },
      { hop: 2, address: '203.0.113.10', ms: [8.12] }
    ])
  })

  test('IPv6 hops are read as addresses', () => {
    expect(parseTraceroute('  1     1 ms     1 ms     1 ms  2001:db8::1')).toEqual([{ hop: 1, address: '2001:db8::1', ms: [1, 1, 1] }])
  })
})

describe('host and URL guards', () => {
  test('isSafeHostArg refuses empty, flag-like and spaced input', () => {
    expect(isSafeHostArg('example.com')).toBe(true)
    expect(isSafeHostArg('  203.0.113.10 ')).toBe(true)
    expect(isSafeHostArg('')).toBe(false)
    expect(isSafeHostArg('-h')).toBe(false)
    expect(isSafeHostArg('a b')).toBe(false)
  })

  test('traceroute refuses a flag-like host without running anything', async () => {
    expect(await traceroute('-w')).toEqual({ hops: [], output: '', error: 'invalid-host' })
  })

  test('tracerouteCommand: tracert -d on Windows, traceroute then tracepath elsewhere', () => {
    expect(tracerouteCommand('example.com', 'win32').map((c) => c.cmd)).toEqual(['tracert'])
    expect(tracerouteCommand('example.com', 'win32')[0]!.args.at(-1)).toBe('example.com')
    expect(tracerouteCommand('example.com', 'linux').map((c) => c.cmd)).toEqual(['traceroute', 'tracepath'])
  })

  test('toHttpUrl adds https:// when there is no scheme and refuses other schemes', () => {
    expect(toHttpUrl('example.com')).toBe('https://example.com/')
    expect(toHttpUrl('http://example.com:8080/health')).toBe('http://example.com:8080/health')
    expect(toHttpUrl('ftp://example.com')).toBeNull()
    expect(toHttpUrl('')).toBeNull()
    expect(toHttpUrl('a b')).toBeNull()
  })
})

describe('httpQuickCheck', () => {
  let server: Server
  let port = 0
  beforeAll(async () => {
    server = createServer((req, res) => {
      res.statusCode = req.url === '/missing' ? 404 : 200
      res.end('ok')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  test('reports the status and latency of a listener on an ephemeral port', async () => {
    const res = await httpQuickCheck(`http://127.0.0.1:${port}/`)
    expect(res.status).toBe(200)
    expect(res.error).toBeNull()
    expect(res.latencyMs).not.toBeNull()
    expect(res.certDaysLeft).toBeNull()
    expect((await httpQuickCheck(`http://127.0.0.1:${port}/missing`)).status).toBe(404)
  })

  test('an invalid URL is reported without a request', async () => {
    expect((await httpQuickCheck('ftp://example.com')).error).toBe('invalid-url')
  })
})
