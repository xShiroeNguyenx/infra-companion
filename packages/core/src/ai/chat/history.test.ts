import { describe, expect, it } from 'vitest'
import type { AiChatMessageDto } from '@infra/shared'
import { compactForModel } from './history'

const user = (text: string): AiChatMessageDto => ({ role: 'user', text, ts: 1 })
const answer = (...results: string[]): AiChatMessageDto => ({
  role: 'assistant',
  ts: 2,
  steps: results.map((result, i) => ({ text: '', calls: [{ id: `c${i}`, name: 'run_command', args: {}, result }] }))
})
const resultOf = (m: AiChatMessageDto | undefined, step = 0): string | undefined =>
  m?.role === 'assistant' ? m.steps[step]?.calls[0]?.result : undefined

describe('compactForModel', () => {
  it('vừa ngân sách → giữ nguyên', () => {
    const messages = [user('a'), answer('x'.repeat(100)), user('b')]
    expect(compactForModel(messages, 1000)).toEqual(messages)
  })

  it('rút ngắn kết quả công cụ CŨ trước, câu hỏi giữ nguyên', () => {
    const messages = [user('q1'), answer('x'.repeat(5000)), user('q2')]
    const out = compactForModel(messages, 3000)
    expect(out).toHaveLength(3)
    expect(resultOf(out[1])!.length).toBeLessThan(1600)
    expect(resultOf(out[1])).toMatch(/older output trimmed/)
    // không sửa mảng gốc
    expect(resultOf(messages[1])!.length).toBe(5000)
  })

  it('bước mới nhất của lượt đang chạy không bị cắt; các bước trước của nó thì có', () => {
    const running = answer('a'.repeat(5000), 'b'.repeat(5000))
    const out = compactForModel([user('q'), running], 7000)
    expect(resultOf(out[1], 0)!.length).toBeLessThan(1600)
    expect(resultOf(out[1], 1)!.length).toBe(5000)
  })

  it('vẫn quá → bỏ cặp hỏi–đáp cũ nhất, tin đầu luôn là câu hỏi của user', () => {
    const big = 'x'.repeat(1400) // dưới ngưỡng cắt, nên chỉ bỏ được bằng cách bỏ tin
    const messages = [user('q1'), answer(big), user('q2'), answer(big), user('q3')]
    const out = compactForModel(messages, 2000)
    expect(out[0]).toEqual(user('q2'))
    expect(out[out.length - 1]).toEqual(user('q3'))
  })

  it('không bao giờ bỏ câu hỏi hiện tại dù một mình nó đã quá ngân sách', () => {
    const out = compactForModel([user('q1'), answer('x'), user('y'.repeat(5000))], 100)
    expect(out).toEqual([user('y'.repeat(5000))])
  })
})
