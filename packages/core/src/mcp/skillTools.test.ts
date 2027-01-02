import { describe, expect, it, vi } from 'vitest'
import type { AgentSkillDetailDto, AgentSkillProposalDto, McpActivityDto } from '@infra/shared'
import { isMcpWorkTool } from '../dailyReport/aggregate'
import { MCP_SKILL_MAX_PENDING, MCP_SKILL_TOOLS, MCP_SKILL_TOOL_NAMES, type McpSkillStore } from './skillTools'
import { MCP_TOOLS, createMcpToolRunner, type McpBackend } from './tools'

/** Kỹ năng AI qua MCP: đọc và đề xuất. Không đường nào được ghi thẳng vào kho. */

const ctx = { client: 'claude-code 2.1.0' }
const BODY = ['## Procedure', '```sh', 'curl -sI http://127.0.0.1/server-status', 'ping -c1 203.0.113.10', 'ping -c1 db-01.example.com', 'ping -c1 203.0.113.11', '```'].join('\n')

const skill = (over: Partial<AgentSkillDetailDto> = {}): AgentSkillDetailDto => ({
  id: 's1',
  name: 'apache-slow',
  description: 'When Apache answers slowly.',
  category: 'web',
  body: BODY,
  version: 3,
  status: 'active',
  pinned: false,
  locked: false,
  origin: 'user',
  useCount: 0,
  lastUsedAt: null,
  createdAt: 1,
  updatedAt: 1,
  ...over
})

function setup(skills: AgentSkillDetailDto[] = [skill()], over: Partial<McpBackend> = {}) {
  const logs: McpActivityDto[] = []
  const queue: AgentSkillProposalDto[] = []
  const recordUse = vi.fn()
  const store: McpSkillStore = {
    listDetails: () => skills,
    findByName: (name) => skills.find((s) => s.name === name.toLowerCase()) ?? null,
    recordUse,
    proposals: () => [...queue],
    addProposal: ({ now, ...input }) => {
      // Như kho thật: thay đề xuất cũ của cùng skill / cùng tên
      const at = queue.findIndex((p) => (input.kind === 'update' ? p.skillId === input.skillId : p.kind === 'create' && p.draft.name === input.draft.name))
      if (at >= 0) queue.splice(at, 1)
      const added = { ...input, id: `p${queue.length}`, createdAt: now ?? 0 }
      queue.push(added)
      return added
    }
  }
  const backend: McpBackend = {
    vaultUnlocked: () => true,
    hosts: () => [{ id: 'h1', label: 'db-01', group: null, protocol: 'ssh', hostname: 'db-01.example.com' }],
    access: () => ({}),
    latestSample: () => undefined,
    events: () => [],
    inventory: () => [],
    approve: async () => true,
    exec: vi.fn(),
    log: (entry) => logs.push(entry),
    now: () => 7,
    skills: () => store,
    ...over
  }
  return { run: createMcpToolRunner(backend), logs, queue, recordUse, skills }
}

const create = (over: Record<string, unknown> = {}) => ({
  action: 'create',
  name: 'mysql-lag',
  description: 'When replication falls behind.',
  category: 'database',
  body: '## Procedure\n1. Check the replica.',
  reason: 'New procedure.',
  ...over
})
const update = (over: Record<string, unknown> = {}) => create({ action: 'update', name: 'apache-slow', base_version: 3, category: 'web', ...over })

