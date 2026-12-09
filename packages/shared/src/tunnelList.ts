import type { TunnelRuleDto, TunnelStatus, TunnelType } from './types'

/**
 * Logic thuần của danh sách tunnel ở panel Workbench: tên hiển thị, lọc/tìm, đếm, icon theo
 * dịch vụ đích và địa chỉ để dán vào client. UI chỉ vẽ; mọi quyết định nằm ở đây để có test.
 */

type RuleRoute = Pick<TunnelRuleDto, 'type' | 'bindPort' | 'destHost' | 'destPort'>

/** Đang chạy theo nghĩa của nút Chạy/Dừng: đã mở xong HOẶC đang mở (bấm lúc này là dừng). */
export function isTunnelRunning(status: TunnelStatus | undefined): boolean {
  return status === 'active' || status === 'starting'
}

/**
 * Route ngắn — CHÍNH LÀ nhãn tự sinh khi user không đặt tên (TunnelsModal ghi đúng chuỗi này),
 * nên `label === tunnelRoute(rule)` nghĩa là tunnel chưa có tên riêng.
 */
export function tunnelRoute(rule: RuleRoute): string {
  return rule.type === 'D' ? `SOCKS5 :${rule.bindPort}` : `:${rule.bindPort} → ${rule.destHost}:${rule.destPort}`
}

const LOOPBACK = new Set(['', '127.0.0.1', 'localhost', '::1'])

/** Route đầy đủ: thêm địa chỉ nghe khi KHÔNG phải loopback — `0.0.0.0:8080 → …` là mở cho cả mạng, phải thấy. */
export function tunnelFullRoute(rule: RuleRoute & Pick<TunnelRuleDto, 'bindHost'>): string {
  const raw = (rule.bindHost ?? '').trim()
  const bind = LOOPBACK.has(raw) ? '' : raw
  return rule.type === 'D' ? `SOCKS5 ${bind}:${rule.bindPort}` : `${bind}:${rule.bindPort} → ${rule.destHost}:${rule.destPort}`
}

export function tunnelName(rule: TunnelRuleDto): string {
  return rule.label || tunnelRoute(rule)
}

/** Có tên do user đặt (khác route tự sinh) → dòng phụ cần hiện route để còn biết nó đi đâu. */
export function tunnelHasOwnName(rule: TunnelRuleDto): boolean {
  return Boolean(rule.label) && rule.label !== tunnelRoute(rule)
}

/**
 * Địa chỉ để dán vào client (DB tool, trình duyệt, cấu hình proxy). Chỉ có với Local/SOCKS — hai
 * loại nghe ở MÁY NÀY; Remote nghe ở server nên không có địa chỉ nào để dán ở đây → null.
 * Nghe trên mọi địa chỉ (`0.0.0.0` / `::`) thì nối vào bằng loopback.
 */
export function tunnelLocalAddress(rule: Pick<TunnelRuleDto, 'type' | 'bindHost' | 'bindPort'>): string | null {
  if (rule.type === 'R') return null
  const raw = (rule.bindHost ?? '').trim()
  const host = raw === '' || raw === '0.0.0.0' || raw === '::' || raw === '[::]' ? '127.0.0.1' : raw
  return host.includes(':') && !host.startsWith('[') ? `[${host}]:${rule.bindPort}` : `${host}:${rule.bindPort}`
}

/** Icon của một dòng: đoán dịch vụ đích theo cổng (chỉ để nhìn, không quyết định gì khác). */
export type TunnelGlyph = 'db' | 'web' | 'socks' | 'remote' | 'forward'

const DB_PORTS = new Set([1433, 1521, 3306, 5432, 5984, 6379, 9042, 9200, 11211, 26257, 27017])
const WEB_PORTS = new Set([80, 443, 3000, 5000, 5601, 8000, 8080, 8443, 8888, 9090])

export function tunnelGlyph(rule: Pick<TunnelRuleDto, 'type' | 'destPort'>): TunnelGlyph {
  if (rule.type === 'D') return 'socks'
  if (rule.type === 'R') return 'remote'
  if (rule.destPort != null && DB_PORTS.has(rule.destPort)) return 'db'
  if (rule.destPort != null && WEB_PORTS.has(rule.destPort)) return 'web'
  return 'forward'
}

export type TunnelListFilter = 'all' | 'running' | 'stopped' | 'favorites' | 'errors'

