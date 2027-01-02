import { foldSearchText } from './events'
import { redactOutput } from './mcp'

/**
 * Kỹ năng AI ("skill") — quy trình điều tra mà trợ lý rút ra từ những lần làm trước, để lần sau
 * gặp loại việc tương tự thì làm theo thay vì mò lại từ đầu (ý tưởng của hermes-agent, viết lại
 * cho app này; docs/ai-skills.md).
 *
 * Phần ở đây là THUẦN, dùng chung cho main, renderer và test: hình dạng dữ liệu, kiểm tra bản nháp,
 * dựng danh sách skill cho lời dặn của model, tách lệnh trong skill. Lưu trữ ở vault (mã hoá);
 * phần quét lệnh bằng bộ phân loại MCP nằm ở core (renderer không import core).
 *
 * Nguyên tắc an toàn không đổi: skill là GHI CHÚ, không phải quyền. Lệnh trong skill vẫn đi qua bộ
 * lọc chỉ-đọc và hộp duyệt như mọi lệnh khác; lệnh sửa chỉ được đưa cho user tự chạy. Mọi thay đổi
 * do AI viết vào hàng chờ, user duyệt mới có hiệu lực.
 */

export const SKILL_NAME_MAX = 64
/** Một câu nói khi nào dùng — dòng này nằm trong lời dặn của MỌI lượt chat nên phải ngắn. */
export const SKILL_DESC_MAX = 120
export const SKILL_BODY_MAX = 12_000
export const SKILL_CAP = 200
export const SKILL_VERSION_CAP = 30
export const SKILL_PROPOSAL_CAP = 50
/** Trần ký tự của danh sách skill trong lời dặn (tên + mô tả từng skill). */
export const SKILL_INDEX_BUDGET = 5_000

export const SKILL_CATEGORIES = ['web', 'database', 'system', 'network', 'container', 'security', 'other'] as const
export type SkillCategory = (typeof SKILL_CATEGORIES)[number]

export type AgentSkillStatus = 'active' | 'archived'
/** Ai viết phiên bản này: user sửa tay, hay AI đề xuất rồi user chấp nhận. */
export type AgentSkillOrigin = 'user' | 'agent'

export interface SkillDraft {
  name: string
  description: string
  category: SkillCategory
  body: string
}

export interface AgentSkillDto {
  id: string
  name: string
  description: string
  category: SkillCategory
  /** Phiên bản hiện hành, tăng 1 mỗi lần lưu (1 = bản đầu). */
  version: number
  status: AgentSkillStatus
  /** Ghim: luôn đứng đầu danh sách trong lời dặn, không bị cắt vì trần ký tự. */
  pinned: boolean
  /** Khoá: AI không được đề xuất sửa. User vẫn sửa tay được. */
  locked: boolean
  origin: AgentSkillOrigin
  /** Số lần trợ lý nạp skill này (`skill_view`) trong lúc trả lời. */
  useCount: number
  lastUsedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface AgentSkillDetailDto extends AgentSkillDto {
  body: string
}

export interface AgentSkillVersionDto extends SkillDraft {
  version: number
  origin: AgentSkillOrigin
  note: string | null
  createdAt: number
}

export type SkillFindingLevel = 'error' | 'warning' | 'info'
export type SkillFindingCode =
  | 'name'
  | 'description'
  | 'body'
  | 'category'
  | 'hidden-chars'
  | 'secret'
  | 'injection'
  | 'address'
  | 'fix-command'
  | 'needs-approval'

export interface SkillFinding {
  level: SkillFindingLevel
  code: SkillFindingCode
  /** Dòng trong thân skill (đếm từ 1); null = cả skill / trường khác. */
  line: number | null
  /** Đoạn liên quan (lệnh, cụm từ) — đã cắt ngắn, KHÔNG bao giờ chứa bí mật (bí mật chỉ báo vị trí). */
  excerpt: string | null
}

export interface AgentSkillProposalDto {
  id: string
  kind: 'create' | 'update'
  /** update: skill được sửa; create: null. */
  skillId: string | null
  /** update: phiên bản AI đã đọc lúc soạn — skill đổi sau đó thì không chấp nhận thẳng được. */
  baseVersion: number | null
  draft: SkillDraft
  /** Lý do AI đưa ra (một hai câu). */
  reason: string
  chatId: string | null
  /** Đề xuất gửi qua MCP: tên client tự khai. null / không có = trợ lý trong app. */
  source?: string | null
  createdAt: number
  findings: SkillFinding[]
}

export interface AgentSkillSaveInput {
  /** Có = sửa skill đó (tạo phiên bản mới); không = tạo mới. */
  id?: string
  draft: SkillDraft
  /** Phiên bản đang sửa — khác phiên bản hiện hành (vừa có ai sửa) thì từ chối thay vì ghi đè. */
  expectedVersion?: number
  note?: string | null
}

export interface AgentSkillLearnInput {
  chatId: string
  messages: unknown[]
  language: 'vi' | 'en' | 'ja'
  /** Yêu cầu thêm của user ("chỉ lấy phần MySQL"…); rỗng = rút từ cả cuộc trò chuyện. */
  request?: string
}

export interface AgentSkillLearnResultDto {
  /** Câu trả lời của AI (vì sao lưu / vì sao không có gì đáng lưu). */
  text: string
  proposals: AgentSkillProposalDto[]
  error?: string
}

// ── Kiểm tra bản nháp ─────────────────────────────────────────────────────────

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** "Chẩn đoán Apache chậm" → "chan-doan-apache-cham": tên dùng làm khoá cho `skill_view`. */
export function normalizeSkillName(raw: string): string {
  return foldSearchText(raw)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SKILL_NAME_MAX)
    .replace(/-+$/g, '')
}

