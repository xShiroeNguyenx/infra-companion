import type { AiDiagnoseDetailDto } from './types'

/**
 * Trợ lý AI trong app (gộp ✨ Trợ lý + 🩺 Chẩn đoán cũ) — kiểu dữ liệu dùng chung main ↔ renderer
 * và các hàm thuần quanh nó.
 *
 * Bản ghi cuộc trò chuyện là **trung lập với nhà cung cấp**: một lượt trả lời của AI là danh sách
 * bước, mỗi bước = chữ model viết + các lời gọi công cụ kèm kết quả. Main dựng lại tin nhắn đúng
 * khuôn của Claude / OpenAI / Gemini / Ollama từ đây mỗi lần gọi (`packages/core/src/ai/chat`).
 */

/** Kết cục một lời gọi công cụ — cùng bộ giá trị với nhật ký hoạt động MCP. */
export type AiChatToolOutcome = 'ok' | 'error' | 'blocked' | 'denied' | 'pending'

export interface AiChatToolCallDto {
  /** Id lời gọi do model đặt (Claude/OpenAI) hoặc app tự sinh (Gemini/Ollama không có). */
  id: string
  name: string
  args: Record<string, unknown>
  /** Văn bản trả lại cho model (đã che bí mật). `undefined` = đang chạy. */
  result?: string
  isError?: boolean
  outcome?: AiChatToolOutcome
}

export interface AiChatStepDto {
  text: string
  calls: AiChatToolCallDto[]
  /**
   * Dạng GỐC của lượt model này (vd Gemini `parts` có `thoughtSignature`). Chỉ gửi lại cho đúng
   * nhà cung cấp + model đã sinh ra nó: Gemini 3 trở đi từ chối lịch sử gọi công cụ thiếu chữ ký.
   * Đổi model giữa chừng thì main dựng lại từ `text` + `calls`.
   */
  native?: { provider: string; model: string; data: unknown }
}

/** Ngữ cảnh đính kèm một câu hỏi — chụp lúc bấm gửi. */
export interface AiChatContextDto {
  /** Tên host của tab terminal đang làm. */
  hostLabel?: string
  /** Vài chục dòng cuối của terminal đó (đã che bí mật). */
  terminal?: string
}

export type AiChatMessageDto =
  | { role: 'user'; text: string; ts: number; context?: AiChatContextDto }
  | {
      role: 'assistant'
      steps: AiChatStepDto[]
      ts: number
      /** Lỗi gọi model (mất mạng, sai key…) — lượt dừng ở đây. */
      error?: string
      /** User bấm Dừng. */
      stopped?: boolean
      /** Hết số bước cho phép trong một lượt. */
      stepLimit?: boolean
      /** Model đã trả lời lượt này (hiện ở đầu câu trả lời; đổi model giữa chừng vẫn thấy lượt nào của model nào). */
      model?: string
    }

export type AiChatAssistantMessageDto = Extract<AiChatMessageDto, { role: 'assistant' }>

export interface AiChatSendInput {
  chatId: string
  /** Cả cuộc trò chuyện, kết thúc bằng câu hỏi mới của user. */
  messages: AiChatMessageDto[]
  /** Host của tab terminal đang làm (hoặc chọn trong panel) — luôn trong phạm vi. */
  currentHostId: string | null
  /** Host user tự thêm vào cuộc trò chuyện bằng tay. */
  pinnedHostIds: string[]
  language: 'vi' | 'en' | 'ja'
}

/** Ảnh chụp lượt trả lời đang chạy — main gửi mỗi khi có bước mới hoặc công cụ chạy xong. */
export interface AiChatEventDto {
  chatId: string
  message: AiChatAssistantMessageDto
  done: boolean
}

export interface AiChatSaveInput {
  id: string
  title: string
  hostLabels: string[]
  messages: AiChatMessageDto[]
}

export interface AiChatRecordDto {
  id: string
  title: string
  hostLabels: string[]
  messageCount: number
  updatedAt: number
}

export interface AiChatDetailDto extends AiChatSaveInput {
  createdAt: number
  updatedAt: number
}

/**
 * Tên "client" của trợ lý trong app ở hộp duyệt lệnh và nhật ký Hoạt động AI — cùng chỗ với các
 * AI bên ngoài nối qua MCP, để mọi lệnh AI đã chạy nằm chung một nơi. Giao diện dịch tên này.
 */
export const AI_CHAT_CLIENT = 'infra-companion-assistant'

/** Tối đa số bước (một lần gọi model + các công cụ của nó) trong MỘT lượt trả lời. */
export const AI_CHAT_MAX_STEPS = 16
/** Số dòng cuối của terminal gửi kèm câu hỏi. */
export const AI_CHAT_TERMINAL_LINES = 60
/** Trần ký tự phần terminal gửi kèm. */
export const AI_CHAT_TERMINAL_CHARS = 6000
/** Trần ký tự kết quả một công cụ khi LƯU vào lịch sử (bản gửi model thì dài hơn). */
export const AI_CHAT_SAVED_RESULT_CHARS = 4000