export interface TunnelCounts {
  all: number
  running: number
  /** = all − running; tunnel lỗi cũng là đang không chạy nên nằm ở đây. */
  stopped: number
  favorites: number
  errors: number
}

type StateMap = Readonly<Record<string, { status: TunnelStatus } | undefined>>

export function tunnelCounts(rules: readonly TunnelRuleDto[], states: StateMap, favIds: readonly string[]): TunnelCounts {
  const fav = new Set(favIds)
  let running = 0
  let favorites = 0
  let errors = 0
  for (const rule of rules) {
    const status = states[rule.id]?.status
    if (isTunnelRunning(status)) running++
    if (status === 'error') errors++
    if (fav.has(rule.id)) favorites++
  }
  return { all: rules.length, running, stopped: rules.length - running, favorites, errors }
}

/** Chữ thường, bỏ dấu (gõ "may chu" vẫn khớp "Máy chủ") — dùng cho mọi ô tìm của panel. */
export function foldForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
}

export interface TunnelListOptions {
  filter: TunnelListFilter
  query: string
  /** Rỗng = mọi loại. */
  types: readonly TunnelType[]
  /** Rỗng = mọi host. */
  hostIds: readonly string[]
  favIds: readonly string[]
  states: StateMap
  hostLabel: (hostId: string) => string
}

/**
 * Lọc theo nút chip + ô tìm + bộ lọc loại/host. GIỮ NGUYÊN thứ tự đầu vào (nơi gọi đã đưa tunnel
 * yêu thích lên đầu). Ô tìm tách theo khoảng trắng, mọi mẩu phải khớp ở một trong: tên, route,
 * tên host, cổng.
 */
export function filterTunnels(rules: readonly TunnelRuleDto[], opts: TunnelListOptions): TunnelRuleDto[] {
  const fav = new Set(opts.favIds)
  const types = new Set(opts.types)
  const hosts = new Set(opts.hostIds)
  const tokens = foldForSearch(opts.query).split(/\s+/).filter(Boolean)
  return rules.filter((rule) => {
    const status = opts.states[rule.id]?.status
    if (opts.filter === 'running' && !isTunnelRunning(status)) return false
    if (opts.filter === 'stopped' && isTunnelRunning(status)) return false
    if (opts.filter === 'favorites' && !fav.has(rule.id)) return false
    if (opts.filter === 'errors' && status !== 'error') return false
    if (types.size > 0 && !types.has(rule.type)) return false
    if (hosts.size > 0 && !hosts.has(rule.hostId)) return false
    if (tokens.length === 0) return true
    const hay = foldForSearch([tunnelName(rule), tunnelRoute(rule), opts.hostLabel(rule.hostId), String(rule.bindPort), rule.destHost ?? ''].join(' '))
    return tokens.every((token) => hay.includes(token))
  })
}

/** Số liệu đầu trang Tunnels — chỉ đếm từ cấu hình đã lưu, không đo gì trên mạng. */
export interface TunnelOverview {
  /** Số host SSH khác nhau mà các tunnel đi qua. */
  hosts: number
  /** Cổng khác nhau đang được giữ ở MÁY NÀY (Local + SOCKS; Remote nghe ở server nên không tính). */
  localPorts: number
  /** Đích khác nhau (host:cổng) của Local/Remote; SOCKS không có đích cố định nên không tính. */
  targets: number
  autoStart: number
}

export function tunnelOverview(rules: readonly TunnelRuleDto[]): TunnelOverview {
  const hosts = new Set<string>()
  const ports = new Set<number>()
  const targets = new Set<string>()
  let autoStart = 0
  for (const rule of rules) {
    hosts.add(rule.hostId)
    if (rule.type !== 'R') ports.add(rule.bindPort)
    const key = tunnelTargetKey(rule)
    if (key !== SOCKS_TARGET) targets.add(key)
    if (rule.autoStart) autoStart++
  }
  return { hosts: hosts.size, localPorts: ports.size, targets: targets.size, autoStart }
}

export const SOCKS_TARGET = '*socks'

/** Khoá gom đích ở sơ đồ: `host:cổng` (chữ thường), SOCKS dùng chung một nút `SOCKS_TARGET`. */
export function tunnelTargetKey(rule: Pick<TunnelRuleDto, 'type' | 'destHost' | 'destPort'>): string {
  if (rule.type === 'D') return SOCKS_TARGET
  return `${(rule.destHost ?? '').trim().toLowerCase()}:${rule.destPort ?? ''}`
}
