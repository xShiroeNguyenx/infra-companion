import { create } from 'zustand'
import { normalizeBookmarks, toggleBookmark } from '@infra/shared'

/**
 * Thư mục đánh dấu của trình duyệt file SFTP, mỗi "nơi" một danh sách: `local` cho máy này,
 * `host:<id>` cho từng host (đường dẫn của host này vô nghĩa trên host khác). Lưu localStorage —
 * chỉ là đường dẫn, không có bí mật. Store chung để hai pane / hai tab cùng một nơi thấy ngay.
 */
const KEY_PREFIX = 'infra.sftp.bookmarks.'

function read(place: string): string[] {
  try {
    return normalizeBookmarks(JSON.parse(localStorage.getItem(KEY_PREFIX + place) ?? '[]'))
  } catch {
    return []
  }
}

interface SftpBookmarksState {
  lists: Record<string, string[]>
  get: (place: string) => string[]
  toggle: (place: string, path: string) => void
}

export const useSftpBookmarksStore = create<SftpBookmarksState>((set, get) => ({
  lists: {},
  get: (place) => get().lists[place] ?? read(place),
  toggle: (place, path) => {
    const next = toggleBookmark(get().get(place), path)
    localStorage.setItem(KEY_PREFIX + place, JSON.stringify(next))
    set((s) => ({ lists: { ...s.lists, [place]: next } }))
  }
}))

/** Danh sách của một nơi, cập nhật khi bất kỳ pane nào bật/tắt đánh dấu. */
export function useSftpBookmarks(place: string): string[] {
  return useSftpBookmarksStore((s) => s.lists[place]) ?? read(place)
}
