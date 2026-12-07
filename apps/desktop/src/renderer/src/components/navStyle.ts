import type { CSSProperties } from 'react'

/**
 * Kiểu "đang chọn" dùng chung cho cột trái (activity bar, panel công cụ, dòng host): nền accent
 * chuyển màu + quầng sáng nhẹ. Tất cả lấy từ biến theme qua `color-mix`, nên theme sáng và bảng
 * màu tuỳ chỉnh vẫn đúng. Repo không dùng class gradient của Tailwind nên đặt ở đây dạng style.
 */
export const ACCENT_ACTIVE: CSSProperties = {
  background:
    'linear-gradient(160deg, color-mix(in srgb, var(--c-accent) 42%, transparent), color-mix(in srgb, var(--c-accent) 14%, transparent))',
  boxShadow:
    '0 0 14px color-mix(in srgb, var(--c-accent) 40%, transparent), inset 0 1px 0 color-mix(in srgb, white 14%, transparent)'
}

/** Bản dịu hơn: mục "đi tới" (🏠, tab SFTP) đang sáng — không quầng, để không lẫn với panel đang mở. */
export const ACCENT_SOFT: CSSProperties = {
  background: 'color-mix(in srgb, var(--c-accent) 16%, transparent)'
}

/** Nền cột trái: panel ánh nhẹ màu accent ở trên, nhạt dần xuống. */
export const RAIL_BG: CSSProperties = {
  background: 'linear-gradient(180deg, color-mix(in srgb, var(--c-panel) 90%, var(--c-accent)), var(--c-panel) 45%)'
}
