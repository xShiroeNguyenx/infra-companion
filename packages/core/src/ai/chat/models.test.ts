import { describe, expect, it } from 'vitest'
import { parseAiModelList } from './models'

const today = '2026-12-08'

describe('parseAiModelList — Gemini', () => {
  const json = {
    models: [
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/gemini-flash-latest', displayName: 'Gemini Flash Latest', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-live-2.5-flash', supportedGenerationMethods: ['bidiGenerateContent'] },
      { name: 'models/gemma-3-27b-it', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/imagen-4.0-generate-001', supportedGenerationMethods: ['predict'] }
    ]
  }

  it('chỉ giữ model chat gemini-* có generateContent, alias -latest lên đầu, mới trước', () => {
    expect(parseAiModelList('gemini', json, { today })).toEqual([
      { id: 'gemini-flash-latest', label: 'Gemini Flash Latest' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }
    ])
  })
})

describe('parseAiModelList — OpenAI', () => {
  const json = {
    data: [
      { id: 'gpt-4o-mini', shutdown_date: '2027-01-14' },
      { id: 'gpt-4o-mini-2024-07-18', shutdown_date: 1_799_884_800 },
      { id: 'gpt-5.6-terra' },
      { id: 'o4-mini' },
      { id: 'gpt-old', shutdown_date: '2026-06-01' },
      { id: 'text-embedding-3-small' },
      { id: 'gpt-4o-mini-tts' },
      { id: 'gpt-realtime' },
      { id: 'gpt-5-codex' },
      { id: 'gpt-5-pro' },
      { id: 'gpt-4o-search-preview' },
      { id: 'davinci-002' },
      { id: 'dall-e-3' },
      { id: 'whisper-1' }
    ]
  }

  it('endpoint chính thức: chỉ dòng chat completions, kèm ngày tắt, bỏ model đã qua ngày tắt', () => {
    expect(parseAiModelList('openai', json, { today, officialOpenAi: true })).toEqual([
      { id: 'o4-mini' },
      { id: 'gpt-5.6-terra' },
      { id: 'gpt-4o-mini-2024-07-18', shutdownDate: '2027-01-14' },
      { id: 'gpt-4o-mini', shutdownDate: '2027-01-14' }
    ])
  })

  it('server tương thích OpenAI (base URL khác): giữ tên lạ, chỉ bỏ thứ chắc chắn không phải chat', () => {
    const ids = parseAiModelList('openai', { data: [{ id: 'qwen2.5-coder-32b' }, { id: 'nomic-embed-text' }, { id: 'meta-llama/Llama-3.3-70B' }] }, { today }).map((m) => m.id)
    expect(ids).toEqual(['qwen2.5-coder-32b', 'meta-llama/Llama-3.3-70B'])
  })
})

describe('parseAiModelList — Claude / Ollama', () => {
  it('Claude: id + display_name', () => {
    expect(
      parseAiModelList('claude', { data: [{ id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', type: 'model' }, { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }] }, { today })
    ).toEqual([
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }
    ])
  })

  it('Ollama: tên model đã pull + cỡ, bỏ model embedding', () => {
    expect(
      parseAiModelList(
        'ollama',
        { models: [{ name: 'llama3.1:latest', details: { parameter_size: '8.0B' } }, { name: 'nomic-embed-text:latest', details: {} }, { name: 'qwen2.5:7b' }] },
        { today }
      )
    ).toEqual([{ id: 'qwen2.5:7b' }, { id: 'llama3.1:latest', label: '8.0B' }])
  })
})

describe('parseAiModelList — dữ liệu hỏng', () => {
  it('không ném lỗi với JSON lạ, chỉ trả danh sách rỗng', () => {
    expect(parseAiModelList('gemini', null, { today })).toEqual([])
    expect(parseAiModelList('openai', { data: 'x' }, { today })).toEqual([])
    expect(parseAiModelList('claude', { data: [null, 3, { id: 42 }] }, { today })).toEqual([])
    expect(parseAiModelList('ollama', [], { today })).toEqual([])
  })
})
