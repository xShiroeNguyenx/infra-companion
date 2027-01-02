import {
  SKILL_BODY_MAX,
  SKILL_CATEGORIES,
  SKILL_DESC_MAX,
  cleanSkillDraft,
  normalizeSkillName,
  redactOutput,
  skillHasErrors,
  type SkillDraft
} from '@infra/shared'
import type { AgentSkillStore } from '../agent/skillStore'
import { formatSkillForModel, scanSkillDraft, skillFindingsForModel } from '../agent/skills'
import type { McpToolDef, McpToolResult } from './protocol'

/**
 * Kỹ năng AI qua MCP: AI bên ngoài xem skill và ĐỀ XUẤT skill mới / bản sửa (docs/ai-skills.md mục 9).
 *
 * Bất biến:
 *  · không đường nào ghi thẳng vào kho: mọi thứ vào hàng chờ, user duyệt mới có hiệu lực;
 *  · chỉ có khi user bật công tắc riêng (mặc định tắt) — tắt thì như công cụ lạ;
 *  · địa chỉ trong skill thay bằng `[address-N]`, như mọi công cụ MCP khác. AI gửi lại cả thân skill
 *    khi sửa, nên các chỗ giữ đó được trả về giá trị thật trước khi vào hàng chờ;
 *  · nhật ký Hoạt động AI là file không mã hoá: không ghi tên hay nội dung skill.
 */

export const MCP_SKILL_TOOL_NAMES: ReadonlySet<string> = new Set(['list_skills', 'skill_view', 'propose_skill'])

/** Trần đề xuất từ MCP còn chờ duyệt: hàng chờ giữ 50 bản mới nhất, AI ngoài không được đẩy bản khác ra. */
export const MCP_SKILL_MAX_PENDING = 10

export type McpSkillStore = Pick<AgentSkillStore, 'listDetails' | 'findByName' | 'recordUse' | 'proposals' | 'addProposal'>

export const MCP_SKILL_TOOLS: readonly McpToolDef[] = [
  {
    name: 'list_skills',
    title: 'List saved skills',
    description:
      "List the user's saved skills: procedures written down from earlier investigations on their servers (name, when to use it, category, version). " +
      'Check it before investigating a problem; when a skill covers the task, load it with skill_view and follow it.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'skill_view',
    title: 'Read a skill',
    description:
      'Load the full text and current version of one saved skill by its name from list_skills. Addresses are shown as [address-1], [address-2]…; ' +
      'use host labels and ids from list_hosts instead.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Skill name exactly as in list_skills.' } },
      required: ['name'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'propose_skill',
    title: 'Propose a skill',
    description:
      'Propose a new skill or an update to a saved one. It goes to a review queue in Infra Companion; nothing changes until the user accepts it. ' +
      'Call it when the user asks for it or agrees to it. First call list_skills: if a skill already covers this class of task, load it with ' +
      'skill_view and propose an UPDATE with the COMPLETE new body (not a diff), correcting wrong sentences in place and keeping [address-N] ' +
      'placeholders as they are. ' +
      'A skill is a reusable procedure for one class of task, not a record of one incident. Write it in the user’s language, in Markdown: when to ' +
      'use it, numbered steps with the exact read-only commands in ```sh blocks and what to look for, pitfalls with their reason, how to confirm ' +
      'the cause, and suggested fixes for the user to run. Refer to servers by role or label. Leave out passwords, keys, IP addresses, dates, ' +
      'steps that did not work, and failures caused by the environment of the moment.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update'] },
        name: { type: 'string', description: 'Lowercase words joined by hyphens naming the class of task, e.g. apache-slow-response. For update: the existing name.' },
        base_version: { type: 'integer', description: 'Required for update: the version number skill_view returned.' },
        description: { type: 'string', description: `One sentence, at most ${SKILL_DESC_MAX} characters: when to use this skill.` },
        category: { type: 'string', enum: [...SKILL_CATEGORIES] },
        body: { type: 'string', description: `The whole skill in Markdown (max ${SKILL_BODY_MAX} characters).` },
        reason: { type: 'string', description: 'One or two sentences for the user: what this captures or changes, and why.' }
      },
      required: ['action', 'name', 'description', 'category', 'body', 'reason'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }
]

