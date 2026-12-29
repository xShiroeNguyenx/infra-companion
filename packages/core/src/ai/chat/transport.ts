import Anthropic from '@anthropic-ai/sdk'
import { effectiveAiModel } from '@infra/shared'
import { codexOf, type AiRuntimeConfig } from '../AiService'
import { codexChatRequest, parseCodexReply } from './codex'
import {
  claudeRequest,
  defaultIdMaker,
  geminiRequest,
  ollamaRequest,
  openAiRequest,
  parseClaudeReply,
  parseGeminiReply,
  parseOllamaReply,
  parseOpenAiReply,
  type ChatRequestInput,
  type ModelReply
} from './providers'

/** Một lần gọi model (không phải cả lượt). Model suy luận lâu + câu trả lời dài → rộng tay hơn `ask`. */
export const AI_CHAT_REQUEST_TIMEOUT_MS = 120_000
/**
 * Trần token đầu ra mỗi lần gọi. Model "suy nghĩ" (Gemini 2.5+, o-series, gpt-5) tính cả phần suy
 * nghĩ vào trần này — đặt thấp thì câu trả lời rỗng hoặc cụt. Chỉ trả tiền cho token thật sinh ra.
 */
export const AI_CHAT_MAX_TOKENS = 8192

function withTimeout(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(AI_CHAT_REQUEST_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function postJson(label: string, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: withTimeout(signal)
  })
  if (!res.ok) throw new Error(`${label} ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return res.json()
}

/** Gọi model của cấu hình AI đang dùng với danh sách công cụ, trả lời dạng trung lập. */
export async function callChatModel(
  config: AiRuntimeConfig,
  input: Omit<ChatRequestInput, 'model' | 'maxTokens'>,
  signal?: AbortSignal
): Promise<ModelReply> {
  const model = effectiveAiModel(config.provider, config.model)
  const req: ChatRequestInput = { ...input, model, maxTokens: AI_CHAT_MAX_TOKENS }

  if (config.provider === 'codex') {
    // Giới hạn giờ nằm ở phía chạy Codex: chỉ nó mới tắt được tiến trình CLI
    const answer = await codexOf(config)({ ...codexChatRequest(req), model: model || undefined, depth: 'normal', signal })
    return parseCodexReply(answer, defaultIdMaker)
  }

  if (config.provider === 'claude') {
    if (!config.apiKey) throw new Error('Claude API key is not set')
    const client = new Anthropic({ apiKey: config.apiKey, timeout: AI_CHAT_REQUEST_TIMEOUT_MS })
    const response = await client.messages.create(claudeRequest(req) as unknown as Anthropic.MessageCreateParamsNonStreaming, { signal })
    return parseClaudeReply(response, model)
  }

  if (config.provider === 'openai') {
    if (!config.apiKey) throw new Error('OpenAI API key is not set')
    const base = config.baseUrl?.replace(/\/$/, '') || 'https://api.openai.com/v1'
    return parseOpenAiReply(await postJson('OpenAI', `${base}/chat/completions`, { Authorization: `Bearer ${config.apiKey}` }, openAiRequest(req), signal))
  }

  if (config.provider === 'gemini') {
    if (!config.apiKey) throw new Error('Gemini API key is not set')
    const base = config.baseUrl?.replace(/\/$/, '') || 'https://generativelanguage.googleapis.com/v1beta'
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent`
    return parseGeminiReply(await postJson('Gemini', url, { 'x-goog-api-key': config.apiKey }, geminiRequest(req), signal), model)
  }

  const base = config.baseUrl?.replace(/\/$/, '') || 'http://localhost:11434'
  try {
    return parseOllamaReply(await postJson('Ollama', `${base}/api/chat`, {}, ollamaRequest(req), signal))
  } catch (error) {
    // Model không hỗ trợ gọi công cụ: nói rõ cách sửa thay vì dán nguyên JSON lỗi
    if (error instanceof Error && /does not support tools/i.test(error.message)) {
      throw new Error(`Ollama model "${model}" does not support tools. Pick one that does, for example llama3.1 or qwen2.5.`)
    }
    throw error
  }
}
