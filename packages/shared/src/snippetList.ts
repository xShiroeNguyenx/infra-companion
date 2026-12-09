import type { SnippetDto, SnippetInput } from './types'
import { foldForSearch } from './tunnelList'

/**
 * Logic thuần của panel Snippets: chia nhóm theo lệnh, icon, tìm + gom nhóm, và file nhập/xuất.
 *
 * Nhóm KHÔNG lưu trong vault — nó được suy ra từ chính lệnh (`systemctl` → Dịch vụ, `ping` → Mạng…),
 * nên snippet cũ có nhóm ngay mà không phải đổi schema, và sửa lệnh thì nhóm tự đổi theo.
 */

export type SnippetCategory = 'system' | 'service' | 'network' | 'logs' | 'container' | 'package' | 'other'

/** Thứ tự hiện các nhóm trong panel. */
export const SNIPPET_CATEGORIES: readonly SnippetCategory[] = ['system', 'service', 'network', 'logs', 'container', 'package', 'other']

const COMMANDS: Record<string, SnippetCategory> = {}
const add = (category: SnippetCategory, words: string): void => {
  for (const w of words.split(' ')) COMMANDS[w] = category
}
add('container', 'docker docker-compose podman kubectl helm k9s crictl nerdctl')
add('service', 'systemctl service supervisorctl pm2 apachectl apache2ctl rc-service initctl')
add('logs', 'tail journalctl dmesg zcat zgrep logrotate')
add(
  'network',
  'ping curl wget ss netstat ip ifconfig dig nslookup traceroute tracepath mtr nc ncat telnet nmap iptables nft ufw firewall-cmd hostnamectl arp tcpdump'
)
add('package', 'apt apt-get yum dnf apk pacman zypper brew npm pnpm yarn pip pip3 composer gem')
add(
  'system',
  'df du free uptime top htop ps kill pkill killall crontab uname lsblk mount umount reboot shutdown vmstat iostat lscpu hostname timedatectl useradd usermod passwd chmod chown swapon sysctl ulimit'
)

/** Chữ trước lệnh thật: bỏ qua để tìm tới lệnh (`sudo -u deploy systemctl …` → systemctl). */
const PREFIX = new Set(['sudo', 'doas', 'env', 'nohup', 'time', 'exec', 'command', 'nice', 'ionice', 'timeout', 'watch'])

/**
 * Nhóm của một snippet: lệnh ĐẦU TIÊN nhận ra được (theo thứ tự trong script) quyết định. Không
 * nhận ra lệnh nào mà script đụng tới file log → Log; còn lại → Khác.
 */
export function snippetCategory(script: string): SnippetCategory {
  for (const segment of script.split(/\n|;|&&|\|\||\|/)) {
    for (const raw of segment.trim().split(/\s+/)) {
      if (!raw || raw.startsWith('-') || raw.includes('=') || PREFIX.has(raw)) continue
      const word = raw.slice(raw.lastIndexOf('/') + 1).toLowerCase()
      const hit = COMMANDS[word]
      if (hit) return hit
    }
  }
  if (/\/var\/log\/|\.log\b/.test(script)) return 'logs'
  return 'other'
}

export function isSnippetCategory(value: unknown): value is SnippetCategory {
  return typeof value === 'string' && (SNIPPET_CATEGORIES as readonly string[]).includes(value)
}

/**
 * Danh mục thật của một snippet: danh mục user chọn tay (nếu hợp lệ), không thì suy ra từ lệnh.
 * Giá trị lạ trong vault (máy khác ghi, bản app mới hơn có thêm danh mục) coi như chưa chọn.
 */
export function effectiveSnippetCategory(s: Pick<SnippetDto, 'script' | 'category'>): SnippetCategory {
  return isSnippetCategory(s.category) ? s.category : snippetCategory(s.script)
}

// ── Thẻ ─────────────────────────────────────────────────────────────────────────────────────

export const SNIPPET_TAG_MAX = 12
export const SNIPPET_TAG_MAX_LENGTH = 32
export const SNIPPET_DESCRIPTION_MAX = 2000

