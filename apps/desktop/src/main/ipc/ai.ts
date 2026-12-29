import { ipcMain } from 'electron'
import { AiService, listChatModels } from '@infra/core'
import {
  IPC,
  apiKeyHint,
  type AiAskResultDto,
  type AiConfigDto,
  type AiConfigInput,
  type AiListModelsInput,
  type AiModeDto,
  type AiModelOptionDto
} from '@infra/shared'
import { aiRuntimeConfig } from './aiRuntime'
import { listCodexTextModels } from './codex'
import { getVault, touchActivity } from './vault'

/** Trợ lý AI (F09): sinh lệnh / giải thích lệnh-lỗi bằng AI chọn trong Cài đặt AI. */
export function registerAiIpc(): void {
  const service = new AiService()

  ipcMain.handle(IPC.AI_GET_CONFIG, (): AiConfigDto | null => {
    touchActivity()
    const cfg = getVault().getAiConfig()
    if (!cfg) return null
    let hint: string | undefined
    try {
      // Giải key ở main chỉ để lấy 4 ký tự cuối; vault khoá thì thôi không hiện
      hint = cfg.hasApiKey ? apiKeyHint(getVault().getAiApiKey()) : undefined
    } catch {
      hint = undefined
    }
    return {
      provider: cfg.provider as AiConfigDto['provider'],
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      hasApiKey: cfg.hasApiKey,
      apiKeyHint: hint
    }
  })

  ipcMain.handle(IPC.AI_SET_CONFIG, (_e, input: AiConfigInput) => {
    touchActivity()
    getVault().setAiConfig(input)
  })

  ipcMain.handle(IPC.AI_ASK, async (_e, mode: AiModeDto, input: string, context?: string): Promise<AiAskResultDto> => {
    touchActivity()
    const cfg = aiRuntimeConfig()
    if (!cfg) throw new Error('Chưa cấu hình AI — mở Settings AI để chọn provider')
    const result = await service.ask(cfg, { mode, input, context })
    // Rỗng không phải lỗi nên không ai ném exception — ghi lại lý do để còn lần ra
    if (!result.text.trim()) console.warn(`[ai] empty answer (mode=${mode}, provider=${cfg.provider}, finish=${result.finish ?? 'none'})`)
    return { text: result.text, command: result.command, truncated: result.truncated, finish: result.finish }
  })

  /**
   * Danh sách model từ API của nhà cung cấp, cho ô Cài đặt. Key: cái user vừa gõ (chưa lưu), không
   * thì key đã lưu — nhưng key đã lưu CHỈ đi kèm khi provider + base URL trùng cấu hình đã lưu. Nếu
   * không chặn, renderer chỉ cần gửi một base URL lạ là main tự mang API key thật tới đó.
   */
  ipcMain.handle(IPC.AI_LIST_MODELS, async (_e, input: AiListModelsInput): Promise<AiModelOptionDto[]> => {
    touchActivity()
    if (input.provider === 'codex') return listCodexTextModels()
    const vault = getVault()
    const saved = vault.getAiConfig()
    const norm = (u: string | undefined): string => (u ?? '').trim().replace(/\/$/, '')
    const sameTarget = saved !== null && saved.provider === input.provider && norm(saved.baseUrl) === norm(input.baseUrl)
    const apiKey = input.apiKey?.trim() || (sameTarget ? vault.getAiApiKey() : undefined)
    if (input.provider !== 'ollama' && !apiKey) {
      throw new Error(saved?.hasApiKey && !sameTarget ? 'AI_LIST_NEED_KEY_FOR_TARGET' : 'AI_LIST_NEED_KEY')
    }
    return listChatModels({ provider: input.provider, baseUrl: input.baseUrl || undefined, apiKey })
  })

  // 🩺 Chẩn đoán cũ — đã gộp vào Trợ lý AI (ipc/aiChat.ts). Chỉ còn xem lại / xoá các phiên đã lưu.
  ipcMain.handle(IPC.AI_DIAGNOSE_LIST, (_e, limit?: number) => {
    touchActivity()
    return getVault().listDiagnoses(limit)
  })

  ipcMain.handle(IPC.AI_DIAGNOSE_GET, (_e, id: string) => {
    touchActivity()
    return getVault().getDiagnosis(id)
  })

  ipcMain.handle(IPC.AI_DIAGNOSE_DELETE, (_e, id: string) => {
    touchActivity()
    getVault().deleteDiagnosis(id)
  })
}