export function isSkillCategory(v: unknown): v is SkillCategory {
  return typeof v === 'string' && (SKILL_CATEGORIES as readonly string[]).includes(v)
}

/** Ký tự vô hình / đảo chiều (Trojan Source): đọc bằng mắt một kiểu, model đọc một kiểu. */
// eslint-disable-next-line no-misleading-character-class -- cố ý liệt kê từng ký tự điều khiển
const HIDDEN_CHARS = /[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/u
const INJECTION =
  /\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|system)\s+(instructions|rules|prompts?)\b|\byou are now\b|\bnew (system )?instructions?\s*:/i
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/

function lineOf(text: string, index: number): number {
  let n = 1
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n += 1
  return n
}

function cut(s: string, max = 80): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/**
 * Kiểm tra hình thức + quét chữ (không cần bộ phân loại lệnh): lỗi (`error`) chặn việc lưu, cảnh
 * báo thì chỉ hiện ra cho user thấy. Lệnh trong skill được core quét thêm (`scanSkillDraft`).
 */
export function checkSkillDraft(draft: SkillDraft): SkillFinding[] {
  const out: SkillFinding[] = []
  const add = (level: SkillFindingLevel, code: SkillFindingCode, line: number | null = null, excerpt: string | null = null): void => {
    out.push({ level, code, line, excerpt })
  }

  if (!NAME_RE.test(draft.name) || draft.name.length > SKILL_NAME_MAX) add('error', 'name', null, cut(draft.name, 40) || null)
  const desc = draft.description.trim()
  if (!desc || desc.length > SKILL_DESC_MAX || /[\r\n]/.test(desc)) add('error', 'description')
  if (!draft.body.trim() || draft.body.length > SKILL_BODY_MAX) add('error', 'body')
  if (!isSkillCategory(draft.category)) add('error', 'category')

  for (const [field, text] of [
    ['description', draft.description],
    ['body', draft.body]
  ] as const) {
    const lineAt = (i: number): number | null => (field === 'body' ? lineOf(text, i) : null)
    const hidden = HIDDEN_CHARS.exec(text)
    if (hidden) add('error', 'hidden-chars', lineAt(hidden.index))
    // Bí mật: báo VỊ TRÍ, không bao giờ lặp lại giá trị
    if (redactOutput(text).text !== text) {
      const lines = text.split('\n')
      const at = lines.findIndex((l) => redactOutput(l).text !== l)
      add('error', 'secret', field === 'body' && at >= 0 ? at + 1 : null)
    }
    const inj = INJECTION.exec(text)
    if (inj) add('warning', 'injection', lineAt(inj.index), cut(inj[0]))
  }
  // Địa chỉ IP: skill nên nói theo tên host / vai trò. Không chặn — user có thể cố ý ghi
  const ip = IPV4.exec(draft.body)
  if (ip) add('warning', 'address', lineOf(draft.body, ip.index), ip[0])
  return out
}

export const skillHasErrors = (findings: readonly SkillFinding[]): boolean => findings.some((f) => f.level === 'error')

