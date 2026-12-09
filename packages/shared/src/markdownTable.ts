// Tách một bảng markdown (GFM) thành ô, để renderer vẽ <table> thay vì in nguyên dấu `|`.
// Câu trả lời của trợ lý AI hay có bảng so sánh số liệu giữa các host.

export type MdTableAlign = 'left' | 'center' | 'right' | null

export interface MdTable {
  header: string[]
  align: MdTableAlign[]
  rows: string[][]
}

/** Tách một dòng `| a | b |` thành ô; `\|` là dấu gạch đứng nằm trong ô, không phải chỗ ngắt. */
export function splitTableRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '|') {
      cells.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  cells.push(cur.trim())
  return cells
}

const SEP_CELL = /^:?-{1,}:?$/

function alignOf(cell: string): MdTableAlign {
  const l = cell.startsWith(':')
  const r = cell.endsWith(':')
  return l && r ? 'center' : r ? 'right' : l ? 'left' : null
}

/**
 * Dòng 1 là tiêu đề, dòng 2 phải là dòng ngăn (`|---|:--:|`). Thiếu dòng ngăn thì không phải bảng
 * (trả `null`, nơi gọi in nguyên văn). Hàng thiếu ô được bù ô rỗng, thừa ô thì cắt — giống GFM.
 */
export function parseMarkdownTable(lines: string[]): MdTable | null {
  if (lines.length < 2) return null
  const header = splitTableRow(lines[0]!)
  const sep = splitTableRow(lines[1]!)
  if (sep.length !== header.length || !sep.every((c) => SEP_CELL.test(c.replace(/\s+/g, '')))) return null
  const width = header.length
  const rows = lines.slice(2).map((l) => {
    const cells = splitTableRow(l).slice(0, width)
    while (cells.length < width) cells.push('')
    return cells
  })
  return { header, align: sep.map((c) => alignOf(c.replace(/\s+/g, ''))), rows }
}
