import { resolveProduction } from './commandScope'

/**
 * Nhãn của host: môi trường có sẵn (Production, Staging…) hoặc chữ user tự đặt. Một host mang được
 * nhiều nhãn. Trong code gọi là `tags` vì `label` đã là TÊN HIỂN THỊ của host.
 *
 * Nhãn `production` không chỉ để nhìn: nó có cùng tác dụng với cờ PRODUCTION của nhóm. Gắn nhãn đỏ
 * lên một máy mà guard lệnh nguy hiểm vẫn coi nó là máy thường thì cái nhãn đang nói dối, nên mọi
 * chỗ hỏi "máy này có phải production không" phải đi qua {@link isProductionHost}.
 */

export const HOST_TAG_MAX = 8
export const HOST_TAG_MAX_LENGTH = 24
export const PRODUCTION_TAG = 'production'

export interface HostTagInfo {
  /** Giá trị lưu: id của nhãn có sẵn, hoặc nguyên chữ user gõ. */
  id: string
  label: string
  /** Bản ngắn cho chỗ hẹp (cột host). Nhãn tự đặt: như `label`, CSS tự cắt. */
  short: string
  /** Màu nhận diện. Luôn đi kèm chữ, không bao giờ đứng một mình. */
  tone: string
  preset: boolean
}

/** Tên để nguyên tiếng Anh ở mọi ngôn ngữ: đây là từ người vận hành dùng hằng ngày. */
export const HOST_TAG_PRESETS: readonly HostTagInfo[] = [
  { id: PRODUCTION_TAG, label: 'Production', short: 'PROD', tone: '#ef4444', preset: true },
  { id: 'staging', label: 'Staging', short: 'STG', tone: '#f59e0b', preset: true },
  { id: 'development', label: 'Development', short: 'DEV', tone: '#3b82f6', preset: true },
  { id: 'test', label: 'Test', short: 'TEST', tone: '#a855f7', preset: true },
  { id: 'local', label: 'Local', short: 'LOCAL', tone: '#22c55e', preset: true }
]

/**
 * Cách viết tắt quen thuộc của nhãn có sẵn. Quan trọng nhất là `prod` / `prd`: không quy về
 * `production` thì máy mang nhãn "prod" lọt khỏi guard chỉ vì user gõ tắt.
 */
const ALIASES: Readonly<Record<string, string>> = {
  prod: PRODUCTION_TAG,
  prd: PRODUCTION_TAG,
  stg: 'staging',
  stage: 'staging',
  dev: 'development',
  develop: 'development',
  testing: 'test',
  localhost: 'local'
}

/** Màu cho nhãn tự đặt, chọn theo chữ nên cùng một nhãn luôn cùng màu ở mọi máy. */
const CUSTOM_TONES = ['#06b6d4', '#ec4899', '#84cc16', '#f97316', '#8b5cf6', '#14b8a6', '#eab308', '#64748b'] as const

const presetById = new Map(HOST_TAG_PRESETS.map((p) => [p.id, p]))

/** Khoá so sánh: không phân biệt hoa thường. */
export const hostTagKey = (tag: string): string => tag.toLowerCase()

/** Một nhãn đã làm sạch, hoặc null nếu không dùng được (rỗng, quá dài). */
function cleanTag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw
    .replace(/[\p{Cc}\p{Cf},]/gu, ' ')
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/\s+/g, ' ')
  if (!text || text.length > HOST_TAG_MAX_LENGTH) return null
  const key = hostTagKey(text)
  const id = ALIASES[key] ?? key
  return presetById.has(id) ? id : text
}

/** Mọi nhãn hợp lệ, không trùng, nhãn có sẵn đứng trước (Production luôn đầu tiên). CHƯA cắt số lượng. */
function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const custom: string[] = []
  for (const item of raw) {
    const tag = cleanTag(item)
    if (tag === null || seen.has(hostTagKey(tag))) continue
    seen.add(hostTagKey(tag))
    if (!presetById.has(tag)) custom.push(tag)
  }
  return [...HOST_TAG_PRESETS.filter((p) => seen.has(p.id)).map((p) => p.id), ...custom]
}

/** Chuẩn hoá cho ô nhập lẫn dữ liệu đọc từ vault / đồng bộ. Tối đa {@link HOST_TAG_MAX}. */
export function normalizeHostTags(raw: unknown): string[] {
  return cleanTags(raw).slice(0, HOST_TAG_MAX)
}

/** Cột `tags` trong vault là JSON; hỏng / NULL → mảng rỗng, không ném lỗi. */
export function parseStoredHostTags(text: unknown): string[] {
  if (typeof text !== 'string' || !text) return []
  try {
    return normalizeHostTags(JSON.parse(text))
  } catch {
    return []
  }
}

export function hostTagInfo(tag: string): HostTagInfo {
  const preset = presetById.get(tag)
  if (preset) return preset
  let hash = 0
  for (const ch of hostTagKey(tag)) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0
  return { id: tag, label: tag, short: tag, tone: CUSTOM_TONES[hash % CUSTOM_TONES.length]!, preset: false }
}

