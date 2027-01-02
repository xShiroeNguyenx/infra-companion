import type { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, test } from 'vitest'
import { SKILL_PROPOSAL_CAP, SKILL_VERSION_CAP, type SkillDraft } from '@infra/shared'
import type { VaultService as VaultServiceType } from '../vault/VaultService'
import { vaultTemplate } from '../vault/testVaultTemplate'
import { AgentSkillError } from './skillStore'
import { createSkillToolRunner } from './skills'

/**
 * Kho kỹ năng AI trong vault (v28): phiên bản, tên trùng, ghi đè chậm, hàng chờ đề xuất, khoá.
 * Dựng vault mẫu một lần (argon2id), mỗi ca một bản sao riêng.
 */

let VaultService: typeof VaultServiceType | null = null
try {
  await import('node:sqlite')
  VaultService = (await import('../vault/VaultService')).VaultService
} catch {
  // node:sqlite không có trên runtime này → bỏ qua
}
const tpl = VaultService ? vaultTemplate(VaultService, 'skills') : null
afterAll(() => tpl?.dispose())

const draft = (over: Partial<SkillDraft> = {}): SkillDraft => ({
  name: 'apache-slow-response',
  description: 'Khi web Apache trả lời chậm.',
  category: 'web',
  body: '## Quy trình\n1. Xem load.\n```sh\nuptime\n```',
  ...over
})

const codeOf = (fn: () => unknown): string | null => {
  try {
    fn()
    return null
  } catch (error) {
    return error instanceof AgentSkillError ? error.code : `other: ${(error as Error).message}`
  }
}

const rawDb = (v: VaultServiceType): DatabaseSync => (v as unknown as { ensureDb(): DatabaseSync }).ensureDb()

