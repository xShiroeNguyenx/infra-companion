import type { AiChatAssistantMessageDto, AiChatMessageDto, AiChatToolOutcome } from '@infra/shared'
import type { ModelCall, ModelReply } from './providers'

/**
 * Một lượt trả lời của trợ lý: gọi model → chạy các công cụ nó xin → đưa kết quả lại → lặp, tới khi
 * model trả lời bằng chữ (không xin công cụ nữa), hết số bước, user bấm Dừng, hoặc model lỗi.
 *
 * Không biết gì về nhà cung cấp hay SSH: `callModel` và `runTool` được truyền vào, nên test chạy
 * bằng model giả và công cụ giả.
 *
 * Bước CUỐI (`maxSteps`) gọi model với `noTools` — nó buộc phải viết kết luận từ những gì đã có,
 * thay vì lượt trả lời dừng cụt ở một lệnh đang chạy dở mà không ai giải thích.
 */
export interface RunChatTurnOptions {
  /** Cuộc trò chuyện, kết thúc bằng câu hỏi mới của user. */
  messages: readonly AiChatMessageDto[]
  callModel: (messages: readonly AiChatMessageDto[], opts: { noTools: boolean; signal?: AbortSignal }) => Promise<ModelReply>
  runTool: (call: ModelCall) => Promise<{ text: string; isError: boolean; outcome: AiChatToolOutcome }>
  maxSteps: number
  signal?: AbortSignal
  /** Gọi mỗi khi có bước mới hoặc một công cụ chạy xong — nhận BẢN SAO, sửa thoải mái. */
  onUpdate?: (message: AiChatAssistantMessageDto) => void
  now?: () => number
}

const STOPPED = 'Not run: the user stopped the turn.'
/** Lệnh đã gửi đi rồi mới bấm Dừng: có thể đã chạy trên server, chỉ là không ai chờ kết quả. */
const STOPPED_IN_FLIGHT = 'Stopped by the user before the result came back (the command may have run).'

function snapshot(message: AiChatAssistantMessageDto): AiChatAssistantMessageDto {
  return { ...message, steps: message.steps.map((s) => ({ ...s, calls: s.calls.map((c) => ({ ...c })) })) }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Bấm Dừng thì trả lời NGAY, không chờ công cụ đang chạy (lệnh SSH tới 30 giây, hộp duyệt tới 2
 * phút). Công cụ vẫn chạy nốt ở nền — lệnh chỉ-đọc, kết quả bị bỏ.
 */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined, onAbort: T): Promise<T> {
  if (!signal) return work
  if (signal.aborted) return Promise.resolve(onAbort)
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => resolve(onAbort)
    signal.addEventListener('abort', abort, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      }
    )
  })
}

export async function runChatTurn(o: RunChatTurnOptions): Promise<AiChatAssistantMessageDto> {
  const now = o.now ?? Date.now
  const message: AiChatAssistantMessageDto = { role: 'assistant', steps: [], ts: now() }
  const emit = (): void => o.onUpdate?.(snapshot(message))
  const aborted = (): boolean => o.signal?.aborted === true

  for (let index = 0; index < o.maxSteps; index++) {
    if (aborted()) {
      message.stopped = true
      break
    }
    const last = index === o.maxSteps - 1
    let reply: ModelReply
    try {
      reply = await o.callModel([...o.messages, snapshot(message)], { noTools: last, signal: o.signal })
    } catch (error) {
      if (aborted()) message.stopped = true
      else message.error = errorText(error)
      break
    }

    const step = {
      text: reply.text,
      calls: reply.calls.map((c) => ({ id: c.id, name: c.name, args: c.args })) as AiChatAssistantMessageDto['steps'][number]['calls'],
      ...(reply.native ? { native: reply.native } : {})
    }
    message.steps.push(step)
    emit()

    if (step.calls.length === 0) break
    if (last) {
      // Đã cấm công cụ mà model vẫn xin: không chạy, ghi rõ là hết lượt
      for (const call of step.calls) Object.assign(call, { result: 'Not run: step limit reached.', isError: true, outcome: 'error' })
      message.stepLimit = true
      emit()
      break
    }

    for (const call of step.calls) {
      if (aborted()) {
        Object.assign(call, { result: STOPPED, isError: true, outcome: 'denied' })
        continue
      }
      try {
        const r = await untilAborted(o.runTool(call), o.signal, { text: STOPPED_IN_FLIGHT, isError: true, outcome: 'denied' as const })
        Object.assign(call, { result: r.text, isError: r.isError, outcome: r.outcome })
      } catch (error) {
        Object.assign(call, { result: `Tool failed: ${errorText(error)}`, isError: true, outcome: 'error' })
      }
      emit()
    }
  }

  return snapshot(message)
}
