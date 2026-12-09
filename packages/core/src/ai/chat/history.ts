import type { AiChatMessageDto } from '@infra/shared'

/**
 * Giữ cuộc trò chuyện vừa ngữ cảnh của model. Mỗi kết quả `run_command` có thể dài 20 000 ký tự
 * và một lượt chạy tới 16 bước, nên vài lượt hỏi đáp là đủ vượt giới hạn — model khi đó trả lỗi
 * (Claude, OpenAI) hoặc lặng lẽ cắt đầu (Ollama), mất luôn lời dặn.
 *
 * Thứ tự hy sinh: (1) rút ngắn kết quả công cụ CŨ, từ cũ nhất; (2) nếu vẫn quá thì bỏ hẳn các
 * tin cũ nhất. Không bao giờ đụng tới câu hỏi đang hỏi và bước mới nhất của lượt đang chạy —
 * đó là thứ model đang cần đọc.
 */

export const AI_CHAT_HISTORY_BUDGET_CHARS = 160_000
const TRIMMED_RESULT_CHARS = 1_500

function messageSize(message: AiChatMessageDto): number {
  if (message.role === 'user') return message.text.length + (message.context?.terminal?.length ?? 0)
  let size = 0
  for (const step of message.steps) {
    size += step.text.length
    for (const call of step.calls) size += JSON.stringify(call.args).length + (call.result?.length ?? 0)
  }
  return size
}

const total = (messages: readonly AiChatMessageDto[]): number => messages.reduce((sum, m) => sum + messageSize(m), 0)

export function compactForModel(messages: readonly AiChatMessageDto[], budget = AI_CHAT_HISTORY_BUDGET_CHARS): AiChatMessageDto[] {
  if (total(messages) <= budget) return [...messages]

  // Câu hỏi hiện tại = tin user cuối cùng; mọi thứ từ đó trở đi là lượt đang chạy
  let questionAt = messages.length - 1
  while (questionAt > 0 && messages[questionAt]!.role !== 'user') questionAt--

  const out: AiChatMessageDto[] = messages.map((m) => m)
  const lastIndex = out.length - 1

  // (1) Rút ngắn kết quả công cụ, từ tin cũ nhất. Bước cuối của tin cuối giữ nguyên.
  for (let i = 0; i < out.length && total(out) > budget; i++) {
    const message = out[i]!
    if (message.role !== 'assistant') continue
    out[i] = {
      ...message,
      steps: message.steps.map((step, s) => {
        if (i === lastIndex && s === message.steps.length - 1) return step
        return {
          ...step,
          calls: step.calls.map((call) =>
            call.result !== undefined && call.result.length > TRIMMED_RESULT_CHARS
              ? { ...call, result: `${call.result.slice(0, TRIMMED_RESULT_CHARS)}\n…(older output trimmed to save space)` }
              : call
          )
        }
      })
    }
  }

  // (2) Bỏ tin cũ nhất (theo cặp hỏi–đáp), không bao giờ bỏ câu hỏi hiện tại
  let start = 0
  while (start < questionAt && total(out.slice(start)) > budget) {
    start++
    // Bắt đầu phải là câu hỏi của user — không để một câu trả lời mồ côi đứng đầu
    while (start < questionAt && out[start]!.role !== 'user') start++
  }
  return out.slice(start)
}
