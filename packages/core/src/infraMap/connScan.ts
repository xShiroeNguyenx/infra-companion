import type { ConnScanDto, ConnState, ScanConn, ScanListen } from '@infra/shared'
import { isIpLiteral, isLoopbackIp } from '@infra/shared'
import { splitSections } from '../inventory/facts'

/**
 * Sơ đồ hạ tầng — lệnh quét kết nối TCP của MỘT host và parser của nó.
 *
 * Mọi thứ ở đây là ĐỌC: `hostname -I`, `ss`/`netstat`, rồi lọc bằng grep/tr/cut. Ràng buộc của
 * lệnh (xem docs/infra-map.md mục 2):
 *
 * - Không `awk`, không `$`, không `$(...)`, không heredoc: host vào bằng login script bọc thêm một
 *   lớp quote mỗi hop và bóc mất chúng. Chỉ dùng nháy kép, giống lệnh đo của Monitoring.
 * - Kết nối vào cổng 80/443 KHÔNG đi về từng dòng: máy web bận có hàng nghìn dòng mỗi lần quét.
 *   Chúng bị lọc khỏi danh sách chính ngay trên server, thay bằng bảng "bao nhiêu kết nối từ mỗi
 *   IP" (top 60) cộng một con số tổng.
 * - TIME-WAIT bị bỏ khỏi danh sách chính ngay trên server (máy web có hàng chục nghìn). Riêng
 *   TIME-WAIT CHIỀU RA (cổng local thuộc dải ephemeral 32768–65535) được gộp sẵn ở server thành
 *   "bao nhiêu cái tới mỗi ip:cổng" (`@@tw`, top 200): client đóng kết nối sau mỗi request
 *   (`disablereuse=On`, HTTP không keep-alive) gần như không còn ESTAB lúc quét, chỉ còn TIME-WAIT.
 *   Thiếu khúc này thì lịch sử kết nối tưởng phụ thuộc đó đã MẤT (báo động giả).
 * - `ss` đời cũ (CentOS 7) không có `-H` → parser tự bỏ dòng tiêu đề. Không có `ss` thì `netstat`.
 * - Lưu lượng (`@@ti`): `ss -tin` in MỖI socket thành 2 dòng (địa chỉ, rồi dòng thông tin có
 *   `bytes_acked`/`bytes_received`). Kết nối vào 80/443 bị bỏ bằng `grep -A1` trên dòng địa chỉ
 *   (giữ đúng cặp — `grep -v` sẽ để lại dòng thông tin mồ côi gắn nhầm sang socket trước), rồi
 *   `grep -o` chỉ giữ địa chỉ + hai con số: ~90 byte/socket thay vì ~350. `ss` chỉ in byte khi
 *   khác 0, và `ss` đời rất cũ không in → `trafficState: unsupported`.
 * - Quét root (bật riêng từng host): `sudo -n` — KHÔNG BAO GIỜ hỏi mật khẩu. Sudo đòi mật khẩu thì
 *   rơi về `ss` thường; `ROOT-OK` in sau output của sudo cho biết lần này có chạy được không.
 */

export const CONN_SCAN_MAX_LINES = 4000
export const CONN_SCAN_WEB_TOP = 60
/** Trần byte output cho `execOnce`: 4000 dòng `ss -p` dài nhất cũng dưới mức này nhiều. */
export const CONN_SCAN_MAX_BYTES = 1_500_000

export const CONN_SCAN_TI_MAX_LINES = 9000
/**
 * `ss` thử theo PATH rồi tới ĐƯỜNG DẪN TUYỆT ĐỐI: kênh exec không phải login shell, nên user thường
 * trên CentOS 7 có PATH chỉ `/usr/local/bin:/usr/bin` trong khi `ss` nằm ở `/usr/sbin`. Thiếu bước
 * này thì quét lặng lẽ rơi về `netstat` (mất tên tiến trình) và khúc lưu lượng rỗng ("không hỗ trợ")
 * dù máy có `ss`. Cùng cách với `detectManagerCommand` (diag/packageUpdates.ts).
 */
