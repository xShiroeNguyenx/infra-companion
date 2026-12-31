import type { ConnScanDto, LostConnDto, MapScanEvent } from '@infra/shared'
import { MAP_CLOSE_WAIT_WARN, MAP_IGNORED_PORTS, MAP_LOST_FORGET_MS, isLoopbackIp, isPrivateIp } from '@infra/shared'

/**
 * Lịch sử kết nối của MỘT host qua các lần quét sơ đồ — để phát hiện kết nối bị MẤT (docs/infra-map.md,
 * đợt 3). Một lần quét chỉ cho biết "đang có gì"; "lẽ ra phải có mà không còn" cần nhớ những lần trước.
 *
 * Chống báo nhầm (kết nối HTTP ngắn hạn lúc có lúc không là chuyện thường):
 *  - chỉ kết nối RA (bên gọi) mới được coi là mất — đó là phụ thuộc của máy này;
 *  - "thấy" = có ESTAB HOẶC có TIME-WAIT chiều ra tới đúng ip:cổng đó. Client đóng kết nối sau mỗi
 *    request (`disablereuse=On`, không keep-alive) thì lúc quét hầu như chỉ còn TIME-WAIT; chỉ đếm
 *    ESTAB là báo "mất" giả. TIME-WAIT chỉ làm mới mục ĐÃ có, không tự tạo mục (dòng TIME-WAIT của
 *    service nghe ở cổng cao sẽ đẻ ra hàng trăm mục rác theo cổng ephemeral của client);
 *  - phải ỔN ĐỊNH trước đã: thấy ở ≥ 3 lần quét VÀ ≥ 60% của tối đa 30 lần quét GẦN NHẤT. Tỉ lệ tính
 *    trên cả đời thì một đợt báo giả dài (hay một lần đổi cấu hình) kéo tỉ lệ xuống và giữ nó ở đó
 *    nhiều ngày;
 *  - phải vắng 2 lần quét LIÊN TIẾP (một lần vắng có thể là pool vừa đóng mở lại);
 *  - lần quét bị cắt (trần dòng) không tính là "vắng" — có thể dòng đó nằm ở phần bị cắt;
 *  - chống nảy: đã báo "mất" 2 lần trong 1 giờ thì các lần mất / nối lại tiếp theo của kết nối đó
 *    chỉ đổi trạng thái (sơ đồ vẫn hiện), không bắn thêm sự kiện, cho tới khi yên được 1 giờ;
 *  - chỉ theo dõi "mất" khi đầu kia có địa chỉ CỐ ĐỊNH: IP nội bộ, loopback, hoặc IP của một host
 *    người dùng đã thêm (`knownIps`). Dịch vụ internet (Google, CDN, API bên thứ ba) trả IP xoay vòng
 *    theo DNS: client chuyển sang IP mới mỗi vài phút, IP cũ "vắng" dù dịch vụ vẫn sống — báo theo
 *    từng IP là báo giả hàng loạt. Kết nối đó vẫn được nhớ (sơ đồ vẫn vẽ, SYN-SENT / CLOSE-WAIT vẫn báo);
 *  - máy tự gọi service của CHÍNH NÓ (reverse proxy gọi lại vhost cùng máy, httpd → Tomcat ::1:8080) thì
 *    không phải đoán: cùng lần quét đã cho biết cổng đó còn ai nghe không. Còn nghe = không mất, dù vắng
 *    bao nhiêu lần. TIME-WAIT chiều ra không cứu được ca này: khi phía server đóng trước, TIME-WAIT nằm
 *    ở đầu `:443`, không phải đầu client.
 *
 * Cũng ghi SYN-SENT kéo dài (bên kia không trả lời — tường lửa, máy chết, service chết) và CLOSE-WAIT
 * dồn (app không đóng socket — rò kết nối) khi chúng kéo dài 2 lần quét, mỗi đợt báo MỘT lần. Một đợt chỉ
 * hết khi các lần quét thấy yên suốt `PROBLEM_QUIET_MS`: client gọi máy chết theo nhịp (httpd thử lại
 * backend mỗi phút) nên SYN-SENT lúc quét trúng lúc không, coi mỗi lần quét trượt là hết đợt thì một sự cố
 * báo hàng chục lần. Lúc app tắt không tính là yên — chỉ lần quét mới cho biết điều đó.
 */

