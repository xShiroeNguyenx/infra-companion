import type { AiProvider, AiRuntimeConfig } from '@infra/core'
import { askCodexText } from './codex'
import { getVault } from './vault'

/** Codex theo cấu hình Codex của user, bất kể Cài đặt AI đang chọn gì. */
export const CODEX_AI: AiRuntimeConfig = { provider: 'codex', model: '', codex: askCodexText }

/**
 * Cấu hình trong Cài đặt AI, sẵn sàng để gọi — MỘT chỗ dựng cho mọi tính năng hỏi AI (Trợ lý, giải thích
 * lỗi, plugin, học kỹ năng, báo cáo hằng ngày), để thêm nhà cung cấp là tính năng nào cũng dùng được.
 * `null` = chưa cấu hình. Khoá API giải ở đây và chỉ sống trong main.
 */
export function aiRuntimeConfig(): AiRuntimeConfig | null {
  const vault = getVault()
  const cfg = vault.getAiConfig()
  if (!cfg) return null
  if (cfg.provider === 'codex') return { ...CODEX_AI, model: cfg.model }
  return { provider: cfg.provider as AiProvider, model: cfg.model, baseUrl: cfg.baseUrl || undefined, apiKey: vault.getAiApiKey() }
}
