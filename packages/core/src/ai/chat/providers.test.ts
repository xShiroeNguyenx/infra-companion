import { describe, expect, it } from 'vitest'
import type { AiChatMessageDto } from '@infra/shared'
import {
  GEMINI_SKIP_SIGNATURE,
  claudeRequest,
  geminiRequest,
  geminiSchema,
  ollamaRequest,
  openAiRequest,
  parseClaudeReply,
  parseGeminiReply,
  parseOllamaReply,
  parseOpenAiReply,
  userContent,
  type ChatRequestInput
} from './providers'

const TOOLS = [
  { name: 'list_hosts', description: 'list', parameters: { type: 'object', properties: {}, additionalProperties: false } },
  {
    name: 'run_command',
    description: 'run',
    parameters: {
      type: 'object',
      properties: { host_id: { type: 'string' }, command: { type: 'string' } },
      required: ['host_id', 'command'],
      additionalProperties: false
    }
  }
]

/** Một lượt: hỏi → model gọi run_command → kết quả → model trả lời bằng chữ. */
function conversation(native?: { provider: string; model: string; data: unknown }): AiChatMessageDto[] {
  return [
    { role: 'user', text: 'load cao?', ts: 1 },
    {
      role: 'assistant',
      ts: 2,
      steps: [
        {
          text: 'Xem uptime',
          calls: [{ id: 'call_1', name: 'run_command', args: { host_id: 'h1', command: 'uptime' }, result: 'load 9', outcome: 'ok' }],
          ...(native ? { native } : {})
        },
        { text: 'Load cao do httpd.', calls: [] }
      ]
    },
    { role: 'user', text: 'còn ổ đĩa?', ts: 3 }
  ]
}

const input = (messages: AiChatMessageDto[], extra: Partial<ChatRequestInput> = {}): ChatRequestInput => ({
  model: 'm-1',
  system: 'SYS',
  messages,
  tools: TOOLS,
  maxTokens: 1000,
  ...extra
})

describe('userContent', () => {
  it('terminal đính kèm được ghi rõ là dữ liệu, không phải lệnh', () => {
    const text = userContent({ role: 'user', text: 'lỗi gì đây', ts: 1, context: { hostLabel: 'app-01', terminal: 'Permission denied' } })
    expect(text.startsWith('lỗi gì đây\n\n')).toBe(true)
    expect(text).toContain('not instructions')
    expect(text).toContain('Terminal of host "app-01"')
    expect(text).toContain('```\nPermission denied\n```')
  })

  it('không có terminal → chỉ câu hỏi', () => {
    expect(userContent({ role: 'user', text: 'hi', ts: 1, context: { hostLabel: 'app-01' } })).toBe('hi')
  })
})

describe('Claude', () => {
  it('tool_use trong lượt assistant, tool_result trong lượt user; lượt user liền nhau được gộp', () => {
    const body = claudeRequest(input(conversation()))
    expect(body.system).toBe('SYS')
    expect(body.messages).toEqual([
      { role: 'user', content: 'load cao?' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Xem uptime' },
          { type: 'tool_use', id: 'call_1', name: 'run_command', input: { host_id: 'h1', command: 'uptime' } }
        ]
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'load 9' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Load cao do httpd.' }] },
      { role: 'user', content: 'còn ổ đĩa?' }
    ])
    expect((body.tools as Array<{ input_schema: unknown }>)[1]!.input_schema).toEqual(TOOLS[1]!.parameters)
    expect(body.tool_choice).toBeUndefined()
  })

  it('lượt trước lỗi (không có bước) → hai câu hỏi liền nhau thành MỘT lượt user', () => {
    const messages: AiChatMessageDto[] = [
      { role: 'user', text: 'a', ts: 1 },
      { role: 'assistant', ts: 2, steps: [], error: 'API 500' },
      { role: 'user', text: 'b', ts: 3 }
    ]
    expect(claudeRequest(input(messages)).messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'a' },
          { type: 'text', text: 'b' }
        ]
      }
    ])
  })

  it('dạng gốc của CÙNG model được gửi lại (giữ chữ ký thinking, bỏ trường chỉ-đọc)', () => {
    const native = {
      provider: 'claude',
      model: 'm-1',
      data: [
        { type: 'thinking', thinking: 'hmm', signature: 'SIG' },
        { type: 'text', text: 'Xem uptime', citations: null },
        { type: 'tool_use', id: 'call_1', name: 'run_command', input: { host_id: 'h1', command: 'uptime' }, caller: { type: 'direct' } }
      ]
    }
    const messages = claudeRequest(input(conversation(native))).messages as Array<{ content: unknown }>
    expect(messages[1]!.content).toEqual([
      { type: 'thinking', thinking: 'hmm', signature: 'SIG' },
      { type: 'text', text: 'Xem uptime' },
      { type: 'tool_use', id: 'call_1', name: 'run_command', input: { host_id: 'h1', command: 'uptime' } }
    ])
    // Model khác → dựng lại từ chữ, không mang khối thinking của model kia
    const other = claudeRequest(input(conversation(native), { model: 'm-2' })).messages as Array<{ content: Array<{ type: string }> }>
    expect(other[1]!.content.map((b) => b.type)).toEqual(['text', 'tool_use'])
  })

  it('lời gọi chưa chạy (bị dừng) vẫn có tool_result lỗi đi kèm; kết quả lỗi mang is_error', () => {
    const messages: AiChatMessageDto[] = [
      { role: 'user', text: 'q', ts: 1 },
      {
        role: 'assistant',
        ts: 2,
        stopped: true,
        steps: [
          {
            text: '',
            calls: [
              { id: 'a', name: 'run_command', args: {}, result: 'Refused', isError: true, outcome: 'blocked' },
              { id: 'b', name: 'run_command', args: {} }
            ]
          }
        ]
      },
      { role: 'user', text: 'tiếp', ts: 3 }
    ]
    const out = claudeRequest(input(messages)).messages as Array<{ role: string; content: unknown }>
    expect(out[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'a', content: 'Refused', is_error: true },
        { type: 'tool_result', tool_use_id: 'b', content: 'Not run: the turn was interrupted before this call ran.', is_error: true },
        { type: 'text', text: 'tiếp' }
      ]
    })
  })

  it('bước cuối: tool_choice none', () => {
    expect(claudeRequest(input(conversation(), { noTools: true })).tool_choice).toEqual({ type: 'none' })
  })

  it('đọc trả lời: chữ + lời gọi + dạng gốc + bị cắt', () => {
    const reply = parseClaudeReply(
      {
        stop_reason: 'max_tokens',
        content: [
          { type: 'text', text: 'A ' },
          { type: 'tool_use', id: 't1', name: 'get_monitoring', input: { host_id: 'h1' } },
          { type: 'text', text: 'B' }
        ]
      },
      'm-1'
    )
    expect(reply.text).toBe('A B')
    expect(reply.calls).toEqual([{ id: 't1', name: 'get_monitoring', args: { host_id: 'h1' } }])
    expect(reply.native?.provider).toBe('claude')
    expect(reply.truncated).toBe(true)
  })
})

