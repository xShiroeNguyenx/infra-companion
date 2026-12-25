import { describe, expect, it } from 'vitest'
import { LOCAL_API_LIMITS, type HostProposalRow } from '@infra/shared'
import { bindProposalSecret, publicProposal, unbindProposalSecret, withoutSecrets, type StoredHostProposal } from './proposals'
import { createProposalRecord, createRemovalRecord, normalizeStoredProposals, pendingCountFor, planProposalAccept, planRemovalAccept, pluginProposalView, sweepProposals } from './proposals'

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

describe('đề xuất của plugin', () => {
  const targets = [
    { id: 'h1', label: 'app-01', hostname: '203.0.113.10', port: 22, username: 'deploy', protocol: 'ssh' },
    { id: 'h2', label: 'web-01', hostname: 'web-01.example.net', port: 3389, username: null, protocol: 'rdp' },
    { id: 'h3', label: 'serial', hostname: '10.20.30.40', port: 0, username: null, protocol: 'serial' }
  ]

  it('đề xuất thêm của plugin dùng chung hàng chờ, đếm riêng theo plugin', () => {
    const record = createProposalRecord({ tokenId: 'plugin:inv', tokenName: 'Inventory', source: null, note: null, rows, now: 1, id: 'p_a', origin: 'plugin' })
    expect(record).toMatchObject({ tokenId: 'plugin:inv', origin: 'plugin', status: 'pending' })
    expect(record.kind).toBeUndefined()
    expect(pendingCountFor([record], 'plugin:inv')).toBe(1)
    expect(pendingCountFor([record], 'plugin:other')).toBe(0)
  })

  it('đề xuất gỡ: ảnh chụp tên / địa chỉ cùng thứ tự hostIds, bỏ giao thức không đề xuất được', () => {
    const record = createRemovalRecord({ pluginId: 'inv', pluginName: 'Inventory', note: 'decommissioned', targets, now: 5, id: 'p_r' })!
    expect(record).toMatchObject({ id: 'p_r', tokenId: 'plugin:inv', tokenName: 'Inventory', origin: 'plugin', kind: 'remove', hostIds: ['h1', 'h2'], removed: [] })
    expect(record.rows.map((r) => [r.label, r.hostname, r.port, r.protocol])).toEqual([
      ['app-01', '203.0.113.10', 22, 'ssh'],
      ['web-01', 'web-01.example.net', 3389, 'rdp']
    ])
    expect(createRemovalRecord({ pluginId: 'inv', pluginName: 'Inventory', note: null, targets: [targets[2]!], now: 5 })).toBeNull()
  })

  it('planRemovalAccept: chỉ dòng được tick, và mọi host phải VẪN thuộc plugin', () => {
    const record = createRemovalRecord({ pluginId: 'inv', pluginName: 'Inventory', note: null, targets, now: 5 })!
    expect(planRemovalAccept(record, [1, 0, 1], new Set(['h1', 'h2']))).toEqual({ ok: true, hostIds: ['h1', 'h2'], skipped: 0 })
    expect(planRemovalAccept(record, [1], new Set(['h1', 'h2']))).toEqual({ ok: true, hostIds: ['h2'], skipped: 1 })
    expect(planRemovalAccept(record, [], new Set(['h1']))).toEqual({ ok: false, reason: 'no-rows' })
    expect(planRemovalAccept(record, [2], new Set(['h1', 'h2']))).toEqual({ ok: false, reason: 'bad-row' })
    expect(planRemovalAccept(record, [0.5], new Set(['h1', 'h2']))).toEqual({ ok: false, reason: 'bad-row' })
    // h2 đã bị xoá tay / thêm lại bằng tay → không gỡ lặng lẽ một phần
    expect(planRemovalAccept(record, [0, 1], new Set(['h1']))).toEqual({ ok: false, reason: 'not-owned' })
  })

  it('normalize giữ đề xuất gỡ hợp lệ, bỏ bản ghi mạo danh hay lệch độ dài', () => {
    const removal = createRemovalRecord({ pluginId: 'inv', pluginName: 'Inventory', note: null, targets, now: 5, id: 'p_r' })!
    const add = createProposalRecord({ tokenId: 'plugin:inv', tokenName: 'Inventory', source: null, note: null, rows, now: 1, id: 'p_a', origin: 'plugin' })
    const out = normalizeStoredProposals([
      removal,
      add,
      { ...removal, id: 'p_bad_len', hostIds: ['h1'] },
      // token API không được mang kind remove / origin plugin
      { ...removal, id: 'p_api_remove', tokenId: 'token-1', origin: undefined }
    ])
    const byId = new Map(out.map((r) => [r.id, r]))
    expect(byId.get('p_r')).toMatchObject({ kind: 'remove', origin: 'plugin', hostIds: ['h1', 'h2'] })
    expect(byId.get('p_a')).toMatchObject({ origin: 'plugin' })
    expect(byId.has('p_bad_len')).toBe(false)
    expect(byId.has('p_api_remove')).toBe(false)
  })

  it('pluginProposalView không có địa chỉ', () => {
    const record = createRemovalRecord({ pluginId: 'inv', pluginName: 'Inventory', note: null, targets, now: 5, id: 'p_r' })!
    const view = pluginProposalView({ ...record, status: 'accepted', decidedAt: 9, removed: [{ id: 'h1', label: 'app-01' }], skipped: 1 })
    expect(view).toEqual({ id: 'p_r', kind: 'remove', status: 'accepted', total: 2, createdAt: 5, expiresAt: record.expiresAt, decidedAt: 9, added: [], removed: [{ id: 'h1', label: 'app-01' }], skipped: 1 })
    expect(JSON.stringify(view)).not.toContain('203.0.113.10')
  })
})

