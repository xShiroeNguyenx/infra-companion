import { ipcMain } from 'electron'
import {
  SKILL_VIEW_TOOL,
  SUGGEST_SKILL_TOOL,
  aiChatTools,
  aiChatSystemPrompt,
  callChatModel,
  compactForModel,
  createAiChatToolRunner,
  createSkillToolRunner,
  runChatTurn,
  scrubAddresses,
  scrubHostnames,
  type AiProvider
} from '@infra/core'
import {
  buildSkillIndex,
  effectiveAiModel,
  AI_CHAT_MAX_STEPS,
  AI_CHAT_TERMINAL_CHARS,
  IPC,
  chatForSave,
  chatScopeHostIds,
  cleanLogReportContext,
  cleanPluginChatContext,
  redactOutput,
  type AiChatAssistantMessageDto,
  type AiChatMessageDto,
  type AiChatSaveInput,
  type AiChatSendInput,
  type McpHostAccess
} from '@infra/shared'
import { notifySkillsChanged } from './aiSkills'
import { infraMapEnabled } from './infraMap'
import { mcpBackendWithAccess } from './mcp'
import { queryMetricHistory } from './monitor'
import { getVault, touchActivity } from './vault'

/**
 * Trợ lý AI trong app (gộp ✨ Trợ lý + 🩺 Chẩn đoán cũ) — phần main.
 *
 * Main không giữ cuộc trò chuyện: renderer gửi cả bản ghi mỗi lượt, main dựng lời dặn + phạm vi
 * host, chạy vòng gọi model ↔ công cụ, gửi ảnh chụp từng bước về, trả lượt trả lời cuối.
 *
 * Công cụ đi qua đúng đường của MCP server (bộ lọc chỉ-đọc, hộp duyệt, che bí mật, nhật ký Hoạt
 * động AI) nhưng với phạm vi host RIÊNG: host đang làm + host được ghim + host user nhắc tên —
 * không phải danh sách chia sẻ của trang MCP, và không cần MCP server đang bật.
 */

const LANGUAGES = ['vi', 'en', 'ja'] as const

/** Lượt đang chạy theo id cuộc trò chuyện — để nút Dừng tìm được. */
const running = new Map<string, AbortController>()

/**
 * Bản ghi từ renderer → chỉ giữ hình dạng hợp lệ, và che bí mật trong phần terminal đính kèm MỘT
 * LẦN NỮA ở đây: renderer đã che, nhưng đây là chỗ cuối cùng trước khi chữ rời máy.
 *
 * Kèm theo: xoá địa chỉ host (`hostnames` + IPv4) như mọi công cụ MCP đã làm — terminal hay có
 * "Connecting to …", banner đăng nhập có IP. AI chỉ cần tên host, không cần địa chỉ của nó.
 *
 * Báo cáo log đính kèm (cuộc trò chuyện đã lưu từ bản trước) cũng che bí mật lại, nhưng chỉ xoá
 * địa chỉ host đã lưu: IP khách trong báo cáo là thứ cuộc trò chuyện đó đang hỏi.
 */
export function sanitizeMessages(raw: unknown, hostnames: readonly string[] = []): AiChatMessageDto[] {
  if (!Array.isArray(raw)) return []
  const out: AiChatMessageDto[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const message = item as AiChatMessageDto
    if (message.role === 'user' && typeof message.text === 'string') {
      const ctx = message.context
      const hostLabel = typeof ctx?.hostLabel === 'string' && ctx.hostLabel ? ctx.hostLabel : undefined
      // Che trên cả đoạn rồi mới cắt: cắt trước có thể chặt đôi một khối khoá làm bộ lọc không nhận ra
      const terminal =
        typeof ctx?.terminal === 'string' && ctx.terminal.trim()
          ? scrubAddresses(redactOutput(ctx.terminal).text, hostnames).slice(-AI_CHAT_TERMINAL_CHARS)
          : undefined
      const report = cleanLogReportContext(ctx?.logReport)
      const logReport = report ? { title: report.title, brief: scrubHostnames(redactOutput(report.brief).text, hostnames) } : undefined
      const pluginCtx = cleanPluginChatContext(ctx?.plugin)
      const plugin = pluginCtx ? { ...pluginCtx, brief: scrubHostnames(redactOutput(pluginCtx.brief).text, hostnames) } : undefined
      out.push({
        role: 'user',
        text: message.text,
        ts: Number(message.ts) || 0,
        ...(hostLabel || terminal || logReport || plugin
          ? {
              context: {
                ...(hostLabel ? { hostLabel } : {}),
                ...(terminal ? { terminal } : {}),
                ...(logReport ? { logReport } : {}),
                ...(plugin ? { plugin } : {})
              }
            }
          : {})
      })
    } else if (message.role === 'assistant' && Array.isArray(message.steps)) {
      out.push({
        ...message,
        steps: message.steps.filter((s) => s && typeof s.text === 'string' && Array.isArray(s.calls))
      })
    }
  }
  return out
}

