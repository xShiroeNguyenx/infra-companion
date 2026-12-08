import { describe, expect, test } from 'vitest'
import {
  REMOTE_CLOSE,
  REMOTE_PIN_LOCK_MS,
  REMOTE_PIN_REVOKE_AT,
  REMOTE_IDLE_MS,
  SecureChannel,
  buildAuthMessage,
  buildPairMessage,
  exportPrivateKey,
  exportPublicKey,
  generateSigningKeyPair,
  importSigningPrivateKey,
  keyFingerprint,
  parseServerPlain,
  verifyHello,
  type RemoteHelloMsg,
  type RemoteServerSealedMsg
} from '@infra/shared'
import { JsonDeviceStore } from './devices'
import {
  RemoteGateway,
  RemoteOpError,
  type RemoteConnectionHandle,
  type RemoteGatewayEvent,
  type RemoteIdentity,
  type RemotePairApproval,
  type RemoteSessionInfo,
  type RemoteTransport
} from './gateway'

const ORIGIN = 'https://abc-def.trycloudflare.com'

// Khoá desktop sinh MỘT lần cho cả file (giống vault: khoá danh tính tồn tại lâu dài)
const desktopKeys = await generateSigningKeyPair(true)
const identity: RemoteIdentity = {
  publicKey: await exportPublicKey(desktopKeys.publicKey),
  privateKey: await importSigningPrivateKey(await exportPrivateKey(desktopKeys.privateKey))
}
const desktopFp = await keyFingerprint(identity.publicKey)

/** Một đầu WebSocket giả: gateway gửi vào `inbox`, test đọc ra theo thứ tự. */
class FakeLink {
  readonly inbox: string[] = []
  closeCode: number | null = null
  handle!: RemoteConnectionHandle
  private wake: (() => void) | null = null
  readonly transport: RemoteTransport

  constructor(origin = ORIGIN) {
    this.transport = {
      origin,
      send: (text) => {
        this.inbox.push(text)
        this.wake?.()
      },
      close: (code) => {
        this.closeCode ??= code
        this.wake?.()
      }
    }
  }

  private async waitFor(ready: () => boolean): Promise<void> {
    const deadline = Date.now() + 3000
    while (!ready()) {
      if (Date.now() > deadline) throw new Error('timeout waiting for gateway')
      await new Promise<void>((resolve) => {
        this.wake = resolve
        setTimeout(resolve, 50)
      })
    }
  }

  async next(): Promise<string> {
    await this.waitFor(() => this.inbox.length > 0 || this.closeCode !== null)
    const text = this.inbox.shift()
    if (text === undefined) throw new Error(`closed ${String(this.closeCode)} with nothing to read`)
    return text
  }

  async closed(): Promise<number> {
    await this.waitFor(() => this.closeCode !== null)
    return this.closeCode as number
  }

  send(value: unknown): void {
    this.handle.onMessage(typeof value === 'string' ? value : JSON.stringify(value))
  }
}

function setup(opts: { locked?: boolean } = {}) {
  let now = 1_800_000_000_000
  let json: string | null = null
  const store = new JsonDeviceStore(
    () => json,
    (next) => {
      json = next
    }
  )
  const approvals: Array<{ request: RemotePairApproval; signal: AbortSignal }> = []
  const events: RemoteGatewayEvent[] = []
  const verifyCalls: string[] = []
  let decide: (request: RemotePairApproval, signal: AbortSignal) => Promise<boolean> = async () => true
  let handler: (session: RemoteSessionInfo, op: string, args: unknown) => Promise<unknown> = async (_s, op) => ({ echo: op })
  const gw = new RemoteGateway({
    now: () => now,
    identity: async () => (opts.locked ? null : identity),
    devices: store,
    approvePairing: (request, signal) => {
      approvals.push({ request, signal })
      return decide(request, signal)
    },
    // Băm giả: test luật khoá/thu hồi chứ không test scrypt (scrypt có test riêng ở pin.test.ts)
    hashPin: async (pin) => `h:${pin}`,
    verifyPin: async (pin, stored) => {
      verifyCalls.push(pin)
      return stored === `h:${pin}`
    },
    handle: (session, op, args) => handler(session, op, args),
    desktopName: () => 'test-desktop',
    onEvent: (event) => events.push(event)
  })
  return {
    gw,
    store,
    approvals,
    events,
    verifyCalls,
    advance: (ms: number) => {
      now += ms
    },
    setDecide: (fn: typeof decide) => {
      decide = fn
    },
    setHandler: (fn: typeof handler) => {
      handler = fn
    }
  }
}