describe('kỹ năng AI qua MCP', () => {
  it('chưa bật thì cả ba là công cụ lạ; không nằm trong danh sách mặc định; vault khoá thì từ chối', async () => {
    for (const off of [undefined, () => null]) {
      const { run } = setup([skill()], { skills: off })
      for (const name of MCP_SKILL_TOOL_NAMES) expect((await run(name, { name: 'apache-slow' }, ctx)).text).toBe(`Unknown tool: ${name}`)
    }
    expect(MCP_TOOLS.some((t) => MCP_SKILL_TOOL_NAMES.has(t.name))).toBe(false)
    expect(MCP_SKILL_TOOLS.map((t) => t.name)).toEqual([...MCP_SKILL_TOOL_NAMES])
    expect((await setup([skill()], { vaultUnlocked: () => false }).run('list_skills', {}, ctx)).text).toContain('locked')
    for (const name of MCP_SKILL_TOOL_NAMES) expect(isMcpWorkTool(name)).toBe(false)
  })

  it('list_skills: chỉ skill đang dùng, ghim trước, không có thân', async () => {
    const { run } = setup([skill(), skill({ id: 's2', name: 'zz-pinned', pinned: true, locked: true }), skill({ id: 's3', name: 'old', status: 'archived' })])
    const { text } = await run('list_skills', {}, ctx)
    expect(JSON.parse(text).map((s: { name: string }) => s.name)).toEqual(['zz-pinned', 'apache-slow'])
    expect(text).not.toContain('Procedure')
    expect(JSON.parse(text)[0]).toMatchObject({ locked: true, version: 3 })
  })

  it('skill_view: che địa chỉ nhưng giữ loopback, đếm lượt dùng; skill lưu trữ như không có', async () => {
    const { run, recordUse } = setup([skill(), skill({ id: 's3', name: 'old', status: 'archived' })])
    const { text } = await run('skill_view', { name: 'apache-slow' }, ctx)
    expect(text).toContain('version 3')
    expect(text).toContain('http://127.0.0.1/server-status')
    expect(text).toContain('ping -c1 [address-1]\nping -c1 [address-2]\nping -c1 [address-3]')
    expect(text).not.toMatch(/203\.0\.113|example\.com/)
    expect(recordUse).toHaveBeenCalledWith('s1', 7)
    expect((await run('skill_view', { name: 'old' }, ctx)).isError).toBe(true)
  })

  it('skill_view không trả skill cũ có chứa bí mật', async () => {
    const res = await setup([skill({ body: 'mysql --password=MARKER-PASS' })]).run('skill_view', { name: 'apache-slow' }, ctx)
    expect(res.isError).toBe(true)
    expect(res.text).not.toContain('MARKER')
  })

  it('sửa: phải đọc đúng phiên bản hiện tại trước; chỗ giữ địa chỉ được trả về giá trị thật', async () => {
    const { run, queue, skills } = setup()
    expect((await run('propose_skill', update(), ctx)).text).toContain('skill_view first')
    await run('skill_view', { name: 'apache-slow' }, ctx)
    // Client khác đọc không tính cho client này
    expect((await run('propose_skill', update(), { client: 'codex' })).isError).toBe(true)
    expect((await run('propose_skill', update({ base_version: 2 }), ctx)).isError).toBe(true)

    const ok = await run('propose_skill', update({ body: 'a [address-3] b [address-1] c [address-2]' }), ctx)
    expect(ok.isError).toBeUndefined()
    expect(queue).toHaveLength(1)
    expect(queue[0]).toMatchObject({ kind: 'update', skillId: 's1', baseVersion: 3, source: ctx.client, chatId: null, createdAt: 7 })
    expect(queue[0]!.draft.body).toBe('a 203.0.113.11 b 203.0.113.10 c db-01.example.com')
    // Kho không đổi
    expect(skills[0]).toMatchObject({ version: 3, body: BODY })

    // User sửa skill sau lúc AI đọc → phải đọc lại
    skills[0] = skill({ version: 4 })
    expect((await run('propose_skill', update(), ctx)).text).toContain('version 4')
    expect((await run('propose_skill', update({ base_version: 4 }), ctx)).isError).toBe(true)
  })

  it('từ chối: skill khoá, trùng tên, tên của skill lưu trữ, bí mật, chỗ giữ lạ, thiếu lý do', async () => {
    const { run, queue } = setup([skill({ locked: true }), skill({ id: 's3', name: 'old', status: 'archived' })])
    await run('skill_view', { name: 'apache-slow' }, ctx)
    const bad: Array<[Record<string, unknown>, string]> = [
      [update(), 'locked'],
      [create({ name: 'apache-slow' }), 'already exists'],
      [create({ name: 'old' }), 'archived'],
      [update({ name: 'old' }), 'No skill named'],
      [create({ body: 'mysql --password=MARKER-PASS' }), 'secrets'],
      [create({ body: 'ping [address-1]' }), '[address-1]'],
      [create({ reason: ' ' }), 'reason'],
      [create({ action: 'delete' }), 'action must be'],
      [create({ body: 5 }), 'required strings']
    ]
    for (const [args, why] of bad) {
      const res = await run('propose_skill', args, ctx)
      expect(res.isError, why).toBe(true)
      expect(res.text).toContain(why)
      expect(res.text).not.toContain('MARKER')
    }
    expect(queue).toHaveLength(0)
  })

  it('không đè đề xuất của trợ lý trong app; đề xuất lại của AI ngoài thì thay bản cũ; có trần chờ duyệt', async () => {
    const { run, queue } = setup([])
    const inApp: AgentSkillProposalDto = {
      id: 'mine', kind: 'create', skillId: null, baseVersion: null, reason: '', chatId: 'c1', createdAt: 1, findings: [],
      draft: { name: 'mysql-lag', description: 'd', category: 'database', body: 'b' }
    }
    queue.push(inApp)
    expect((await run('propose_skill', create(), ctx)).text).toContain('in-app assistant')
    expect(queue).toEqual([inApp])

    for (let i = 0; i < MCP_SKILL_MAX_PENDING; i++) expect((await run('propose_skill', create({ name: `topic-${i}` }), ctx)).isError).toBeUndefined()
    expect((await run('propose_skill', create({ name: 'one-more' }), ctx)).text).toContain('waiting for review')
    expect((await run('propose_skill', create({ name: 'topic-3' }), ctx)).text).toContain('replaced your earlier one')
    expect(queue).toHaveLength(MCP_SKILL_MAX_PENDING + 1)
  })

  it('nhật ký hoạt động (không mã hoá) không có tên hay nội dung skill', async () => {
    const { run, logs } = setup()
    await run('list_skills', {}, ctx)
    await run('skill_view', { name: 'apache-slow' }, ctx)
    await run('propose_skill', update(), ctx)
    expect(logs.map((l) => [l.tool, l.outcome, l.detail])).toEqual([
      ['list_skills', 'ok', undefined],
      ['skill_view', 'ok', undefined],
      ['propose_skill', 'ok', 'update']
    ])
    expect(JSON.stringify(logs)).not.toMatch(/apache|replication/)
  })
})