export interface ConnHistoryEntry {
  dir: 'in' | 'out'
  peerIp: string
  /** out: cổng bên kia; in: cổng của máy này. */
  port: number
  process: string | null
  firstSeen: number
  /** Lần cuối còn thấy (ESTAB hoặc TIME-WAIT chiều ra; null = chưa từng). */
  lastSeen: number | null
  /** Số lần quét có thấy. */
  seen: number
  /** Số lần quét (không bị cắt) kể từ lần đầu thấy. */
  scans: number
  /** Số lần quét liên tiếp gần nhất không thấy. */
  miss: number
  /** Có thấy ở từng lần quét gần nhất: bit 0 = lần mới nhất, tối đa `STABLE_WINDOW` bit. */
  recent: number
  /** Số lần quét đã ghi vào `recent` (0…`STABLE_WINDOW`). */
  recentN: number
  lostAt: number | null
  /** Các lần chuyển sang "mất" trong `FLAP_WINDOW_MS` gần nhất (chống nảy). */
  lostLog: number[]
  /** Lần mất hiện tại không được báo (đang nảy) → lần nối lại cũng im. */
  quiet: boolean
  /** Số kết nối ESTAB lần cuối có ESTAB. */
  lastCount: number
  synStreak: number
  /** Đợt SYN-SENT hiện tại đã báo. */
  synAlerted: boolean
  /** Lần quét đầu tiên không còn thấy SYN-SENT kể từ lần thấy gần nhất (null = đang thấy / không có đợt nào). */
  synQuietSince: number | null
  cwStreak: number
  cwAlerted: boolean
  cwQuietSince: number | null
}

export type ConnHistory = Record<string, ConnHistoryEntry>

export const LOST_MIN_SEEN = 3
export const LOST_MIN_RATIO = 0.6
export const LOST_MISSES = 2
export const PROBLEM_STREAK = 2
/** SYN-SENT / CLOSE-WAIT phải vắng suốt chừng này thì đợt cũ mới hết, lần sau mới báo lại. */
export const PROBLEM_QUIET_MS = 3600_000
/** Kết nối mất mà không nối lại: thôi nhắc sau 24 giờ (máy kia có thể đã bị bỏ hẳn). */
export const LOST_FORGET_MS = MAP_LOST_FORGET_MS
/** Mục không thấy lại trong 7 ngày thì quên. */
export const HISTORY_FORGET_MS = 7 * 24 * 3600_000
export const HISTORY_MAX_ENTRIES = 400
/** Số lần quét gần nhất dùng để tính tỉ lệ ổn định (~1 giờ khi quét 2 phút một lần). */
export const STABLE_WINDOW = 30
const WINDOW_MOD = 2 ** STABLE_WINDOW
export const FLAP_WINDOW_MS = 3600_000
/** Số lần báo "mất" tối đa của một kết nối trong `FLAP_WINDOW_MS`. */
export const FLAP_MAX_ALERTS = 2

function popcount(n: number): number {
  let c = 0
  for (let v = n; v > 0; v = Math.floor(v / 2)) c += v % 2
  return c
}

/** Ổn định = đủ số lần thấy, và trong cửa sổ gần đây (trừ chuỗi vắng hiện tại) thấy ≥ 60%. */
export function isStable(e: Pick<ConnHistoryEntry, 'seen' | 'recent' | 'recentN' | 'miss'>): boolean {
  if (e.seen < LOST_MIN_SEEN) return false
  const scans = e.recentN - Math.min(e.miss, e.recentN)
  return popcount(e.recent) / Math.max(1, scans) >= LOST_MIN_RATIO
}

/** Ghi một lần quét (không bị cắt) vào cửa sổ gần đây. */
function pushRecent(e: ConnHistoryEntry, seen: boolean): void {
  e.recent = (e.recent * 2 + (seen ? 1 : 0)) % WINDOW_MOD
  e.recentN = Math.min(STABLE_WINDOW, e.recentN + 1)
}

