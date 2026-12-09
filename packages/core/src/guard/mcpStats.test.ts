import { describe, expect, test } from 'vitest'
import { AI_CHAT_CLIENT, mcpBulkAccess, mcpHostSpark, summarizeMcpActivity, type McpActivityDto } from '@infra/shared'

const NOW = 1_800_000_000_000
const H = 3600_000
const entry = (over: Partial<McpActivityDto>): McpActivityDto => ({ ts: NOW, client: 'claude-code', tool: 'run_command', outcome: 'ok', ...over })

describe('summarizeMcpActivity', () => {
  test('đếm 24h, kết quả, client (bỏ trợ lý trong app), lần gọi cuối', () => {
    const s = summarizeMcpActivity(
      [
        entry({ ts: NOW - 1000 }),
        entry({ ts: NOW - 2 * H, client: 'codex', outcome: 'blocked' }),
        entry({ ts: NOW - 30 * H, outcome: 'error' }),
        entry({ ts: NOW - 5000, client: AI_CHAT_CLIENT, outcome: 'pending' })
      ],
      NOW
    )
    expect(s.calls24h).toBe(3)
    expect(s.clients).toEqual(['claude-code', 'codex'])
    expect(s.byOutcome).toEqual({ ok: 1, error: 1, blocked: 1, denied: 0, pending: 1 })
    expect(s.lastTs).toBe(NOW - 1000)
  })

  test('nhật ký trống', () => {
    expect(summarizeMcpActivity([], NOW)).toEqual({ calls24h: 0, clients: [], byOutcome: { ok: 0, error: 0, blocked: 0, denied: 0, pending: 0 }, lastTs: null })
  })
})

describe('mcpHostSpark', () => {
  test('chia lời gọi của đúng host vào ô theo tuổi, cũ → mới', () => {
    const list = [
      entry({ hostId: 'h1', ts: NOW - 1000 }),
      entry({ hostId: 'h1', ts: NOW - 2000 }),
      entry({ hostId: 'h1', ts: NOW - 50 * 60_000 }),
      entry({ hostId: 'h2', ts: NOW - 1000 }),
      entry({ hostId: 'h1', ts: NOW - 2 * H }),
      entry({ hostId: 'h1', ts: NOW + 5000 })
    ]
    expect(mcpHostSpark(list, 'h1', NOW, H, 6)).toEqual([1, 0, 0, 0, 0, 2])
  })
})

describe('mcpBulkAccess', () => {
  const hosts = [
    { id: 'a', protocol: 'ssh' },
    { id: 'b', protocol: 'rdp' },
    { id: 'c', protocol: 'ssh' }
  ]
  test('host không phải SSH chỉ nhận tối đa "data"; bỏ host đã đúng mức', () => {
    expect(mcpBulkAccess(hosts, { c: 'ask' }, 'ask')).toEqual({ a: 'ask', b: 'data' })
  })
  test('ẩn hàng loạt', () => {
    expect(mcpBulkAccess(hosts, { a: 'auto', b: 'data' }, 'hidden')).toEqual({ a: 'hidden', b: 'hidden' })
  })
})