function connect(gw: RemoteGateway, origin = ORIGIN): FakeLink {
  const link = new FakeLink(origin)
  link.handle = gw.connect(link.transport)
  return link
}

async function readHello(link: FakeLink): Promise<RemoteHelloMsg> {
  const msg = parseServerPlain(await link.next())
  if (msg?.t !== 'hello') throw new Error(`expected hello, got ${JSON.stringify(msg)}`)
  return msg
}

/** Ghép trọn vẹn một điện thoại, trả id + cặp khoá của nó. */
async function pairPhone(gw: RemoteGateway, name = 'Pixel test') {
  const offer = gw.createOffer()
  const link = connect(gw)
  const hello = await readHello(link)
  const device = await generateSigningKeyPair(false)
  const { msg } = await buildPairMessage(hello, offer.secret, device.publicKey, name)
  link.send(msg)
  expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-wait' })
  const done = parseServerPlain(await link.next())
  if (done?.t !== 'pair-ok') throw new Error(`pairing failed: ${JSON.stringify(done)}`)
  await link.closed()
  return { deviceId: done.deviceId, device }
}

/** Đăng nhập tới bước PIN: trả link, kênh mã hoá và tin `need-pin`. */
async function login(gw: RemoteGateway, deviceId: string, device: CryptoKeyPair) {
  const link = connect(gw)
  const hello = await readHello(link)
  expect(await verifyHello(hello, { desktopPub: identity.publicKey })).toBe(true)
  const { msg, channel } = await buildAuthMessage(hello, deviceId, device.privateKey)
  link.send(msg)
  const first = (await channel.open(await link.next())) as RemoteServerSealedMsg
  return { link, channel, first }
}

async function sealedReply(link: FakeLink, channel: SecureChannel): Promise<RemoteServerSealedMsg> {
  return (await channel.open(await link.next())) as RemoteServerSealedMsg
}

/** Ghép + đặt PIN + vào phiên. */
async function readySession(ctx: ReturnType<typeof setup>, pin = '246810') {
  const { deviceId, device } = await pairPhone(ctx.gw)
  const { link, channel, first } = await login(ctx.gw, deviceId, device)
  expect(first).toEqual({ t: 'need-pin', mode: 'set', device: 'Pixel test' })
  link.send(await channel.seal({ t: 'set-pin', pin }))
  const ready = await sealedReply(link, channel)
  expect(ready.t).toBe('ready')
  return { deviceId, device, link, channel }
}

describe('RemoteGateway — hello', () => {
  test('a locked vault answers "locked" and closes, without signing anything', async () => {
    const { gw } = setup({ locked: true })
    const link = connect(gw)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'locked' })
    expect(await link.closed()).toBe(REMOTE_CLOSE.locked)
  })

  test('the hello is signed by the desktop key and matches the fingerprint in the QR', async () => {
    const { gw } = setup()
    const hello = await readHello(connect(gw))
    expect(await verifyHello(hello, { fingerprint: desktopFp })).toBe(true)
    expect(await verifyHello(hello, { fingerprint: 'AAAAAAAAAAAAAAAA' })).toBe(false)
    expect(await verifyHello({ ...hello, ephS: hello.ephS.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }, { fingerprint: desktopFp })).toBe(false)
  })

  test('garbage as the first message closes with the protocol code and no reply', async () => {
    const { gw } = setup()
    const link = connect(gw)
    await readHello(link)
    link.send('{"t":"auth","deviceId":"x"}')
    expect(await link.closed()).toBe(REMOTE_CLOSE.protocol)
    expect(link.inbox).toEqual([])
  })
})