/**
 * Chuẩn hoá danh sách thẻ: chỉ chuỗi, bỏ khoảng trắng hai đầu, gộp khoảng trắng giữa thành `-`,
 * bỏ rỗng / quá dài, không trùng (không phân biệt hoa thường, giữ cách viết lần đầu), tối đa
 * {@link SNIPPET_TAG_MAX}. Dùng cho cả ô nhập lẫn dữ liệu đọc từ vault / file.
 */
export function normalizeSnippetTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const tag = item.trim().replace(/^#+/, '').replace(/\s+/g, '-')
    if (!tag || tag.length > SNIPPET_TAG_MAX_LENGTH) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= SNIPPET_TAG_MAX) break
  }
  return out
}

/** Cột `tags` trong vault là JSON; hỏng / NULL → mảng rỗng, không ném lỗi. */
export function parseStoredSnippetTags(text: unknown): string[] {
  if (typeof text !== 'string' || !text) return []
  try {
    return normalizeSnippetTags(JSON.parse(text))
  } catch {
    return []
  }
}

/** Mọi thẻ đang dùng kèm số snippet mang nó, nhiều nhất trước rồi theo chữ cái. */
export function snippetTagCounts(snippets: readonly SnippetDto[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, { tag: string; count: number }>()
  for (const s of snippets) {
    for (const tag of s.tags ?? []) {
      const key = tag.toLowerCase()
      const hit = counts.get(key)
      if (hit) hit.count++
      else counts.set(key, { tag, count: 1 })
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export type SnippetSort = 'az' | 'za'

/** Sắp theo tên (không phân biệt hoa thường, so số tự nhiên: "app-2" trước "app-10"). Không đổi mảng gốc. */
export function sortSnippets(snippets: readonly SnippetDto[], sort: SnippetSort): SnippetDto[] {
  const dir = sort === 'za' ? -1 : 1
  return [...snippets].sort((a, b) => dir * a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }))
}

export interface SnippetPage {
  /** Trang thật (đã kẹp vào [1, pages]). */
  page: number
  pages: number
  /** Chỉ số đầu (tính từ 0) và cuối (không gồm) trong danh sách đã lọc. */
  start: number
  end: number
}

/** Chia trang: kẹp trang về khoảng hợp lệ để xoá bớt / lọc lại không rơi vào trang trống. */
export function snippetPage(total: number, page: number, size: number): SnippetPage {
  const per = Math.max(1, Math.floor(size))
  const pages = Math.max(1, Math.ceil(total / per))
  const real = Math.min(Math.max(1, Math.floor(page)), pages)
  const start = (real - 1) * per
  return { page: real, pages, start, end: Math.min(total, start + per) }
}

/**
 * Các ô của thanh chia trang: số trang, `null` = dấu "…". Ít trang thì hiện hết; nhiều thì giữ
 * trang đầu, trang cuối và hai bên trang đang xem — luôn tối đa 7 ô để thanh không đổi bề rộng.
 */
export function pagerItems(page: number, pages: number): Array<number | null> {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1)
  if (page <= 4) return [1, 2, 3, 4, 5, null, pages]
  if (page >= pages - 3) return [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages]
  return [1, null, page - 1, page, page + 1, null, pages]
}

/** Icon của dòng: dịch vụ CSDL / web có icon riêng, còn lại theo nhóm. */
export type SnippetIcon = SnippetCategory | 'db' | 'web'

const DB_WORDS = /\b(mysql|mysqld|mariadb|postgres(ql)?|redis(-server)?|memcached|mongod?|elasticsearch|clickhouse)\b/i
const WEB_WORDS = /\b(nginx|apache2?|httpd|tomcat\d*|caddy|php\d*(\.\d+)?-fpm|haproxy|traefik)\b/i

export function snippetIcon(script: string, chosen?: string | null): SnippetIcon {
  const category = isSnippetCategory(chosen) ? chosen : snippetCategory(script)
  if (category === 'service' || category === 'logs' || category === 'other') {
    if (DB_WORDS.test(script)) return 'db'
    if (WEB_WORDS.test(script)) return 'web'
  }
  return category
}

/**
 * Biến `{{ten}}` trong script (không trùng, theo thứ tự gặp) — để biết lúc chạy sẽ bị hỏi gì.
 * Regex PHẢI giống `substituteSnippet` của hộp Chạy snippet: lệch nhau là panel báo có biến mà
 * lúc chạy không hỏi (hoặc ngược lại).
 */
export function snippetVariables(script: string): string[] {
  const out: string[] = []
  for (const m of script.matchAll(/\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g)) if (!out.includes(m[1]!)) out.push(m[1]!)
  return out
}

export type SnippetFilter = 'all' | 'favorites' | SnippetCategory

export interface SnippetGroup {
  category: SnippetCategory
  items: SnippetDto[]
}

export interface SnippetListOptions {
  filter: SnippetFilter
  query: string
  favIds: readonly string[]
  /** Chỉ snippet có biến `{{…}}`. */
  withVariables?: boolean
  /** Chỉ snippet mang thẻ này (không phân biệt hoa thường). */
  tag?: string | null
}

/** Lọc theo chip + thẻ + ô tìm (tên, lệnh, mô tả, thẻ; bỏ dấu; mọi mẩu phải khớp). Giữ thứ tự đầu vào. */
export function filterSnippets(snippets: readonly SnippetDto[], opts: SnippetListOptions): SnippetDto[] {
  const fav = new Set(opts.favIds)
  const tokens = foldForSearch(opts.query).split(/\s+/).filter(Boolean)
  return snippets.filter((s) => {
    if (opts.filter === 'favorites' && !fav.has(s.id)) return false
    if (opts.filter !== 'all' && opts.filter !== 'favorites' && effectiveSnippetCategory(s) !== opts.filter) return false
    if (opts.withVariables && snippetVariables(s.script).length === 0) return false
    if (opts.tag && !(s.tags ?? []).some((tag) => tag.toLowerCase() === opts.tag!.toLowerCase())) return false
    if (tokens.length === 0) return true
    const hay = foldForSearch(`${s.label} ${s.script} ${s.description ?? ''} ${(s.tags ?? []).join(' ')}`)
    return tokens.every((token) => hay.includes(token))
  })
}

/** Gom theo nhóm, nhóm theo thứ tự {@link SNIPPET_CATEGORIES}, bỏ nhóm rỗng. */
export function groupSnippets(snippets: readonly SnippetDto[]): SnippetGroup[] {
  const byCategory = new Map<SnippetCategory, SnippetDto[]>()
  for (const s of snippets) {
    const c = effectiveSnippetCategory(s)
    const list = byCategory.get(c)
    if (list) list.push(s)
    else byCategory.set(c, [s])
  }
  return SNIPPET_CATEGORIES.filter((c) => byCategory.has(c)).map((category) => ({ category, items: byCategory.get(category)! }))
}

export function snippetCategoryCounts(snippets: readonly SnippetDto[]): Record<SnippetCategory, number> {
  const counts = Object.fromEntries(SNIPPET_CATEGORIES.map((c) => [c, 0])) as Record<SnippetCategory, number>
  for (const s of snippets) counts[effectiveSnippetCategory(s)]++
  return counts
}

// ── Lệnh nhanh (bảng ⚡ trên thanh tab) ─────────────────────────────────────────────────────

/** Số snippet "chạy gần đây" giữ lại trên máy này. */
export const SNIPPET_RECENT_MAX = 12

/** Đưa `id` lên đầu danh sách chạy gần đây: bỏ bản trùng, cắt còn `max`. Không đổi mảng gốc. */
export function pushRecentSnippet(ids: readonly string[], id: string, max = SNIPPET_RECENT_MAX): string[] {
  return [id, ...ids.filter((x) => x !== id)].slice(0, Math.max(0, max))
}

export type QuickRunMode = 'all' | 'favorites' | 'recent'

export interface QuickRunOptions {
  category: SnippetCategory | 'all'
  query: string
  mode: QuickRunMode
  favIds: readonly string[]
  /** Mới nhất trước — xem {@link pushRecentSnippet}. */
  recentIds: readonly string[]
}

export interface QuickRunList {
  /** Thứ tự đúng như trên màn hình — phím ↑↓ đi theo mảng này. */
  flat: SnippetDto[]
  /** `null` ở chế độ Gần đây: danh sách phẳng theo thứ tự chạy, không gom nhóm. */
  groups: SnippetGroup[] | null
}

/**
 * Danh sách của bảng Lệnh nhanh: lọc theo danh mục + ô tìm, rồi theo chế độ chân bảng.
 * - `all` / `favorites`: gom theo danh mục, trong nhóm sắp A→Z.
 * - `recent`: phẳng, mới chạy nhất trước; id của snippet đã xoá bị bỏ qua.
 */
export function quickRunList(snippets: readonly SnippetDto[], opts: QuickRunOptions): QuickRunList {
  let list = filterSnippets(snippets, { filter: opts.category, query: opts.query, favIds: opts.favIds })
  if (opts.mode === 'favorites') {
    const fav = new Set(opts.favIds)
    list = list.filter((s) => fav.has(s.id))
  }
  if (opts.mode === 'recent') {
    const byId = new Map(list.map((s) => [s.id, s]))
    const flat = opts.recentIds.map((id) => byId.get(id)).filter((s): s is SnippetDto => s !== undefined)
    return { flat, groups: null }
  }
  const groups = groupSnippets(sortSnippets(list, 'az'))
  return { flat: groups.flatMap((g) => g.items), groups }
}

// ── File nhập/xuất ──────────────────────────────────────────────────────────────────────────

export const SNIPPET_FILE_KIND = 'infra-companion/snippets'
const MAX_LABEL = 200
const MAX_SCRIPT = 100_000
const MAX_ITEMS = 2000

/**
 * Nội dung file xuất. Bỏ `id` — id là của vault này, máy nhận tự sinh id mới. Danh mục / thẻ / mô
 * tả chỉ ghi khi có, và vẫn là `version: 1`: bản app cũ đọc file này chỉ lấy `label` + `script`.
 */
export function buildSnippetFile(snippets: readonly SnippetDto[], exportedAt: number): string {
  const items = snippets.map((s) => {
    const item: Record<string, unknown> = { label: s.label, script: s.script }
    if (isSnippetCategory(s.category)) item.category = s.category
    const tags = normalizeSnippetTags(s.tags)
    if (tags.length) item.tags = tags
    if (s.description?.trim()) item.description = s.description.trim()
    return item
  })
  return JSON.stringify({ kind: SNIPPET_FILE_KIND, version: 1, exportedAt, snippets: items }, null, 2)
}

export type SnippetImportPlan =
  | { ok: true; toAdd: SnippetInput[]; duplicates: number; invalid: number }
  | { ok: false; reason: 'json' | 'kind' }

const sameKey = (label: string, script: string): string => `${label.trim()}\u0000${script.trim()}`

/**
 * Đọc file nhập và quyết định thêm gì. Lọc TỪNG dòng thay vì tin cả file (file sửa tay / cắt dở
 * có dòng thiếu trường); bỏ dòng trùng y hệt (cùng tên VÀ cùng lệnh) với snippet đã có hoặc với
 * dòng trước đó trong cùng file — nhập lại cùng một file hai lần không nhân đôi danh sách.
 */
export function planSnippetImport(raw: string, existing: readonly SnippetDto[]): SnippetImportPlan {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'json' }
  }
  const file = parsed as { kind?: unknown; snippets?: unknown }
  if (!file || typeof file !== 'object' || file.kind !== SNIPPET_FILE_KIND || !Array.isArray(file.snippets)) return { ok: false, reason: 'kind' }

  const seen = new Set(existing.map((s) => sameKey(s.label, s.script)))
  const toAdd: SnippetInput[] = []
  let duplicates = 0
  let invalid = 0
  for (const item of file.snippets.slice(0, MAX_ITEMS)) {
    const label = (item as { label?: unknown })?.label
    const script = (item as { script?: unknown })?.script
    if (typeof label !== 'string' || typeof script !== 'string' || !label.trim() || !script.trim() || label.length > MAX_LABEL || script.length > MAX_SCRIPT) {
      invalid++
      continue
    }
    const key = sameKey(label, script)
    if (seen.has(key)) {
      duplicates++
      continue
    }
    seen.add(key)
    const rec = item as { category?: unknown; tags?: unknown; description?: unknown }
    const description = typeof rec.description === 'string' ? rec.description.trim().slice(0, SNIPPET_DESCRIPTION_MAX) : ''
    toAdd.push({
      label: label.trim(),
      script,
      category: isSnippetCategory(rec.category) ? rec.category : null,
      tags: normalizeSnippetTags(rec.tags),
      description
    })
  }
  invalid += Math.max(0, file.snippets.length - MAX_ITEMS)
  return { ok: true, toAdd, duplicates, invalid }
}
