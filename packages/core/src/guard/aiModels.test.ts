import { describe, expect, it } from 'vitest'
import { AI_DEFAULT_MODEL, apiKeyHint, effectiveAiModel, isModelNotFoundError, suggestedModel, updateUnavailableModels } from '@infra/shared'

describe('effectiveAiModel', () => {
  it('ô model trống → mặc định của provider', () => {
    expect(effectiveAiModel('gemini', '')).toBe(AI_DEFAULT_MODEL.gemini)
    expect(effectiveAiModel('openai', '   ')).toBe(AI_DEFAULT_MODEL.openai)
    expect(effectiveAiModel('claude', undefined)).toBe(AI_DEFAULT_MODEL.claude)
  })

  it('mặc định cũ gemini-2.0-flash (đã bị tắt) → mặc định mới, vì bản cũ tự lưu nó vào cấu hình', () => {
    expect(effectiveAiModel('gemini', 'gemini-2.0-flash')).toBe(AI_DEFAULT_MODEL.gemini)
    expect(AI_DEFAULT_MODEL.gemini).not.toBe('gemini-2.0-flash')
  })

  it('tên user tự chọn thì giữ nguyên, kể cả họ hàng của mặc định cũ', () => {
    expect(effectiveAiModel('gemini', 'gemini-2.0-flash-lite')).toBe('gemini-2.0-flash-lite')
    expect(effectiveAiModel('gemini', ' gemini-3.5-flash ')).toBe('gemini-3.5-flash')
    // cùng tên nhưng khác provider: không phải mặc định cũ của provider đó
    expect(effectiveAiModel('ollama', 'gemini-2.0-flash')).toBe('gemini-2.0-flash')
  })
})

describe('isModelNotFoundError', () => {
  it('nhận lỗi "không có model" của cả 4 nhà cung cấp', () => {
    expect(
      isModelNotFoundError(
        'Gemini 404: {"error":{"code":404,"message":"models/gemini-2.0-flash is not found for API version v1beta, or is not supported for generateContent.","status":"NOT_FOUND"}}'
      )
    ).toBe(true)
    expect(isModelNotFoundError('Gemini 404: models/gemini-1.5-pro is no longer available to new users.')).toBe(true)
    expect(
      isModelNotFoundError('OpenAI 404: {\n  "error": {\n    "message": "The model `gpt-9` does not exist or you do not have access to it.",\n')
    ).toBe(true)
    expect(isModelNotFoundError('404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}')).toBe(true)
    expect(isModelNotFoundError('Ollama 404: {"error":"model \\"llama9\\" not found, try pulling it first"}')).toBe(true)
  })

  it('không nhận nhầm lỗi key sai, hết hạn mức hay mạng', () => {
    expect(isModelNotFoundError('Gemini 403: {"error":{"message":"API key not valid. Please pass a valid API key."}}')).toBe(false)
    expect(isModelNotFoundError('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')).toBe(false)
    expect(isModelNotFoundError('OpenAI 429: You exceeded your current quota, please check your plan and billing details.')).toBe(false)
    expect(isModelNotFoundError('fetch failed')).toBe(false)
    expect(isModelNotFoundError('Ollama model "phi" does not support tools. Pick one that does, for example llama3.1 or qwen2.5.')).toBe(false)
  })
})

describe('suggestedModel', () => {
  const gemini =
    'Gemini 404: { "error": { "code": 404, "message": "This model models/gemini-old is no longer available to new users. Please update your code to use models/gemini-new for the latest features and improvements. We recommend you to use the Interactions API (https://example.com)" } }'

  it('lấy model thay thế mà Gemini gợi ý', () => {
    expect(suggestedModel(gemini, 'gemini-old')).toBe('gemini-new')
  })

  it('nhận dạng tên trong dấu backtick', () => {
    expect(suggestedModel('404: The model `gpt-x` does not exist. Please use `gpt-y` instead.', 'gpt-x')).toBe('gpt-y')
  })

  it('không bắt nhầm "use the Interactions API", không gợi ý chính model đang dùng, bỏ qua lỗi khác', () => {
    expect(suggestedModel('Gemini 404: models/a is not found for API version v1beta. Use the Interactions API.', 'a')).toBeUndefined()
    expect(suggestedModel(gemini, 'gemini-new')).toBeUndefined()
    expect(suggestedModel('Gemini 403: API key not valid. Please use models/x', 'y')).toBeUndefined()
  })
})

describe('updateUnavailableModels', () => {
  it('thêm vào đầu, gỡ khi model chạy được, giữ nguyên object khi không đổi', () => {
    const a = updateUnavailableModels({}, 'gemini', 'x', false)
    expect(a).toEqual({ gemini: ['x'] })
    const b = updateUnavailableModels(a, 'gemini', 'y', false)
    expect(b.gemini).toEqual(['y', 'x'])
    expect(updateUnavailableModels(b, 'gemini', 'y', false)).toBe(b)
    expect(updateUnavailableModels(b, 'openai', 'y', true)).toBe(b)
    expect(updateUnavailableModels(b, 'gemini', 'x', true)).toEqual({ gemini: ['y'] })
  })

  it('giới hạn 20 model mỗi nhà cung cấp', () => {
    let m = {}
    for (let i = 0; i < 25; i++) m = updateUnavailableModels(m, 'openai', `m${i}`, false)
    expect((m as { openai: string[] }).openai).toHaveLength(20)
    expect((m as { openai: string[] }).openai[0]).toBe('m24')
  })
})

describe('apiKeyHint', () => {
  it('chỉ trả 4 ký tự cuối, key ngắn hoặc trống thì không hiện gì', () => {
    expect(apiKeyHint('sk-test-0000000000wxyz')).toBe('wxyz')
    expect(apiKeyHint('  sk-test-0000000000wxyz \n')).toBe('wxyz')
    expect(apiKeyHint('short-key')).toBeUndefined()
    expect(apiKeyHint('')).toBeUndefined()
    expect(apiKeyHint(undefined)).toBeUndefined()
  })
})
