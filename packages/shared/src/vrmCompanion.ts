/**
 * F70 — phần "bạn đồng hành" của nhân vật: ăn mừng khi hết lỗi, nút trên bong bóng cảnh báo,
 * ngủ gật lúc rảnh, giới thiệu công cụ chưa dùng, chụp ảnh PNG.
 *
 * Toàn bộ ở đây là **quyết định thuần** (khi nào, chọn cái gì, bao nhiêu): phần vẽ DOM/three.js ở
 * renderer. Đặt ở `shared` vì renderer không import được `@infra/core`; test nằm ở
 * `packages/core/src/vrm/companion.test.ts`.
 */
import type { AppEventKind, AppEventSeverity, AppEventSource } from './types'

// ---------------------------------------------------------------------------
// Pháo giấy khi hết lỗi
// ---------------------------------------------------------------------------

/** Một mảnh pháo giấy — số tương đối, nơi vẽ tự đổi ra pixel theo cỡ nhân vật trên màn hình. */
export interface ConfettiParticle {
  /** Lệch ngang ở cuối đường bay, theo bề rộng vai (−1…1 × độ toả). */
  dx: number
  /** Bay lên cao nhất bao nhiêu, cùng đơn vị. */
  up: number
  /** Rơi xuống bao nhiêu so với điểm cao nhất, cùng đơn vị. */
  fall: number
  /** Tổng góc xoay (độ), có dấu để mảnh xoay hai chiều. */
  rot: number
  delayMs: number
  lifeMs: number
  /** Cỡ mảnh (px): mảnh dài hẹp đọc ra là "giấy", vuông đều đọc ra là "chấm". */
  w: number
  h: number
  /** Chỉ số màu trong bảng của nơi vẽ. */
  color: number
}

/**
 * Sinh một đợt pháo giấy. Nhận `rng` để test được và để hai lần ăn mừng liền nhau không giống hệt.
 *
 * Bắn LÊN rồi rơi xuống chứ không toả tròn: toả tròn từ đầu nhân vật là có mảnh bay thẳng vào
 * mặt, và nhìn giống vụ nổ hơn là chúc mừng. Mảnh đầu tiên ra ngay (trễ 0) để hiệu ứng trùng
 * đúng nhịp bong bóng ✅ hiện lên.
 *
 * Toả RỘNG, lên THẤP, rơi XA: bản đầu cho lên 1,6–3,2 vai và toả ±1,5 vai — chụp ra thấy một cột
 * giấy hẹp bay vọt lên tận mép trên khung, rồi tắt dần trước khi kịp rơi qua đầu. Mưa giấy phải
 * rơi xuống quanh người mới đọc ra là "ăn mừng".
 */
export function confettiBurst(rng: () => number, count = 26, colors = 5): ConfettiParticle[] {
  const n = Math.max(1, Math.round(count))
  const palette = Math.max(1, Math.round(colors))
  const out: ConfettiParticle[] = []
  for (let i = 0; i < n; i++) {
    // Trải đều hai bên theo chỉ số + nhiễu: bốc ngẫu nhiên thuần hay dồn cả đám về một phía
    const side = (i / Math.max(1, n - 1)) * 2 - 1
    const dx = side * (1.2 + rng() * 1.0) + (rng() * 2 - 1) * 0.3
    const thin = rng() < 0.6
    out.push({
      dx,
      up: 0.9 + rng() * 0.9,
      fall: 2.6 + rng() * 1.4,
      rot: (rng() < 0.5 ? -1 : 1) * (240 + rng() * 480),
      delayMs: i === 0 ? 0 : Math.round(rng() * 300),
      lifeMs: Math.round(1700 + rng() * 800),
      w: thin ? 5 : 7,
      h: thin ? 11 : 7,
      color: i % palette
    })
  }
  return out
}

/** Thời điểm mảnh cuối cùng biến mất (ms) — nơi vẽ hẹn giờ gỡ lớp hiệu ứng theo số này. */
export function confettiEndMs(particles: readonly ConfettiParticle[]): number {
  return particles.reduce((m, p) => Math.max(m, p.delayMs + p.lifeMs), 0)
}

/**
 * Câu hiện trong bong bóng cho một sự kiện. Sự kiện "đã ổn lại" luôn mở đầu bằng ✅: Monitoring và
 * Replication tự viết tiêu đề không có dấu đó, còn URL/tunnel thì có sẵn — không thêm lần hai.
 */
export function bubbleText(kind: AppEventKind, title: string): string {
  const t = title.trim()
  if (kind !== 'recover' || t.startsWith('✅')) return t
  return `✅ ${t}`
}