describe('RemoteGateway — pairing', () => {
  test('a valid QR + approval stores the device, and both sides see the same 6-digit code', async () => {
    const ctx = setup()
    const offer = ctx.gw.createOffer()
    const link = connect(ctx.gw)
    const hello = await readHello(link)
    const device = await generateSigningKeyPair(false)
    const { msg, sas } = await buildPairMessage(hello, offer.secret, device.publicKey, '  My‮phone  ')
    expect(msg.name).toBe('Myphone')
    link.send(msg)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-wait' })
    const ok = parseServerPlain(await link.next())
    expect(ok?.t).toBe('pair-ok')
    expect(await link.closed()).toBe(REMOTE_CLOSE.paired)
    expect(ctx.approvals[0].request.sas).toBe(sas)
    expect(ctx.approvals[0].request.fingerprint).toBe(await keyFingerprint(msg.devicePub))
    const stored = ctx.store.list()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ name: 'Myphone', origin: ORIGIN, pinHash: null, publicKey: msg.devicePub })
    // Lời mời chỉ dùng một lần
    expect(ctx.gw.offerExpiresAt()).toBeNull()
  })

  test('a wrong secret is refused and five wrong tries burn the invite', async () => {
    const { gw } = setup()
    const offer = gw.createOffer()
    const device = await generateSigningKeyPair(false)
    for (let i = 0; i < 5; i++) {
      const link = connect(gw)
      const hello = await readHello(link)
      const { msg } = await buildPairMessage(hello, 'A'.repeat(43), device.publicKey, 'guess')
      link.send(msg)
      expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-denied', reason: 'bad-mac' })
      expect(await link.closed()).toBe(REMOTE_CLOSE.denied)
    }
    // Giờ đến cả bí mật đúng cũng không dùng được nữa
    const link = connect(gw)
    const hello = await readHello(link)
    const { msg } = await buildPairMessage(hello, offer.secret, device.publicKey, 'late')
    link.send(msg)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-denied', reason: 'exhausted' })
  })

  test('without an open invite, or after it expired, pairing is refused', async () => {
    const ctx = setup()
    const device = await generateSigningKeyPair(false)
    let link = connect(ctx.gw)
    let hello = await readHello(link)
    link.send((await buildPairMessage(hello, 'A'.repeat(43), device.publicKey, 'x')).msg)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-denied', reason: 'none' })

    const offer = ctx.gw.createOffer()
    ctx.advance(120_001)
    link = connect(ctx.gw)
    hello = await readHello(link)
    link.send((await buildPairMessage(hello, offer.secret, device.publicKey, 'x')).msg)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-denied', reason: 'expired' })
    expect(ctx.approvals).toHaveLength(0)
  })

  test('the person at the desktop can say no', async () => {
    const ctx = setup()
    ctx.setDecide(async () => false)
    const offer = ctx.gw.createOffer()
    const link = connect(ctx.gw)
    const hello = await readHello(link)
    link.send((await buildPairMessage(hello, offer.secret, (await generateSigningKeyPair(false)).publicKey, 'x')).msg)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-wait' })
    expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-denied', reason: 'rejected' })
    expect(ctx.store.list()).toEqual([])
  })

  test('a QR scanned by two phones pairs only the first one', async () => {
    const ctx = setup()
    let release: (ok: boolean) => void = () => undefined
    ctx.setDecide(() => new Promise<boolean>((resolve) => (release = resolve)))
    const offer = ctx.gw.createOffer()
    const a = connect(ctx.gw)
    const b = connect(ctx.gw)
    const helloA = await readHello(a)
    const helloB = await readHello(b)
    a.send((await buildPairMessage(helloA, offer.secret, (await generateSigningKeyPair(false)).publicKey, 'A')).msg)
    expect(parseServerPlain(await a.next())).toEqual({ t: 'pair-wait' })
    b.send((await buildPairMessage(helloB, offer.secret, (await generateSigningKeyPair(false)).publicKey, 'B')).msg)
    expect(parseServerPlain(await b.next())).toEqual({ t: 'pair-denied', reason: 'used' })
    release(true)
    expect(parseServerPlain(await a.next())?.t).toBe('pair-ok')
  })

  test('if the phone leaves while the desktop is asking, the question is cancelled', async () => {
    const ctx = setup()
    ctx.setDecide((_r, signal) => new Promise<boolean>((resolve) => signal.addEventListener('abort', () => resolve(false))))
    const offer = ctx.gw.createOffer()
    const link = connect(ctx.gw)
    const hello = await readHello(link)
    link.send((await buildPairMessage(hello, offer.secret, (await generateSigningKeyPair(false)).publicKey, 'x')).msg)
    await link.next() // pair-wait
    link.handle.onClose()
    await new Promise((r) => setTimeout(r, 10))
    expect(ctx.approvals[0].signal.aborted).toBe(true)
    expect(ctx.store.list()).toEqual([])
  })

  test('no answer before the invite expires counts as a timeout', async () => {
    const ctx = setup()
    ctx.setDecide(() => new Promise<boolean>(() => undefined))
    const offer = ctx.gw.createOffer(60)
    const link = connect(ctx.gw)
    const hello = await readHello(link)
    link.send((await buildPairMessage(hello, offer.secret, (await generateSigningKeyPair(false)).publicKey, 'x')).msg)
    await link.next() // pair-wait
    expect(parseServerPlain(await link.next())).toEqual({ t: 'pair-denied', reason: 'timeout' })
    expect(ctx.approvals[0].signal.aborted).toBe(true)
  })
})

