import { generateKeyPairSync } from 'node:crypto'
import { connect, createServer, type AddressInfo, type Server as NetServer } from 'node:net'
import { Server } from 'ssh2'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { ChainEndpoint } from './establish'
import { classifySshError, friendlySshError } from './establish'
import { execStream } from './execStream'
import { testSshLogin, testTcpPort } from './testConnection'
import { TunnelService } from './TunnelService'

/**
 * Chạy với một sshd THẬT của ssh2 trên 127.0.0.1 (cổng ephemeral), không giả lập: lỗi xác thực, hop
 * gate và host key đi đúng đường mà phiên thật đi. Khoá host sinh lúc chạy (repo public, không nhúng PEM).
 */
const USER = 'deploy'
const PASSWORD = 'pw-for-test'
const hostKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' }
}).privateKey

let sshd: Server
let sshPort = 0
let echo: NetServer
let echoPort = 0
let closedPort = 0
/** Số phiên shell/exec mà client mở — thử kết nối thì phải luôn bằng 0. */
let sessions = 0

const listen = (s: { listen(port: number, host: string, cb: () => void): unknown; address(): unknown }): Promise<number> =>
  new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve((s.address() as AddressInfo).port)))

beforeAll(async () => {
  sshd = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === USER && ctx.password === PASSWORD) ctx.accept()
      else ctx.reject(['password'])
    })
    client.on('ready', () => {
      client.on('session', (_accept, reject) => {
        sessions++
        reject()
      })
      client.on('tcpip', (accept, reject, info) => {
        const out = connect(info.destPort, info.destIP)
        out.once('connect', () => {
          const stream = accept()
          stream.on('error', () => undefined)
          out.pipe(stream).pipe(out)
        })
        out.on('error', () => reject())
      })
    })
    client.on('error', () => undefined)
  })
  sshPort = await listen(sshd)
  echo = createServer((s) => s.on('error', () => undefined))
  echoPort = await listen(echo)
  // Cổng chắc chắn đang đóng: mượn một cổng ephemeral rồi trả lại
  const tmp = createServer()
  closedPort = await listen(tmp)
  await new Promise<void>((r) => tmp.close(() => r()))
})

afterAll(() => {
  sshd.close()
  echo.close()
})

const endpoint = (over: Partial<ChainEndpoint> = {}): ChainEndpoint => ({
  host: '127.0.0.1',
  port: sshPort,
  username: USER,
  password: PASSWORD,
  label: 'app-01',
  ...over
})
const accept = async (): Promise<boolean> => true

describe('testSshLogin', () => {
  test('đăng nhập được → ok kèm số ms, và không mở phiên nào trên server', async () => {
    const r = await testSshLogin([endpoint()], accept)
    expect(r.ok).toBe(true)
    expect(r.ms).toBeGreaterThan(0)
    expect(sessions).toBe(0)
  })

  test('sai mật khẩu → mã auth, nêu đúng máy', async () => {
    expect(await testSshLogin([endpoint({ password: 'wrong' })], accept)).toMatchObject({ ok: false, code: 'auth', at: 'app-01' })
  })

  test('cổng đóng → mã refused', async () => {
    expect(await testSshLogin([endpoint({ port: closedPort })], accept)).toMatchObject({ ok: false, code: 'refused', at: 'app-01' })
  })

  test('từ chối host key → mã hostkey', async () => {
    expect(await testSshLogin([endpoint()], async () => false)).toMatchObject({ ok: false, code: 'hostkey', at: 'app-01' })
  })

  test('đi qua gate: được cả hai chặng; hỏng ở chặng nào thì nêu tên chặng đó', async () => {
    const gate = endpoint({ label: 'gate-01' })
    expect((await testSshLogin([gate, endpoint()], accept)).ok).toBe(true)
    expect(await testSshLogin([endpoint({ label: 'gate-01', password: 'wrong' }), endpoint()], accept)).toMatchObject({ code: 'auth', at: 'gate-01' })
    expect(await testSshLogin([gate, endpoint({ password: 'wrong' })], accept)).toMatchObject({ code: 'auth', at: 'app-01' })
    expect(await testSshLogin([gate, endpoint({ port: closedPort })], accept)).toMatchObject({ code: 'tunnel', at: 'app-01' })
  })

  test('private key hỏng → mã key, không throw', async () => {
    expect(await testSshLogin([endpoint({ password: undefined, privateKey: 'not a key' })], accept)).toMatchObject({ ok: false, code: 'key' })
  })

  test('thời gian user đọc host key không tính vào số ms', async () => {
    const slow = async (): Promise<boolean> => {
      await new Promise((r) => setTimeout(r, 1500))
      return true
    }
    const r = await testSshLogin([endpoint()], slow)
    expect(r.ok).toBe(true)
    expect(r.ms).toBeLessThan(1400)
  })
})

