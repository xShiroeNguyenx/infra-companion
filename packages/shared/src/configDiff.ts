/**
 * So sánh config nhiều host (F49) — phần thuần dùng chung giữa renderer và test: chép diff ra
 * văn bản, liệt kê các dòng khác. Hình dạng dòng khớp `DiffRow` của renderer (lib/lineDiff.ts).
 */

export interface ConfigDiffRow {
  type: 'same' | 'add' | 'del' | 'change'
  left?: string
  leftNo?: number
  right?: string
  rightNo?: number
}

/**
 * Diff hai bên thành văn bản dán được vào ticket/chat, dạng gần unified diff:
 * `--- trái` / `+++ phải`, mỗi dòng khác là `-số: nội dung` (bên trái) và/hoặc `+số: nội dung`
 * (bên phải). Dòng giống nhau bị bỏ; hai đoạn khác cách nhau bởi dòng `@@`.
 */
export function formatConfigDiff(rows: readonly ConfigDiffRow[], leftLabel: string, rightLabel: string, path?: string): string {
  const out: string[] = [`--- ${leftLabel}${path ? ` ${path}` : ''}`, `+++ ${rightLabel}${path ? ` ${path}` : ''}`]
  let prevDiff = false
  for (const r of rows) {
    if (r.type === 'same') {
      prevDiff = false
      continue
    }
    if (!prevDiff) out.push('@@')
    prevDiff = true
    if ((r.type === 'del' || r.type === 'change') && r.left !== undefined) out.push(`-${r.leftNo ?? ''}: ${r.left}`)
    if ((r.type === 'add' || r.type === 'change') && r.right !== undefined) out.push(`+${r.rightNo ?? ''}: ${r.right}`)
  }
  return out.join('\n') + '\n'
}

/** Các dòng khác để liệt kê ở cột tóm tắt: chỉ số trong `rows` (để cuộn tới) + số dòng hiển thị. */
export function changedLineRefs(rows: readonly ConfigDiffRow[]): { index: number; line: number; type: ConfigDiffRow['type']; text: string }[] {
  const out: { index: number; line: number; type: ConfigDiffRow['type']; text: string }[] = []
  rows.forEach((r, index) => {
    if (r.type === 'same') return
    const line = r.leftNo ?? r.rightNo ?? 0
    out.push({ index, line, type: r.type, text: (r.right ?? r.left ?? '').trim() })
  })
  return out
}
