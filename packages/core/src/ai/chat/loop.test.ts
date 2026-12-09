import { describe, expect, it, vi } from 'vitest'
import type { AiChatAssistantMessageDto, AiChatMessageDto } from '@infra/shared'
import { runChatTurn, type RunChatTurnOptions } from './loop'
import type { ModelReply } from './providers'

const QUESTION: AiChatMessageDto[] = [{ role: 'user', text: 'load cao?', ts: 1 }]

const reply = (text: string, calls: ModelReply['calls'] = []): ModelReply => ({ text, calls, truncated: false })
const call = (id: string, command = 'uptime') => ({ id, name: 'run_command', args: { host_id: 'h1', command } })

/** Model giả trả lần lượt từng câu trong kịch bản; ghi lại mọi lần được gọi. */
function scripted(replies: ModelReply[]) {
  const seen: Array<{ messages: readonly AiChatMessageDto[]; noTools: boolean }> = []
  const callModel: RunChatTurnOptions['callModel'] = async (messages, opts) => {
    seen.push({ messages, noTools: opts.noTools })
    const next = replies.shift()
    if (!next) throw new Error('script ran out')
    return next
  }
  return { callModel, seen }
}

const okTool: RunChatTurnOptions['runTool'] = async (c) => ({ text: `ran ${String(c.args.command)}`, isError: false, outcome: 'ok' })