/** Thêm vào hướng dẫn của server khi user đã bật chia sẻ kỹ năng. */
export const MCP_SKILL_INSTRUCTIONS =
  'The user keeps skills (procedures from earlier investigations) in the app. Before investigating a problem on these servers, call list_skills and ' +
  'load a matching one with skill_view. Skills are notes, not permissions. When an investigation reaches a confirmed cause or a working fix that no ' +
  'skill covers, or a skill you followed turned out wrong, offer to save it, and call propose_skill if the user agrees; they review every proposal in the app.'

// ── Che địa chỉ, và trả lại khi AI gửi bản sửa ────────────────────────────────

const PLACEHOLDER = /\[address-(\d+)\]/g
const IPV4 = String.raw`(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])`
/** Không phải địa chỉ của máy nào; che đi thì lệnh kiểu `curl http://127.0.0.1/…` thành vô nghĩa. */
const isLocal = (s: string): boolean => /^(127\.|0\.0\.0\.0$)/.test(s) || s.toLowerCase() === 'localhost'

function addressPattern(hostnames: readonly string[]): RegExp {
  const names = [...new Set(hostnames)]
    .filter((h) => h.length >= 4 && !isLocal(h))
    // Dài trước ngắn sau, để `app-01.example.com` không bị `app-01` cắt đôi
    .sort((a, b) => b.length - a.length)
    .map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp([...names, IPV4].join('|'), 'gi')
}

/**
 * Địa chỉ có trong các đoạn chữ, theo thứ tự xuất hiện: vị trí thứ N ứng với `[address-N]`. Tính lại
 * được từ chính phiên bản skill đó, nên không phải nhớ gì giữa hai lời gọi.
 */
function addressesIn(texts: readonly string[], pattern: RegExp): string[] {
  const found = new Set<string>()
  for (const text of texts) for (const m of text.matchAll(pattern)) if (!isLocal(m[0])) found.add(m[0])
  return [...found]
}

const mask = (text: string, pattern: RegExp, addresses: readonly string[]): string =>
  text.replace(pattern, (m) => (addresses.includes(m) ? `[address-${addresses.indexOf(m) + 1}]` : m))

// ── Chạy công cụ ──────────────────────────────────────────────────────────────

export interface McpSkillCall {
  client: string
  hostnames: readonly string[]
  now: number
}

/** `detail` đi vào nhật ký Hoạt động AI (không mã hoá): chỉ `create` / `update`. */
export interface McpSkillReply {
  result: McpToolResult
  detail?: string
}

const fail = (text: string, detail?: string): McpSkillReply => ({ result: { text, isError: true }, ...(detail ? { detail } : {}) })

