import { squarify, type DiskEntryDto } from '@infra/shared'
import { useT } from '../../i18n'
import { FolderIcon } from './diskIcons'
import { formatKb } from './format'

/**
 * Bản đồ dung lượng của MỘT cấp thư mục: mỗi thư mục con là một ô, diện tích ô = dung lượng.
 * Bấm ô để đi xuống — cùng hành động với bấm dòng ở cột "Chi tiết thư mục".
 *
 * Hai ô không phải thư mục:
 *  · "file ngay tại đây" (kẻ sọc) = phần dung lượng nằm ở file trực tiếp trong thư mục đang xem,
 *    `du -d 1` không liệt kê riêng. Bấm là tìm file lớn nhất.
 *  · "N mục nhỏ" = các thư mục quá bé để vẽ thành ô đọc được, gộp lại cho khỏi thành sợi chỉ.
 *
 * Toạ độ tính trong khung ảo rồi đặt bằng %, khung thật giữ đúng tỉ lệ đó nên ô gần vuông trong
 * phép tính cũng gần vuông trên màn hình.
 */

const VIEW_W = 1000
const VIEW_H = 500
/** Thư mục chiếm dưới ngưỡng này (% tổng các ô) thì gộp vào "mục nhỏ". */
const SMALL_SHARE = 0.012
/**
 * Màu ô theo thứ tự lớn → nhỏ (hồng → tím → chàm → xanh). Bảng cố định chứ không lấy màu nhấn:
 * đây là biểu đồ, các ô cạnh nhau phải phân biệt được dù user chọn màu nhấn nào. Chữ trắng trên
 * mọi ô vì nền được trộn với chàm đậm, đọc được ở cả theme sáng.
 */
const PALETTE = ['#d946ef', '#a855f7', '#8b5cf6', '#6366f1', '#3b82f6', '#0ea5e9', '#14b8a6', '#ec4899']

type Tile =
  | { kind: 'dir'; entry: DiskEntryDto; sizeKb: number }
  | { kind: 'loose'; sizeKb: number }
  | { kind: 'other'; count: number; sizeKb: number }

export function DiskTreemap({
  entries,
  looseKb,
  busy,
  onPick,
  onFiles
}: {
  readonly entries: readonly DiskEntryDto[]
  /** Dung lượng nằm ở file ngay trong thư mục đang xem (không thuộc thư mục con nào). */
  readonly looseKb: number
  readonly busy: boolean
  readonly onPick: (path: string) => void
  readonly onFiles: () => void
}) {
  const t = useT()
  const sum = entries.reduce((n, e) => n + Math.max(0, e.sizeKb), 0) + Math.max(0, looseKb)
  if (sum <= 0) {
    return <p className="text-subtle py-10 text-center text-xs">{t('disk.empty')}</p>
  }

  const tiles: Tile[] = []
  let otherKb = 0
  let otherCount = 0
  for (const entry of entries) {
    if (entry.sizeKb <= 0) continue
    if (entry.sizeKb / sum < SMALL_SHARE) {
      otherKb += entry.sizeKb
      otherCount += 1
    } else {
      tiles.push({ kind: 'dir', entry, sizeKb: entry.sizeKb })
    }
  }
  if (looseKb / sum >= SMALL_SHARE) tiles.push({ kind: 'loose', sizeKb: looseKb })
  if (otherCount > 0) tiles.push({ kind: 'other', count: otherCount, sizeKb: otherKb })

  const rects = squarify(
    tiles.map((tile) => tile.sizeKb),
    VIEW_W,
    VIEW_H
  )

  let dirIndex = 0
  return (
    <div className="dk-map relative w-full overflow-hidden rounded-xl" style={{ aspectRatio: `${VIEW_W} / ${VIEW_H}` }}>
      {rects.map((rect) => {
        const tile = tiles[rect.index]!
        const percent = Math.round((tile.sizeKb / sum) * 1000) / 10
        const box = {
          left: `${(rect.x / VIEW_W) * 100}%`,
          top: `${(rect.y / VIEW_H) * 100}%`,
          width: `${(rect.w / VIEW_W) * 100}%`,
          height: `${(rect.h / VIEW_H) * 100}%`
        }
        // Ô đủ chỗ mới viết chữ; ô bé chỉ còn màu + tooltip
        const showName = rect.w >= 80 && rect.h >= 50
        const showSize = showName && rect.h >= 80
        const showIcon = showName && rect.h >= 120
        const name =
          tile.kind === 'dir' ? tile.entry.name : tile.kind === 'loose' ? t('disk.mapLoose') : t('disk.mapOther', { n: tile.count })
        const title = `${name} · ${formatKb(tile.sizeKb)} · ${percent}%`
        const label = (
          <span className="flex h-full flex-col justify-end gap-0.5">
            {showIcon && tile.kind === 'dir' && <FolderIcon className="mb-1 h-6 w-6 opacity-90" />}
            {showName && (
              <span className={`block truncate text-[13px] leading-tight font-semibold ${tile.kind === 'dir' ? '' : 'italic'}`}>
                {name}
              </span>
            )}
            {showSize && (
              <span className="block truncate text-[12px] leading-tight opacity-90">
                {formatKb(tile.sizeKb)} · {percent}%
              </span>
            )}
          </span>
        )
        if (tile.kind === 'other') {
          return (
            <div key="other" className="absolute p-1" style={box} title={title}>
              <div className="dk-tile dk-tile-other h-full w-full overflow-hidden rounded-lg px-3 py-2">{label}</div>
            </div>
          )
        }
        if (tile.kind === 'loose') {
          return (
            <div key="loose" className="absolute p-1" style={box}>
              <button
                type="button"
                disabled={busy}
                title={title}
                onClick={onFiles}
                className="dk-tile dk-tile-loose block h-full w-full overflow-hidden rounded-lg px-3 py-2 text-left"
              >
                {label}
              </button>
            </div>
          )
        }
        const color = PALETTE[dirIndex++ % PALETTE.length]!
        return (
          <div key={tile.entry.path} className="absolute p-1" style={box}>
            <button
              type="button"
              disabled={busy}
              title={title}
              onClick={() => onPick(tile.entry.path)}
              className="dk-tile block h-full w-full overflow-hidden rounded-lg px-3 py-2 text-left"
              style={{ ['--tile' as string]: color }}
            >
              {label}
            </button>
          </div>
        )
      })}
    </div>
  )
}