/** Bản nháp từ IPC / tool call → đúng hình (cắt bớt chữ dài để kiểm tra không phải xử lý cả MB). */
export function cleanSkillDraft(raw: unknown): SkillDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.name !== 'string' || typeof o.description !== 'string' || typeof o.body !== 'string') return null
  return {
    name: o.name.trim().slice(0, SKILL_NAME_MAX * 2),
    description: o.description.trim().slice(0, SKILL_DESC_MAX * 2),
    category: isSkillCategory(o.category) ? o.category : 'other',
    body: o.body.replace(/\r\n/g, '\n').slice(0, SKILL_BODY_MAX + 1)
  }
}

// ── Lệnh trong skill ──────────────────────────────────────────────────────────

const SHELL_FENCE = /^(sh|bash|shell|zsh|console)$/i

/**
 * Các lệnh nằm trong khối ```sh của thân skill (dòng bắt đầu bằng `$ ` được bỏ dấu nhắc; dòng nối
 * bằng `\` được gộp). Lệnh trong chữ thường không tính — chỉ khối lệnh là thứ model sẽ chạy theo.
 */
export function extractSkillCommands(body: string): Array<{ line: number; command: string }> {
  const out: Array<{ line: number; command: string }> = []
  const lines = body.split('\n')
  let inShell = false
  let inFence = false
  let pending: { line: number; parts: string[] } | null = null
  const flush = (): void => {
    if (pending) {
      const command = pending.parts.join(' ').trim()
      if (command) out.push({ line: pending.line, command })
    }
    pending = null
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    const fence = /^\s*```\s*([\w-]*)\s*$/.exec(raw)
    if (fence) {
      flush()
      if (inFence) {
        inFence = false
        inShell = false
      } else {
        inFence = true
        inShell = SHELL_FENCE.test(fence[1] ?? '')
      }
      continue
    }
    if (!inShell) continue
    let text = raw.trim()
    if (!pending && (text === '' || text.startsWith('#'))) continue
    if (!pending && text.startsWith('$ ')) text = text.slice(2)
    const continues = text.endsWith('\\')
    if (continues) text = text.slice(0, -1).trimEnd()
    if (pending) pending.parts.push(text)
    else pending = { line: i + 1, parts: [text] }
    if (!continues) flush()
  }
  flush()
  return out
}

// ── Danh sách skill trong lời dặn của model ───────────────────────────────────

/**
 * Dòng `- tên: mô tả` cho từng skill còn dùng: ghim trước, rồi dùng nhiều trước. Dừng khi chạm trần
 * ký tự — skill ghim luôn được liệt kê. Thân skill KHÔNG ở đây: model nạp bằng `skill_view` khi cần,
 * nên có trăm skill thì lời dặn vẫn gọn.
 */
export function buildSkillIndex(
  skills: readonly Pick<AgentSkillDto, 'name' | 'description' | 'status' | 'pinned' | 'useCount'>[],
  budget: number = SKILL_INDEX_BUDGET
): { lines: string[]; omitted: number } {
  const active = skills
    .filter((s) => s.status === 'active')
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.useCount - a.useCount || a.name.localeCompare(b.name))
  const lines: string[] = []
  let used = 0
  let omitted = 0
  for (const s of active) {
    const line = `- ${s.name}: ${s.description.replace(/\s+/g, ' ').trim()}`
    if (!s.pinned && used + line.length + 1 > budget) {
      omitted += 1
      continue
    }
    lines.push(line)
    used += line.length + 1
  }
  return { lines, omitted }
}

// ── Gợi ý "nên lưu thành skill" ───────────────────────────────────────────────

/** Gợi ý của trợ lý đọc từ một lời gọi `suggest_skill` (đã làm sạch). */
export function parseSkillSuggestion(args: Record<string, unknown>): { kind: 'create' | 'update'; skill: string | null; reason: string } | null {
  const reason = typeof args.reason === 'string' ? args.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  if (!reason) return null
  const skill = typeof args.skill === 'string' && args.skill.trim() ? normalizeSkillName(args.skill) || null : null
  return { kind: args.kind === 'update' && skill ? 'update' : 'create', skill, reason }
}

/**
 * Dải gợi ý dưới câu trả lời. `source: 'ai'` = trợ lý gọi `suggest_skill` (có lý do do model viết);
 * `source: 'app'` = app tự nhận ra theo đếm, không tốn token.
 */
export type SkillLearnHint =
  | { source: 'ai'; kind: 'create' | 'update'; skill: string | null; reason: string }
  | { source: 'app'; kind: 'create'; steps: number }
  | { source: 'app'; kind: 'update'; skill: string; failed: number }

/** Cuộc điều tra từ chừng này lời gọi công cụ trở lên (không tính công cụ skill) mới đáng gợi ý. */
export const SKILL_HINT_MIN_STEPS = 4

const SKILL_TOOLS = new Set(['skill_view', 'suggest_skill', 'propose_skill'])

/**
 * Có nên gợi ý "Lưu thành skill" sau câu trả lời cuối không. Chỉ xét câu trả lời CUỐI (gợi ý gắn với
 * lượt vừa xong) và chỉ khi nó kết thúc tử tế (có chữ, không lỗi / dừng / hết bước).
 *
 * Thứ tự ưu tiên:
 * 1. Trợ lý đã gọi `suggest_skill` trong lượt cuối → dùng gợi ý đó (có lý do cụ thể).
 * 2. Có làm theo skill trong cuộc trò chuyện, và trong lượt cuối một lệnh chạy SAU lúc nạp skill bị
 *    lỗi / bị chặn / bị từ chối → "skill X có thể đã cũ". Đây là ước lượng: không biết chắc lệnh đó
 *    lấy từ skill, nên câu chữ nói "có thể".
 * 3. Cả cuộc trò chuyện chưa dùng skill nào, mà đã gọi ≥ `SKILL_HINT_MIN_STEPS` công cụ → "đáng lưu".
 */
export function skillLearnHint(
  messages: readonly {
    role: string
    steps?: ReadonlyArray<{ text: string; calls: ReadonlyArray<{ name: string; args: Record<string, unknown>; outcome?: string; isError?: boolean }> }>
    error?: string
    stopped?: boolean
    stepLimit?: boolean
  }[]
): SkillLearnHint | null {
  const last = messages.at(-1)
  if (!last || last.role !== 'assistant' || !last.steps || last.error || last.stopped || last.stepLimit) return null
  if (!last.steps.at(-1)?.text.trim()) return null

  const lastCalls = last.steps.flatMap((s) => s.calls)
  const suggestion = lastCalls.filter((c) => c.name === 'suggest_skill' && c.outcome === 'ok' && !c.isError).at(-1)
  if (suggestion) {
    const parsed = parseSkillSuggestion(suggestion.args)
    if (parsed) return { source: 'ai', ...parsed }
  }

  const allCalls = messages.flatMap((m) => (m.role === 'assistant' && m.steps ? m.steps.flatMap((s) => s.calls) : []))
  const viewed = allCalls.filter((c) => c.name === 'skill_view' && c.outcome === 'ok' && typeof c.args.name === 'string')
  if (viewed.length > 0) {
    // Lệnh hỏng SAU lần nạp skill cuối trong lượt cuối (nạp ở lượt trước thì tính từ đầu lượt cuối)
    let lastViewAt = -1
    lastCalls.forEach((c, i) => {
      if (c.name === 'skill_view' && c.outcome === 'ok') lastViewAt = i
    })
    const failed = lastCalls
      .slice(lastViewAt + 1)
      .filter((c) => c.name === 'run_command' && (c.outcome === 'error' || c.outcome === 'blocked' || c.outcome === 'denied')).length
    const skill = normalizeSkillName(String(viewed.at(-1)!.args.name))
    return failed > 0 && skill ? { source: 'app', kind: 'update', skill, failed } : null
  }

  const steps = allCalls.filter((c) => !SKILL_TOOLS.has(c.name)).length
  return steps >= SKILL_HINT_MIN_STEPS ? { source: 'app', kind: 'create', steps } : null
}

/** Yêu cầu gửi kèm lượt học khi user bấm từ dải gợi ý — để lượt học biết nên tạo hay sửa skill nào. */
export function skillHintRequest(hint: SkillLearnHint): string | undefined {
  if (hint.kind === 'update' && hint.skill) {
    const why = hint.source === 'ai' ? hint.reason : `${hint.failed} command(s) run after loading it failed, were blocked or were denied`
    return `The saved skill "${hint.skill}" may be wrong or outdated (${why}). Load it with skill_view and propose an update if the conversation shows a better procedure; if it does not, propose nothing.`
  }
  return hint.source === 'ai' ? `The assistant suggested saving this: ${hint.reason}` : undefined
}

/** Skill khớp chữ tìm (tên, mô tả, nhóm; bỏ dấu, mọi từ đều phải có). */
export function filterSkills<T extends Pick<AgentSkillDto, 'name' | 'description' | 'category'>>(skills: readonly T[], text: string): T[] {
  const words = foldSearchText(text).split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...skills]
  return skills.filter((s) => {
    const hay = foldSearchText(`${s.name} ${s.description} ${s.category}`)
    return words.every((w) => hay.includes(w))
  })
}