// ---------------------------------------------------------------------------
// Nút trên bong bóng cảnh báo
// ---------------------------------------------------------------------------

/** Một nút trên bong bóng: mở đúng một công cụ (id trong danh mục công cụ của renderer). */
export interface VrmBubbleAction {
  tool: string
  /** Host của sự kiện — để công cụ biết chọn host có thể mở sẵn ở host đó. */
  hostId: string | null
}

/** Tối đa hai nút: bong bóng rộng 220px, ba nút là chữ trên nút bị cắt. */
export const BUBBLE_ACTIONS_MAX = 2

/**
 * Công cụ nên mời mở cho một sự kiện. Chỉ cho **có chuyện** (alert, mức warning/critical):
 * "đã ổn lại" thì không còn gì phải làm, mời mở công cụ lúc đó là làm phiền.
 *
 * Nút CHỈ mở công cụ, không làm gì khác (không chạy lệnh, không đổi cấu hình) — đúng quy tắc
 * "app không tự chạy lệnh sửa".
 *
 * Danh mục công cụ có thể thiếu một id (Sơ đồ hạ tầng đang ẩn ở bản phát hành): nơi gọi lọc lại
 * theo danh mục thật, hàm này không biết danh mục.
 */
export function eventActions(ev: {
  kind: AppEventKind
  source: AppEventSource
  severity: AppEventSeverity
  hostId: string | null
}): VrmBubbleAction[] {
  if (ev.kind !== 'alert' || ev.severity === 'info') return []
  const h = ev.hostId
  const list: VrmBubbleAction[] = (() => {
    switch (ev.source) {
      case 'monitor':
        // Tải cao / đĩa đầy: xem số đo của chính máy đó
        return [{ tool: 'monitor', hostId: h }]
      case 'watcher':
        return [{ tool: 'monitor', hostId: h }]
      case 'http':
        return [{ tool: 'http-checks', hostId: h }]
      case 'replication':
        return [{ tool: 'replication', hostId: h }]
      case 'tunnel':
        return [{ tool: 'tunnels', hostId: h }]
      case 'map':
        return [{ tool: 'infra-map', hostId: h }]
      case 'check':
        return [{ tool: 'jobs', hostId: h }]
      default:
        // terminal = user đang ngồi ngay ở terminal đó; user/app/remote không có công cụ riêng
        return []
    }
  })()
  return list.slice(0, BUBBLE_ACTIONS_MAX)
}

/** Bong bóng có nút sống lâu hơn: phải đủ thời gian đọc xong rồi mới với chuột tới nút. */
export const BUBBLE_MS = 6_000
export const BUBBLE_ACTION_MS = 12_000

// ---------------------------------------------------------------------------
// Ngủ gật lúc rảnh
// ---------------------------------------------------------------------------

/** Ban ngày: để yên chừng này thì bắt đầu lim dim. */
export const REST_IDLE_DAY_MS = 5 * 60_000
/** Về đêm buồn ngủ nhanh hơn — nhưng không ngủ lúc user đang gõ, chỉ sớm hơn khi user để yên. */
export const REST_IDLE_NIGHT_MS = 90_000
/** Giờ "về đêm" theo giờ máy: 23:00 → trước 05:00. */
export const REST_NIGHT_FROM = 23
export const REST_NIGHT_TO = 5

export function isNightHour(hour: number): boolean {
  if (!Number.isFinite(hour)) return false
  const h = ((Math.floor(hour) % 24) + 24) % 24
  return h >= REST_NIGHT_FROM || h < REST_NIGHT_TO
}

/**
 * Đã đến lúc ngủ gật chưa. `idleMs` = từ lần cuối user chạm chuột/phím trong cửa sổ app.
 *
 * Số hỏng (âm, NaN) → không ngủ: nhân vật đang thức mà tự lim dim vì một phép trừ sai thì trông
 * như hỏng, còn thức thêm vài phút thì không ai để ý.
 */
export function restDue(idleMs: number, hour: number): boolean {
  if (!Number.isFinite(idleMs) || idleMs < 0) return false
  return idleMs >= (isNightHour(hour) ? REST_IDLE_NIGHT_MS : REST_IDLE_DAY_MS)
}

/** Một nhịp gật gù (ms). */
export const DOZE_NOD_MS = 7_000

