import { describe, expect, test } from 'vitest'
import { execOnce } from './execOnce'

describe('execOnce — hủy ngay từ đầu', () => {
  test('host đi qua login-script bị hủy trước khi nối: trả "Đã hủy", không ném lỗi truy cập biến', async () => {
    const ctl = new AbortController()
    ctl.abort()
    const res = await execOnce([], 'uptime', async () => true, { loginSteps: [{ send: 'ssh web-01' }], signal: ctl.signal })
    expect(res).toMatchObject({ status: 'error', error: 'Đã hủy', stdout: '' })
  })
})
