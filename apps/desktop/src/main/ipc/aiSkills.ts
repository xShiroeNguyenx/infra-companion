import { BrowserWindow, ipcMain } from 'electron'
import {
  AgentSkillError,
  PROPOSE_SKILL_TOOL,
  SKILL_LEARN_MAX_STEPS,
  SKILL_VIEW_TOOL,
  callChatModel,
  chatDigest,
  compactForModel,
  createSkillToolRunner,
  runChatTurn,
  scanSkillDraft,
  skillLearnSystemPrompt,
  type AiProvider
} from '@infra/core'
import {
  IPC,
  buildSkillIndex,
  cleanSkillDraft,
  skillHasErrors,
  type AgentSkillDetailDto,
  type AgentSkillDto,
  type AgentSkillLearnInput,
  type AgentSkillLearnResultDto,
  type AgentSkillProposalDto,
  type AgentSkillSaveInput,
  type AgentSkillStatus,
  type AgentSkillVersionDto,
  type AiChatMessageDto,
  type SkillDraft,
  type SkillFinding
} from '@infra/shared'
import { sanitizeMessages } from './aiChat'
import { recordEvent } from './events'
import { mcpBackendWithAccess } from './mcp'
import { getVault, touchActivity } from './vault'

/**
 * Kỹ năng AI — phần main (docs/ai-skills.md).
 *
 * Mọi đường ghi đều quét bản nháp ở ĐÂY (`scanSkillDraft`), kể cả khi renderer đã quét: renderer
 * chỉ để hiện cảnh báo sớm, chỗ này mới là cổng. Bản nháp có lỗi (bí mật, ký tự ẩn, sai hình thức)
 * không bao giờ vào kho, kể cả khi user bấm chấp nhận.
 *
 * "Lưu thành skill" chạy một lượt model riêng: chỉ có `skill_view` + `propose_skill`, không công cụ
 * nào chạm tới server. Kết quả là ĐỀ XUẤT chờ user duyệt — không gì được áp dụng tự động.
 */

const LANGUAGES = ['vi', 'en', 'ja'] as const

/** Báo mọi cửa sổ: danh sách skill / đề xuất vừa đổi. */
export function notifySkillsChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(IPC.AI_SKILLS_CHANGED)
  }
}