export function registerAiChatIpc(): void {
  ipcMain.handle(IPC.AI_CHAT_SEND, async (event, input: AiChatSendInput): Promise<AiChatAssistantMessageDto> => {
    touchActivity()
    const vault = getVault()
    const cfg = vault.getAiConfig()
    if (!cfg) throw new Error('AI is not configured')

    // Phạm vi tính ở MAIN từ câu user gõ — không nhận danh sách host "được phép" từ renderer
    let access: Record<string, McpHostAccess> = {}
    const backend = mcpBackendWithAccess(() => access)
    const hosts = backend.hosts()

    const chatId = String(input?.chatId ?? '')
    const messages = sanitizeMessages(input?.messages, hosts.map((h) => h.hostname))
    if (!chatId || messages[messages.length - 1]?.role !== 'user') throw new Error('Invalid chat request')
    const language = (LANGUAGES as readonly string[]).includes(input.language) ? input.language : 'vi'
    const currentHostId = typeof input.currentHostId === 'string' ? input.currentHostId : null
    const pinned = Array.isArray(input.pinnedHostIds) ? input.pinnedHostIds.filter((id): id is string => typeof id === 'string') : []

    const scope = chatScopeHostIds({ currentHostId, pinnedHostIds: pinned, messages, hosts })
    access = Object.fromEntries(scope.map((id) => [id, 'auto' as const]))

    const tzOffsetMin = -new Date().getTimezoneOffset()
    const byId = new Map(hosts.map((h) => [h.id, h]))
    // Kỹ năng AI: danh sách tên + mô tả vào lời dặn, thân skill model tự nạp bằng skill_view.
    // Kho hỏng / vault vừa khoá → trả lời như chưa có skill, không làm hỏng câu hỏi của user
    let skillIndex = { lines: [] as string[], omitted: 0 }
    try {
      skillIndex = buildSkillIndex(vault.agentSkills.list())
    } catch {
      /* không có skill lượt này */
    }
    const skillRunner = createSkillToolRunner(vault.agentSkills, { mode: 'chat', chatId })
    // suggest_skill có ở mọi lượt (gợi ý cả skill đầu tiên) — nó không ghi gì, chỉ làm renderer hiện nút
    const tools = [...aiChatTools({ infraMap: infraMapEnabled() }), ...(skillIndex.lines.length > 0 ? [SKILL_VIEW_TOOL] : []), SUGGEST_SKILL_TOOL]
    const system = aiChatSystemPrompt({
      hosts: scope.map((id) => {
        const h = byId.get(id)!
        return { id, label: h.label, group: h.group, protocol: h.protocol, current: id === currentHostId }
      }),
      language,
      now: Date.now(),
      tzOffsetMin,
      infraMap: infraMapEnabled(),
      skills: skillIndex
    })
    const runTool = createAiChatToolRunner({ ...backend, metricHistory: queryMetricHistory }, { tzOffsetMin })
    const config = {
      provider: cfg.provider as AiProvider,
      model: cfg.model,
      baseUrl: cfg.baseUrl || undefined,
      apiKey: vault.getAiApiKey()
    }

    // Lượt cũ của cùng cuộc trò chuyện còn chạy (gửi lại khi chưa xong) → dừng nó trước
    running.get(chatId)?.abort()
    const controller = new AbortController()
    running.set(chatId, controller)
    const sender = event.sender
    const onGone = (): void => controller.abort()
    sender.once('destroyed', onGone)
    const model = effectiveAiModel(config.provider, config.model)
    const send = (message: AiChatAssistantMessageDto, done: boolean): void => {
      if (!sender.isDestroyed()) sender.send(IPC.AI_CHAT_EVENT, { chatId, message: { ...message, model }, done })
    }

    try {
      const result = await runChatTurn({
        messages,
        callModel: (history, opts) =>
          callChatModel(config, { system, messages: compactForModel(history), tools, noTools: opts.noTools }, opts.signal),
        runTool: async (call) => {
          if (!skillRunner.names.has(call.name)) return runTool(call.name, call.args)
          const result = skillRunner.run(call.name, call.args)
          if (call.name === SKILL_VIEW_TOOL.name) notifySkillsChanged() // số lần dùng vừa tăng
          return result
        },
        maxSteps: AI_CHAT_MAX_STEPS,
        signal: controller.signal,
        onUpdate: (message) => send(message, false)
      })
      send(result, true)
      return { ...result, model }
    } finally {
      sender.removeListener('destroyed', onGone)
      if (running.get(chatId) === controller) running.delete(chatId)
    }
  })

  ipcMain.handle(IPC.AI_CHAT_CANCEL, (_e, chatId: unknown) => {
    if (typeof chatId === 'string') running.get(chatId)?.abort()
  })

  ipcMain.handle(IPC.AI_CHAT_SAVE, (_e, input: AiChatSaveInput) => {
    touchActivity()
    // Bỏ dạng gốc của model + cắt kết quả dài cả ở đây — không tin renderer đã làm
    getVault().saveAiChat({ ...input, messages: chatForSave(sanitizeMessages(input?.messages)) })
  })

  ipcMain.handle(IPC.AI_CHAT_LIST, () => {
    touchActivity()
    return getVault().listAiChats()
  })

  ipcMain.handle(IPC.AI_CHAT_GET, (_e, id: string) => {
    touchActivity()
    return getVault().getAiChat(String(id))
  })

  ipcMain.handle(IPC.AI_CHAT_DELETE, (_e, id: string) => {
    touchActivity()
    getVault().deleteAiChat(String(id))
  })
}