describe.skipIf(VaultService === null)('AgentSkillStore (vault v28)', () => {
  test('tạo → phiên bản 1; sửa → phiên bản 2, lịch sử mới nhất trước kèm ghi chú', () => {
    const s = tpl!.make('versions').agentSkills
    const a = s.save({ draft: draft(), origin: 'user', now: 1 })
    expect(a).toMatchObject({ version: 1, status: 'active', pinned: false, locked: false, origin: 'user', useCount: 0, createdAt: 1 })
    const b = s.save({ id: a.id, draft: draft({ body: 'mới' }), origin: 'agent', note: 'thêm bước', now: 2 })
    expect(b).toMatchObject({ id: a.id, version: 2, body: 'mới', origin: 'agent', createdAt: 1, updatedAt: 2 })
    expect(s.versions(a.id).map((v) => [v.version, v.origin, v.note])).toEqual([
      [2, 'agent', 'thêm bước'],
      [1, 'user', null]
    ])
    expect(s.list()[0]).not.toHaveProperty('body')
  })

  test('tên, mô tả, thân được MÃ HOÁ — cột thường không có chữ của skill', () => {
    const v = tpl!.make('encrypted')
    v.agentSkills.save({ draft: draft({ body: 'MARKER-BODY-XYZ' }), origin: 'user' })
    const dump = JSON.stringify(rawDb(v).prepare('SELECT * FROM agent_skills').all()) + JSON.stringify(rawDb(v).prepare('SELECT * FROM agent_skill_versions').all())
    expect(dump).not.toContain('apache-slow-response')
    expect(dump).not.toContain('MARKER-BODY-XYZ')
  })

  test('tên trùng (không phân biệt hoa thường) bị từ chối, cả khi tạo lẫn khi đổi tên', () => {
    const s = tpl!.make('names').agentSkills
    s.save({ draft: draft(), origin: 'user' })
    const other = s.save({ draft: draft({ name: 'mysql-lag' }), origin: 'user' })
    expect(codeOf(() => s.save({ draft: draft(), origin: 'user' }))).toBe('NAME_TAKEN')
    expect(codeOf(() => s.save({ id: other.id, draft: draft(), origin: 'user' }))).toBe('NAME_TAKEN')
    expect(s.findByName('APACHE-Slow-Response ')?.name).toBe('apache-slow-response')
    // Giữ nguyên tên của chính nó thì được
    expect(s.save({ id: other.id, draft: draft({ name: 'mysql-lag', body: 'x' }), origin: 'user' }).version).toBe(2)
  })

  test('expectedVersion lệch (người khác vừa lưu) → CONFLICT, không ghi đè', () => {
    const s = tpl!.make('conflict').agentSkills
    const a = s.save({ draft: draft(), origin: 'user' })
    s.save({ id: a.id, draft: draft({ body: 'bản của tab khác' }), origin: 'user', expectedVersion: 1 })
    expect(codeOf(() => s.save({ id: a.id, draft: draft({ body: 'bản cũ' }), origin: 'user', expectedVersion: 1 }))).toBe('CONFLICT')
    expect(s.get(a.id)?.body).toBe('bản của tab khác')
    expect(codeOf(() => s.save({ id: 'missing', draft: draft(), origin: 'user' }))).toBe('NOT_FOUND')
  })

  test(`chỉ giữ ${SKILL_VERSION_CAP} phiên bản gần nhất`, () => {
    const s = tpl!.make('cap').agentSkills
    const a = s.save({ draft: draft(), origin: 'user' })
    for (let i = 2; i <= SKILL_VERSION_CAP + 5; i++) s.save({ id: a.id, draft: draft({ body: `v${i}` }), origin: 'user' })
    const vs = s.versions(a.id)
    expect(vs).toHaveLength(SKILL_VERSION_CAP)
    expect(vs[0]!.version).toBe(SKILL_VERSION_CAP + 5)
    expect(vs.at(-1)!.version).toBe(6)
  })

  test('khôi phục = phiên bản MỚI mang nội dung cũ, lịch sử không bị viết lại', () => {
    const s = tpl!.make('restore').agentSkills
    const a = s.save({ draft: draft({ body: 'gốc' }), origin: 'user' })
    s.save({ id: a.id, draft: draft({ body: 'AI sửa sai' }), origin: 'agent' })
    const r = s.restore(a.id, 1)
    expect(r).toMatchObject({ version: 3, body: 'gốc', origin: 'user' })
    expect(s.versions(a.id).map((v) => v.note)).toEqual(['restore v1', null, null])
    expect(codeOf(() => s.restore(a.id, 99))).toBe('NOT_FOUND')
  })

  test('cờ ghim / khoá / lưu trữ; đếm lượt dùng; xoá kéo theo lịch sử', () => {
    const v = tpl!.make('flags')
    const s = v.agentSkills
    const a = s.save({ draft: draft(), origin: 'user' })
    expect(s.setFlags(a.id, { pinned: true, locked: true, status: 'archived' })).toMatchObject({ pinned: true, locked: true, status: 'archived' })
    expect(s.setFlags(a.id, { pinned: false })).toMatchObject({ pinned: false, locked: true, status: 'archived' })
    s.recordUse(a.id, 50)
    s.recordUse(a.id, 60)
    expect(s.get(a.id)).toMatchObject({ useCount: 2, lastUsedAt: 60 })
    s.delete(a.id)
    expect(s.get(a.id)).toBeNull()
    const left = rawDb(v).prepare('SELECT COUNT(*) AS n FROM agent_skill_versions WHERE skill_id = ?').get(a.id) as { n: number }
    expect(left.n).toBe(0)
    expect(codeOf(() => s.setFlags(a.id, { pinned: true }))).toBe('NOT_FOUND')
  })

  test('đề xuất tạo mới: chấp nhận → skill phiên bản 1 origin agent, lý do thành ghi chú; hàng chờ rỗng', () => {
    const s = tpl!.make('accept-create').agentSkills
    const p = s.addProposal({ kind: 'create', skillId: null, baseVersion: null, draft: draft(), reason: 'Quy trình dùng được', chatId: 'c1', findings: [] })
    expect(s.proposals()).toHaveLength(1)
    expect(s.getProposal(p.id)).toMatchObject({ kind: 'create', chatId: 'c1', reason: 'Quy trình dùng được' })
    const saved = s.acceptProposal(p.id)
    expect(saved).toMatchObject({ version: 1, origin: 'agent', name: 'apache-slow-response' })
    expect(s.versions(saved.id)[0]!.note).toBe('Quy trình dùng được')
    expect(s.proposals()).toEqual([])
    expect(codeOf(() => s.acceptProposal(p.id))).toBe('NOT_FOUND')
  })

  test('chấp nhận kèm bản user sửa lại; bỏ đề xuất thì skill không đổi', () => {
    const s = tpl!.make('accept-edited').agentSkills
    const p = s.addProposal({ kind: 'create', skillId: null, baseVersion: null, draft: draft(), reason: '', chatId: null, findings: [] })
    expect(s.getProposal(p.id)?.source).toBeNull()
    expect(s.acceptProposal(p.id, draft({ body: 'user sửa' })).body).toBe('user sửa')
    const q = s.addProposal({ kind: 'create', skillId: null, baseVersion: null, draft: draft({ name: 'other-one' }), reason: '', chatId: null, source: 'claude-code', findings: [] })
    expect(s.getProposal(q.id)?.source).toBe('claude-code')
    s.deleteProposal(q.id)
    expect(s.proposals()).toEqual([])
    expect(s.findByName('other-one')).toBeNull()
  })

  test('đề xuất sửa: skill đổi sau lúc AI đọc → CONFLICT, đề xuất vẫn còn để user xem lại', () => {
    const s = tpl!.make('accept-conflict').agentSkills
    const a = s.save({ draft: draft(), origin: 'user' })
    const p = s.addProposal({ kind: 'update', skillId: a.id, baseVersion: 1, draft: draft({ body: 'AI' }), reason: '', chatId: null, findings: [] })
    s.save({ id: a.id, draft: draft({ body: 'user sửa tay' }), origin: 'user' })
    expect(codeOf(() => s.acceptProposal(p.id))).toBe('CONFLICT')
    expect(s.get(a.id)?.body).toBe('user sửa tay')
    expect(s.getProposal(p.id)).not.toBeNull()
    // User tự gộp tay (bản đã sửa) thì chấp nhận được
    expect(s.acceptProposal(p.id, draft({ body: 'user sửa tay + phần AI' }))).toMatchObject({ version: 3, body: 'user sửa tay + phần AI' })
  })

  test('khoá: AI không đề xuất sửa được, nhưng đề xuất có sẵn thì user vẫn chấp nhận được', () => {
    const s = tpl!.make('locked').agentSkills
    const a = s.save({ draft: draft(), origin: 'user' })
    const p = s.addProposal({ kind: 'update', skillId: a.id, baseVersion: 1, draft: draft({ body: 'AI' }), reason: '', chatId: null, findings: [] })
    s.setFlags(a.id, { locked: true })
    expect(codeOf(() => s.addProposal({ kind: 'update', skillId: a.id, baseVersion: 1, draft: draft(), reason: '', chatId: null, findings: [] }))).toBe('LOCKED')
    expect(s.acceptProposal(p.id)).toMatchObject({ version: 2, body: 'AI', locked: true })
    expect(codeOf(() => s.addProposal({ kind: 'update', skillId: 'nope', baseVersion: 1, draft: draft(), reason: '', chatId: null, findings: [] }))).toBe('NOT_FOUND')
  })

  test('đề xuất mới cho cùng skill / cùng tên thay đề xuất cũ; trần hàng chờ', () => {
    const s = tpl!.make('replace').agentSkills
    const a = s.save({ draft: draft(), origin: 'user' })
    const base = { reason: '', chatId: null, findings: [] }
    s.addProposal({ ...base, kind: 'update', skillId: a.id, baseVersion: 1, draft: draft({ body: '1' }), now: 1 })
    s.addProposal({ ...base, kind: 'update', skillId: a.id, baseVersion: 1, draft: draft({ body: '2' }), now: 2 })
    s.addProposal({ ...base, kind: 'create', skillId: null, baseVersion: null, draft: draft({ name: 'New-One' }), now: 3 })
    s.addProposal({ ...base, kind: 'create', skillId: null, baseVersion: null, draft: draft({ name: 'new-one', body: 'b' }), now: 4 })
    expect(s.proposals().map((p) => [p.kind, p.draft.body])).toEqual([
      ['create', 'b'],
      ['update', '2']
    ])
    for (let i = 0; i < SKILL_PROPOSAL_CAP + 3; i++) {
      s.addProposal({ ...base, kind: 'create', skillId: null, baseVersion: null, draft: draft({ name: `n-${i}` }), now: 10 + i })
    }
    const list = s.proposals()
    expect(list).toHaveLength(SKILL_PROPOSAL_CAP)
    expect(list[0]!.draft.name).toBe(`n-${SKILL_PROPOSAL_CAP + 2}`)
  })

  test('đi trọn đường: model đọc skill → đề xuất sửa → user chấp nhận; lượt chat đếm lượt dùng', () => {
    const s = tpl!.make('runner').agentSkills
    s.save({ draft: draft(), origin: 'user' })
    const learn = createSkillToolRunner(s, { mode: 'learn', chatId: 'c9' })
    learn.run('skill_view', { name: 'apache-slow-response' })
    const out = learn.run('propose_skill', { action: 'update', ...draft({ body: `${draft().body}\n\n## Bẫy\nĐừng tin load trung bình 15 phút.` }), reason: 'Thêm bẫy' })
    expect(out.isError).toBe(false)
    const [p] = s.proposals()
    expect(p).toMatchObject({ kind: 'update', baseVersion: 1, chatId: 'c9' })
    expect(s.acceptProposal(p!.id)).toMatchObject({ version: 2, origin: 'agent' })

    const chat = createSkillToolRunner(s, { mode: 'chat', chatId: 'c10' })
    chat.run('skill_view', { name: 'apache-slow-response' })
    expect(s.findByName('apache-slow-response')?.useCount).toBe(1)
  })

  test('vault khoá thì kho không đọc được (DEK lấy lúc gọi, không giữ bản sao)', () => {
    const v = tpl!.make('locked-vault')
    v.agentSkills.save({ draft: draft(), origin: 'user' })
    v.lock()
    expect(() => v.agentSkills.list()).toThrow()
  })
})