/** Ghi một lần quét vào đợt SYN-SENT / CLOSE-WAIT; trả true đúng một lần mỗi đợt, lúc cần báo. */
function trackProblem(e: ConnHistoryEntry, kind: 'syn' | 'cw', present: boolean, now: number): boolean {
  const streak = kind === 'syn' ? 'synStreak' : 'cwStreak'
  const alerted = kind === 'syn' ? 'synAlerted' : 'cwAlerted'
  const quietSince = kind === 'syn' ? 'synQuietSince' : 'cwQuietSince'
  if (present) {
    e[streak] += 1
    e[quietSince] = null
    if (e[streak] < PROBLEM_STREAK || e[alerted]) return false
    e[alerted] = true
    return true
  }
  e[streak] = 0
  if (!e[alerted]) return false
  e[quietSince] ??= now
  if (now - e[quietSince] >= PROBLEM_QUIET_MS) {
    e[alerted] = false
    e[quietSince] = null
  }
  return false
}

interface Agg {
  dir: 'in' | 'out'
  peerIp: string
  port: number
  process: string | null
  estab: number
  syn: number
  cw: number
  /** TIME-WAIT chiều ra. */
  tw: number
}

export interface ConnHistoryOptions {
  /**
   * IP của các host người dùng đã thêm (kể cả IP public). Không truyền = chưa biết (vault đang khoá):
   * khi đó theo dõi "mất" cho MỌI IP như trước, để không lặng lẽ bỏ sót host thật có IP public.
   */
  knownIps?: ReadonlySet<string>
}

/** Có theo dõi "mất kết nối" tới IP này không — chỉ địa chỉ cố định (xem đầu file). */
export function watchesLoss(ip: string, knownIps?: ReadonlySet<string>): boolean {
  if (!knownIps) return true
  return isPrivateIp(ip) || isLoopbackIp(ip) || knownIps.has(ip)
}

/**
 * Đầu kia là chính máy này thì cổng đó đang thế nào? null = đầu kia là máy khác (lần quét này không biết).
 * `unknown` = output bị cắt, dòng LISTEN có thể nằm ở phần bị cắt nên không được kết luận là đã đóng.
 */
export function ownPortState(
  peerIp: string,
  port: number,
  scan: Pick<ConnScanDto, 'ips' | 'listens' | 'truncated'>
): 'open' | 'closed' | 'unknown' | null {
  const loopback = isLoopbackIp(peerIp)
  if (!loopback && !scan.ips.includes(peerIp)) return null
  // Chỉ nghe trên loopback thì không phục vụ được IP thật của máy
  if (scan.listens.some((l) => l.port === port && (loopback || !l.loopbackOnly))) return 'open'
  return scan.truncated ? 'unknown' : 'closed'
}

/**
 * Cập nhật lịch sử bằng một lần quét THÀNH CÔNG. Trả lịch sử mới (không sửa bản cũ) và các sự kiện
 * cần báo: kết nối mất / nối lại, SYN-SENT kéo dài, CLOSE-WAIT dồn.
 */