describe('RemoteGateway — login and PIN', () => {
  test('an unknown device or a forged signature is refused', async () => {
    const ctx = setup()
    const { deviceId } = await pairPhone(ctx.gw)
    const stranger = await generateSigningKeyPair(false)

    let link = connect(ctx.gw)
    let hello = await readHello(link)
    link.send((await buildAuthMessage(hello, '00000000-0000-0000-0000-000000000000', stranger.privateKey)).msg)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'auth-fail', reason: 'unknown-device' })

    link = connect(ctx.gw)
    hello = await readHello(link)
    link.send((await buildAuthMessage(hello, deviceId, stranger.privateKey)).msg)
    expect(parseServerPlain(await link.next())).toEqual({ t: 'auth-fail', reason: 'bad-signature' })
    expect(await link.closed()).toBe(REMOTE_CLOSE.denied)
  })

  test('first login sets the PIN, later logins must enter it', async () => {
    const ctx = setup()
    const { deviceId, device, link } = await readySession(ctx, '135790')
    link.handle.onClose()
    expect(ctx.store.get(deviceId)?.pinHash).toBe('h:135790')

    const again = await login(ctx.gw, deviceId, device)
    expect(again.first).toEqual({ t: 'need-pin', mode: 'enter', device: 'Pixel test' })
    // set-pin khi đã có PIN = không hợp lệ → đóng
    again.link.send(await again.channel.seal({ t: 'set-pin', pin: '000000' }))
    expect(await again.link.closed()).toBe(REMOTE_CLOSE.protocol)
    expect(ctx.store.get(deviceId)?.pinHash).toBe('h:135790')
  })

  test('wrong PINs lock the device for a while, then revoke it', async () => {
    const ctx = setup()
    const { deviceId, device, link: first } = await readySession(ctx, '112233')
    first.handle.onClose()
    const { link, channel } = await login(ctx.gw, deviceId, device)

    for (let i = 1; i <= 4; i++) {
      link.send(await channel.seal({ t: 'pin', pin: '999999' }))
      expect(await sealedReply(link, channel)).toEqual({ t: 'pin-bad', left: REMOTE_PIN_REVOKE_AT - i, retryAt: null, revoked: false })
    }
    link.send(await channel.seal({ t: 'pin', pin: '999999' }))
    const locked = await sealedReply(link, channel)
    expect(locked).toMatchObject({ t: 'pin-bad', left: 5, revoked: false })
    const retryAt = (locked as { retryAt: number }).retryAt
    expect(retryAt).toBeGreaterThan(0)

    // Đang khoá: kể cả PIN đúng cũng không được kiểm (không gọi verifyPin)
    const callsBefore = ctx.verifyCalls.length
    link.send(await channel.seal({ t: 'pin', pin: '112233' }))
    expect(await sealedReply(link, channel)).toEqual({ t: 'pin-bad', left: 5, retryAt, revoked: false })
    expect(ctx.verifyCalls.length).toBe(callsBefore)

    ctx.advance(REMOTE_PIN_LOCK_MS + 1)
    for (let i = 6; i <= 9; i++) {
      link.send(await channel.seal({ t: 'pin', pin: '999999' }))
      expect(await sealedReply(link, channel)).toMatchObject({ t: 'pin-bad', left: REMOTE_PIN_REVOKE_AT - i })
    }
    link.send(await channel.seal({ t: 'pin', pin: '999999' }))
    expect(await sealedReply(link, channel)).toEqual({ t: 'pin-bad', left: 0, retryAt: null, revoked: true })
    expect(await link.closed()).toBe(REMOTE_CLOSE.revoked)
    expect(ctx.store.get(deviceId)).toBeNull()
    expect(ctx.events.some((e) => e.kind === 'auto-revoked')).toBe(true)
  })

  test('a correct PIN resets the count of wrong ones', async () => {
    const ctx = setup()
    const { deviceId, device, link: first } = await readySession(ctx, '112233')
    first.handle.onClose()
    let s = await login(ctx.gw, deviceId, device)
    for (let i = 0; i < 3; i++) {
      s.link.send(await s.channel.seal({ t: 'pin', pin: '000000' }))
      await sealedReply(s.link, s.channel)
    }
    s.link.send(await s.channel.seal({ t: 'pin', pin: '112233' }))
    expect((await sealedReply(s.link, s.channel)).t).toBe('ready')
    expect(ctx.store.get(deviceId)?.pinLock).toEqual({ fails: 0, lockedUntil: null })
    s.link.handle.onClose()
    s = await login(ctx.gw, deviceId, device)
    s.link.send(await s.channel.seal({ t: 'pin', pin: '000000' }))
    expect(await sealedReply(s.link, s.channel)).toMatchObject({ left: REMOTE_PIN_REVOKE_AT - 1 })
  })
})

