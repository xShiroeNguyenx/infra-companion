import { createServer, type AddressInfo, type Server } from 'node:net'
import { describe, expect, it } from 'vitest'
import { probeTcp } from './probe'

const listen = (): Promise<Server> =>
  new Promise((resolve) => {
    const server = createServer((s) => s.destroy())
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
const portOf = (s: Server): number => (s.address() as AddressInfo).port
const close = (s: Server): Promise<void> => new Promise((r) => s.close(() => r()))

describe('probeTcp', () => {
  it('cổng đang nghe → ok kèm độ trễ', async () => {
    const server = await listen()
    try {
      const r = await probeTcp('127.0.0.1', portOf(server), 3000)
      expect(r.ok).toBe(true)
      expect(r.ms).toBeGreaterThanOrEqual(1)
      expect(r.error).toBeUndefined()
    } finally {
      await close(server)
    }
  })

  it('cổng vừa đóng → refused, không throw', async () => {
    // Lấy một cổng ephemeral chắc chắn trống: nghe rồi đóng ngay
    const server = await listen()
    const port = portOf(server)
    await close(server)
    const r = await probeTcp('127.0.0.1', port, 3000)
    expect(r).toEqual({ ok: false, error: 'refused' })
  })

  it('tên máy không phân giải được → unreachable', async () => {
    const r = await probeTcp('host.invalid', 443, 3000)
    expect(r.ok).toBe(false)
    expect(r.error).toBe('unreachable')
  })
})