export function updateConnHistory(
  prev: ConnHistory,
  scan: ConnScanDto,
  hostId: string,
  now: number,
  opts: ConnHistoryOptions = {}
): { history: ConnHistory; events: MapScanEvent[] } {
  const history: ConnHistory = {}
  for (const [k, e] of Object.entries(prev)) {
    const copy = { ...e }
    // Mục đang "mất" mà đầu kia không còn được theo dõi (báo giả cũ tới IP internet xoay vòng):
    // gỡ trạng thái mất, im lặng — không bắn "nối lại" cho một lần mất vốn không có thật
    if (copy.dir === 'out' && copy.lostAt !== null && !watchesLoss(copy.peerIp, opts.knownIps)) {
      copy.lostAt = null
      copy.quiet = false
      copy.lostLog = []
    }
    history[k] = copy
  }
  const events: MapScanEvent[] = []
  const event = (kind: Exclude<MapScanEvent['kind'], 'recovered'>, e: { dir: 'in' | 'out'; peerIp: string; port: number; process: string | null }, count: number): void => {
    events.push({ kind, hostId, dir: e.dir, peerIp: e.peerIp, port: e.port, process: e.process, count, at: now })
  }
  const recovered = (e: ConnHistoryEntry, lostAt: number, count: number): void => {
    events.push({ kind: 'recovered', hostId, dir: e.dir, peerIp: e.peerIp, port: e.port, process: e.process, count, at: now, lostAt })
  }

  // Gộp theo (chiều, đầu kia, cổng) — bỏ qua tiến trình/trạng thái
  const agg = new Map<string, Agg>()
  for (const c of scan.conns) {
    const port = c.dir === 'out' ? c.peerPort : c.localPort
    if (MAP_IGNORED_PORTS.has(port)) continue
    // Kết nối vào: chỉ theo dõi CLOSE-WAIT từ máy nội bộ (client internet ra vào liên tục, không phải phụ thuộc)
    if (c.dir === 'in' && !isPrivateIp(c.peerIp)) continue
    const key = `${c.dir}|${c.peerIp}|${port}`
    const a = agg.get(key) ?? { dir: c.dir, peerIp: c.peerIp, port, process: null, estab: 0, syn: 0, cw: 0, tw: 0 }
    a.process ??= c.process
    if (c.state === 'estab') a.estab += c.count
    else if (c.state === 'syn-sent') a.syn += c.count
    else a.cw += c.count
    agg.set(key, a)
  }
  for (const t of scan.outTimeWait ?? []) {
    if (MAP_IGNORED_PORTS.has(t.peerPort)) continue
    const key = `out|${t.peerIp}|${t.peerPort}`
    const a = agg.get(key) ?? { dir: 'out' as const, peerIp: t.peerIp, port: t.peerPort, process: null, estab: 0, syn: 0, cw: 0, tw: 0 }
    a.tw += t.count
    agg.set(key, a)
  }

  for (const [key, a] of agg) {
    let e = history[key]
    if (!e) {
      // Kết nối vào chỉ đáng nhớ khi có CLOSE-WAIT; kết nối ra thì nhớ hết (để biết khi nó mất)
      if (a.dir === 'in' && a.cw < MAP_CLOSE_WAIT_WARN) continue
      // Chỉ có TIME-WAIT: không tạo mục mới (xem đầu file) — coi như lần quét này không có nó
      if (a.estab === 0 && a.syn === 0 && a.cw === 0) {
        agg.delete(key)
        continue
      }
      e = {
        dir: a.dir,
        peerIp: a.peerIp,
        port: a.port,
        process: a.process,
        firstSeen: now,
        lastSeen: null,
        seen: 0,
        scans: 0,
        miss: 0,
        recent: 0,
        recentN: 0,
        lostAt: null,
        lostLog: [],
        quiet: false,
        lastCount: 0,
        synStreak: 0,
        synAlerted: false,
        synQuietSince: null,
        cwStreak: 0,
        cwAlerted: false,
        cwQuietSince: null
      }
      history[key] = e
    }
    e.scans += 1
    if (a.process) e.process = a.process
    const seenNow = a.estab > 0 || a.tw > 0
    pushRecent(e, seenNow)
    if (seenNow) {
      e.seen += 1
      e.lastSeen = now
      e.miss = 0
      if (a.estab > 0) e.lastCount = a.estab
      if (e.lostAt !== null) {
        if (!e.quiet) recovered(e, e.lostAt, a.estab || a.tw)
        e.lostAt = null
        e.quiet = false
      }
    } else e.miss += 1

    if (trackProblem(e, 'syn', a.dir === 'out' && a.syn > 0, now)) event('syn', e, a.syn)
    if (trackProblem(e, 'cw', a.cw >= MAP_CLOSE_WAIT_WARN, now)) event('closewait', e, a.cw)
  }

  for (const [key, e] of Object.entries(history)) {
    if (agg.has(key)) continue
    if (scan.truncated) continue // có thể nằm ở phần bị cắt
    trackProblem(e, 'syn', false, now)
    trackProblem(e, 'cw', false, now)
    e.scans += 1
    e.miss += 1
    pushRecent(e, false)
  }

  for (const e of Object.values(history)) {
    if (e.dir !== 'out') continue
    const own = ownPortState(e.peerIp, e.port, scan)
    if (own === 'open') {
      // Service của chính máy này nghe lại: hết mất, không đợi tới lúc quét trúng một kết nối ngắn
      if (e.lostAt !== null) {
        if (!e.quiet) recovered(e, e.lostAt, e.lastCount)
        e.lostAt = null
        e.quiet = false
      }
      continue
    }
    if (own === 'unknown' || e.lostAt !== null || e.miss < LOST_MISSES || e.lastSeen === null) continue
    if (!watchesLoss(e.peerIp, opts.knownIps) || !isStable(e)) continue
    e.lostAt = now
    e.lostLog = e.lostLog.filter((t) => now - t < FLAP_WINDOW_MS)
    // Đang nảy: vẫn ghi là mất (sơ đồ hiện đúng), nhưng không bắn thêm sự kiện
    e.quiet = e.lostLog.length >= FLAP_MAX_ALERTS
    e.lostLog.push(now)
    if (!e.quiet) event('lost', e, e.lastCount)
  }

  // Quên: mất quá 24 giờ; không thấy lại trong 7 ngày; rồi cắt theo trần (bỏ mục cũ nhất, giữ mục đang mất)
  for (const [key, e] of Object.entries(history)) {
    if (e.lostAt !== null && now - e.lostAt > LOST_FORGET_MS) delete history[key]
    else if (e.lostAt === null && now - (e.lastSeen ?? e.firstSeen) > HISTORY_FORGET_MS) delete history[key]
  }
  const keys = Object.keys(history)
  if (keys.length > HISTORY_MAX_ENTRIES) {
    const order = keys.sort((a, b) => {
      const ea = history[a]!
      const eb = history[b]!
      if ((ea.lostAt !== null) !== (eb.lostAt !== null)) return ea.lostAt !== null ? 1 : -1
      return (ea.lastSeen ?? ea.firstSeen) - (eb.lastSeen ?? eb.firstSeen)
    })
    for (const key of order.slice(0, keys.length - HISTORY_MAX_ENTRIES)) delete history[key]
  }

  return { history, events }
}

