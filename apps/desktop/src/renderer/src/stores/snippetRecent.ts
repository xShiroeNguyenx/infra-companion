import { create } from 'zustand'
import { pushRecentSnippet } from '@infra/shared'

const KEY = 'infra.snippetRecent'

function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

interface SnippetRecentState {
  /** Id snippet đã chạy, mới nhất trước (per-máy, localStorage — không sync qua vault). */
  ids: string[]
  push: (id: string) => void
}

/**
 * Snippet chạy gần đây — chân bảng *Lệnh nhanh* (⚡) lọc theo danh sách này. Ghi ở
 * `RunSnippetModal` lúc lệnh thật sự được gửi đi, không phải lúc mở hộp (mở rồi huỷ không tính).
 */
export const useSnippetRecentStore = create<SnippetRecentState>((set, get) => ({
  ids: read(),
  push: (id) => {
    const ids = pushRecentSnippet(get().ids, id)
    localStorage.setItem(KEY, JSON.stringify(ids))
    set({ ids })
  }
}))

window.addEventListener('storage', (e) => {
  if (e.key === KEY) useSnippetRecentStore.setState({ ids: read() })
})
