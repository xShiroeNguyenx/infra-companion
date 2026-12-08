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

/** Icon của dòng: dịch vụ CSDL / web có icon riêng, còn lại theo nhóm. */
export type SnippetIcon = SnippetCategory | 'db' | 'web'

const DB_WORDS = /\b(mysql|mysqld|mariadb|postgres(ql)?|redis(-server)?|memcached|mongod?|elasticsearch|clickhouse)\b/i
const WEB_WORDS = /\b(nginx|apache2?|httpd|tomcat\d*|caddy|php\d*(\.\d+)?-fpm|haproxy|traefik)\b/i

export function snippetIcon(script: string): SnippetIcon {
  const category = snippetCategory(script)
  if (category === 'service' || category === 'logs' || category === 'other') {
    if (DB_WORDS.test(script)) return 'db'
    if (WEB_WORDS.test(script)) return 'web'
  }
  return category
}

/**
 * Biến `{{ten}}` trong script (không trùng, theo thứ tự gặp) — để biết lúc chạy sẽ bị hỏi gì.
 * Regex PHẢI giống `parseSnippetVars` của hộp Chạy snippet: lệch nhau là panel báo có biến mà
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
}

/** Lọc theo chip + ô tìm (tên hoặc lệnh, bỏ dấu, mọi mẩu phải khớp). Giữ thứ tự đầu vào. */
export function filterSnippets(snippets: readonly SnippetDto[], opts: SnippetListOptions): SnippetDto[] {
  const fav = new Set(opts.favIds)
  const tokens = foldForSearch(opts.query).split(/\s+/).filter(Boolean)
  return snippets.filter((s) => {
    if (opts.filter === 'favorites' && !fav.has(s.id)) return false
    if (opts.filter !== 'all' && opts.filter !== 'favorites' && snippetCategory(s.script) !== opts.filter) return false
    if (opts.withVariables && snippetVariables(s.script).length === 0) return false
    if (tokens.length === 0) return true
    const hay = foldForSearch(`${s.label} ${s.script}`)
    return tokens.every((token) => hay.includes(token))
  })
}

/** Gom theo nhóm, nhóm theo thứ tự {@link SNIPPET_CATEGORIES}, bỏ nhóm rỗng. */
export function groupSnippets(snippets: readonly SnippetDto[]): SnippetGroup[] {
  const byCategory = new Map<SnippetCategory, SnippetDto[]>()
  for (const s of snippets) {
    const c = snippetCategory(s.script)
    const list = byCategory.get(c)
    if (list) list.push(s)
    else byCategory.set(c, [s])
  }
  return SNIPPET_CATEGORIES.filter((c) => byCategory.has(c)).map((category) => ({ category, items: byCategory.get(category)! }))
}

export function snippetCategoryCounts(snippets: readonly SnippetDto[]): Record<SnippetCategory, number> {
  const counts = Object.fromEntries(SNIPPET_CATEGORIES.map((c) => [c, 0])) as Record<SnippetCategory, number>
  for (const s of snippets) counts[snippetCategory(s.script)]++
  return counts
}

// ── File nhập/xuất ──────────────────────────────────────────────────────────────────────────

export const SNIPPET_FILE_KIND = 'infra-companion/snippets'
const MAX_LABEL = 200
const MAX_SCRIPT = 100_000
const MAX_ITEMS = 2000

/** Nội dung file xuất. Bỏ `id` — id là của vault này, máy nhận tự sinh id mới. */
export function buildSnippetFile(snippets: readonly SnippetDto[], exportedAt: number): string {
  const payload = { kind: SNIPPET_FILE_KIND, version: 1, exportedAt, snippets: snippets.map(({ label, script }) => ({ label, script })) }
  return JSON.stringify(payload, null, 2)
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
    toAdd.push({ label: label.trim(), script })
  }
  invalid += Math.max(0, file.snippets.length - MAX_ITEMS)
  return { ok: true, toAdd, duplicates, invalid }
}