/** Kết nối ra đang ở trạng thái mất → cho DTO / sơ đồ. */
export function lostFromHistory(history: ConnHistory): LostConnDto[] {
  return Object.values(history)
    .filter((e) => e.dir === 'out' && e.lostAt !== null)
    .map((e) => ({ peerIp: e.peerIp, peerPort: e.port, process: e.process, lostAt: e.lostAt!, lastCount: e.lastCount }))
    .sort((a, b) => b.lostAt - a.lostAt || a.peerIp.localeCompare(b.peerIp))
}

/** Cửa sổ gần đây đọc từ file. Bản lưu cũ chưa có / sai hình → bắt đầu từ trống (thấy lại 3 lần mới ổn định). */
function cleanWindow(recent: unknown, recentN: unknown): { recent: number; recentN: number } {
  const isInt = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max
  return isInt(recent, WINDOW_MOD - 1) && isInt(recentN, STABLE_WINDOW) ? { recent, recentN } : { recent: 0, recentN: 0 }
}

/** Lịch sử đọc từ file (ai cũng sửa tay được): giữ mục đúng hình. */
export function cleanConnHistory(raw: unknown): ConnHistory {
  const out: ConnHistory = {}
  if (!raw || typeof raw !== 'object') return out
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  let n = 0
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (n >= HISTORY_MAX_ENTRIES) break
    if (!v || typeof v !== 'object' || key.length > 200) continue
    const o = v as Record<string, unknown>
    const dir = o.dir === 'in' || o.dir === 'out' ? o.dir : null
    const peerIp = typeof o.peerIp === 'string' ? o.peerIp.slice(0, 64) : null
    const port = num(o.port)
    const firstSeen = num(o.firstSeen)
    if (!dir || !peerIp || port === null || firstSeen === null) continue
    out[key] = {
      dir,
      peerIp,
      port,
      process: typeof o.process === 'string' ? o.process.slice(0, 32) : null,
      firstSeen,
      lastSeen: num(o.lastSeen),
      seen: num(o.seen) ?? 0,
      scans: num(o.scans) ?? 0,
      miss: num(o.miss) ?? 0,
      ...cleanWindow(o.recent, o.recentN),
      lostAt: num(o.lostAt),
      lostLog: Array.isArray(o.lostLog) ? o.lostLog.map(num).filter((t): t is number => t !== null).slice(-20) : [],
      quiet: o.quiet === true,
      lastCount: num(o.lastCount) ?? 0,
      synStreak: num(o.synStreak) ?? 0,
      synAlerted: o.synAlerted === true,
      synQuietSince: num(o.synQuietSince),
      cwStreak: num(o.cwStreak) ?? 0,
      cwAlerted: o.cwAlerted === true,
      cwQuietSince: num(o.cwQuietSince)
    }
    n += 1
  }
  return out
}
