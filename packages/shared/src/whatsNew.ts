/**
 * Quyết định có hiện hộp "Có gì mới" sau khi cập nhật hay không — hàm thuần, renderer chỉ việc
 * đưa vào version đang chạy và version đã thấy lần trước (lưu ở localStorage).
 */

/** So hai version dạng `1.2.3` (bỏ qua hậu tố `-beta…`). Trả về <0, 0, >0 như `Array.sort`. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]!
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0)
  const pa = parts(a)
  const pb = parts(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export interface WhatsNewInput {
  /** Version đang chạy. */
  current: string
  /** Version ghi lại ở lần chạy trước; null = chưa từng ghi. */
  lastSeen: string | null
  /**
   * App đã từng chạy trên máy này (có dữ liệu cũ) dù chưa ghi `lastSeen` — tức người dùng đang
   * cập nhật từ một bản ra đời TRƯỚC khi có tính năng này, không phải vừa cài lần đầu.
   */
  hasPriorState: boolean
  /** Bản build có nhúng ghi chú phát hành cho version này không. */
  hasNotes: boolean
}

/**
 * Hiện khi: có ghi chú để hiện VÀ version đang chạy mới hơn version đã thấy. Cài lần đầu thì
 * không hiện (chưa có gì là "mới" với người chưa dùng bản cũ); hạ version cũng không.
 */
export function shouldShowWhatsNew({ current, lastSeen, hasPriorState, hasNotes }: WhatsNewInput): boolean {
  if (!hasNotes || !current) return false
  if (lastSeen === null) return hasPriorState
  return compareVersions(current, lastSeen) > 0
}