/**
 * Thêm / bỏ nhãn trên một host. `null` = thêm vào thì vượt {@link HOST_TAG_MAX}: nơi gọi phải báo,
 * không được lặng lẽ bỏ bớt nhãn nào.
 */
export function applyHostTagChange(current: readonly string[], add: readonly string[], remove: readonly string[]): string[] | null {
  const drop = new Set(cleanTags([...remove]).map(hostTagKey))
  const next = cleanTags([...current, ...add]).filter((tag) => !drop.has(hostTagKey(tag)))
  return next.length > HOST_TAG_MAX ? null : next
}

// ── Nhìn từ phía host: nhãn của chính nó + cờ PRODUCTION kế thừa từ nhóm ──────────────────────

export interface TaggedHost {
  groupId: string | null
  /** Thiếu khi main còn chạy bản cũ (dev: renderer nạp lại trước main). */
  tags?: readonly string[]
}

export interface TagGroup {
  id: string
  parentId: string | null
  production?: boolean
}

function groupIsProduction(groupId: string | null, groups: readonly TagGroup[]): boolean {
  if (groupId === null) return false
  const byId = new Map(groups.map((g) => [g.id, g]))
  return resolveProduction(
    groupId,
    (id) => byId.get(id)?.production === true,
    (id) => byId.get(id)?.parentId ?? null
  )
}

/** Máy production: nhóm (hoặc nhóm cha) bật cờ, HOẶC chính nó mang nhãn Production. */
export function isProductionHost(host: TaggedHost, groups: readonly TagGroup[]): boolean {
  return normalizeHostTags(host.tags).includes(PRODUCTION_TAG) || groupIsProduction(host.groupId, groups)
}

export interface HostTagView extends HostTagInfo {
  /** Có được nhờ cờ PRODUCTION của nhóm, không phải nhãn gắn trên host (nên không gỡ ở host được). */
  inherited: boolean
}

/** Nhãn để hiện: nhãn của host, thêm Production nếu nhóm bật cờ mà host chưa có nhãn đó. */
export function hostTagViews(host: TaggedHost, groups: readonly TagGroup[]): HostTagView[] {
  const own = normalizeHostTags(host.tags).map((tag) => ({ ...hostTagInfo(tag), inherited: false }))
  if (own[0]?.id === PRODUCTION_TAG || !groupIsProduction(host.groupId, groups)) return own
  return [{ ...hostTagInfo(PRODUCTION_TAG), inherited: true }, ...own]
}

export function hostHasTag(host: TaggedHost, groups: readonly TagGroup[], tag: string): boolean {
  const key = hostTagKey(tag)
  return hostTagViews(host, groups).some((v) => hostTagKey(v.id) === key)
}

/**
 * Lọc nhiều nhãn cùng lúc (ô lọc ở sidebar): host phải mang TẤT CẢ nhãn đã chọn — chọn "prod" rồi
 * "db" là để thu hẹp thành "DB production", không phải nới ra thành "prod hoặc db". Danh sách rỗng
 * = không lọc.
 */
export function hostHasAllTags(host: TaggedHost, groups: readonly TagGroup[], tags: readonly string[]): boolean {
  if (tags.length === 0) return true
  const have = new Set(hostTagViews(host, groups).map((v) => hostTagKey(v.id)))
  return tags.every((tag) => have.has(hostTagKey(tag)))
}

/** Nhãn đang dùng kèm số host mang nó: nhãn có sẵn theo thứ tự cố định, rồi nhãn tự đặt theo chữ cái. */
export function hostTagCounts(hosts: readonly TaggedHost[], groups: readonly TagGroup[]): Array<HostTagInfo & { count: number }> {
  const counts = new Map<string, HostTagInfo & { count: number }>()
  for (const host of hosts) {
    for (const { inherited: _inherited, ...info } of hostTagViews(host, groups)) {
      const key = hostTagKey(info.id)
      const hit = counts.get(key)
      if (hit) hit.count++
      else counts.set(key, { ...info, count: 1 })
    }
  }
  const presets = HOST_TAG_PRESETS.flatMap((p) => counts.get(p.id) ?? [])
  const custom = [...counts.values()].filter((c) => !c.preset).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }))
  return [...presets, ...custom]
}

/** Ô tìm có khớp nhãn nào của host không. `needle` đã bỏ khoảng trắng và viết thường; rỗng thì không khớp. */
export function hostTagsMatch(host: TaggedHost, needle: string): boolean {
  if (!needle || !host.tags?.length) return false
  return normalizeHostTags(host.tags).some((tag) => {
    const info = hostTagInfo(tag)
    return info.label.toLowerCase().includes(needle) || info.short.toLowerCase().includes(needle)
  })
}

/** Kết quả gắn / bỏ nhãn cho nhiều host một lần. */
export interface HostTagChangeResult {
  changed: number
  /** Tên các host đã đủ nhãn nên không thêm được nữa. */
  full: string[]
}
