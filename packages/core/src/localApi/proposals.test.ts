import { describe, expect, it } from 'vitest'
import { LOCAL_API_LIMITS, type HostProposalRow } from '@infra/shared'
import { createProposalRecord, normalizeStoredProposals, pendingCountFor, planProposalAccept, sweepProposals } from './proposals'

const rows: HostProposalRow[] = [
  { label: 'app-01', hostname: '203.0.113.10', port: 22, username: 'deploy', protocol: 'ssh', tags: ['production'], group: 'Production' },
  { label: 'app-02', hostname: '203.0.113.11', port: 22, username: null, protocol: 'ssh', tags: [], group: 'Missing' },
  { label: 'rdp', hostname: 'web-01.example.net', port: 3389, username: null, protocol: 'rdp', tags: [], group: null }
]

const ctx = {
  groupIds: new Set(['g-prod', 'g-default']),
  keyIds: new Set(['k1']),
  hostIds: new Set(['gate']),
  suggestedGroupIds: ['g-prod', null, null]
}

describe('createProposalRecord / sweepProposals / pendingCountFor', () => {
  it('đề xuất mới là pending, hết hạn sau TTL, bản đã xử lý bị bỏ sau thêm một TTL', () => {
    const record = createProposalRecord({ tokenId: 't1', tokenName: 'cmdb', source: null, note: null, rows, now: 1000, id: 'p_1' })
    expect(record.status).toBe('pending')
    expect(record.expiresAt).toBe(1000 + LOCAL_API_LIMITS.proposalTtlMs)
    expect(pendingCountFor([record], 't1')).toBe(1)
    expect(pendingCountFor([record], 't2')).toBe(0)

    expect(sweepProposals([record], 2000)).toEqual({ records: [record], changed: false })
    const expired = sweepProposals([record], record.expiresAt)
    expect(expired.changed).toBe(true)
    expect(expired.records[0]).toMatchObject({ status: 'expired', decidedAt: record.expiresAt })

    const gone = sweepProposals(expired.records, record.expiresAt + LOCAL_API_LIMITS.proposalTtlMs)
    expect(gone).toEqual({ records: [], changed: true })
  })
})

describe('normalizeStoredProposals', () => {
  it('bỏ bản ghi hỏng và dòng hỏng, giữ bản đúng', () => {
    const good = createProposalRecord({ tokenId: 't1', tokenName: 'cmdb', source: 's', note: null, rows, now: 1, id: 'p_ok' })
    const out = normalizeStoredProposals([
      good,
      { ...good, id: 'p_badstatus', status: 'weird' },
      { ...good, id: 'p_norows', rows: [{ hostname: 'bad host' }] },
      42,
      null
    ])
    expect(out.map((r) => r.id)).toEqual(['p_ok'])
    expect(out[0]?.rows).toHaveLength(3)
    expect(normalizeStoredProposals('nope')).toEqual([])
  })
})

describe('planProposalAccept', () => {
  it('dựng host theo dòng đã tick: nhóm gợi ý khớp thì dùng, không thì nhóm mặc định; key chỉ gán cho SSH', () => {
    const plan = planProposalAccept(
      { rows },
      { rows: [2, 0, 1, 0], groupId: 'g-default', useSuggestedGroups: true, auth: { type: 'key', keyId: 'k1' }, jumpHostId: 'gate' },
      ctx
    )
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.skipped).toBe(0)
    expect(plan.hosts.map((h) => [h.label, h.groupId, h.authType, h.keyId ?? null, h.jumpChain])).toEqual([
      ['app-01', 'g-prod', 'key', 'k1', ['gate']],
      ['app-02', 'g-default', 'key', 'k1', ['gate']],
      ['rdp', 'g-default', null, null, ['gate']]
    ])
    // Không bao giờ có mật khẩu trong host dựng từ đề xuất
    expect(plan.hosts.every((h) => h.password === undefined)).toBe(true)
  })

  it('tắt nhóm gợi ý → mọi dòng vào nhóm mặc định; đếm dòng bỏ qua', () => {
    const plan = planProposalAccept({ rows }, { rows: [0], groupId: null, useSuggestedGroups: false, auth: { type: 'inherit' }, jumpHostId: null }, ctx)
    expect(plan).toMatchObject({ ok: true, skipped: 2 })
    if (plan.ok) expect(plan.hosts[0]).toMatchObject({ groupId: null, authType: null, jumpChain: null })
  })

  it('từ chối id renderer gửi mà không có thật', () => {
    const base = { rows: [0], groupId: null, useSuggestedGroups: false, auth: { type: 'inherit' } as const, jumpHostId: null }
    expect(planProposalAccept({ rows }, { ...base, rows: [] }, ctx)).toEqual({ ok: false, reason: 'no-rows' })
    expect(planProposalAccept({ rows }, { ...base, rows: [7] }, ctx)).toEqual({ ok: false, reason: 'bad-row' })
    expect(planProposalAccept({ rows }, { ...base, groupId: 'nope' }, ctx)).toEqual({ ok: false, reason: 'bad-group' })
    expect(planProposalAccept({ rows }, { ...base, jumpHostId: 'nope' }, ctx)).toEqual({ ok: false, reason: 'bad-jump' })
    expect(planProposalAccept({ rows }, { ...base, auth: { type: 'key', keyId: 'nope' } }, ctx)).toEqual({ ok: false, reason: 'bad-key' })
  })
})
