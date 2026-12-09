import { describe, expect, it } from 'vitest'
import { chatCommands, questionBefore, splitConclusion, type AiChatMessageDto, type AiChatStepDto } from '@infra/shared'

const run = (id: string, command: string, host = 'h1', extra: Record<string, unknown> = {}) => ({
  id,
  name: 'run_command',
  args: { host_id: host, command },
  result: 'out',
  outcome: 'ok' as const,
  ...extra
})

const convo: AiChatMessageDto[] = [
  { role: 'user', text: 'app-01 chậm', ts: 1 },
  {
    role: 'assistant',
    ts: 2,
    steps: [
      { text: 'Xem trước.', calls: [{ id: 'm', name: 'get_monitoring', args: {}, result: '{}' }, run('a', 'uptime')] },
      { text: '', calls: [run('b', 'df -h'), run('c', 'uptime')] },
      { text: 'Kết luận: ổ đầy.', calls: [] }
    ]
  },
  { role: 'user', text: 'còn web-01?', ts: 3 },
  {
    role: 'assistant',
    ts: 4,
    steps: [{ text: '', calls: [run('d', 'df -h', 'h2'), run('e', 'systemctl restart nginx', 'h2', { outcome: 'blocked' }), run('f', 'free -m', 'h2', { result: undefined })] }]
  }
]

describe('chatCommands', () => {
  it('mới nhất trước, chỉ run_command, bỏ trùng cùng lệnh + cùng host', () => {
    expect(chatCommands(convo).map((c) => `${c.hostId}:${c.command}:${c.outcome}`)).toEqual([
      'h2:free -m:running',
      'h2:systemctl restart nginx:blocked',
      'h2:df -h:ok',
      'h1:uptime:ok',
      'h1:df -h:ok'
    ])
  })

  it('giới hạn số dòng', () => {
    expect(chatCommands(convo, 2)).toHaveLength(2)
  })

  it('mang thời điểm của câu trả lời chứa lệnh', () => {
    expect(chatCommands(convo).find((c) => c.command === 'uptime')?.ts).toBe(2)
  })
})

describe('splitConclusion', () => {
  const step = (text: string, n = 0): AiChatStepDto => ({ text, calls: Array.from({ length: n }, (_, i) => run(`x${i}`, 'ls')) })

  it('bước cuối chỉ có chữ, sau các bước gọi công cụ → là kết luận', () => {
    const r = splitConclusion([step('xem', 1), step('Kết luận')])
    expect(r.conclusion).toBe('Kết luận')
    expect(r.work).toHaveLength(1)
  })

  it('trả lời thẳng không dùng công cụ → không tách kết luận', () => {
    expect(splitConclusion([step('Chào bạn')]).conclusion).toBeNull()
  })

  it('bước cuối còn gọi công cụ (đang chạy / bị dừng) hoặc rỗng → chưa có kết luận', () => {
    expect(splitConclusion([step('xem', 1), step('tiếp', 1)]).conclusion).toBeNull()
    expect(splitConclusion([step('xem', 1), step('  ')]).conclusion).toBeNull()
    expect(splitConclusion([]).conclusion).toBeNull()
  })
})

describe('questionBefore', () => {
  it('câu hỏi gần nhất trước tin nhắn', () => {
    expect(questionBefore(convo, 1)).toBe('app-01 chậm')
    expect(questionBefore(convo, 3)).toBe('còn web-01?')
    expect(questionBefore(convo, 0)).toBeNull()
  })
})