/**
 * Độ cúi đầu của nhịp gật gù tại thời điểm `tMs`, 0 (ngẩng) … 1 (gục hẳn).
 *
 * Gục DẦN rồi giật NGẨNG lên nhanh, rồi nghỉ một quãng: đó là dáng ngủ gật người ta nhận ra
 * ngay. Dao động sin đều thì đọc ra là "đang gật đầu đồng ý". Liên tục ở mọi điểm nối (0 → 1 → 0
 * → giữ 0) để không có frame nào giật.
 */
export function dozeNod(tMs: number, periodMs = DOZE_NOD_MS): number {
  if (!Number.isFinite(tMs) || !(periodMs > 0)) return 0
  const p = (((tMs % periodMs) + periodMs) % periodMs) / periodMs
  const DROOP_END = 0.72
  const SNAP_END = 0.8
  if (p < DROOP_END) {
    const x = p / DROOP_END
    return x * x * (3 - 2 * x)
  }
  if (p < SNAP_END) {
    const x = (p - DROOP_END) / (SNAP_END - DROOP_END)
    // Ra nhanh ở đầu (giật mình ngẩng lên), chậm dần ở cuối
    return (1 - x) * (1 - x)
  }
  return 0
}

// ---------------------------------------------------------------------------
// Giới thiệu công cụ chưa dùng
// ---------------------------------------------------------------------------

/**
 * Công cụ nhân vật được phép giới thiệu, THEO THỨ TỰ hữu ích. Danh sách chọn tay chứ không lấy
 * cả danh mục: giới thiệu "Nhập từ DigitalOcean" cho người không dùng DigitalOcean là nhiễu.
 */
export const TOOL_INTRO_IDS: readonly string[] = [
  'monitor',
  'http-checks',
  'tunnels',
  'snippets',
  'bulk',
  'workspaces',
  'replication',
  'sftp',
  'infra-map'
]
/** Giữa hai lần giới thiệu công cụ. */
export const TOOL_INTRO_GAP_MS = 45 * 60_000
/** Tối đa mỗi 24 giờ. */
export const TOOL_INTRO_PER_DAY = 2
/** Tối đa từ trước tới giờ — quá số này thì thôi hẳn, dù còn công cụ chưa dùng. */
export const TOOL_INTRO_TOTAL = 6
const DAY_MS = 24 * 60 * 60_000

/**
 * Chọn công cụ để giới thiệu lần này, `null` = lần này không giới thiệu.
 *
 * Mỗi công cụ **một lần** (kể cả khi user không bấm thử), chỉ công cụ **chưa mở lần nào**, cách
 * nhau ít nhất `TOOL_INTRO_GAP_MS`, không quá `TOOL_INTRO_PER_DAY` lần một ngày và
 * `TOOL_INTRO_TOTAL` lần tất cả. Nhắc lại thứ user đã biết là cách nhanh nhất để họ tắt nhân vật.
 */
export function pickToolIntro(input: {
  /** Id theo thứ tự ưu tiên — thường là `TOOL_INTRO_IDS` đã lọc theo danh mục thật. */
  candidates: readonly string[]
  /** Id công cụ đã từng mở (bất kỳ đường nào). */
  used: readonly string[]
  /** Id đã giới thiệu. */
  introduced: readonly string[]
  /** Các mốc đã giới thiệu (ms). */
  shownAt: readonly number[]
  now: number
}): string | null {
  const { candidates, used, introduced, shownAt, now } = input
  if (introduced.length >= TOOL_INTRO_TOTAL) return null
  const last = shownAt.reduce((m, t) => (Number.isFinite(t) ? Math.max(m, t) : m), -Infinity)
  if (now - last < TOOL_INTRO_GAP_MS) return null
  const today = shownAt.filter((t) => Number.isFinite(t) && now - t < DAY_MS && now >= t).length
  if (today >= TOOL_INTRO_PER_DAY) return null
  return candidates.find((id) => !used.includes(id) && !introduced.includes(id)) ?? null
}

/** Còn công cụ nào có thể giới thiệu về sau không (dù lần này bị giới hạn chặn). */
export function toolIntroLeft(input: { candidates: readonly string[]; used: readonly string[]; introduced: readonly string[] }): boolean {
  if (input.introduced.length >= TOOL_INTRO_TOTAL) return false
  return input.candidates.some((id) => !input.used.includes(id) && !input.introduced.includes(id))
}

/**
 * Lượt nói kế tiếp xen kẽ hai loại: gợi ý thao tác với nhân vật, rồi giới thiệu công cụ. Có cả
 * hai thì đổi lượt so với lần trước — dồn hết gợi ý thao tác trước thì có người không bao giờ
 * nghe tới công cụ (họ không làm đủ bảy thao tác).
 */