/** Ký tự được coi là một phần của tên host: chữ, số (mọi ngôn ngữ) và `- _ .` */
const HOST_CHAR = /[\p{L}\p{N}_.-]/u

/**
 * Host đã lưu mà một câu nhắc TÊN (label) — để user gõ "so với app-02" là AI được xem app-02.
 *
 * Ranh giới tự viết, KHÔNG dùng `\b`: `\b` của JS chỉ biết ASCII nên tên có dấu không bao giờ
 * khớp, và nó coi `-` là ranh giới nên `app` khớp nhầm bên trong `app-02`. Ở đây hai đầu phải là
 * đầu/cuối chuỗi hoặc một ký tự không thuộc tên host. Tên dài xét trước, chỗ đã khớp không được
 * khớp lần nữa — `app-01` không đồng thời kéo theo host tên `app`. Không phân biệt hoa thường.
 */
export function findMentionedHosts(text: string, hosts: readonly { id: string; label: string }[]): string[] {
  const lower = text.toLowerCase()
  const taken = new Array<boolean>(lower.length).fill(false)
  const found: string[] = []
  const sorted = [...hosts].filter((h) => h.label.trim().length >= 2).sort((a, b) => b.label.length - a.label.length)
  for (const host of sorted) {
    const label = host.label.trim().toLowerCase()
    let from = 0
    while (from <= lower.length - label.length) {
      const at = lower.indexOf(label, from)
      if (at < 0) break
      const end = at + label.length
      const before = at === 0 ? '' : lower[at - 1]!
      const after = end >= lower.length ? '' : lower[end]!
      // Dấu chấm cuối câu ("…trên app-02.") không được nuốt mất ranh giới
      const afterOk = after === '' || !HOST_CHAR.test(after) || (after === '.' && (end + 1 >= lower.length || !HOST_CHAR.test(lower[end + 1]!)))
      const free = !taken.slice(at, end).some(Boolean)
      if ((before === '' || !HOST_CHAR.test(before)) && afterOk && free) {
        if (!found.includes(host.id)) found.push(host.id)
        taken.fill(true, at, end)
      }
      from = at + 1
    }
  }
  return found
}

/**
 * Phạm vi host của một cuộc trò chuyện: host đang làm → host ghim tay → host được nhắc tên trong
 * câu của USER. Chỉ đọc chữ user tự gõ — KHÔNG đọc phần terminal đính kèm hay kết quả công cụ:
 * output từ máy remote mà mở được phạm vi sang host khác thì một dòng log cũng đủ dắt AI đi lạc.
 */
export function chatScopeHostIds(input: {
  currentHostId: string | null
  pinnedHostIds: readonly string[]
  messages: readonly AiChatMessageDto[]
  hosts: readonly { id: string; label: string }[]
}): string[] {
  const known = new Set(input.hosts.map((h) => h.id))
  const out: string[] = []
  const add = (id: string | null | undefined): void => {
    if (id && known.has(id) && !out.includes(id)) out.push(id)
  }
  add(input.currentHostId)
  for (const id of input.pinnedHostIds) add(id)
  for (const message of input.messages) {
    if (message.role === 'user') for (const id of findMentionedHosts(message.text, input.hosts)) add(id)
  }
  return out
}