describe('RemoteGateway — session', () => {
  test('requests reach the handler with the session, and intended errors keep their code', async () => {
    const ctx = setup()
    const seen: string[] = []
    ctx.setHandler(async (session, op, args) => {
      seen.push(`${session.deviceName}:${op}`)
      if (op === 'boom') throw new RemoteOpError('no-access')
      if (op === 'crash') throw new Error('secret internal detail')
      return { args }
    })
    const { link, channel } = await readySession(ctx)
    link.send(await channel.seal({ t: 'req', id: 1, op: 'hosts.list', args: { a: 1 } }))
    expect(await sealedReply(link, channel)).toEqual({ t: 'res', id: 1, ok: true, data: { args: { a: 1 } } })
    link.send(await channel.seal({ t: 'req', id: 2, op: 'boom' }))
    expect(await sealedReply(link, channel)).toEqual({ t: 'res', id: 2, ok: false, error: 'no-access' })
    link.send(await channel.seal({ t: 'req', id: 3, op: 'crash' }))
    // Lỗi không chủ ý không được lộ chi tiết ra ngoài
    expect(await sealedReply(link, channel)).toEqual({ t: 'res', id: 3, ok: false, error: 'failed' })
    expect(seen).toEqual(['Pixel test:hosts.list', 'Pixel test:boom', 'Pixel test:crash'])
    expect(ctx.gw.sessions()).toHaveLength(1)
  })

  test('a slow request does not hold up the next one', async () => {
    const ctx = setup()
    ctx.setHandler(async (_s, op) => {
      if (op === 'slow') await new Promise((r) => setTimeout(r, 150))
      return op
    })
    const { link, channel } = await readySession(ctx)
    link.send(await channel.seal({ t: 'req', id: 1, op: 'slow' }))
    link.send(await channel.seal({ t: 'req', id: 2, op: 'fast' }))
    expect(await sealedReply(link, channel)).toMatchObject({ id: 2 })
    expect(await sealedReply(link, channel)).toMatchObject({ id: 1 })
  })

  test('a replayed frame closes the connection', async () => {
    const ctx = setup()
    const { link, channel } = await readySession(ctx)
    const frame = await channel.seal({ t: 'req', id: 1, op: 'ping' })
    link.send(frame)
    await sealedReply(link, channel)
    link.send(frame)
    expect(await link.closed()).toBe(REMOTE_CLOSE.protocol)
    expect(ctx.gw.sessions()).toEqual([])
  })

  test('an idle session expires on tick and says why', async () => {
    const ctx = setup()
    const { link, channel } = await readySession(ctx)
    ctx.advance(REMOTE_IDLE_MS + 1)
    ctx.gw.tick()
    expect(await sealedReply(link, channel)).toEqual({ t: 'bye', reason: 'idle' })
    expect(await link.closed()).toBe(REMOTE_CLOSE.expired)
    expect(ctx.events.at(-1)).toMatchObject({ kind: 'session-end', reason: 'idle' })
  })

  test('revoking a device ends its open session at once', async () => {
    const ctx = setup()
    const { deviceId, link, channel } = await readySession(ctx)
    ctx.store.remove(deviceId)
    ctx.gw.disconnectDevice(deviceId, 'revoked')
    expect(await sealedReply(link, channel)).toEqual({ t: 'bye', reason: 'revoked' })
    expect(await link.closed()).toBe(REMOTE_CLOSE.revoked)
  })

  test('closeAll ends sessions and drops the open invite', async () => {
    const ctx = setup()
    const { link, channel } = await readySession(ctx)
    ctx.gw.createOffer()
    ctx.gw.closeAll('shutdown')
    expect(await sealedReply(link, channel)).toEqual({ t: 'bye', reason: 'shutdown' })
    expect(ctx.gw.offerExpiresAt()).toBeNull()
    expect(ctx.gw.connectionCount()).toBe(0)
  })
})