describe('mật khẩu plugin gửi kèm (đã mã hoá bằng DEK)', () => {
  const stored = (): StoredHostProposal => ({
    ...createProposalRecord({ tokenId: 'plugin:inv', tokenName: 'Inventory', source: null, note: null, rows, now: 1, id: 'p_s', origin: 'plugin' }),
    secrets: ['v1:aaa:bbb:ccc', null, null]
  })

  it('bind / unbind chỉ khớp đúng đề xuất + dòng', () => {
    const text = bindProposalSecret('p_s', 0, 'pw')
    expect(unbindProposalSecret('p_s', 0, text)).toBe('pw')
    expect(unbindProposalSecret('p_s', 1, text)).toBeNull()
    expect(unbindProposalSecret('p_other', 0, text)).toBeNull()
    expect(unbindProposalSecret('p_s', 0, null)).toBeNull()
    expect(unbindProposalSecret('p_s', 0, 'not json')).toBeNull()
  })

  it('publicProposal bỏ cả bản mã, chỉ để số dòng', () => {
    const out = publicProposal(stored())
    expect(out).not.toHaveProperty('secrets')
    expect(out.passwords).toBe(1)
    expect(JSON.stringify(out)).not.toContain('v1:aaa')
    expect(publicProposal(withoutSecrets(stored()))).not.toHaveProperty('passwords')
  })

  it('hết hạn thì bỏ mật khẩu; đọc file chỉ giữ mật khẩu của đề xuất plugin còn chờ', () => {
    const record = stored()
    expect(sweepProposals([record], record.expiresAt).records[0]).not.toHaveProperty('secrets')
    const [kept, api, decided, misaligned] = normalizeStoredProposals([
      record,
      { ...record, id: 'p_api', tokenId: 't1', origin: undefined },
      { ...record, id: 'p_done', status: 'rejected' },
      { ...record, id: 'p_mis', secrets: ['v1:aaa:bbb:ccc'] }
    ])
    expect(kept?.secrets).toEqual(['v1:aaa:bbb:ccc', null, null])
    expect(api).not.toHaveProperty('secrets')
    expect(decided).not.toHaveProperty('secrets')
    expect(misaligned).not.toHaveProperty('secrets')
  })

  it('planProposalAccept: dòng có mật khẩu dùng mật khẩu đó, thắng cách đăng nhập chung', () => {
    const plan = planProposalAccept(
      { rows },
      { rows: [0, 1, 2], groupId: null, useSuggestedGroups: false, auth: { type: 'key', keyId: 'k1' }, jumpHostId: null, passwords: ['pw0', null, 'pw2'] },
      ctx
    )
    expect(plan.ok && plan.hosts.map((h) => [h.label, h.authType, h.keyId ?? null, h.password ?? null])).toEqual([
      ['app-01', 'password', null, 'pw0'],
      ['app-02', 'key', 'k1', null],
      ['rdp', null, null, 'pw2']
    ])
  })
})