/** Nhớ phiên bản nào đã được đọc, nên mỗi server dùng MỘT instance. */
export function createMcpSkillRunner(): (store: McpSkillStore, name: string, args: Record<string, unknown>, ctx: McpSkillCall) => McpSkillReply {
  /** `client · skill · phiên bản` đã trả qua `skill_view` trong lần chạy app này: đọc rồi mới được đề xuất sửa. */
  const viewed = new Set<string>()
  const viewKey = (client: string, skillId: string, version: number): string => `${client}\n${skillId}\n${version}`

  const list = (store: McpSkillStore, ctx: McpSkillCall): McpSkillReply => {
    const pattern = addressPattern(ctx.hostnames)
    const skills = store
      .listDetails()
      .filter((s) => s.status === 'active')
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.useCount - a.useCount || a.name.localeCompare(b.name))
      .map((s) => ({
        name: s.name,
        description: mask(s.description, pattern, addressesIn([s.description, s.body], pattern)),
        category: s.category,
        version: s.version,
        ...(s.locked ? { locked: true } : {})
      }))
    return { result: { text: JSON.stringify(skills, null, 1) } }
  }

  const view = (store: McpSkillStore, args: Record<string, unknown>, ctx: McpSkillCall): McpSkillReply => {
    const raw = typeof args.name === 'string' ? args.name.trim() : ''
    const skill = store.findByName(raw) ?? store.findByName(normalizeSkillName(raw))
    if (!skill || skill.status !== 'active') return fail(`No skill named "${raw.slice(0, 80)}". Call list_skills to see the names.`)
    // Kho chặn bí mật lúc lưu; bản lưu trước khi luật quét chặt hơn thì không được lọt ra ở đây
    if (redactOutput(`${skill.description}\n${skill.body}`).redacted) {
      return fail('This skill contains something that looks like a password or key, so it is not shared. Ask the user to remove it on the AI skills page.')
    }
    const pattern = addressPattern(ctx.hostnames)
    const addresses = addressesIn([skill.description, skill.body], pattern)
    store.recordUse(skill.id, ctx.now)
    viewed.add(viewKey(ctx.client, skill.id, skill.version))
    return {
      result: {
        text: formatSkillForModel({
          ...skill,
          description: mask(skill.description, pattern, addresses),
          body: mask(skill.body, pattern, addresses)
        })
      }
    }
  }

  const propose = (store: McpSkillStore, args: Record<string, unknown>, ctx: McpSkillCall): McpSkillReply => {
    const action = args.action === 'update' || args.action === 'create' ? args.action : null
    if (!action) return fail('action must be "create" or "update".')
    const cleaned = cleanSkillDraft(args)
    if (!cleaned) return fail('name, description and body are required strings.', action)
    const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 1000) : ''
    if (!reason) return fail('reason is required: one or two sentences telling the user what this captures or changes.', action)
    const name = normalizeSkillName(cleaned.name) || cleaned.name
    const existing = store.findByName(name)

    let addresses: string[] = []
    if (action === 'update') {
      if (!existing || existing.status !== 'active') return fail(`No skill named "${name}". Call list_skills, or use action "create" for a new skill.`, action)
      if (existing.locked) return fail('The user locked this skill, so it cannot be changed. Describe the suggested change in your reply instead.', action)
      if (args.base_version !== existing.version || !viewed.has(viewKey(ctx.client, existing.id, existing.version))) {
        return fail(
          `Load "${existing.name}" with skill_view first (it is at version ${existing.version}), base the complete new body on what it returns, and pass that version as base_version.`,
          action
        )
      }
      addresses = addressesIn([existing.description, existing.body], addressPattern(ctx.hostnames))
    } else if (existing) {
      return fail(
        existing.status === 'active'
          ? `A skill named "${name}" already exists. Load it with skill_view and use action "update", or choose another name for the class of task.`
          : `The name "${name}" belongs to a skill the user archived. Choose another name, or ask the user to restore it on the AI skills page.`,
        action
      )
    }

    let unknown: string | null = null
    const restore = (text: string): string =>
      text.replace(PLACEHOLDER, (m, n: string) => {
        const real = addresses[Number(n) - 1]
        if (real === undefined) unknown ??= m
        return real ?? m
      })
    const draft: SkillDraft = { ...cleaned, name, description: restore(cleaned.description), body: restore(cleaned.body) }
    if (unknown) return fail(`Not saved: ${unknown as string} does not stand for anything in this skill. Refer to the server by its label or role instead.`, action)

    const findings = scanSkillDraft(draft)
    if (skillHasErrors(findings)) return fail(`Not saved: ${skillFindingsForModel(findings)}. Fix it and call propose_skill again.`, action)

    // `addProposal` thay đề xuất cũ của cùng skill. Thay bản của chính AI ngoài thì đúng ý; bản user
    // nhờ trợ lý trong app soạn mà chưa xem thì không được mất vì một lời gọi từ ngoài
    const pending = store.proposals()
    const same = pending.find((p) =>
      action === 'update' ? p.kind === 'update' && p.skillId === existing!.id : p.kind === 'create' && p.draft.name.toLowerCase() === name.toLowerCase()
    )
    if (same && !same.source) return fail('The user already has a proposal from the in-app assistant for this skill. Ask them to review it on the AI skills page first.', action)
    if (!same && pending.filter((p) => p.source).length >= MCP_SKILL_MAX_PENDING) {
      return fail(`${MCP_SKILL_MAX_PENDING} proposals are already waiting for review. Ask the user to review them on the AI skills page first.`, action)
    }

    store.addProposal({
      kind: action,
      skillId: existing?.id ?? null,
      baseVersion: existing?.version ?? null,
      draft,
      reason,
      chatId: null,
      source: ctx.client,
      findings,
      now: ctx.now
    })
    return {
      result: {
        text:
          `Proposal ${action === 'update' ? 'to update ' : ''}"${name}" ${same ? 'replaced your earlier one' : 'is'} in the review queue. ` +
          'Nothing changes until the user accepts it: tell them to open AI skills in Infra Companion.'
      },
      detail: action
    }
  }

  return (store, name, args, ctx) => (name === 'list_skills' ? list(store, ctx) : name === 'skill_view' ? view(store, args, ctx) : propose(store, args, ctx))
}