export function pickTipKind(hasGesture: boolean, hasTool: boolean, lastKind: 'gesture' | 'tool' | null): 'gesture' | 'tool' | null {
  if (hasGesture && hasTool) return lastKind === 'gesture' ? 'tool' : 'gesture'
  if (hasGesture) return 'gesture'
  if (hasTool) return 'tool'
  return null
}

/** Mô tả công cụ dài quá thì cắt ở ranh giới từ — bong bóng chỉ chứa vài dòng. */
export const TOOL_INTRO_DESC_MAX = 110

/** Câu nhân vật nói khi giới thiệu một công cụ. `name`/`desc` là chữ đã dịch của danh mục. */
export function toolIntroLine(name: string, desc: string): string {
  let d = desc.trim().replace(/\s+/g, ' ')
  if (d.length > TOOL_INTRO_DESC_MAX) {
    const cut = d.slice(0, TOOL_INTRO_DESC_MAX)
    const at = cut.lastIndexOf(' ')
    d = `${(at > TOOL_INTRO_DESC_MAX * 0.6 ? cut.slice(0, at) : cut).replace(/[,;:\s—–-]+$/, '')}…`
  }
  return `Onii~ chưa mở ${name.trim()} lần nào nè: ${d}`
}

// ---------------------------------------------------------------------------
// Chụp ảnh nhân vật ra PNG
// ---------------------------------------------------------------------------

/** Cạnh dài nhất của ảnh chụp (px) — đủ nét để làm hình nền/avatar mà file không quá vài MB. */
export const SNAPSHOT_MAX_SIDE = 2048
/** Không phóng quá 4 lần cỡ đang hiện: hơn nữa là tốn GPU mà model không có thêm chi tiết. */
export const SNAPSHOT_MAX_SCALE = 4
/** Giới hạn file main chịu ghi — chặn renderer gửi rác cỡ lớn. */
export const SNAPSHOT_MAX_BYTES = 32 * 1024 * 1024

/** Hệ số pixel khi chụp: phóng cho cạnh dài chạm `SNAPSHOT_MAX_SIDE`, không nhỏ hơn 1. */
export function snapshotScale(cssW: number, cssH: number): number {
  const side = Math.max(cssW, cssH)
  if (!Number.isFinite(side) || side <= 0) return 1
  return Math.max(1, Math.min(SNAPSHOT_MAX_SCALE, SNAPSHOT_MAX_SIDE / side))
}

/**
 * Hình chữ nhật nhỏ nhất chứa mọi pixel có alpha > `threshold`, nới thêm `pad` px và kẹp trong ảnh.
 * `null` = ảnh trống (model chưa vẽ ra gì — nơi gọi báo lỗi thay vì lưu một file trong suốt).
 *
 * Ngưỡng > 0 vì viền khử răng cưa để lại alpha rất nhỏ quanh bóng nhân vật; cắt theo đó là ảnh
 * dư một quầng lề vô hình.
 */
export function alphaBounds(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  threshold = 8,
  pad = 0
): { x: number; y: number; w: number; h: number } | null {
  if (!(width > 0) || !(height > 0) || rgba.length < width * height * 4) return null
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    for (let x = 0; x < width; x++) {
      if ((rgba[row + x * 4 + 3] ?? 0) > threshold) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  const p = Math.max(0, Math.round(pad))
  const x0 = Math.max(0, minX - p)
  const y0 = Math.max(0, minY - p)
  const x1 = Math.min(width - 1, maxX + p)
  const y1 = Math.min(height - 1, maxY + p)
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

/** Bytes có phải file PNG không (8 byte chữ ký) — main kiểm trước khi ghi ra đĩa. */
export function isPngBytes(bytes: ArrayLike<number> | null | undefined): boolean {
  if (!bytes || bytes.length < PNG_SIGNATURE.length) return false
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b)
}

/**
 * Tên file gợi ý: `<tên model>-YYYYMMDD-HHmm.png`. Ký tự không hợp lệ trong tên file Windows/macOS
 * bị bỏ; tên rỗng thì dùng `assistant`.
 */
export function snapshotFileName(modelName: string | null | undefined, at: Date): string {
  const base =
    (modelName ?? '')
      .replace(/\.vrm$/i, '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 60)
      .replace(/^[.-]+|[.-]+$/g, '') || 'assistant'
  const z = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${at.getFullYear()}${z(at.getMonth() + 1)}${z(at.getDate())}-${z(at.getHours())}${z(at.getMinutes())}`
  return `${base}-${stamp}.png`
}
