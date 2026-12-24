import { create } from 'zustand'
import type { AgentSkillDto, AgentSkillLearnResultDto, AgentSkillProposalDto, AiChatMessageDto } from '@infra/shared'
import type { I18nKey } from '../i18n/dict'
import { errorMessage } from './toasts'

/**
 * Kỹ năng AI ở renderer: danh sách skill + hàng chờ đề xuất (đọc lại khi main báo đổi) và trạng
 * thái lượt "Lưu thành skill" của cuộc trò chuyện đang mở (docs/ai-skills.md).
 */

export interface SkillLearnState {
  chatId: string
  running: boolean
  result: AgentSkillLearnResultDto | null
  error: string | null
}

/** Mục được chọn trong tab Kỹ năng AI (nút "Xem & duyệt" ở khung chat đặt sẵn mục này). */
export type SkillSelection = { kind: 'proposal'; id: string } | { kind: 'skill'; id: string } | { kind: 'new' } | null

interface AgentSkillsState {
  skills: AgentSkillDto[]
  proposals: AgentSkillProposalDto[]
  loaded: boolean
  loadError: string | null
  learn: SkillLearnState | null
  selection: SkillSelection
  /** Cuộc trò chuyện không còn hiện dải gợi ý "Lưu thành skill" (đã bỏ qua / đã học). */
  hintDone: string[]
  dismissHint: (chatId: string) => void
  refresh: () => Promise<void>
  /** Nạp lần đầu + theo dõi thay đổi từ main (gọi bao nhiêu lần cũng chỉ đăng ký một lần). */
  ensureLoaded: () => void
  startLearn: (chatId: string, messages: AiChatMessageDto[], language: 'vi' | 'en' | 'ja', request?: string) => Promise<void>
  dismissLearn: () => void
  select: (selection: SkillSelection) => void
}

let subscribed = false

/**
 * Cuộc trò chuyện đã xử lý gợi ý (bấm Bỏ qua, hoặc đã chạy lượt học) — mỗi cuộc gợi ý tối đa một
 * lần, kể cả khi mở lại từ lịch sử. Chỉ là id ngẫu nhiên của cuộc trò chuyện, không có nội dung.
 */
const HINT_DONE_KEY = 'infra.skills.hintDone'
const HINT_DONE_MAX = 300

function loadHintDone(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HINT_DONE_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(-HINT_DONE_MAX) : []
  } catch {
    return []
  }
}

function withHintDone(list: readonly string[], chatId: string): string[] {
  if (list.includes(chatId)) return [...list]
  const next = [...list, chatId].slice(-HINT_DONE_MAX)
  try {
    localStorage.setItem(HINT_DONE_KEY, JSON.stringify(next))
  } catch {
    /* hết chỗ / bị chặn: vẫn nhớ trong phiên này */
  }
  return next
}

export const useAgentSkillsStore = create<AgentSkillsState>((set, get) => ({
  skills: [],
  proposals: [],
  loaded: false,
  loadError: null,
  learn: null,
  selection: null,
  hintDone: loadHintDone(),
  dismissHint: (chatId) => set({ hintDone: withHintDone(get().hintDone, chatId) }),

  refresh: async () => {
    try {
      const [skills, proposals] = await Promise.all([window.infra.aiSkills.list(), window.infra.aiSkills.proposals()])
      set({ skills, proposals, loaded: true, loadError: null })
    } catch (error) {
      set({ loaded: true, loadError: errorMessage(error) })
    }
  },

  ensureLoaded: () => {
    if (!subscribed) {
      subscribed = true
      window.infra.aiSkills.onChanged(() => void get().refresh())
    }
    if (!get().loaded) void get().refresh()
  },

  startLearn: async (chatId, messages, language, request) => {
    if (get().learn?.running) return
    set({ learn: { chatId, running: true, result: null, error: null }, hintDone: withHintDone(get().hintDone, chatId) })
    try {
      const result = await window.infra.aiSkills.learn({ chatId, messages, language, ...(request ? { request } : {}) })
      // User đã sang cuộc trò chuyện khác trong lúc chờ thì vẫn giữ kết quả — đề xuất đã nằm trong hàng chờ
      set({ learn: { chatId, running: false, result, error: null } })
    } catch (error) {
      set({ learn: { chatId, running: false, result: null, error: errorMessage(error) } })
    }
    void get().refresh()
  },

  dismissLearn: () => set({ learn: null }),
  select: (selection) => set({ selection })
}))

const ERROR_KEYS: Record<string, I18nKey> = {
  NOT_FOUND: 'skills.err.notFound',
  CONFLICT: 'skills.err.conflict',
  NAME_TAKEN: 'skills.err.nameTaken',
  CAP: 'skills.err.cap',
  LOCKED: 'skills.err.locked',
  INVALID: 'skills.err.invalid',
  EMPTY_CHAT: 'skills.err.emptyChat',
  BUSY: 'skills.err.busy',
  NO_AI: 'skills.err.noAi'
}

/** Lỗi từ main (`AGENT_SKILL_<MÃ>` trong message — lỗi qua IPC mất lớp) → câu bằng ngôn ngữ của user. */
export function skillErrorText(t: (key: I18nKey) => string, error: unknown): string {
  const raw = typeof error === 'string' ? error : errorMessage(error)
  const code = /AGENT_SKILL_([A-Z_]+)/.exec(raw)?.[1]
  const key = code ? ERROR_KEYS[code] : undefined
  return key ? t(key) : raw
}
