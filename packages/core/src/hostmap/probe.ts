import { connect } from 'node:net'

export interface TcpProbeResult {
  ok: boolean
  /** Thời gian bắt tay TCP (ms) khi ok. */
  ms?: number
  error?: 'timeout' | 'refused' | 'unreachable'
}

/**
 * Bắt tay TCP tới host:port rồi đóng ngay — không gửi byte nào, không đọc gì. Đủ để biết server có
 * nhận kết nối ở đúng cổng browser sẽ gọi, và đo độ trễ mạng tới nó. Không bao giờ throw.
 */
export function probeTcp(host: string, port: number, timeoutMs: number): Promise<TcpProbeResult> {
  return new Promise((resolve) => {
    const started = performance.now()
    const socket = connect({ host, port })
    let done = false
    const finish = (r: TcpProbeResult): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      socket.destroy()
      resolve(r)
    }
    // Hẹn giờ riêng chứ không `socket.setTimeout`: cái đó chỉ đếm lúc socket IM LẶNG sau khi đã
    // kết nối, không giới hạn thời gian chờ bắt tay
    const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), timeoutMs)
    socket.once('connect', () => finish({ ok: true, ms: Math.max(1, Math.round(performance.now() - started)) }))
    socket.once('error', (e: NodeJS.ErrnoException) =>
      finish({ ok: false, error: e.code === 'ECONNREFUSED' ? 'refused' : e.code === 'ETIMEDOUT' ? 'timeout' : 'unreachable' })
    )
  })
}
