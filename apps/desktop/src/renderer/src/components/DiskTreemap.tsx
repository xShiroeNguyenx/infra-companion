import { squarify, type DiskEntryDto } from '@infra/shared'
import { useT } from '../i18n'

/**
 * Bản đồ dung lượng của MỘT cấp thư mục: mỗi thư mục con là một ô, diện tích ô = dung lượng.
 * Bấm ô để đi xuống — cùng hành động với bấm dòng trong danh sách bên dưới.
 *
 * Hai ô không phải thư mục:
 *  · "file ngay tại đây" (kẻ sọc) = phần dung lượng nằm ở file trực tiếp trong thư mục đang xem,
 *    `du -d 1` không liệt kê riêng. Bấm là quét file lớn nhất.
 *  · "N mục nhỏ" = các thư mục quá bé để vẽ thành ô đọc được, gộp lại cho khỏi thành sợi chỉ.
 *
 * Toạ độ tính trong khung ảo 1000×400 rồi đặt bằng %, khung thật giữ đúng tỉ lệ 5:2 nên ô gần
 * vuông trong phép tính cũng gần vuông trên màn hình.
 */

const VIEW_W = 1000
const VIEW_H = 400
/** Thư mục chiếm dưới ngưỡng này (% tổng các ô) thì gộp vào "mục nhỏ". */
const SMALL_SHARE = 0.012

type Tile =
  | { kind: 'dir'; entry: DiskEntryDto; sizeKb: number }
  | { kind: 'loose'; sizeKb: number }
  | { kind: 'other'; count: number; sizeKb: number }

export function DiskTreemap({
  entries,
  looseKb,
  busy,
  formatKb,
  onPick,
  onFiles
}: {
  readonly entries: readonly DiskEntryDto[]
  /** Dung lượng nằm ở file ngay trong thư mục đang xem (không thuộc thư mục con nào). */
  readonly looseKb: number
  readonly busy: boolean
  readonly formatKb: (sizeKb: number) => string
  readonly onPick: (path: string) => void
  readonly onFiles: () => void
}) {
  const t = useT()
  const sum = entries.reduce((n, e) => n + Math.max(0, e.sizeKb), 0) + Math.max(0, looseKb)
  if (sum <= 0) return null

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

  return (
    <div className="mb-2">
      <div className="mb-1 flex items-baseline gap-2">
        <span className="text-subtle text-[10px] font-semibold tracking-wider uppercase">{t('disk.mapTitle')}</span>
        <span className="text-subtle min-w-0 flex-1 truncate text-[10px]">{t('disk.mapHint')}</span>
      </div>
      <div className="ui-well border-edge bg-input relative aspect-[5/2] w-full max-w-[1100px] overflow-hidden rounded border">
        {rects.map((rect) => {
          const tile = tiles[rect.index]!
          const share = tile.sizeKb / sum
          const percent = Math.round(share * 100)
          const box = {
            left: `${(rect.x / VIEW_W) * 100}%`,
            top: `${(rect.y / VIEW_H) * 100}%`,
            width: `${(rect.w / VIEW_W) * 100}%`,
            height: `${(rect.h / VIEW_H) * 100}%`
          }
          // Ô đủ chỗ mới viết chữ; ô bé chỉ còn màu + tooltip
          const showName = rect.w >= 70 && rect.h >= 34
          const showSize = showName && rect.h >= 62
          const name = tile.kind === 'dir' ? tile.entry.name : tile.kind === 'loose' ? t('disk.mapLoose') : t('disk.mapOther', { n: tile.count })
          const title = `${name} · ${formatKb(tile.sizeKb)} · ${percent}%`
          const label = (
            <>
              {showName && <span className={`block truncate text-[11px] leading-tight ${tile.kind === 'dir' ? 'font-mono font-medium' : 'italic'}`}>{name}</span>}
              {showSize && (
                <span className="block truncate text-[10px] leading-tight opacity-80">
                  {formatKb(tile.sizeKb)} · {percent}%
                </span>
              )}
            </>
          )
          // 1px hở mỗi phía để các ô tách nhau mà không cần viền
          const frame = 'absolute p-px'
          if (tile.kind === 'other') {
            return (
              <div key="other" className={frame} style={box} title={title}>
                <div className="bg-hover text-subtle h-full w-full overflow-hidden rounded-sm px-1.5 py-1">{label}</div>
              </div>
            )
          }
          const loose = tile.kind === 'loose'
          // Ô càng lớn càng đậm: nhìn màu cũng ra thứ tự, không chỉ nhìn diện tích
          const mix = Math.round(20 + 60 * Math.min(1, share * 1.6))
          return (
            <div key={loose ? 'loose' : tile.entry.path} className={frame} style={box}>
              <button
                type="button"
                disabled={busy}
                title={title}
                onClick={() => (loose ? onFiles() : onPick(tile.entry.path))}
                // Nền đậm thì chữ trắng — theme sáng có chữ mặc định màu tối, đặt lên xanh đậm là mất
                className={`hover:ring-accent-fg block h-full w-full cursor-pointer overflow-hidden rounded-sm px-1.5 py-1 text-left hover:ring-1 disabled:cursor-default ${
                  !loose && mix >= 50 ? 'text-white' : 'text-content'
                }`}
                style={{
                  background: loose
                    ? 'repeating-linear-gradient(135deg, var(--c-hover) 0 6px, var(--c-elevated) 6px 12px)'
                    : `color-mix(in srgb, var(--c-accent) ${mix}%, var(--c-input))`
                }}
              >
                {label}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