/** Tiêu đề cuộc trò chuyện = câu hỏi đầu tiên, một dòng. */
export function chatTitle(messages: readonly AiChatMessageDto[], max = 80): string {
  const first = messages.find((m) => m.role === 'user')
  const text = first?.role === 'user' ? first.text.replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/**
 * Bản để LƯU vào lịch sử: bỏ dạng gốc của model (chỉ dùng được ngay trong phiên, lại to) và cắt
 * bớt kết quả công cụ dài. Mở lại từ lịch sử vẫn hỏi tiếp được — main dựng lại tin nhắn từ chữ.
 */
export function chatForSave(messages: readonly AiChatMessageDto[]): AiChatMessageDto[] {
  const cap = (text: string | undefined): string | undefined =>
    text === undefined || text.length <= AI_CHAT_SAVED_RESULT_CHARS ? text : `${text.slice(0, AI_CHAT_SAVED_RESULT_CHARS)}\n…(truncated)`
  return messages.map((m) =>
    m.role === 'user'
      ? m
      : {
          ...m,
          steps: m.steps.map((s) => ({
            text: s.text,
            calls: s.calls.map((c) => ({ ...c, result: cap(c.result) }))
          }))
        }
  )
}

/**
 * Lệnh trong các khối ```sh / ```bash của câu trả lời — để mỗi khối có nút "Chèn vào terminal".
 * Khối không ghi ngôn ngữ cũng tính (model hay bỏ); khối của ngôn ngữ khác (yaml, json…) thì không.
 */
export function shellBlocks(markdown: string): string[] {
  const out: string[] = []
  const re = /```([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g
  for (let m = re.exec(markdown); m; m = re.exec(markdown)) {
    const lang = m[1]!.toLowerCase()
    if (lang !== '' && !['sh', 'bash', 'shell', 'zsh', 'console'].includes(lang)) continue
    const body = m[2]!
      .split(/\r?\n/)
      // khối `console` hay có dấu nhắc `$ ` đầu dòng — chèn vào terminal thì phải bỏ
      .map((line) => (lang === 'console' ? line.replace(/^\$ /, '') : line))
      .join('\n')
      .trim()
    if (body) out.push(body)
  }
  return out
}

/**
 * Phiên 🩺 Chẩn đoán cũ (trước khi gộp) → dạng cuộc trò chuyện, để xem lại và HỎI TIẾP ngay trong
 * khung chat mới. Mỗi bước cũ = một lời gọi `run_command`; bước bị bỏ qua / bị chặn thành kết quả
 * lỗi kèm lý do, đúng như model sẽ thấy nếu chuyện đó xảy ra hôm nay.
 */
export function diagnosisToChat(detail: AiDiagnoseDetailDto): AiChatMessageDto[] {
  const steps: AiChatStepDto[] = detail.steps.map((step, i) => {
    const call: AiChatToolCallDto = {
      id: `diag-${i}`,
      name: 'run_command',
      args: { host_id: detail.hostId, command: step.command }
    }
    if (step.status === 'done') {
      call.result = `exit code: ${step.code ?? 'unknown'}\n--- stdout ---\n${step.output ?? ''}`
      call.outcome = 'ok'
    } else if (step.status === 'skipped') {
      call.result = 'The user skipped this command.'
      call.isError = true
      call.outcome = 'denied'
    } else if (step.status === 'blocked') {
      call.result = `Refused: ${step.blockedReason ?? 'not a read-only command'}`
      call.isError = true
      call.outcome = 'blocked'
    } else {
      call.result = step.error ?? 'The command did not finish.'
      call.isError = true
      call.outcome = 'error'
    }
    return { text: step.reasoning, calls: [call] }
  })
  if (detail.conclusion) steps.push({ text: detail.conclusion, calls: [] })
  const assistant: AiChatMessageDto = {
    role: 'assistant',
    steps,
    ts: detail.createdAt,
    ...(detail.status === 'stopped' ? { stopped: true } : {}),
    ...(detail.status === 'error' && detail.error ? { error: detail.error } : {})
  }
  return [{ role: 'user', text: detail.symptom, ts: detail.createdAt, context: { hostLabel: detail.hostLabel } }, assistant]
}

/** Một lệnh AI đã chạy trong cuộc trò chuyện — cột "Lệnh vừa chạy" của khung chat. */
export interface AiChatRanCommand {
  command: string
  hostId: string | null
  ts: number
  outcome: AiChatToolOutcome | 'running'
}

/** Các lệnh `run_command` trong cuộc trò chuyện, mới nhất trước, bỏ trùng (cùng lệnh + cùng host). */
export function chatCommands(messages: readonly AiChatMessageDto[], limit = 8): AiChatRanCommand[] {
  const out: AiChatRanCommand[] = []
  const seen = new Set<string>()
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.role !== 'assistant') continue
    for (let s = m.steps.length - 1; s >= 0; s--) {
      const calls = m.steps[s]!.calls
      for (let c = calls.length - 1; c >= 0; c--) {
        const call = calls[c]!
        const command = typeof call.args.command === 'string' ? call.args.command.trim() : ''
        if (call.name !== 'run_command' || !command) continue
        const hostId = typeof call.args.host_id === 'string' ? call.args.host_id : null
        const key = `${hostId ?? ''}\u0000${command}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ command, hostId, ts: m.ts, outcome: call.result === undefined ? 'running' : (call.outcome ?? (call.isError ? 'error' : 'ok')) })
        if (out.length >= limit) return out
      }
    }
  }
  return out
}

/**
 * Tách câu trả lời thành phần "đang làm" (các bước gọi công cụ) và KẾT LUẬN: bước cuối nếu nó chỉ
 * có chữ (không gọi công cụ) và đứng sau ít nhất một bước đã gọi công cụ. Câu trả lời thẳng không
 * qua công cụ nào thì không có "kết luận" riêng — cả câu là câu trả lời.
 */
export function splitConclusion(steps: readonly AiChatStepDto[]): { work: AiChatStepDto[]; conclusion: string | null } {
  const last = steps[steps.length - 1]
  const usedTools = steps.some((s) => s.calls.length > 0)
  if (!last || !usedTools || last.calls.length > 0 || !last.text.trim()) return { work: [...steps], conclusion: null }
  return { work: steps.slice(0, -1), conclusion: last.text }
}

/** Câu hỏi của user ngay trước tin nhắn thứ `index` (để "Hỏi lại"). */
export function questionBefore(messages: readonly AiChatMessageDto[], index: number): string | null {
  for (let i = Math.min(index, messages.length) - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.role === 'user') return m.text
  }
  return null
}