function draftOrThrow(raw: unknown): SkillDraft {
  const draft = cleanSkillDraft(raw)
  if (!draft) throw new AgentSkillError('INVALID')
  if (skillHasErrors(scanSkillDraft(draft))) throw new AgentSkillError('INVALID')
  return draft
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Lượt học đang chạy theo cuộc trò chuyện — bấm hai lần không chạy hai lượt (tốn token gấp đôi). */
const learning = new Set<string>()

export function registerAiSkillsIpc(): void {
  const store = () => getVault().agentSkills

  ipcMain.handle(IPC.AI_SKILLS_LIST, (): AgentSkillDto[] => {
    touchActivity()
    return store().list()
  })

  ipcMain.handle(IPC.AI_SKILLS_GET, (_e, id: unknown): AgentSkillDetailDto | null => {
    touchActivity()
    return store().get(str(id))
  })

  ipcMain.handle(IPC.AI_SKILLS_SAVE, (_e, input: AgentSkillSaveInput): AgentSkillDetailDto => {
    touchActivity()
    const draft = draftOrThrow(input?.draft)
    const saved = store().save({
      ...(typeof input?.id === 'string' && input.id ? { id: input.id } : {}),
      draft,
      origin: 'user',
      note: typeof input?.note === 'string' ? input.note : null,
      ...(Number.isInteger(input?.expectedVersion) ? { expectedVersion: input.expectedVersion } : {})
    })
    notifySkillsChanged()
    return saved
  })

  ipcMain.handle(IPC.AI_SKILLS_SET_FLAGS, (_e, id: unknown, flags: unknown): AgentSkillDto => {
    touchActivity()
    const f = (flags && typeof flags === 'object' ? flags : {}) as Record<string, unknown>
    const status: AgentSkillStatus | undefined = f.status === 'active' || f.status === 'archived' ? f.status : undefined
    const saved = store().setFlags(str(id), {
      ...(typeof f.pinned === 'boolean' ? { pinned: f.pinned } : {}),
      ...(typeof f.locked === 'boolean' ? { locked: f.locked } : {}),
      ...(status ? { status } : {})
    })
    notifySkillsChanged()
    return saved
  })

  ipcMain.handle(IPC.AI_SKILLS_DELETE, (_e, id: unknown) => {
    touchActivity()
    store().delete(str(id))
    notifySkillsChanged()
  })

  ipcMain.handle(IPC.AI_SKILLS_VERSIONS, (_e, id: unknown): AgentSkillVersionDto[] => {
    touchActivity()
    return store().versions(str(id))
  })

  ipcMain.handle(IPC.AI_SKILLS_RESTORE, (_e, id: unknown, version: unknown): AgentSkillDetailDto => {
    touchActivity()
    if (!Number.isInteger(version)) throw new AgentSkillError('NOT_FOUND')
    const old = store()
      .versions(str(id))
      .find((v) => v.version === version)
    // Bản cũ lưu trước khi luật quét chặt hơn: vẫn phải qua cổng như mọi lần lưu
    if (old) draftOrThrow(old)
    const saved = store().restore(str(id), version as number)
    notifySkillsChanged()
    return saved
  })

  ipcMain.handle(IPC.AI_SKILLS_CHECK, (_e, raw: unknown): SkillFinding[] => {
    const draft = cleanSkillDraft(raw)
    return draft ? scanSkillDraft(draft) : [{ level: 'error', code: 'body', line: null, excerpt: null }]
  })

  ipcMain.handle(IPC.AI_SKILLS_PROPOSALS, (): AgentSkillProposalDto[] => {
    touchActivity()
    return store().proposals()
  })

  ipcMain.handle(IPC.AI_SKILLS_ACCEPT, (_e, id: unknown, edited: unknown): AgentSkillDetailDto => {
    touchActivity()
    const proposal = store().getProposal(str(id))
    if (!proposal) throw new AgentSkillError('NOT_FOUND')
    // Bản user sửa lại, hoặc bản AI viết — đằng nào cũng qua cổng quét lần nữa trước khi vào kho.
    // Chỉ truyền `edited` khi user thật sự sửa: kho dựa vào đó để bỏ qua kiểm "skill đã đổi"
    const draft = draftOrThrow(edited ?? proposal.draft)
    const saved = store().acceptProposal(proposal.id, edited ? draft : undefined)
    notifySkillsChanged()
    return saved
  })

  ipcMain.handle(IPC.AI_SKILLS_REJECT, (_e, id: unknown) => {
    touchActivity()
    store().deleteProposal(str(id))
    notifySkillsChanged()
  })

  ipcMain.handle(IPC.AI_SKILLS_LEARN, async (_e, input: AgentSkillLearnInput): Promise<AgentSkillLearnResultDto> => {
    touchActivity()
    const vault = getVault()
    const cfg = vault.getAiConfig()
    if (!cfg) throw new Error('AGENT_SKILL_NO_AI')
    const chatId = str(input?.chatId).slice(0, 100)
    if (!chatId) throw new Error('AGENT_SKILL_EMPTY_CHAT')

    // Host chỉ để đổi id → nhãn và xoá địa chỉ khỏi chữ — lượt học không có công cụ chạm server
    const hosts = mcpBackendWithAccess(() => ({})).hosts()
    const messages = sanitizeMessages(input?.messages, hosts.map((h) => h.hostname))
    if (!messages.some((m) => m.role === 'assistant' && m.steps.length > 0)) throw new Error('AGENT_SKILL_EMPTY_CHAT')
    const language = (LANGUAGES as readonly string[]).includes(input?.language) ? input.language : 'vi'
    if (learning.has(chatId)) throw new Error('AGENT_SKILL_BUSY')
    learning.add(chatId)

    try {
      const labelOf = new Map(hosts.map((h) => [h.id, h.label]))
      const request = str(input?.request).trim().slice(0, 1000)
      const digest = chatDigest(messages, { hostLabelOf: (id) => labelOf.get(id) })
      const question: AiChatMessageDto = {
        role: 'user',
        ts: Date.now(),
        text: [
          '## Conversation to learn from',
          digest,
          '',
          '## The user’s request',
          request || 'Save what this conversation taught as a skill — update an existing skill if one covers it.'
        ].join('\n')
      }
      const system = skillLearnSystemPrompt({ language, index: buildSkillIndex(vault.agentSkills.list()) })
      const runner = createSkillToolRunner(vault.agentSkills, { mode: 'learn', chatId })
      const config = { provider: cfg.provider as AiProvider, model: cfg.model, baseUrl: cfg.baseUrl || undefined, apiKey: vault.getAiApiKey() }

      const result = await runChatTurn({
        messages: [question],
        callModel: (history, opts) =>
          callChatModel(config, { system, messages: compactForModel(history), tools: [SKILL_VIEW_TOOL, PROPOSE_SKILL_TOOL], noTools: opts.noTools }, opts.signal),
        runTool: async (call) => runner.run(call.name, call.args),
        maxSteps: SKILL_LEARN_MAX_STEPS
      })

      if (runner.proposals.length > 0) {
        notifySkillsChanged()
        // events.db KHÔNG mã hoá: chỉ ghi số đề xuất, không ghi tên hay nội dung skill
        recordEvent({
          kind: 'info',
          source: 'app',
          severity: 'info',
          hostId: null,
          title: `AI soạn ${runner.proposals.length} đề xuất kỹ năng, chờ bạn duyệt`,
          detail: 'Mở Kỹ năng AI để xem thay đổi và chấp nhận hoặc bỏ. Không có gì được áp dụng khi chưa duyệt.'
        })
      }
      const text = result.steps
        .map((s) => s.text.trim())
        .filter(Boolean)
        .join('\n\n')
      return { text, proposals: runner.proposals, ...(result.error ? { error: result.error } : {}) }
    } finally {
      learning.delete(chatId)
    }
  })
}