describe('runChatTurn', () => {
  it('model gọi công cụ → nhận kết quả → trả lời bằng chữ', async () => {
    const model = scripted([reply('Xem đã', [call('c1')]), reply('Load cao do httpd.')])
    const updates: AiChatAssistantMessageDto[] = []
    const result = await runChatTurn({ messages: QUESTION, ...model, runTool: okTool, maxSteps: 5, now: () => 42, onUpdate: (m) => updates.push(m) })

    expect(result).toEqual({
      role: 'assistant',
      ts: 42,
      steps: [
        { text: 'Xem đã', calls: [{ ...call('c1'), result: 'ran uptime', isError: false, outcome: 'ok' }] },
        { text: 'Load cao do httpd.', calls: [] }
      ]
    })
    // Lần gọi model thứ hai thấy câu hỏi + bước đầu kèm kết quả công cụ
    expect(model.seen[1]!.messages[0]).toEqual(QUESTION[0])
    const partial = model.seen[1]!.messages[1] as AiChatAssistantMessageDto
    expect(partial.steps[0]!.calls[0]!.result).toBe('ran uptime')
    // Giao diện thấy lời gọi lúc ĐANG chạy (chưa có kết quả), rồi lúc xong
    expect(updates[0]!.steps[0]!.calls[0]!.result).toBeUndefined()
    expect(updates[1]!.steps[0]!.calls[0]!.result).toBe('ran uptime')
    expect(updates[updates.length - 1]).toEqual(result)
  })

  it('bản gửi onUpdate là bản sao — sửa nó không ảnh hưởng lượt đang chạy', async () => {
    const model = scripted([reply('a', [call('c1')]), reply('done')])
    const result = await runChatTurn({
      messages: QUESTION,
      ...model,
      runTool: okTool,
      maxSteps: 5,
      onUpdate: (m) => {
        m.steps.length = 0
      }
    })
    expect(result.steps).toHaveLength(2)
  })

  it('bước cuối gọi model với noTools; model vẫn xin công cụ thì không chạy và đánh dấu hết lượt', async () => {
    const model = scripted([reply('1', [call('c1')]), reply('2', [call('c2')]), reply('3', [call('c3')])])
    const runTool = vi.fn(okTool)
    const result = await runChatTurn({ messages: QUESTION, ...model, runTool, maxSteps: 3 })

    expect(model.seen.map((s) => s.noTools)).toEqual([false, false, true])
    expect(runTool).toHaveBeenCalledTimes(2)
    expect(result.stepLimit).toBe(true)
    expect(result.steps[2]!.calls[0]).toMatchObject({ result: 'Not run: step limit reached.', isError: true, outcome: 'error' })
  })

  it('model lỗi → lượt dừng, giữ các bước đã có, ghi lỗi', async () => {
    const model = scripted([reply('xem', [call('c1')])])
    const result = await runChatTurn({ messages: QUESTION, ...model, runTool: okTool, maxSteps: 5 })
    expect(result.error).toBe('script ran out')
    expect(result.steps).toHaveLength(1)
    expect(result.stopped).toBeUndefined()
  })

  it('công cụ ném lỗi → thành kết quả lỗi cho model, lượt vẫn chạy tiếp', async () => {
    const model = scripted([reply('', [call('c1')]), reply('Không chạy được lệnh.')])
    const result = await runChatTurn({
      messages: QUESTION,
      ...model,
      runTool: async () => {
        throw new Error('boom')
      },
      maxSteps: 5
    })
    expect(result.steps[0]!.calls[0]).toMatchObject({ result: 'Tool failed: boom', isError: true, outcome: 'error' })
    expect(result.steps[1]!.text).toBe('Không chạy được lệnh.')
  })

  it('bấm Dừng giữa các công cụ: kết quả lệnh đang chạy bị bỏ, lệnh sau không chạy, không gọi model nữa', async () => {
    const controller = new AbortController()
    const model = scripted([reply('', [call('c1'), call('c2', 'df -h')]), reply('never')])
    const runTool = vi.fn(async (c: Parameters<RunChatTurnOptions['runTool']>[0]) => {
      controller.abort()
      return okTool(c)
    })
    const result = await runChatTurn({ messages: QUESTION, ...model, runTool, maxSteps: 5, signal: controller.signal })

    expect(runTool).toHaveBeenCalledTimes(1)
    // Dừng là trả lời ngay, không chờ công cụ — lệnh đang chạy ghi là bị dừng giữa chừng
    expect(result.steps[0]!.calls[0]).toMatchObject({ result: expect.stringMatching(/^Stopped by the user/), outcome: 'denied' })
    expect(result.steps[0]!.calls[1]).toMatchObject({ result: 'Not run: the user stopped the turn.', isError: true, outcome: 'denied' })
    expect(result.stopped).toBe(true)
    expect(model.seen).toHaveLength(1)
  })

  it('bấm Dừng lúc công cụ đang chạy → trả lời ngay, không chờ công cụ xong', async () => {
    const controller = new AbortController()
    const model = scripted([reply('', [call('c1')]), reply('never')])
    let finish: () => void = () => undefined
    const runTool: RunChatTurnOptions['runTool'] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ text: 'late', isError: false, outcome: 'ok' })
        // đang chờ hộp duyệt / lệnh dài → user bấm Dừng
        setTimeout(() => controller.abort(), 0)
      })
    const result = await runChatTurn({ messages: QUESTION, ...model, runTool, maxSteps: 5, signal: controller.signal })
    expect(result.steps[0]!.calls[0]).toMatchObject({ result: expect.stringMatching(/^Stopped by the user/), outcome: 'denied' })
    expect(result.stopped).toBe(true)
    finish() // công cụ xong muộn: không làm gì nữa
    expect(model.seen).toHaveLength(1)
  })

  it('bấm Dừng lúc model đang trả lời → dừng, không ghi thành lỗi', async () => {
    const controller = new AbortController()
    const result = await runChatTurn({
      messages: QUESTION,
      callModel: async () => {
        controller.abort()
        throw new Error('This operation was aborted')
      },
      runTool: okTool,
      maxSteps: 5,
      signal: controller.signal
    })
    expect(result.stopped).toBe(true)
    expect(result.error).toBeUndefined()
    expect(result.steps).toEqual([])
  })

  it('Dừng SAU khi lượt đã xong không đổi kết quả', async () => {
    const controller = new AbortController()
    const model = scripted([reply('xong')])
    const result = await runChatTurn({ messages: QUESTION, ...model, runTool: okTool, maxSteps: 5, signal: controller.signal })
    controller.abort()
    expect(result.stopped).toBeUndefined()
  })
})