const ssAny = (args: string): string => `ss ${args} 2>/dev/null || /usr/sbin/ss ${args} 2>/dev/null || /sbin/ss ${args} 2>/dev/null`
const SS_P = `(${ssAny('-tanp')} || netstat -tan 2>/dev/null)`
/** `sudo` dùng `secure_path` riêng (có /usr/sbin) nên `sudo -n ss` không cần đường dẫn tuyệt đối. */
const SS_P_ROOT = `(sudo -n ss -tanp 2>/dev/null && echo ROOT-OK || ${ssAny('-tanp')} || netstat -tan 2>/dev/null)`
const SS = `(${ssAny('-tan')} || netstat -tan 2>/dev/null)`
/** Dòng có cổng local 80/443 và đầu kia có cổng số = kết nối VÀO web (dòng LISTEN có đầu kia `*:*`). */
const WEB_IN = '"[^ ]:(80|443) [^ ]*:[0-9]"'
/** Cổng KHÁC 80 và 443 (ERE không có lookahead nên liệt kê theo số chữ số). */
const NOT_WEB_PORT = '([0-9]|[0-79][0-9]|8[1-9]|[0-35-9][0-9][0-9]|4[0-35-9][0-9]|44[0-24-9]|[0-9][0-9][0-9][0-9]+)'
/** Dòng địa chỉ của `ss -tin state established` (có/không cột State) mà cổng local không phải 80/443. */
const TI_SOCKET_NOT_WEB = `"^ ?(ESTAB )?[0-9]+ [0-9]+ [^ ]+:${NOT_WEB_PORT} "`
const TI_KEEP = '"^ ?(ESTAB )?[0-9]+ [0-9]+ [^ ]+ [^ ]+|bytes_(acked|received):[0-9]+"'
/** Cổng 32768–65535: dải ephemeral mặc định của Linux (32768–60999) cộng phần trên của nó. */
const EPHEMERAL_PORT = '(3276[89]|327[7-9][0-9]|32[89][0-9][0-9]|3[3-9][0-9][0-9][0-9]|[45][0-9][0-9][0-9][0-9]|6[0-4][0-9][0-9][0-9]|65[0-4][0-9][0-9]|655[0-2][0-9]|6553[0-5])'
/** Dòng `ss -tan` / `netstat -tan` (cột 4 = local, cột 5 = đầu kia) mà cổng local là ephemeral = kết nối RA. */
const OUT_SOCKET = `"^[^ ]+ [0-9]+ [0-9]+ [^ ]*:${EPHEMERAL_PORT} [^ ]+:[0-9]+"`
export const CONN_SCAN_TW_TOP = 200

/** Lệnh quét của một host. `root`: thử `sudo -n` trước (không bao giờ hỏi mật khẩu). */
export function connScanCommand(opts: { root?: boolean } = {}): string {
  return [
    'echo @@ip',
    'hostname -I 2>/dev/null',
    'echo @@ss',
    `${opts.root ? SS_P_ROOT : SS_P} | tr -s " " | grep -v -E "TIME.WAIT" | grep -v -E ${WEB_IN} | head -n ${CONN_SCAN_MAX_LINES}`,
    'echo @@web',
    // local + peer → bỏ cổng của peer (rev | cut | rev) → đếm theo cặp
    `${SS} | tr -s " " | grep -E "ESTAB" | grep -E ${WEB_IN} | cut -d " " -f 4,5 | rev | cut -d ":" -f 2- | rev | sort | uniq -c | sort -rn | head -n ${CONN_SCAN_WEB_TOP}`,
    'echo @@webtotal',
    `${SS} | tr -s " " | grep -E "ESTAB" | grep -c -E ${WEB_IN}`,
    'echo @@tw',
    `${SS} | tr -s " " | grep -E "TIME.WAIT" | grep -E ${OUT_SOCKET} | cut -d " " -f 5 | sort | uniq -c | sort -rn | head -n ${CONN_SCAN_TW_TOP}`,
    'echo @@ti',
    `(${ssAny('-tin state established')}) | tr -s " " | grep -E -A1 ${TI_SOCKET_NOT_WEB} | grep -o -E ${TI_KEEP} | head -n ${CONN_SCAN_TI_MAX_LINES}`,
    'echo @@end'
  ].join('; ')
}

export const CONN_SCAN_COMMAND: string = connScanCommand()

/** Địa chỉ dạng `10.20.30.40`, `[::ffff:10.20.30.40]`, `::ffff:10.20.30.40`, `fe80::1%eth0`, `*` → dạng chuẩn ('*' = mọi địa chỉ). */
export function normalizeIp(raw: string): string {
  let ip = raw.trim()
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1)
  const pct = ip.indexOf('%')
  if (pct >= 0) ip = ip.slice(0, pct)
  if (/^::ffff:/i.test(ip) && /^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip)) ip = ip.slice(7)
  if (ip === '' || ip === '*' || ip === '0.0.0.0' || ip === '::' || ip === '[::]') return '*'
  return ip.toLowerCase()
}

