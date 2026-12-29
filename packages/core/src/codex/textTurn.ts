/**
 * Dùng Codex như một "máy viết chữ": gửi một đoạn, nhận lại một đoạn. Mọi chỗ hỏi AI trong app đi qua
 * đây khi chọn Codex: báo cáo hằng ngày, giải thích lỗi, plugin, Trợ lý AI, học kỹ năng.
 *
 * Codex là AGENT — mặc định nó chạy được lệnh, gọi MCP server, duyệt web. Các việc trên không cần gì
 * trong số đó, mà đầu vào lại có chữ lấy từ nơi khác (output của server, dữ liệu plugin), nên phiên này
 * bị khoá hết: chỉ đọc, không mạng, tự từ chối mọi yêu cầu duyệt, không công cụ nào.
 *
 * Đối chiếu bằng cách chạy thật codex-cli 0.154.0: tắt từng MCP server trong config vẫn còn
 * `codex_apps` (tính năng `apps`) và server của plugin; tắt cả hai tính năng đó thì không còn server nào.
 */

import { classifyModelError, parseModelListFull } from './model'
import type { ThreadState } from './events'

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

export interface CodexAskRequest {
  system: string
  input: string
  /** Model user chọn trong Cài đặt AI; trống = theo cấu hình Codex. */
  model?: string
  /** `light` = viết vài câu; `normal` = điều tra, cần suy luận hơn. */
  depth: 'light' | 'normal'
  /** Bắt câu trả lời theo khuôn JSON này. */
  outputSchema?: Record<string, unknown>
  signal?: AbortSignal
}

/** Hàm gọi Codex do main đưa vào — core không biết tiến trình Codex nằm ở đâu. */
export type CodexAsk = (req: CodexAskRequest) => Promise<string>

/** Phần cấu hình trong kết quả `config/read` (`{config: {...}}`, hoặc trần ở bản khác). */
function configOf(raw: unknown): Record<string, unknown> {
  const r = asRecord(raw)
  return 'config' in r ? asRecord(r['config']) : r
}

/** Tham số `thread/start` cho một lượt chỉ-viết-chữ. `config` = kết quả `config/read`. */
export function codexTextThreadParams(input: {
  readonly system: string
  /** Thư mục rỗng do app tạo — không phải thư mục làm việc của user. */
  readonly cwd: string
  readonly config: unknown
}): Record<string, unknown> {
  const servers = Object.keys(asRecord(configOf(input.config)['mcp_servers']))
  return {
    cwd: input.cwd,
    sandbox: 'read-only',
    approvalPolicy: 'never',
    // Không lưu transcript: việc chạy nền của app không được lấp đầy danh sách phiên Codex của user
    ephemeral: true,
    developerInstructions: `${input.system}\nThis session has no shell, no files and no built-in tools. Reply with the requested output only.`,
    config: {
      mcp_servers: Object.fromEntries(servers.map((name) => [name, { enabled: false }])),
      features: { shell_tool: false, apps: false, plugins: false },
      web_search: 'disabled',
      // Không nạp AGENTS.md: chỉ dẫn viết code của user không liên quan tới các việc này
      project_doc_max_bytes: 0
    }
  }
}

/**
 * Model + mức suy luận cho lượt viết chữ. Trường bỏ trống = để nguyên cấu hình của user.
 *
 * - Mức suy luận: việc nhẹ (`light`) ưu tiên `low`, điều tra (`normal`) ưu tiên `medium`. Không cần mức
 *   `high` hay dùng để code: chậm hơn và tốn hạn mức gói hơn.
 * - User chọn model trong Cài đặt AI → dùng đúng model đó, sai thì để server báo lỗi chứ không đổi ngầm.
 * - Model: giữ model của user khi tài khoản dùng được. Không có trong `model/list` thì lấy model mặc định
 *   của danh sách — gặp thật: `config.toml` dùng chung với bản Codex khác, đặt một model mà CLI này gọi
 *   thì server trả 400. Lượt này chạy nền, không ai ngồi đó chọn lại model như ở panel Codex. Chỉ đổi cho
 *   lượt này, không ghi `config.toml`; model thay thế cũng hỏng thì `codexTextFailure` vẫn nói ra lý do.
 * - Không đọc được danh sách → không đoán gì cả.
 */
export function codexTextModel(
  config: unknown,
  modelList: unknown,
  want: Pick<CodexAskRequest, 'model' | 'depth'> = { depth: 'light' }
): { model?: string; effort?: string } {
  const list = parseModelListFull(modelList)
  const lightest = want.depth === 'normal' ? ['medium', 'low'] : ['low', 'medium']
  const effortOf = (m: { reasoningEfforts: readonly string[] } | undefined): { effort?: string } => {
    const effort = lightest.find((e) => m?.reasoningEfforts.includes(e))
    return effort ? { effort } : {}
  }
  if (want.model) return { model: want.model, ...effortOf(list.find((m) => m.id === want.model)) }
  const wanted = configOf(config)['model']
  const own = list.find((m) => m.id === wanted)
  const used = own ?? list.find((m) => m.isDefault) ?? list[0]
  if (!used) return {}
  return { ...(!own && typeof wanted === 'string' && wanted !== '' ? { model: used.id } : {}), ...effortOf(used) }
}

/** Phân loại lỗi của lượt thành thứ user xử được: đổi model / cập nhật CLI, chờ hạn mức, hay lỗi khác. */
export function codexTextFailure(error: string): 'model' | 'limit' | 'failed' {
  if (classifyModelError(error)) return 'model'
  return /usage limit/i.test(error) ? 'limit' : 'failed'
}

/** Câu lỗi đọc được: server trả nguyên một khối JSON trong `message`. */
export function codexErrorDetail(error: string): string {
  let text = error
  try {
    const inner = asRecord(asRecord(JSON.parse(error))['error'])['message']
    if (typeof inner === 'string' && inner) text = inner
  } catch {
    /* không phải JSON: giữ nguyên */
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, 200)
}

/**
 * Kết quả của lượt: `null` = chưa xong. Lấy câu trả lời CUỐI — Codex có thể nói vài câu dẫn trước đó.
 * Xong mà không có chữ nào thì trả chuỗi rỗng, nơi gọi tự báo "trả về rỗng".
 */
export function codexTurnResult(state: ThreadState): { ok: true; text: string } | { ok: false; error: string } | null {
  if (state.phase === 'failed') return { ok: false, error: state.error ?? 'luot chay that bai' }
  if (state.phase !== 'done') return null
  const last = [...state.items].reverse().find((i) => i.kind === 'agentMessage' && i.text.trim() !== '')
  return { ok: true, text: last?.text ?? '' }
}
