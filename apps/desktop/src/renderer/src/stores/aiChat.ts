import { create } from 'zustand'
import {
  AI_CHAT_TERMINAL_CHARS,
  AI_CHAT_TERMINAL_LINES,
  chatForSave,
  chatScopeHostIds,
  chatTitle,
  diagnosisToChat,
  redactOutput,
  type AiChatAssistantMessageDto,
  type AiChatMessageDto,
  type AiChatRecordDto,
  type AiDiagnoseRecordDto
} from '@infra/shared'
import { readTermTail } from '../lib/termBus'
import { useDataStore } from './data'
import { useSettingsStore } from './settings'
import { terminalTargetPane } from './tabs'
import { errorMessage, useToastsStore } from './toasts'

/**
 * Trợ lý AI (gộp ✨ Trợ lý + 🩺 Chẩn đoán cũ) — cuộc trò chuyện đang mở.
 *
 * Ở STORE chứ không trong component: cùng một cuộc trò chuyện hiện ở cột dock lẫn ở tab (nút ⛶),
 * và chuyển qua lại không được mất câu trả lời đang chạy. Main không giữ gì — mỗi lượt gửi cả bản
 * ghi đi, main trả lượt trả lời về (kèm ảnh chụp từng bước qua `onChatEvent` trong lúc chạy).
 */

const ATTACH_KEY = 'infra.aiChat.attachTerminal'

function readAttach(): boolean {
  try {
    return localStorage.getItem(ATTACH_KEY) !== '0'
  } catch {
    return true
  }
}

const newId = (): string => crypto.randomUUID()

/** Host của tab terminal đang làm (null = không có terminal nối tới host đã lưu). */
export function currentTerminalHost(): { hostId: string; sessionId: string } | null {
  const target = terminalTargetPane()
  const origin = target?.pane.origin
  return target && origin?.kind === 'host' ? { hostId: origin.hostId, sessionId: target.pane.sessionId } : null
}

/** Nghe khi user bấm Dừng — `PromptsHost` dùng để tự từ chối hộp duyệt lệnh của trợ lý còn mở. */
const stopListeners = new Set<() => void>()
export function onAiChatStop(cb: () => void): () => void {
  stopListeners.add(cb)
  return () => {
    stopListeners.delete(cb)
  }
}

interface AiChatState {
  chatId: string
  messages: AiChatMessageDto[]
  /** Lượt đang chạy — ảnh chụp mới nhất từ main. `null` khi rảnh. */
  live: AiChatAssistantMessageDto | null
  running: boolean
  /** Host user tự thêm vào cuộc trò chuyện (ngoài host đang làm và host được nhắc tên). */
  pinnedHostIds: string[]
  /** Gửi kèm vài chục dòng cuối của terminal đang làm. */
  attachTerminal: boolean
  history: AiChatRecordDto[]
  oldDiagnoses: AiDiagnoseRecordDto[]
  send: (text: string) => Promise<void>
  stop: () => void
  newChat: () => void
  openChat: (id: string) => Promise<void>
  openDiagnosis: (id: string) => Promise<void>
  deleteChat: (id: string) => Promise<void>
  deleteDiagnosis: (id: string) => Promise<void>
  loadHistory: () => Promise<void>
  pinHost: (id: string) => void
  unpinHost: (id: string) => void
  setAttachTerminal: (on: boolean) => void
}

let subscribed = false

