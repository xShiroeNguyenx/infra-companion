import { describe, expect, it } from 'vitest'
import { officeTransfers, officeTunnels, type TransferQueueSummaryDto, type TunnelRuleDto } from '@infra/shared'

const rule = (id: string, over: Partial<TunnelRuleDto> = {}): TunnelRuleDto => ({
  id,
  hostId: 'h1',
  type: 'L',
  label: id,
  bindHost: '127.0.0.1',
  bindPort: 13306,
  destHost: '10.20.30.40',
  destPort: 3306,
  autoStart: false,
  ...over
})

const summary = (over: Partial<TransferQueueSummaryDto> = {}): TransferQueueSummaryDto => ({
  queued: 0,
  running: 0,
  waiting: 0,
  done: 0,
  failed: 0,
  bytesDone: 0,
  bytesTotal: 0,
  bytesPerSec: 0,
  etaMs: null,
  completedDownloads: 0,
  completedUploads: 0,
  ...over
})

describe('officeTunnels', () => {
  it('chỉ lấy tunnel đang mở hoặc đang mở dở', () => {
    const rules = [rule('a'), rule('b'), rule('c'), rule('d'), rule('e')]
    const out = officeTunnels(rules, { a: { status: 'active' }, b: { status: 'stopped' }, c: { status: 'error' }, d: { status: 'starting' } })
    expect(out.map((x) => [x.id, x.status])).toEqual([
      ['a', 'active'],
      ['d', 'starting']
    ])
  })

  it('đang mở xếp trước đang mở dở, rồi theo tên', () => {
    const rules = [rule('x', { label: 'Redis' }), rule('y', { label: 'Kibana' }), rule('z', { label: 'Admin' })]
    const out = officeTunnels(rules, { x: { status: 'active' }, y: { status: 'active' }, z: { status: 'starting' } })
    expect(out.map((x) => x.label)).toEqual(['Kibana', 'Redis', 'Admin'])
  })

  it('đích host:port với L/R, null với SOCKS', () => {
    const out = officeTunnels([rule('l'), rule('s', { type: 'D', destHost: null, destPort: null })], { l: { status: 'active' }, s: { status: 'active' } })
    expect(out.find((x) => x.id === 'l')?.dest).toBe('10.20.30.40:3306')
    expect(out.find((x) => x.id === 's')?.dest).toBeNull()
  })
})

describe('officeTransfers', () => {
  it('chỉ lấy phiên còn file trong hàng, gắn máy theo tab SFTP', () => {
    const out = officeTransfers(
      {
        s1: { summary: summary({ running: 1, queued: 2, bytesDone: 25, bytesTotal: 100, bytesPerSec: 5_000, etaMs: 15_000 }) },
        s2: { summary: summary({ done: 4, failed: 1 }) }
      },
      { s1: 'h2', s2: 'h3' }
    )
    expect(out).toEqual([{ sessionId: 's1', hostId: 'h2', files: 3, pct: 25, bytesPerSec: 5_000, etaMs: 15_000, failed: 0 }])
  })

  it('phiên không còn tab thì máy là null và xếp cuối', () => {
    const out = officeTransfers(
      { s9: { summary: summary({ waiting: 1 }) }, s1: { summary: summary({ running: 1 }) } },
      { s1: 'h1' }
    )
    expect(out.map((x) => [x.sessionId, x.hostId])).toEqual([
      ['s1', 'h1'],
      ['s9', null]
    ])
    // chưa biết tổng byte thì không bịa ra phần trăm
    expect(out[1]?.pct).toBeNull()
  })
})
