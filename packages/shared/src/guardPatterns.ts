/**
 * Settings → Bảo vệ lệnh nhạy cảm → Dán danh sách mẫu từ clipboard.
 *
 * Clipboard là dữ liệu ngoài tầm kiểm soát (có thể là cả một file log), nên đọc có giới hạn:
 * mỗi dòng một mẫu, bỏ dòng trống và dòng trùng, cắt mẫu quá dài, chặn số dòng.
 */

export const GUARD_PATTERN_MAX = 200
export const GUARD_PATTERN_MAX_LENGTH = 300

export function parseGuardPatternList(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.length > GUARD_PATTERN_MAX_LENGTH || seen.has(line)) continue
    seen.add(line)
    out.push(line)
    if (out.length >= GUARD_PATTERN_MAX) break
  }
  return out
}