export const useAiChatStore = create<AiChatState>((set, get) => {
  const ensureSubscribed = (): void => {
    if (subscribed) return
    subscribed = true
    window.infra.ai.onChatEvent((event) => {
      // Ảnh chụp của cuộc trò chuyện khác (vừa bấm "cuộc mới" khi lượt cũ chưa xong) → bỏ
      if (event.chatId !== get().chatId || !get().running) return
      set({ live: event.message })
    })
  }

  const save = async (): Promise<void> => {
    const { chatId, messages } = get()
    if (messages.length === 0) return
    const hosts = useDataStore.getState().hosts
    const scope = chatScopeHostIds({ currentHostId: currentTerminalHost()?.hostId ?? null, pinnedHostIds: get().pinnedHostIds, messages, hosts })
    const labels = scope.map((id) => hosts.find((h) => h.id === id)?.label).filter((l): l is string => !!l)
    try {
      await window.infra.ai.chatSave({ id: chatId, title: chatTitle(messages), hostLabels: labels, messages: chatForSave(messages) })
    } catch {
      /* vault vừa khoá — mất bản lưu lượt này, cuộc trò chuyện trên màn hình vẫn nguyên */
    }
  }

  return {
    chatId: newId(),
    messages: [],
    live: null,
    running: false,
    pinnedHostIds: [],
    attachTerminal: readAttach(),
    history: [],
    oldDiagnoses: [],

    send: async (raw) => {
      const text = raw.trim()
      if (!text || get().running) return
      ensureSubscribed()
      const current = currentTerminalHost()
      const hosts = useDataStore.getState().hosts
      const hostLabel = current ? hosts.find((h) => h.id === current.hostId)?.label : undefined
      // Terminal đính kèm: che bí mật NGAY ở đây (main che lần nữa) — chữ này còn nằm trong lịch sử
      let terminal: string | undefined
      if (get().attachTerminal && current) {
        const tail = readTermTail(current.sessionId, AI_CHAT_TERMINAL_LINES)
        if (tail && tail.trim()) terminal = redactOutput(tail).text.slice(-AI_CHAT_TERMINAL_CHARS)
      }
      const question: AiChatMessageDto = {
        role: 'user',
        text,
        ts: Date.now(),
        ...(hostLabel || terminal ? { context: { ...(hostLabel ? { hostLabel } : {}), ...(terminal ? { terminal } : {}) } } : {})
      }
      const chatId = get().chatId
      const messages = [...get().messages, question]
      set({ messages, running: true, live: { role: 'assistant', steps: [], ts: Date.now() } })

      let answer: AiChatAssistantMessageDto
      try {
        answer = await window.infra.ai.chatSend({
          chatId,
          messages,
          currentHostId: current?.hostId ?? null,
          pinnedHostIds: get().pinnedHostIds,
          language: useSettingsStore.getState().language
        })
      } catch (error) {
        const live = get().live
        answer = { role: 'assistant', steps: live?.steps ?? [], ts: Date.now(), error: errorMessage(error), model: live?.model }
      }
      // User đã chuyển sang cuộc khác trong lúc chờ — lượt này thuộc cuộc cũ, không chen vào
      if (get().chatId !== chatId) return
      set({ messages: [...messages, answer], live: null, running: false })
      void save()
    },

    stop: () => {
      if (!get().running) return
      void window.infra.ai.chatCancel(get().chatId)
      for (const cb of stopListeners) cb()
    },

    newChat: () => {
      get().stop()
      set({ chatId: newId(), messages: [], live: null, running: false, pinnedHostIds: [] })
    },

    openChat: async (id) => {
      try {
        const detail = await window.infra.ai.chatGet(id)
        if (!detail) return
        get().stop()
        // Host của cuộc cũ: ghim lại theo TÊN (id có thể đã đổi nếu host được tạo lại)
        const hosts = useDataStore.getState().hosts
        const pinned = detail.hostLabels.map((label) => hosts.find((h) => h.label === label)?.id).filter((x): x is string => !!x)
        set({ chatId: detail.id, messages: detail.messages, live: null, running: false, pinnedHostIds: pinned })
      } catch (error) {
        useToastsStore.getState().push(errorMessage(error))
      }
    },

    openDiagnosis: async (id) => {
      try {
        const detail = await window.infra.ai.getDiagnosis(id)
        if (!detail) return
        get().stop()
        // Phiên chẩn đoán cũ mở thành cuộc trò chuyện MỚI (id mới): hỏi tiếp được, bản cũ giữ nguyên
        const exists = useDataStore.getState().hosts.some((h) => h.id === detail.hostId)
        set({ chatId: newId(), messages: diagnosisToChat(detail), live: null, running: false, pinnedHostIds: exists ? [detail.hostId] : [] })
      } catch (error) {
        useToastsStore.getState().push(errorMessage(error))
      }
    },

    deleteChat: async (id) => {
      await window.infra.ai.chatDelete(id)
      set({ history: get().history.filter((c) => c.id !== id) })
      if (get().chatId === id) get().newChat()
    },

    deleteDiagnosis: async (id) => {
      await window.infra.ai.deleteDiagnosis(id)
      set({ oldDiagnoses: get().oldDiagnoses.filter((d) => d.id !== id) })
    },

    loadHistory: async () => {
      try {
        const [history, oldDiagnoses] = await Promise.all([window.infra.ai.chatList(), window.infra.ai.listDiagnoses()])
        set({ history, oldDiagnoses })
      } catch (error) {
        useToastsStore.getState().push(errorMessage(error))
      }
    },

    pinHost: (id) => {
      if (!get().pinnedHostIds.includes(id)) set({ pinnedHostIds: [...get().pinnedHostIds, id] })
    },
    unpinHost: (id) => set({ pinnedHostIds: get().pinnedHostIds.filter((x) => x !== id) }),

    setAttachTerminal: (attachTerminal) => {
      try {
        localStorage.setItem(ATTACH_KEY, attachTerminal ? '1' : '0')
      } catch {
        /* chỉ mất phần nhớ */
      }
      set({ attachTerminal })
    }
  }
})