/** Tách `địa-chỉ:cổng` (cổng `*` → null). */
export function splitHostPort(raw: string): { ip: string; port: number | null } | null {
  const s = raw.trim()
  let host: string
  let port: string
  if (s.startsWith('[')) {
    const end = s.indexOf(']')
    if (end < 0 || s[end + 1] !== ':') return null
    host = s.slice(0, end + 1)
    port = s.slice(end + 2)
  } else {
    const i = s.lastIndexOf(':')
    if (i < 0) return null
    host = s.slice(0, i)
    port = s.slice(i + 1)
  }
  const n = port === '*' ? null : Number(port)
  if (n !== null && (!Number.isInteger(n) || n < 0 || n > 65_535)) return null
  return { ip: normalizeIp(host), port: n }
}

const STATES: Record<string, ConnState | 'listen'> = {
  LISTEN: 'listen',
  ESTAB: 'estab',
  ESTABLISHED: 'estab',
  'SYN-SENT': 'syn-sent',
  SYN_SENT: 'syn-sent',
  'CLOSE-WAIT': 'close-wait',
  CLOSE_WAIT: 'close-wait'
}
const ANY_STATE = /^(LISTEN|ESTAB|ESTABLISHED|SYN-SENT|SYN_SENT|SYN-RECV|SYN_RECV|FIN-WAIT-1|FIN-WAIT-2|FIN_WAIT1|FIN_WAIT2|CLOSE-WAIT|CLOSE_WAIT|LAST-ACK|LAST_ACK|CLOSING|CLOSE|TIME-WAIT|TIME_WAIT|UNCONN)$/

interface RawLine {
  state: ConnState | 'listen'
  local: { ip: string; port: number | null }
  peer: { ip: string; port: number | null }
  process: string | null
}

/** Một dòng `ss -tanp` (có/không cột Netid) hoặc `netstat -tan(p)`. Dòng tiêu đề / không nhận ra → null. */
export function parseSocketLine(line: string): RawLine | null {
  let t = line.trim().split(/\s+/)
  if (t.length < 5) return null
  let stateRaw: string
  let localRaw: string
  let peerRaw: string
  let rest: string
  if (/^tcp[46]?$/.test(t[0]!) && !ANY_STATE.test(t[1]!)) {
    // netstat: Proto Recv-Q Send-Q Local Foreign State [PID/Program]
    if (t.length < 6) return null
    localRaw = t[3]!
    peerRaw = t[4]!
    stateRaw = t[5]!
    const prog = t[6] ?? ''
    const slash = prog.indexOf('/')
    rest = slash >= 0 ? prog.slice(slash + 1) : ''
    const state = STATES[stateRaw]
    if (!state) return null
    const local = splitHostPort(localRaw)
    const peer = splitHostPort(peerRaw)
    if (!local || !peer) return null
    return { state, local, peer, process: rest && rest !== '-' ? rest.slice(0, 32) : null }
  }
  if (/^tcp[46]?$/.test(t[0]!)) t = t.slice(1) // ss có cột Netid
  if (t.length < 5) return null
  stateRaw = t[0]!
  localRaw = t[3]!
  peerRaw = t[4]!
  rest = t.slice(5).join(' ')
  const state = STATES[stateRaw]
  if (!state) return null
  const local = splitHostPort(localRaw)
  const peer = splitHostPort(peerRaw)
  if (!local || !peer) return null
  const m = /users:\(\("([^"]{1,32})"/.exec(rest)
  return { state, local, peer, process: m ? m[1]! : null }
}

/**
 * Output của `CONN_SCAN_COMMAND` → bảng đã gộp. Không giữ dòng thô nào: cùng (hướng, đầu kia,
 * cổng, trạng thái, tiến trình) gộp thành một mục có `count`.
 */
