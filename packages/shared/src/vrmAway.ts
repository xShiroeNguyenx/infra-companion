/**
 * Nhân vật 3D đứng yên khi user không dùng app.
 *
 * Đo thật (2026-12-25, bản cài 0.19.0, bong bóng 136 px, 30 FPS): cửa sổ app vẫn HIỆN nhưng user
 * đang làm việc ở app khác thì bong bóng vẫn vẽ đủ 30 khung/giây — renderer 36% một lõi, tiến trình
 * GPU 29% một lõi, GPU giữ ~694 MB. Thu nhân vật thành chấm (ngừng vẽ) thì còn 4% / 0,1% / 514 MB,
 * cả phần còn lại của app (10 thẻ Monitoring cập nhật liên tục) chỉ tốn chừng đó. Chromium không tự
 * hãm cửa sổ đang hiện mà không có focus, nên phải tự làm.
 *
 * Luật: app mất focus (cấp hệ điều hành) và không có hoạt động nào trong `stillAfterMs` thì đứng
 * yên ở khung hình cuối. "Hoạt động" = focus lại, rê chuột qua cửa sổ, có sự kiện cần nhân vật phản
 * ứng, hoặc nhân vật đang bận (ló ra, đi dạo, bong bóng thoại, menu…) — nơi gọi lo việc ghi mốc.
 * Đứng yên chứ không chạy chậm: 5 khung/giây trông giật, còn đứng yên thì như đang chờ.
 */
export const VRM_AWAY = {
  /** Không dùng app chừng này thì đứng yên. Đủ dài để chuyển qua app khác xem nhanh rồi quay lại không giật. */
  stillAfterMs: 10_000
} as const

export interface VrmAwayInput {
  /** Cửa sổ chính đang có focus của hệ điều hành (không phải focus trong trang). */
  focused: boolean
  /** Mốc hoạt động gần nhất (cùng đồng hồ với `now`). */
  lastActiveAt: number
  now: number
}

/**
 * Còn bao lâu nữa thì đứng yên: `null` = không đếm (app đang được dùng), `0` = đứng yên ngay.
 * Nơi gọi hẹn đúng một bộ đếm theo số này rồi hỏi lại khi tới giờ — không phải quét theo nhịp.
 */
export function vrmAwayDelay(i: VrmAwayInput): number | null {
  if (i.focused) return null
  return Math.max(0, i.lastActiveAt + VRM_AWAY.stillAfterMs - i.now)
}

/** Có nên đứng yên lúc này không. Đang bận thì không bao giờ: dừng giữa lượt ló ra là đóng băng nửa người dưới mép khung. */
export function vrmAwayStill(i: VrmAwayInput, busy: boolean): boolean {
  return !busy && vrmAwayDelay(i) === 0
}
