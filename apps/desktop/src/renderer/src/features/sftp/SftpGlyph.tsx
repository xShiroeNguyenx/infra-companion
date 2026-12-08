import type { ReactNode } from 'react'
import type { FileCategory, FileEntryDto } from '@infra/shared'
import { fileCategory } from '@infra/shared'

/** Icon nét của trang SFTP — cùng nét (24×24, stroke theo `currentColor`) với `NavGlyph`. */
export type SftpGlyphId =
  | 'local'
  | 'remote'
  | 'back'
  | 'forward'
  | 'up'
  | 'refresh'
  | 'newFolder'
  | 'upload'
  | 'download'
  | 'star'
  | 'all'
  | 'folder'
  | 'file'
  | 'recent'
  | 'filter'
  | 'rename'
  | 'delete'
  | 'more'
  | 'chevron'
  | 'link'
  | 'transfer'
  | 'sync'
  | 'shield'
  | 'sliders'
  | 'swap'
  | 'unplug'
  | 'sortUp'
  | 'sortDown'
  | 'close'
  | 'check'
  | 'copy'
  | 'edit'
  | 'archive'
  | 'unarchive'
  | 'lock'
  | FileCategory

const BODY: Record<SftpGlyphId, ReactNode> = {
  local: (
    <>
      <rect x="3" y="4" width="18" height="12.5" rx="1.8" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </>
  ),
  remote: (
    <>
      <rect x="3.5" y="4" width="17" height="6.5" rx="1.8" />
      <rect x="3.5" y="13.5" width="17" height="6.5" rx="1.8" />
      <path d="M7 7.25h.01M7 16.75h.01M11 7.25h6M11 16.75h6" />
    </>
  ),
  back: <path d="M19 12H5.5M11 6l-6 6 6 6" />,
  forward: <path d="M5 12h13.5M13 6l6 6-6 6" />,
  up: <path d="M12 19V5.5M6 11l6-6 6 6" />,
  refresh: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4" />,
  newFolder: <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v9.3a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5zM12 10.5v5M9.5 13h5" />,
  upload: <path d="M12 15.5V4.5M7.5 9 12 4.5 16.5 9M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15" />,
  download: <path d="M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15" />,
  star: <path d="m12 3.8 2.5 5.1 5.6.8-4 4 1 5.5-5.1-2.7-5 2.7 1-5.5-4.1-4 5.6-.8z" />,
  all: (
    <>
      <path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h3.8l1.8 2H19A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" />
      <path d="M3.5 10.5h17" />
    </>
  ),
  folder: <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v9.3a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />,
  file: <path d="M6.5 3.5h7l4 4v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM13.5 3.5v4h4" />,
  recent: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  filter: <path d="M4 5.5h16l-6.2 7.2v5.3l-3.6 1.8v-7.1z" />,
  rename: <path d="m14.5 5.5 4 4M4.5 19.5l1-4.2L15.8 5a1.4 1.4 0 0 1 2 0l1.2 1.2a1.4 1.4 0 0 1 0 2L8.7 18.5z" />,
  delete: <path d="M4.5 7h15M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6.5 7l1 12a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-12M10 11v5.5M14 11v5.5" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth={3} />,
  chevron: <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  transfer: <path d="M8 19V5M4.5 8.5 8 5l3.5 3.5M16 5v14M12.5 15.5 16 19l3.5-3.5" />,
  sync: <path d="M19.5 9A7.5 7.5 0 0 0 6 6.3L4.5 7.8M4.5 15A7.5 7.5 0 0 0 18 17.7l1.5-1.5M4.5 3.5v4.3h4.3M19.5 20.5v-4.3h-4.3" />,
  shield: (
    <>
      <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8 7.5 9.5 4.3-1.5 7.5-4.9 7.5-9.5V6z" />
      <path d="m9 12 2.2 2.2L15.5 10" />
    </>
  ),
  sliders: <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 5v4M9 10v4M17 15v4" />,
  swap: <path d="M4.5 8.5h14M15 5l3.5 3.5L15 12M19.5 15.5h-14M9 12l-3.5 3.5L9 19" />,
  unplug: <path d="m4 20 3.5-3.5M20 4l-3.5 3.5M9 8.5l6.5 6.5M7.2 10.3 5.8 11.7a3.5 3.5 0 0 0 5 5l1.4-1.4M16.8 13.7l1.4-1.4a3.5 3.5 0 0 0-5-5l-1.4 1.4" />,
  sortUp: <path d="m8 14 4-4 4 4" />,
  sortDown: <path d="m8 10 4 4 4-4" />,
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="1.5" />
      <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
    </>
  ),
  edit: <path d="M13.5 4.5h-7a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-7M18 3.5l2.5 2.5-7.5 7.5-3 .5.5-3z" />,
  archive: (
    <>
      <rect x="3.5" y="4.5" width="17" height="4.5" rx="1" />
      <path d="M5 9v9.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" />
    </>
  ),
  unarchive: (
    <>
      <rect x="3.5" y="4.5" width="17" height="4.5" rx="1" />
      <path d="M5 9v9.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M12 17.5v-5.5M9.5 14.5 12 12l2.5 2.5" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="1.8" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  // loại file — dùng ở cột trái (bộ lọc) và icon từng dòng
  code: <path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13" />,
  config: (
    <>
      <circle cx="12" cy="12" r="2.8" />
      <path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6" />
    </>
  ),
  document: <path d="M6.5 3.5h7l4 4v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM13.5 3.5v4h4M8.5 12h7M8.5 15.5h7" />,
  image: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4 17.5 5-4.5 3.5 3 3-2.5 4.5 4" />
    </>
  ),
  other: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
    </>
  )
}

export function SftpGlyph({
  id,
  size = 16,
  className = '',
  filled = false
}: {
  id: SftpGlyphId
  size?: number
  className?: string
  /** Tô đặc hình (ngôi sao đã đánh dấu). */
  filled?: boolean
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {BODY[id]}
    </svg>
  )
}

/** Màu riêng mỗi loại file — icon dòng và ô lọc dùng chung để nhìn là khớp. */
export const CATEGORY_COLOR: Record<FileCategory, string> = {
  code: '#38bdf8',
  config: '#a78bfa',
  document: '#94a3b8',
  archive: '#f59e0b',
  image: '#f472b6',
  other: '#64748b'
}

/** Icon đầu dòng: thư mục là khối vàng đặc (dễ quét mắt), file là nét theo màu loại. */
export function EntryIcon({ entry, size = 16 }: { entry: FileEntryDto; size?: number }) {
  if (entry.kind === 'dir') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
        <path d="M2.5 6.2A1.7 1.7 0 0 1 4.2 4.5h4.6l2.1 2.3h8.9a1.7 1.7 0 0 1 1.7 1.7v10.3a1.7 1.7 0 0 1-1.7 1.7H4.2a1.7 1.7 0 0 1-1.7-1.7z" fill="#f5b83d" />
        <path d="M2.5 9.5h19v9.3a1.7 1.7 0 0 1-1.7 1.7H4.2a1.7 1.7 0 0 1-1.7-1.7z" fill="#fcd060" />
      </svg>
    )
  }
  if (entry.kind === 'symlink') {
    return (
      <span style={{ color: CATEGORY_COLOR.other }}>
        <SftpGlyph id="link" size={size} />
      </span>
    )
  }
  const cat = fileCategory(entry.name)
  return (
    <span style={{ color: CATEGORY_COLOR[cat] }}>
      <SftpGlyph id={cat === 'other' ? 'file' : cat} size={size} />
    </span>
  )
}
