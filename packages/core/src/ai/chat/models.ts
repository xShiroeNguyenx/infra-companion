import type { AiModelOptionDto, AiProviderDto } from '@infra/shared'

/**
 * Danh sách model từ chính API key của user — thay cho việc đoán tên model. Tên model chết nhanh
 * (Gemini 2.0 Flash tắt 2026-06-01, gpt-4o-mini tắt 2027-01-14), nên ô Cài đặt cần thấy những gì
 * key ĐANG dùng được, kèm ngày tắt nếu nhà cung cấp có báo.
 *
 * Chỉ giữ model chat gọi được công cụ: bỏ embedding, TTS, ảnh, audio realtime… Lọc theo tên vì không
 * nhà cung cấp nào trả cờ "hỗ trợ function calling" trong danh sách.
 */

const LIST_TIMEOUT_MS = 15_000
/** Gemini / Claude phân trang — 5 trang là dư cho mọi tài khoản thật, chặn vòng lặp vô tận. */
const MAX_PAGES = 5

const OPENAI_OFFICIAL = 'https://api.openai.com/v1'
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'
const CLAUDE_BASE = 'https://api.anthropic.com/v1'
const OLLAMA_BASE = 'http://localhost:11434'

/** Không phải model chat (áp cho mọi provider, kể cả server tương thích OpenAI). */
const NOT_CHAT = /(embed|tts|whisper|dall-e|moderation|transcribe|imagen|veo|-image|image-|audio|realtime|native-audio|-live|aqa|robotics|computer-use)/i
/** Endpoint OpenAI chính thức: chỉ dòng chat; bỏ model chỉ có ở Responses API / completions cũ. */
const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/
const OPENAI_NOT_CHAT_COMPLETIONS = /(codex|search|deep-research|instruct|-pro\b)/

type Json = Record<string, unknown>
const asArray = (v: unknown): Json[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Json[]) : [])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** `shutdown_date` của OpenAI: số giây unix hoặc chuỗi ngày — chuẩn hoá về YYYY-MM-DD. */
function toDate(v: unknown): string | undefined {
  const ms = typeof v === 'number' ? v * 1000 : typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : undefined
}

/** Mới trước: `-latest` lên đầu, rồi so tên kiểu số (gemini-3.8 > gemini-3.6 > gemini-2.5). */
function byNewest(a: AiModelOptionDto, b: AiModelOptionDto): number {
  const la = a.id.endsWith('-latest') ? 0 : 1
  const lb = b.id.endsWith('-latest') ? 0 : 1
  return la - lb || b.id.localeCompare(a.id, 'en', { numeric: true })
}

/** Không mang trường rỗng: so sánh / hiển thị khỏi phải lo `label: undefined`. */
const option = (id: string, label?: string, shutdownDate?: string): AiModelOptionDto => ({
  id,
  ...(label ? { label } : {}),
  ...(shutdownDate ? { shutdownDate } : {})
})

function dedupe(list: AiModelOptionDto[]): AiModelOptionDto[] {
  const seen = new Set<string>()
  return list.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
}

/**
 * Một trang JSON danh sách model → các model chat còn dùng được. `today` (YYYY-MM-DD) để bỏ model
 * đã qua ngày tắt. `officialOpenAi`: base URL là api.openai.com (server tương thích OpenAI khác —
 * LM Studio, vLLM, OpenRouter — đặt tên tuỳ ý nên chỉ lọc phần chắc chắn không phải chat).
 */
export function parseAiModelList(
  provider: AiProviderDto,
  json: unknown,
  opts: { today: string; officialOpenAi?: boolean }
): AiModelOptionDto[] {
  const body = (json && typeof json === 'object' ? json : {}) as Json
  const out: AiModelOptionDto[] = []

  if (provider === 'gemini') {
    for (const m of asArray(body.models)) {
      const id = str(m.name)?.replace(/^models\//, '')
      const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : []
      if (!id || !id.startsWith('gemini') || NOT_CHAT.test(id) || !methods.includes('generateContent')) continue
      out.push(option(id, str(m.displayName)))
    }
  } else if (provider === 'claude') {
    for (const m of asArray(body.data)) {
      const id = str(m.id)
      if (!id || !id.startsWith('claude')) continue
      out.push(option(id, str(m.display_name)))
    }
  } else if (provider === 'openai') {
    for (const m of asArray(body.data)) {
      const id = str(m.id)
      if (!id || NOT_CHAT.test(id)) continue
      if (opts.officialOpenAi && (!OPENAI_CHAT.test(id) || OPENAI_NOT_CHAT_COMPLETIONS.test(id))) continue
      const shutdownDate = toDate(m.shutdown_date)
      if (shutdownDate && shutdownDate <= opts.today) continue
      out.push(option(id, undefined, shutdownDate))
    }
  } else {
    for (const m of asArray(body.models)) {
      const id = str(m.name) ?? str(m.model)
      if (!id || NOT_CHAT.test(id)) continue
      const details = (m.details && typeof m.details === 'object' ? m.details : {}) as Json
      out.push(option(id, str(details.parameter_size)))
    }
  }

  return dedupe(out).sort(byNewest)
}

async function getJson(label: string, url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<Json> {
  const timeout = AbortSignal.timeout(LIST_TIMEOUT_MS)
  const res = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  if (!res.ok) throw new Error(`${label} ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return (await res.json()) as Json
}

/** Gọi API danh sách model của nhà cung cấp. Key đi qua header, không bao giờ vào URL (URL hay lọt vào log). */
export async function listChatModels(
  config: { provider: AiProviderDto; baseUrl?: string; apiKey?: string },
  signal?: AbortSignal
): Promise<AiModelOptionDto[]> {
  const today = new Date().toISOString().slice(0, 10)
  const base = config.baseUrl?.trim().replace(/\/$/, '')
  const { provider } = config
  if (provider === 'codex') throw new Error('Codex models come from the Codex CLI, not from an API')
  if (provider !== 'ollama' && !config.apiKey) throw new Error(`${provider} API key is not set`)

  if (provider === 'openai') {
    const url = base || OPENAI_OFFICIAL
    const json = await getJson('OpenAI', `${url}/models`, { Authorization: `Bearer ${config.apiKey}` }, signal)
    return parseAiModelList('openai', json, { today, officialOpenAi: url === OPENAI_OFFICIAL })
  }

  if (provider === 'ollama') {
    return parseAiModelList('ollama', await getJson('Ollama', `${base || OLLAMA_BASE}/api/tags`, {}, signal), { today })
  }

  const all: AiModelOptionDto[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    let json: Json
    if (provider === 'gemini') {
      const q = new URLSearchParams({ pageSize: '1000' })
      if (cursor) q.set('pageToken', cursor)
      json = await getJson('Gemini', `${base || GEMINI_BASE}/models?${q}`, { 'x-goog-api-key': config.apiKey! }, signal)
      cursor = str(json.nextPageToken)
    } else {
      const q = new URLSearchParams({ limit: '1000' })
      if (cursor) q.set('after_id', cursor)
      json = await getJson('Claude', `${CLAUDE_BASE}/models?${q}`, { 'x-api-key': config.apiKey!, 'anthropic-version': '2023-06-01' }, signal)
      cursor = json.has_more === true ? str(json.last_id) : undefined
    }
    all.push(...parseAiModelList(provider, json, { today }))
    if (!cursor) break
  }
  return dedupe(all).sort(byNewest)
}