describe('mã lỗi nối SSH ra tới nơi gọi, không bị phân loại lại trên câu tiếng Việt', () => {
  const run = (chain: ChainEndpoint[], verify: () => Promise<boolean>): Promise<unknown> =>
    new Promise((resolve) => execStream(chain, 'true', verify, { onLines: () => undefined, onClose: resolve }))

  test('execStream', async () => {
    expect(await run([endpoint({ password: 'wrong' })], accept)).toMatchObject({ code: null, errorCode: 'auth' })
    expect(await run([endpoint({ port: closedPort })], accept)).toMatchObject({ errorCode: 'refused' })
    expect(await run([endpoint()], async () => false)).toMatchObject({ errorCode: 'hostkey' })
  })

  test('TunnelService.startError', async () => {
    const service = new TunnelService()
    const rule = { id: 'r1', hostId: 'h1', type: 'L' as const, label: 'db-tunnel', bindHost: '127.0.0.1', bindPort: 0, destHost: '10.20.30.40', destPort: 3306, autoStart: false }
    await service.start(rule, { chain: [endpoint({ password: 'wrong' })], verifyHostKey: accept })
    expect(service.startError('r1')).toBe('auth')
    service.stopAll()
    expect(service.startError('r1')).toBeNull()
  })
})

describe('testTcpPort', () => {
  test('nối thẳng: cổng mở → ok, cổng đóng → refused', async () => {
    expect((await testTcpPort([], { host: '127.0.0.1', port: echoPort, label: 'web-01' }, accept)).ok).toBe(true)
    expect(await testTcpPort([], { host: '127.0.0.1', port: closedPort, label: 'web-01' }, accept)).toMatchObject({ ok: false, code: 'refused', at: 'web-01' })
  })

  test('xuyên gate: cổng mở → ok, gate không nối được → tunnel, gate sai mật khẩu → auth ở gate', async () => {
    const gate = endpoint({ label: 'gate-01' })
    expect((await testTcpPort([gate], { host: '127.0.0.1', port: echoPort, label: 'web-01' }, accept)).ok).toBe(true)
    expect(await testTcpPort([gate], { host: '127.0.0.1', port: closedPort, label: 'web-01' }, accept)).toMatchObject({ code: 'tunnel', at: 'web-01' })
    expect(await testTcpPort([endpoint({ label: 'gate-01', password: 'x' })], { host: '127.0.0.1', port: echoPort, label: 'web-01' }, accept)).toMatchObject({ code: 'auth', at: 'gate-01' })
  })
})

describe('classifySshError', () => {
  const err = (message: string, level?: string): Error & { level?: string } => Object.assign(new Error(message), level ? { level } : {})
  test.each([
    ['All configured authentication methods failed', 'client-authentication', 'auth'],
    ['Timed out while waiting for handshake', 'client-timeout', 'timeout'],
    ['connect ETIMEDOUT 203.0.113.10:22', undefined, 'timeout'],
    ['connect ECONNREFUSED 203.0.113.10:22', undefined, 'refused'],
    ['getaddrinfo ENOTFOUND app-01', undefined, 'dns'],
    ['connect EHOSTUNREACH 203.0.113.10:22', undefined, 'unreachable'],
    ['Host denied (verification failed)', 'handshake', 'hostkey'],
    ['Failed to connect to agent', undefined, 'agent'],
    ['Connection lost before handshake', 'client-socket', 'other']
  ])('%s → %s', (message, level, code) => {
    expect(classifySshError(err(message, level))).toBe(code)
  })

  test('hệ điều hành báo ETIMEDOUT thì câu cho người đọc cũng là câu timeout', () => {
    expect(friendlySshError(err('connect ETIMEDOUT 203.0.113.10:22'), 'app-01')).toMatch(/^\[app-01\] Kết nối timeout/)
  })
})
