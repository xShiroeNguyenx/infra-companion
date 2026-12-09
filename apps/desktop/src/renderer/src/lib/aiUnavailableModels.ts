import { updateUnavailableModels, type AiProviderDto, type AiUnavailableModels } from '@infra/shared'

/**
 * Model đã trả lỗi "không dùng được" với key của user. API danh sách model KHÔNG báo điều này (vd
 * Gemini vẫn liệt kê model đã đóng với người dùng mới), nên app tự nhớ từ lỗi thật của chat rồi đánh
 * dấu trong danh sách ở Cài đặt AI. Chỉ là tên model — không có gì bí mật.
 */
const KEY = 'infra.ai.unavailableModels'

export function loadUnavailableModels(): AiUnavailableModels {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: AiUnavailableModels = {}
    for (const [p, list] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(list)) out[p as AiProviderDto] = list.filter((m): m is string => typeof m === 'string')
    }
    return out
  } catch {
    return {}
  }
}

/** Ghi lại kết quả một lượt chat: `ok=false` khi model trả lỗi "không dùng được". */
export function noteModelResult(provider: AiProviderDto, model: string, ok: boolean): void {
  const before = loadUnavailableModels()
  const after = updateUnavailableModels(before, provider, model, ok)
  if (after !== before) localStorage.setItem(KEY, JSON.stringify(after))
}
