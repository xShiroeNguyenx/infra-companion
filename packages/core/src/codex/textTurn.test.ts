import { describe, expect, test } from 'vitest'
import { initialThreadState, reduceAll } from './events'
import { codexErrorDetail, codexTextFailure, codexTextModel, codexTextThreadParams, codexTurnResult } from './textTurn'

describe('codexTextThreadParams', () => {
  const params = codexTextThreadParams({
    system: 'Write a report.',
    cwd: '/tmp/empty',
    config: { config: { model: 'm', mcp_servers: { 'infra-companion': { url: 'x' }, other: {} } } }
  })

  test('khoá mọi đường ra ngoài: chỉ đọc, không duyệt, không lưu phiên', () => {
    expect(params).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true, cwd: '/tmp/empty' })
  })

  test('tắt từng MCP server của user, cùng shell / apps / plugins / web', () => {
    expect(params['config']).toEqual({
      mcp_servers: { 'infra-companion': { enabled: false }, other: { enabled: false } },
      features: { shell_tool: false, apps: false, plugins: false },
      web_search: 'disabled',
      project_doc_max_bytes: 0
    })
  })

  test('config không đọc được vẫn ra phiên khoá', () => {
    for (const config of [null, undefined, 'x', { config: null }, { config: { mcp_servers: [] } }]) {
      const p = codexTextThreadParams({ system: 's', cwd: '/x', config })
      expect(p).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never', config: { mcp_servers: {}, features: { shell_tool: false } } })
    }
  })
})

describe('codexTextModel', () => {
  const entry = (id: string, efforts: string[], isDefault = false): unknown => ({
    id,
    isDefault,
    supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort }))
  })
  const using = (model?: string): unknown => ({ config: { model } })

  test('model của user dùng được → giữ nguyên, chỉ hạ mức suy luận', () => {
    const data = [entry('other', ['low'], true), entry('mine', ['medium', 'high'])]
    expect(codexTextModel(using('mine'), { data })).toEqual({ effort: 'medium' })
    expect(codexTextModel(using('mine'), { data: [entry('mine', ['high'])] })).toEqual({})
  })

  test('model của user không có trong danh sách → model mặc định của tài khoản', () => {
    const data = [entry('first', ['medium']), entry('main', ['low', 'high'], true)]
    expect(codexTextModel(using('too-new'), { data })).toEqual({ model: 'main', effort: 'low' })
    expect(codexTextModel(using('too-new'), { data: [entry('first', ['medium'])] })).toEqual({ model: 'first', effort: 'medium' })
  })

  test('user không đặt model → không ép model, theo mức của model mặc định', () => {
    expect(codexTextModel(using(), { data: [entry('main', ['low'], true)] })).toEqual({ effort: 'low' })
  })

  test('việc cần điều tra thì suy luận sâu hơn một bậc', () => {
    const data = [entry('main', ['low', 'medium', 'high'], true)]
    expect(codexTextModel(using('main'), { data }, { depth: 'normal' })).toEqual({ effort: 'medium' })
  })

  test('model chọn trong Cài đặt AI thắng, kể cả khi không có trong danh sách', () => {
    const data = [entry('main', ['low'], true), entry('mine', ['medium'])]
    expect(codexTextModel(using('main'), { data }, { model: 'mine', depth: 'light' })).toEqual({ model: 'mine', effort: 'medium' })
    expect(codexTextModel(using('main'), { data }, { model: 'typo', depth: 'light' })).toEqual({ model: 'typo' })
  })

  test('không đọc được danh sách → không đoán', () => {
    expect(codexTextModel(using('mine'), null)).toEqual({})
    expect(codexTextModel(null, { data: [] })).toEqual({})
  })
})

describe('codexErrorDetail', () => {
  test('lấy câu lỗi trong khối JSON của server, còn lại giữ nguyên', () => {
    expect(codexErrorDetail('{"type":"error","status":400,"error":{"message":"Bad\\n request."}}')).toBe('Bad request.')
    expect(codexErrorDetail('timeout')).toBe('timeout')
    expect(codexErrorDetail('x'.repeat(500))).toHaveLength(200)
  })
})

describe('codexTextFailure', () => {
  test('tách lỗi model và hết hạn mức khỏi lỗi khác', () => {
    expect(codexTextFailure("The 'x' model is not supported when using Codex with a ChatGPT account.")).toBe('model')
    expect(codexTextFailure("You've hit your usage limit. Try again later.")).toBe('limit')
    expect(codexTextFailure('timeout')).toBe('failed')
  })
})

describe('codexTurnResult', () => {
  const message = (id: string, text: string) => ({ method: 'item/completed', params: { item: { id, type: 'agentMessage', text } } })
  const done = { method: 'turn/completed', params: { turn: { id: 't', status: 'completed' } } }

  test('chưa xong thì null, xong thì lấy câu trả lời cuối', () => {
    const running = reduceAll(initialThreadState(), [{ method: 'turn/started', params: { turn: { id: 't' } } }, message('1', 'Để tôi xem.')])
    expect(codexTurnResult(running)).toBeNull()
    expect(codexTurnResult(reduceAll(running, [message('2', 'Kiểm tra app-01.'), done]))).toEqual({ ok: true, text: 'Kiểm tra app-01.' })
  })

  test('xong mà không có chữ → rỗng; lượt hỏng → kèm lý do', () => {
    expect(codexTurnResult(reduceAll(initialThreadState(), [done]))).toEqual({ ok: true, text: '' })
    const failed = { method: 'turn/completed', params: { turn: { id: 't', status: 'failed', error: { message: 'usage limit' } } } }
    expect(codexTurnResult(reduceAll(initialThreadState(), [failed]))).toEqual({ ok: false, error: 'usage limit' })
  })
})
