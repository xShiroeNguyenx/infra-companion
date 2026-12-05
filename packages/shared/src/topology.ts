/**
 * Hình học và gom nhóm THUẦN cho các màn hình dạng sơ đồ ở renderer (Tunnels, Bulk Execution,
 * Theo dõi URL). Đặt ở `shared` để renderer dùng được mà không kéo `@infra/core` vào bundle web,
 * và vẫn có test (vitest chỉ quét `packages/core`).
 */

/** Một nhóm hàng liền nhau trong sơ đồ "một nút → nhiều hàng". */
export interface RowGroup<T> {
  key: string
  items: T[]
  /** Chỉ số hàng (tính từ 0, trên toàn sơ đồ) của phần tử đầu nhóm. */
  firstRow: number
  /** Hàng "ảo" nằm giữa nhóm — có thể là số lẻ (.5) khi nhóm có số phần tử chẵn. */
  centerRow: number
}

/**
 * Gom các phần tử theo khoá thành những khối hàng LIỀN nhau, giữ thứ tự xuất hiện đầu tiên của
 * từng khoá và thứ tự gốc bên trong mỗi nhóm. Nút cha của nhóm (vd host SSH của các tunnel) vẽ ở
 * `centerRow` nên các đường nối toả đều lên xuống thay vì dồn về một phía.
 */
export function groupRows<T>(items: readonly T[], keyOf: (item: T) => string): RowGroup<T>[] {
  const byKey = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const list = byKey.get(key)
    if (list) list.push(item)
    else byKey.set(key, [item])
  }
  const groups: RowGroup<T>[] = []
  let row = 0
  for (const [key, list] of byKey) {
    groups.push({ key, items: list, firstRow: row, centerRow: row + (list.length - 1) / 2 })
    row += list.length
  }
  return groups
}

export type UptimeBucketState = 'empty' | 'ok' | 'degraded' | 'down'

export interface UptimeBucket {
  from: number
  to: number
  total: number
  fails: number
  /** `degraded` = có cả lần đo ok lẫn fail trong ô; `down` = mọi lần đo trong ô đều fail. */
  state: UptimeBucketState
}

/**
 * Chia khoảng `[from, to]` thành `count` ô đều nhau và xếp từng lần đo vào ô của nó — cho dải
 * thanh uptime kiểu trang status. Lần đo ngoài khoảng bị bỏ qua; lần đo đúng tại `to` thuộc ô cuối.
 * Ô không có lần đo nào là `empty` (KHÔNG coi là ok: chưa đo thì không biết).
 */
export function uptimeBuckets(
  results: ReadonlyArray<{ readonly ts: number; readonly ok: boolean }>,
  from: number,
  to: number,
  count: number
): UptimeBucket[] {
  const n = Math.max(1, Math.floor(count))
  const span = Math.max(1, to - from)
  const buckets: UptimeBucket[] = Array.from({ length: n }, (_, i) => ({
    from: from + (span * i) / n,
    to: from + (span * (i + 1)) / n,
    total: 0,
    fails: 0,
    state: 'empty' as UptimeBucketState
  }))
  for (const result of results) {
    if (result.ts < from || result.ts > to) continue
    const bucket = buckets[Math.min(n - 1, Math.floor(((result.ts - from) / span) * n))]!
    bucket.total += 1
    if (!result.ok) bucket.fails += 1
  }
  for (const bucket of buckets) {
    bucket.state = bucket.total === 0 ? 'empty' : bucket.fails === 0 ? 'ok' : bucket.fails === bucket.total ? 'down' : 'degraded'
  }
  return buckets
}

/** Phần của một kết quả bulk mà việc gom nhóm cần đến. */
export interface OutputGroupable {
  readonly phase: string
  readonly code: number | null
  readonly stdout: string
  readonly error?: string
}

/**
 * Gom các host đã CHẠY XONG theo output giống hệt nhau (mã thoát + stdout đã trim + lỗi), nhóm
 * đông nhất đứng trước — host "lệch" là host rơi vào nhóm nhỏ. Host còn chờ/đang chạy không được
 * xếp vào nhóm nào: output chưa đủ thì chưa so được.
 */
export function groupByOutput<T extends OutputGroupable>(results: readonly T[]): T[][] {
  const map = new Map<string, T[]>()
  for (const result of results) {
    if (result.phase !== 'done' && result.phase !== 'error') continue
    const key = `${result.code}\u0000${result.stdout.trim()}\u0000${result.error ?? ''}`
    const list = map.get(key)
    if (list) list.push(result)
    else map.set(key, [result])
  }
  // sort ổn định: hai nhóm cùng cỡ giữ thứ tự xuất hiện
  return [...map.values()].sort((a, b) => b.length - a.length)
}
