import type { ClusterView, MapCluster } from './infraCluster'
import type { MapEdgeTone, MapLane } from './infraMap'

/**
 * Xuất sơ đồ CỤM ra SVG đứng riêng (mở được ở mọi trình duyệt, nhúng được vào tài liệu).
 *
 * Dựng từ dữ liệu cụm chứ không chụp màn hình, nên có đủ cả sơ đồ chứ không chỉ phần đang thấy, và
 * không phụ thuộc cách ma trận / sơ đồ cột đang vẽ trên DOM. Bố cục cố định theo cột Vào → Ứng dụng
 * → Dữ liệu → Bên ngoài (cùng thứ tự với màn "Theo cụm"). Hàm thuần: màu và nhãn do nơi gọi truyền vào.
 */

export interface ClusterSvgColors {
  bg: string
  card: string
  border: string
  text: string
  muted: string
  /** Màu đường theo trạng thái (một đường lỗi làm cả đường gộp đổi màu). */
  tone: Record<MapEdgeTone, string>
  /** Viền cụm có máy hỏng / bị ảnh hưởng (khi đang giả sử hỏng). */
  failed: string
  affected: string
}

export interface ClusterSvgOptions {
  /** Nhãn hiển thị của cụm (đã dịch). */
  nameOf: (c: MapCluster) => string
  /** Dòng phụ dưới tên cụm (số máy · dịch vụ…), đã dịch. */
  subOf: (c: MapCluster) => string
  laneLabel: (lane: MapLane) => string
  caption: string
  /** Cụm có máy hỏng / bị ảnh hưởng (tuỳ chọn). */
  failedClusters?: ReadonlySet<string>
  affectedClusters?: ReadonlySet<string>
}

const LANES: readonly MapLane[] = ['entry', 'app', 'data', 'external']
const W = 230
const H = 62
const GAP_Y = 26
const GAP_X = 150
const PAD = 40
const TOP = 70
const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif"

export function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
}

function cut(s: string, max: number): string {
  const chars = [...s]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : s
}

export function buildClusterSvg(view: Pick<ClusterView, 'clusters' | 'links'>, visible: ReadonlySet<string>, colors: ClusterSvgColors, opts: ClusterSvgOptions): string {
  const shown = view.clusters.filter((c) => visible.has(c.id))
  const lanes = LANES.filter((l) => shown.some((c) => c.lane === l))
  const pos = new Map<string, { x: number; y: number }>()
  let maxRows = 0
  lanes.forEach((lane, col) => {
    const inLane = shown.filter((c) => c.lane === lane).sort((a, b) => b.hostIds.length - a.hostIds.length || a.id.localeCompare(b.id))
    maxRows = Math.max(maxRows, inLane.length)
    inLane.forEach((c, row) => pos.set(c.id, { x: PAD + col * (W + GAP_X), y: TOP + row * (H + GAP_Y) }))
  })
  const width = Math.max(320, PAD * 2 + lanes.length * W + Math.max(0, lanes.length - 1) * GAP_X)
  const height = TOP + maxRows * (H + GAP_Y) + PAD

  const parts: string[] = []
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">`)
  parts.push(`<rect width="100%" height="100%" fill="${colors.bg}"/>`)
  parts.push('<defs>')
  for (const tone of ['ok', 'warn', 'lost', 'down'] as const) {
    parts.push(`<marker id="ar-${tone}" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${colors.tone[tone]}"/></marker>`)
  }
  parts.push('</defs>')
  parts.push(`<text x="${PAD}" y="30" font-size="13" fill="${colors.muted}">${xmlEscape(cut(opts.caption, 140))}</text>`)

  lanes.forEach((lane, col) => {
    parts.push(`<text x="${PAD + col * (W + GAP_X)}" y="${TOP - 14}" font-size="11" font-weight="600" fill="${colors.muted}" letter-spacing="0.5">${xmlEscape(opts.laneLabel(lane).toUpperCase())}</text>`)
  })

  // Đường vẽ TRƯỚC cụm để hộp che đầu mút; đường xấu vẽ sau cùng để không bị đường ok đè
  const toneOrder: Record<MapEdgeTone, number> = { ok: 0, warn: 1, lost: 2, down: 3 }
  const links = view.links.filter((l) => pos.has(l.from) && pos.has(l.to) && l.from !== l.to).sort((a, b) => toneOrder[a.tone] - toneOrder[b.tone])
  for (const l of links) {
    const a = pos.get(l.from)!
    const b = pos.get(l.to)!
    const sameCol = a.x === b.x
    const x1 = sameCol ? a.x + W : b.x > a.x ? a.x + W : a.x
    const x2 = sameCol ? b.x + W : b.x > a.x ? b.x : b.x + W
    const y1 = a.y + H / 2
    const y2 = b.y + H / 2
    const bulge = sameCol ? 60 : Math.max(40, Math.abs(x2 - x1) / 2)
    const dir = sameCol ? 1 : x2 >= x1 ? 1 : -1
    const c1 = x1 + dir * bulge
    const c2 = x2 - (sameCol ? -bulge : dir * bulge)
    const stroke = colors.tone[l.tone]
    const sw = (1.4 + Math.min(3.2, Math.log10(l.conns + 1))).toFixed(2)
    const dash = l.crossEnv ? ' stroke-dasharray="6 4"' : ''
    parts.push(`<path d="M${x1} ${y1} C${c1} ${y1} ${c2} ${y2} ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="${sw}" opacity="0.85"${dash} marker-end="url(#ar-${l.tone})"/>`)
    const label = l.conns > 0 ? String(l.conns) : ''
    if (label) {
      const mx = (x1 + x2) / 2 + (sameCol ? bulge * 0.75 : 0)
      const my = (y1 + y2) / 2
      parts.push(`<rect x="${mx - 4 - label.length * 3.4}" y="${my - 8}" width="${label.length * 6.8 + 8}" height="16" rx="8" fill="${colors.bg}" stroke="${stroke}" stroke-width="1"/>`)
      parts.push(`<text x="${mx}" y="${my + 4}" font-size="10" text-anchor="middle" fill="${colors.text}">${label}</text>`)
    }
  }

  for (const c of shown) {
    const p = pos.get(c.id)!
    const ring = opts.failedClusters?.has(c.id) ? colors.failed : opts.affectedClusters?.has(c.id) ? colors.affected : null
    const stroke = ring ?? colors.border
    parts.push(`<rect x="${p.x}" y="${p.y}" width="${W}" height="${H}" rx="10" fill="${colors.card}" stroke="${stroke}" stroke-width="${ring ? 2.5 : 1.2}"${c.kind === 'unknown' ? ' stroke-dasharray="5 4"' : ''}/>`)
    parts.push(`<text x="${p.x + 14}" y="${p.y + 26}" font-size="13" font-weight="600" fill="${colors.text}">${xmlEscape(cut(opts.nameOf(c), 26))}</text>`)
    parts.push(`<text x="${p.x + 14}" y="${p.y + 46}" font-size="10.5" fill="${colors.muted}">${xmlEscape(cut(opts.subOf(c), 36))}</text>`)
  }
  parts.push('</svg>')
  return parts.join('\n')
}
