import type { AiProviderDto } from './types'

/**
 * Model mặc định khi user để trống ô model — MỘT nguồn cho cả renderer (chữ gợi ý), `AiService` và
 * Trợ lý gọi công cụ.
 *
 * Tên model chết rất nhanh: `gemini-2.0-flash` (mặc định cũ) bị Google tắt ngày 2026-06-01, từ đó
 * mọi câu hỏi của người để trống ô model đều trả 404. Gemini nên dùng **alias** `gemini-flash-latest`
 * — Google tự trỏ nó sang bản Flash đang chạy, báo trước 2 tuần khi đổi. OpenAI và Anthropic không
 * có alias kiểu đó cho chat, nên tên cố định ở đây chỉ là điểm xuất phát: Cài đặt có nút tải danh
 * sách model thật từ API key của user.
 */
export const AI_DEFAULT_MODEL: Record<AiProviderDto, string> = {
  claude: 'claude-opus-4-8',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-flash-latest',
  ollama: 'llama3.1',
  // Trống = model trong cấu hình Codex, không dùng được thì model mặc định của tài khoản (`codexTextModel`)
  codex: ''
}

/**
 * Mặc định CŨ của chính app đã bị nhà cung cấp tắt. Bản cũ lưu luôn chữ gợi ý vào cấu hình khi user
 * để trống, nên người chưa từng chọn model vẫn đang có giá trị chết này trong vault.
 */
const RETIRED_DEFAULTS: Partial<Record<AiProviderDto, readonly string[]>> = {
  gemini: ['gemini-2.0-flash']
}

/** Model thật sẽ gọi: trống hoặc là mặc định cũ đã bị tắt → mặc định hiện tại. Tên user tự gõ giữ nguyên. */
export function effectiveAiModel(provider: AiProviderDto, model: string | undefined | null): string {
  const m = (model ?? '').trim()
  if (!m || RETIRED_DEFAULTS[provider]?.includes(m)) return AI_DEFAULT_MODEL[provider]
  return m
}

/** Một model trong danh sách tải từ nhà cung cấp. */
export interface AiModelOptionDto {
  id: string
  /** Tên hiển thị nếu nhà cung cấp có (Claude, Gemini) hoặc cỡ model (Ollama). */
  label?: string
  /** Ngày nhà cung cấp sẽ tắt model (YYYY-MM-DD), nếu API có báo. */
  shutdownDate?: string
}

export interface AiListModelsInput {
  provider: AiProviderDto
  baseUrl: string
  /** Key vừa gõ trong ô Cài đặt (chưa lưu). Trống = dùng key đã lưu, chỉ khi provider + base URL khớp cấu hình đã lưu. */
  apiKey?: string
}

/**
 * Lỗi kiểu "model này không có": tên gõ sai hoặc đã bị nhà cung cấp tắt. Đủ hẹp để không nhận nhầm
 * lỗi key sai (401/403) hay hết hạn mức (429) — những lỗi đó cách sửa khác.
 *  - Gemini:  `404 … models/x is not found for API version v1beta` / `… is no longer available`
 *  - OpenAI:  `404 … The model \`x\` does not exist or you do not have access to it`
 *  - Claude:  `404 {"type":"not_found_error","message":"model: x"}`
 *  - Ollama:  `404 … model "x" not found, try pulling it first`
 */
export function isModelNotFoundError(message: string): boolean {
  if (/\b(401|403|429)\b/.test(message)) return false
  return /not_found_error|model[^\n]{0,80}(not found|does not exist|no longer available)|(not found|no longer available)[^\n]{0,40}model/i.test(
    message
  )
}

/**
 * Model thay thế mà chính lời báo lỗi gợi ý, vd Gemini: `models/gemini-x is no longer available to new
 * users. Please update your code to use models/gemini-y`. Chỉ nhận dạng `use models/<id>` và
 * ``use `<id>` `` — đủ hẹp để không bắt nhầm câu kiểu "use the Interactions API". Trùng model đang
 * dùng thì bỏ (gợi ý chính nó chẳng giúp gì).
 */
export function suggestedModel(message: string, current?: string): string | undefined {
  if (!isModelNotFoundError(message)) return undefined
  const m = /\buse\s+(?:models\/([A-Za-z0-9][\w.-]*[A-Za-z0-9])|`([A-Za-z0-9][\w.-]*[A-Za-z0-9])`)/i.exec(message)
  const id = m?.[1] ?? m?.[2]
  return id && id !== current ? id : undefined
}

/** Model mỗi nhà cung cấp đã trả lỗi "không dùng được" với key của user (nhớ ở renderer). */
export type AiUnavailableModels = Partial<Record<AiProviderDto, string[]>>

const UNAVAILABLE_MAX = 20

/**
 * Cập nhật danh sách model hỏng: `ok=false` → thêm vào đầu (tối đa 20/nhà cung cấp), `ok=true` → gỡ
 * ra (nhà cung cấp mở lại, hoặc user đổi key). Trả lại CHÍNH object cũ nếu không có gì đổi, để nơi
 * gọi biết khỏi ghi lại.
 */
export function updateUnavailableModels(
  map: AiUnavailableModels,
  provider: AiProviderDto,
  model: string,
  ok: boolean
): AiUnavailableModels {
  const list = map[provider] ?? []
  const has = list.includes(model)
  if (ok ? !has : has) return map
  const next = ok ? list.filter((m) => m !== model) : [model, ...list].slice(0, UNAVAILABLE_MAX)
  return { ...map, [provider]: next }
}

/**
 * 4 ký tự cuối của API key để user biết đang dùng key nào (kiểu OpenAI/Stripe/GitHub hiện "…abcd").
 * Key ngắn hơn 12 ký tự thì không hiện: khi đó 4 ký tự đã là một phần đáng kể của key.
 * Đây là đường DUY NHẤT để một mẩu key ra khỏi main — giá trị thật vẫn chỉ giải ở main.
 */
export function apiKeyHint(key: string | undefined | null): string | undefined {
  const k = (key ?? '').trim()
  return k.length >= 12 ? k.slice(-4) : undefined
}