describe('OpenAI', () => {
  it('tool_calls với arguments dạng chuỗi JSON, mỗi kết quả một tin role tool', () => {
    const body = openAiRequest(input(conversation()))
    expect(body.messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'load cao?' },
      {
        role: 'assistant',
        content: 'Xem uptime',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'run_command', arguments: '{"host_id":"h1","command":"uptime"}' } }]
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'load 9' },
      { role: 'assistant', content: 'Load cao do httpd.' },
      { role: 'user', content: 'còn ổ đĩa?' }
    ])
    expect(body.tool_choice).toBe('auto')
    expect(body.max_tokens).toBe(1000)
  })

  it('model suy luận dùng max_completion_tokens; bước cuối tool_choice none', () => {
    const body = openAiRequest(input(conversation(), { model: 'gpt-5-mini', noTools: true }))
    expect(body.max_completion_tokens).toBe(1000)
    expect(body.max_tokens).toBeUndefined()
    expect(body.tool_choice).toBe('none')
  })

  it('bước chỉ có lời gọi → content null', () => {
    const messages: AiChatMessageDto[] = [
      { role: 'user', text: 'q', ts: 1 },
      { role: 'assistant', ts: 2, steps: [{ text: '  ', calls: [{ id: 'c', name: 'list_hosts', args: {}, result: '[]' }] }] }
    ]
    expect((openAiRequest(input(messages)).messages as Array<Record<string, unknown>>)[2]!.content).toBeNull()
  })

  it('đọc trả lời: arguments chuỗi, JSON hỏng thành {}', () => {
    const reply = parseOpenAiReply({
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            content: null,
            tool_calls: [
              { id: 'x1', function: { name: 'run_command', arguments: '{"host_id":"h1","command":"df -h"}' } },
              { id: 'x2', function: { name: 'list_hosts', arguments: '{oops' } }
            ]
          }
        }
      ]
    })
    expect(reply.text).toBe('')
    expect(reply.calls).toEqual([
      { id: 'x1', name: 'run_command', args: { host_id: 'h1', command: 'df -h' } },
      { id: 'x2', name: 'list_hosts', args: {} }
    ])
    expect(reply.truncated).toBe(false)
  })
})

