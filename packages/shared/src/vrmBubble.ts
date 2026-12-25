/**
 * Bong bóng thoại của nhân vật 3D: chọn khung nào và đặt ở đâu để đầu mũi nhọn chỉ ĐÚNG vào nhân vật.
 *
 * Trước 0.19.3 chỉ có một khung, mũi nhọn cố định ở ~66% bề ngang. Bong bóng bị kẹp trong cửa sổ
 * nên khi nhân vật đứng sát mép, mũi nhọn lệch hẳn ra ngoài (sát mép trái lệch ~120px). Giờ có bốn
 * khung vẽ sẵn: mũi dưới-trái, dưới-giữa, dưới-phải và mũi trên-giữa (khi không còn chỗ trên đầu).
 *
 * Số đo lấy từ chính bốn file ảnh (cùng khung cắt 1018px, thân bong bóng trùng nhau từng pixel).
 * Đổi ảnh thì đo lại mấy con số dưới đây.
 */
export type VrmBubbleTail = 'left' | 'center' | 'right' | 'up'

export const VRM_BUBBLE = {
  /** Bề ngang hiển thị: vừa cửa sổ nhân vật ngoài desktop (300px) và không bị kéo giãn ngang */
  width: 284,
  /** Bề ngang ảnh gốc */
  srcWidth: 1018,
  /** Chiều cao ảnh gốc: ba khung mũi dưới cao hơn khung mũi trên vì có phần mũi nhọn bên dưới */
  srcHeight: { down: 315, up: 272 },
  /** Đầu mũi nhọn trong ảnh gốc (px). Mũi dưới đo từ ĐÁY ảnh lên, mũi trên đo từ ĐỈNH ảnh xuống */
  tip: {
    left: { x: 66, edge: 12 },
    center: { x: 506, edge: 17 },
    right: { x: 926, edge: 13 },
    up: { x: 506.5, edge: 16 }
  },
  /** Khoảng hở giữa đầu mũi nhọn và nhân vật */
  gap: 2,
  /** Lề tối thiểu tới mép cửa sổ */
  margin: 8,
  /** Lệch tối đa vẫn coi là "chỉ trúng": tránh đổi khung chỉ vì lệch nửa pixel */
  tolerance: 2
} as const

export interface VrmRect {
  left: number
  top: number
  width: number
  height: number
}

export interface VrmBubblePlaceInput {
  /** Khung nhân vật trên màn hình: dạng bong bóng là cả hình tròn, dạng toàn thân là thân người */
  anchor: VrmRect
  /** Chiều cao bong bóng khi dùng khung mũi DƯỚI (đo từ DOM; nơi gọi tự quy đổi nếu đang hiện khung mũi trên) */
  height: number
  viewWidth: number
  viewHeight: number
}

export interface VrmBubblePlacement {
  tail: VrmBubbleTail
  left: number
  top: number
  /** Toạ độ đầu mũi nhọn sau khi đặt: để test và để nơi gọi kiểm lại */
  tipX: number
  tipY: number
}

const SCALE = VRM_BUBBLE.width / VRM_BUBBLE.srcWidth

/** Khung mũi trên thấp hơn khung mũi dưới đúng phần ảnh bị bớt (thân bong bóng và lề chữ giữ nguyên). */
export const VRM_BUBBLE_UP_SHORTER = (VRM_BUBBLE.srcHeight.down - VRM_BUBBLE.srcHeight.up) * SCALE

/**
 * Chọn khung và vị trí cho bong bóng.
 *
 * - Ưu tiên đặt TRÊN đầu nhân vật. Không đủ chỗ (kéo nhân vật lên sát mép trên) thì đặt DƯỚI nhân vật
 *   với khung mũi trên. Không chỗ nào đủ thì vẫn đặt trên và kẹp vào cửa sổ, như trước 0.19.3.
 * - Khi đặt trên: ưu tiên mũi giữa; sát mép trái dùng mũi trái, sát mép phải dùng mũi phải. Hai mũi
 *   bên nằm ở ~6% và ~91% bề ngang nên ở mọi vị trí hợp lệ đều canh trúng tâm nhân vật được.
 * - Khung mũi trên chỉ có mũi giữa: sát mép thì mũi nhọn có thể lệch, chấp nhận.
 */
export function vrmBubblePlace(i: VrmBubblePlaceInput): VrmBubblePlacement {
  const { width: W, gap, margin: M, tolerance } = VRM_BUBBLE
  const cx = i.anchor.left + i.anchor.width / 2
  const minLeft = M
  const maxLeft = Math.max(M, i.viewWidth - W - M)
  const clampLeft = (v: number): number => Math.min(Math.max(v, minLeft), maxLeft)

  const pickX = (tails: readonly Exclude<VrmBubbleTail, 'up'>[] | readonly ['up']): { tail: VrmBubbleTail; left: number } => {
    let best: { tail: VrmBubbleTail; left: number; err: number } | null = null
    for (const tail of tails) {
      const want = cx - VRM_BUBBLE.tip[tail].x * SCALE
      const left = clampLeft(want)
      const err = Math.abs(left - want)
      if (err <= tolerance) return { tail, left }
      if (!best || err < best.err) best = { tail, left, err }
    }
    return best!
  }

  const downHeight = i.height
  const upHeight = i.height - VRM_BUBBLE_UP_SHORTER

  // Đặt trên: đầu mũi nhọn (cách đáy khung `edge`) nằm ngay trên đỉnh nhân vật
  const above = (tail: Exclude<VrmBubbleTail, 'up'>): number =>
    i.anchor.top - gap - downHeight + VRM_BUBBLE.tip[tail].edge * SCALE
  // Đặt dưới: đầu mũi nhọn (cách đỉnh khung `edge`) nằm ngay dưới đáy nhân vật
  const belowTop = i.anchor.top + i.anchor.height + gap - VRM_BUBBLE.tip.up.edge * SCALE

  const x = pickX(['center', 'left', 'right'] as const)
  const downTail = x.tail as Exclude<VrmBubbleTail, 'up'>
  const downTop = above(downTail)
  const fitsAbove = downTop >= M
  const fitsBelow = belowTop + upHeight <= i.viewHeight - M

  if (!fitsAbove && fitsBelow) {
    const u = pickX(['up'] as const)
    return { tail: 'up', left: u.left, top: belowTop, tipX: u.left + VRM_BUBBLE.tip.up.x * SCALE, tipY: belowTop + VRM_BUBBLE.tip.up.edge * SCALE }
  }
  const top = Math.max(M, downTop)
  return {
    tail: downTail,
    left: x.left,
    top,
    tipX: x.left + VRM_BUBBLE.tip[downTail].x * SCALE,
    tipY: top + downHeight - VRM_BUBBLE.tip[downTail].edge * SCALE
  }
}