export function parseConnScan(stdout: string, opts: { root?: boolean } = {}): ConnScanDto {
  const sec = splitSections(stdout)

  const ips = [
    ...new Set(
      (sec.ip ?? '')
        .split(/\s+/)
        .map(normalizeIp)
        .filter((ip) => ip !== '*' && isIpLiteral(ip))
    )
  ]

  const allSsLines = (sec.ss ?? '').split('\n').filter((l) => l.trim().length > 0)
  const rootOk = allSsLines.some((l) => l.trim() === 'ROOT-OK')
  const ssLines = allSsLines.filter((l) => l.trim() !== 'ROOT-OK')
  const truncated = ssLines.length >= CONN_SCAN_MAX_LINES

  const parsed = ssLines.map(parseSocketLine).filter((x): x is RawLine => x !== null)

  // Cổng đang nghe: loopbackOnly chỉ khi MỌI địa chỉ nghe của cổng đó là loopback
  const listenMap = new Map<number, { loopbackOnly: boolean; process: string | null }>()
  for (const p of parsed) {
    if (p.state !== 'listen' || p.local.port === null) continue
    const lo = p.local.ip !== '*' && isLoopbackIp(p.local.ip)
    const cur = listenMap.get(p.local.port)
    if (cur) {
      cur.loopbackOnly = cur.loopbackOnly && lo
      cur.process ??= p.process
    } else listenMap.set(p.local.port, { loopbackOnly: lo, process: p.process })
  }
  const listens: ScanListen[] = [...listenMap.entries()]
    .map(([port, v]) => ({ port, loopbackOnly: v.loopbackOnly, process: v.process }))
    .sort((a, b) => a.port - b.port)

  const agg = new Map<string, ScanConn>()
  const add = (c: Omit<ScanConn, 'count'>, count: number): void => {
    const key = `${c.dir}|${c.localPort}|${c.peerIp}|${c.peerPort}|${c.state}|${c.process ?? ''}`
    const cur = agg.get(key)
    if (cur) cur.count += count
    else agg.set(key, { ...c, count })
  }
  for (const p of parsed) {
    if (p.state === 'listen' || p.local.port === null || p.peer.port === null || p.peer.ip === '*') continue
    if (listenMap.has(p.local.port)) {
      add({ dir: 'in', localPort: p.local.port, peerIp: p.peer.ip, peerPort: 0, state: p.state, process: p.process }, 1)
    } else {
      add({ dir: 'out', localPort: 0, peerIp: p.peer.ip, peerPort: p.peer.port, state: p.state, process: p.process }, 1)
    }
  }

  // Bảng gộp kết nối vào web: "  12 10.20.30.40:443 203.0.113.10"
  for (const line of (sec.web ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(\S+)\s*$/.exec(line)
    if (!m) continue
    const local = splitHostPort(m[2]!)
    const peerIp = normalizeIp(m[3]!)
    const count = Number(m[1])
    if (!local || local.port === null || peerIp === '*' || !Number.isFinite(count) || count <= 0) continue
    add({ dir: 'in', localPort: local.port, peerIp, peerPort: 0, state: 'estab', process: null }, count)
  }

  const totalRaw = (sec.webtotal ?? '').trim().split('\n').pop()?.trim() ?? ''
  const webTotal = /^\d+$/.test(totalRaw) ? Number(totalRaw) : null

  // TIME-WAIT chiều ra: "  180 10.20.30.40:80" (cùng đầu kia mà khác cách viết IPv4/IPv6 thì cộng dồn)
  const tw = new Map<string, { peerIp: string; peerPort: number; count: number }>()
  for (const line of (sec.tw ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s*$/.exec(line)
    if (!m) continue
    const peer = splitHostPort(m[2]!)
    const count = Number(m[1])
    if (!peer || peer.port === null || peer.ip === '*' || !Number.isFinite(count) || count <= 0) continue
    const key = `${peer.ip}|${peer.port}`
    const cur = tw.get(key)
    if (cur) cur.count += count
    else tw.set(key, { peerIp: peer.ip, peerPort: peer.port, count })
  }

  const conns = [...agg.values()].sort(
    (a, b) => b.count - a.count || a.dir.localeCompare(b.dir) || a.peerIp.localeCompare(b.peerIp) || a.localPort - b.localPort || a.peerPort - b.peerPort
  )
  // ROOT-OK in SAU output của sudo: bị trần dòng cắt mất thì không biết sudo có chạy hay không
  const root = opts.root ? (rootOk ? true : truncated ? null : false) : null
  const outTimeWait = [...tw.values()].sort((a, b) => b.count - a.count || a.peerIp.localeCompare(b.peerIp) || a.peerPort - b.peerPort)
  return { ips, listens, conns, webTotal, truncated, root, outTimeWait }
}
