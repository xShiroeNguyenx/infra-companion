import * as net from 'node:net'
import { PassThrough } from 'node:stream'
import type { TunnelRuleDto } from '@infra/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TunnelService } from './TunnelService'

const chain = vi.hoisted(() => ({ closed: 0, gate: null as Promise<void> | null }))
vi.mock('./establish', () => ({
  establishChain: async () => {
    await chain.gate
    return {
      client: { on: () => undefined, forwardOut: (_a: string, _b: number, _c: string, _d: number, cb: (e: undefined, s: PassThrough) => void) => cb(undefined, new PassThrough()) },
      closeAll: () => void (chain.closed += 1)
    }
  }
}))

const RULE: TunnelRuleDto = { id: 'r1', hostId: 'h1', type: 'L', label: 'db-tunnel', bindHost: '127.0.0.1', bindPort: 0, destHost: '10.20.30.40', destPort: 3306, autoStart: false }
const config = (temporary: boolean) => ({ chain: [], verifyHostKey: (async () => true) as never, temporary })

let service: TunnelService
async function started(temporary: boolean): Promise<TunnelService> {
  chain.closed = 0
  service = new TunnelService()
  await service.start(RULE, config(temporary))
  return service
}
async function connect(s: TunnelService): Promise<net.Socket> {
  const { server } = (s as unknown as { active: Map<string, { server: net.Server }> }).active.get('r1')!
  const socket = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1')
  // Kênh giả dội lại: có byte về tức là phía tunnel đã nhận kết nối
  socket.write('x')
  await new Promise((resolve) => socket.once('data', resolve))
  return socket
}

describe('tunnel bật tạm cho plugin', () => {
  afterEach(() => {
    chain.gate = null
    service.stopAll()
  })

  it('tắt, đóng cả SSH, khi lượt mượn cuối cùng đã trả', async () => {
    const s = await started(true)
    const a = s.borrow('r1')
    const b = s.borrow('r1')
    a()
    a() // trả hai lần không được tính thành hai lượt
    expect(s.isRunning('r1')).toBe(true)
    b()
    expect(s.isRunning('r1')).toBe(false)
    expect(chain.closed).toBe(1)
  })

  it('user đã bật từ trước thì để nguyên', async () => {
    const s = await started(false)
    await s.start(RULE, config(true))
    s.borrow('r1')()
    expect(s.isRunning('r1')).toBe(true)
  })

  it('có nơi khác cần trong lúc plugin đang dùng thì để nguyên', async () => {
    const s = await started(true)
    const release = s.borrow('r1')
    await s.start(RULE, config(false))
    release()
    expect(s.isRunning('r1')).toBe(true)
  })

  it('còn chương trình khác đang nối thì đợi nó đóng rồi mới tắt', async () => {
    const s = await started(true)
    const release = s.borrow('r1')
    const socket = await connect(s)
    release()
    expect(s.isRunning('r1')).toBe(true)
    socket.destroy()
    await vi.waitFor(() => expect(s.isRunning('r1')).toBe(false))
  })

  it('kết nối đóng giữa lúc còn mượn thì chưa tắt', async () => {
    const s = await started(true)
    const release = s.borrow('r1')
    const socket = await connect(s)
    const closed = new Promise((resolve) => socket.once('close', resolve))
    socket.destroy()
    await closed
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(s.isRunning('r1')).toBe(true)
    release()
    expect(s.isRunning('r1')).toBe(false)
  })

  it('lượt trả trong lúc tunnel còn đang bật không làm hỏng lượt đang chờ', async () => {
    let open = (): void => undefined
    chain.gate = new Promise<void>((resolve) => (open = resolve))
    service = new TunnelService()
    const starting = service.start(RULE, config(true))
    service.borrow('r1')()
    open()
    await starting
    expect(service.isRunning('r1')).toBe(true)
  })

  it('user tắt rồi bật lại giữa chừng: lượt trả cũ không đụng tới tunnel mới', async () => {
    const s = await started(true)
    const release = s.borrow('r1')
    s.stop('r1')
    await s.start(RULE, config(true))
    release()
    expect(s.isRunning('r1')).toBe(true)
  })
})