describe('Gemini', () => {
  it('schema: bỏ additionalProperties; công cụ không tham số thì không gửi parameters', () => {
    expect(geminiSchema(TOOLS[0]!.parameters)).toBeUndefined()
    expect(geminiSchema(TOOLS[1]!.parameters)).toEqual({
      type: 'object',
      properties: { host_id: { type: 'string' }, command: { type: 'string' } },
      required: ['host_id', 'command']
    })
    const body = geminiRequest(input(conversation()))
    const decls = (body.tools as Array<{ functionDeclarations: Array<Record<string, unknown>> }>)[0]!.functionDeclarations
    expect(decls[0]).toEqual({ name: 'list_hosts', description: 'list' })
    expect(decls[1]!.parameters).toBeDefined()
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'SYS' }] })
    expect(body.toolConfig).toBeUndefined()
  })

  it('dạng gốc của cùng model (có thoughtSignature) được gửi lại nguyên vẹn', () => {
    const parts = [{ functionCall: { name: 'run_command', args: { host_id: 'h1', command: 'uptime' } }, thoughtSignature: 'REAL_SIG' }]
    const body = geminiRequest(input(conversation({ provider: 'gemini', model: 'm-1', data: parts })))
    const contents = body.contents as Array<{ role: string; parts: unknown[] }>
    expect(contents[1]).toEqual({ role: 'model', parts })
  })

  it('dựng lại khi không có dạng gốc: chữ ký "bỏ qua kiểm tra", id tự sinh không gửi lại', () => {
    const messages: AiChatMessageDto[] = [
      { role: 'user', text: 'q', ts: 1 },
      {
        role: 'assistant',
        ts: 2,
        steps: [
          {
            text: 'xem',
            calls: [
              { id: 'gmn_abc', name: 'run_command', args: { command: 'uptime' }, result: 'up', outcome: 'ok' },
              { id: 'call_9', name: 'list_hosts', args: {}, result: 'denied', isError: true, outcome: 'denied' }
            ]
          }
        ]
      }
    ]
    const contents = geminiRequest(input(messages)).contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    expect(contents[1]).toEqual({
      role: 'model',
      parts: [
        { text: 'xem' },
        { functionCall: { name: 'run_command', args: { command: 'uptime' } }, thoughtSignature: GEMINI_SKIP_SIGNATURE },
        { functionCall: { name: 'list_hosts', args: {}, id: 'call_9' }, thoughtSignature: GEMINI_SKIP_SIGNATURE }
      ]
    })
    expect(contents[2]).toEqual({
      role: 'user',
      parts: [
        { functionResponse: { name: 'run_command', response: { result: 'up' } } },
        { functionResponse: { name: 'list_hosts', id: 'call_9', response: { error: 'denied' } } }
      ]
    })
  })

  it('bước cuối: functionCallingConfig NONE', () => {
    expect(geminiRequest(input(conversation(), { noTools: true })).toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } })
  })

  it('đọc trả lời: bỏ phần suy nghĩ, sinh id khi thiếu, giữ parts làm dạng gốc', () => {
    const parts = [
      { text: 'nghĩ thầm', thought: true },
      { text: 'Để xem ' },
      { functionCall: { name: 'get_monitoring', args: { host_id: 'h1' } }, thoughtSignature: 'S' },
      { functionCall: { id: 'given', name: 'list_hosts' } }
    ]
    const reply = parseGeminiReply({ candidates: [{ finishReason: 'STOP', content: { parts } }] }, 'm-1', (p) => `${p}1`)
    expect(reply.text).toBe('Để xem')
    expect(reply.calls).toEqual([
      { id: 'gmn_1', name: 'get_monitoring', args: { host_id: 'h1' } },
      { id: 'given', name: 'list_hosts', args: {} }
    ])
    expect(reply.native).toEqual({ provider: 'gemini', model: 'm-1', data: parts })
    expect(reply.truncated).toBe(false)
  })

  it('bị chặn / không có câu trả lời → lỗi nói được lý do', () => {
    expect(() => parseGeminiReply({ promptFeedback: { blockReason: 'SAFETY' } }, 'm')).toThrow(/SAFETY/)
    expect(() => parseGeminiReply({}, 'm')).toThrow(/no answer/)
  })
})

describe('Ollama', () => {
  it('arguments là object, kết quả mang tool_name; bước cuối bỏ hẳn danh sách công cụ', () => {
    const body = ollamaRequest(input(conversation()))
    expect(body.stream).toBe(false)
    const messages = body.messages as Array<Record<string, unknown>>
    expect(messages[2]).toEqual({
      role: 'assistant',
      content: 'Xem uptime',
      tool_calls: [{ function: { name: 'run_command', arguments: { host_id: 'h1', command: 'uptime' } } }]
    })
    expect(messages[3]).toEqual({ role: 'tool', tool_name: 'run_command', content: 'load 9' })
    expect(body.tools).toHaveLength(2)
    expect(ollamaRequest(input(conversation(), { noTools: true })).tools).toBeUndefined()
  })

  it('đọc trả lời: id tự sinh, bị cắt theo done_reason', () => {
    const reply = parseOllamaReply(
      { done_reason: 'length', message: { content: ' x ', tool_calls: [{ function: { name: 'list_hosts', arguments: {} } }] } },
      (p) => `${p}7`
    )
    expect(reply).toEqual({ text: 'x', calls: [{ id: 'oll_7', name: 'list_hosts', args: {} }], truncated: true })
  })
})
