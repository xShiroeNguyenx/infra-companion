/**
 * Sinh `docs/landing/registry/featured.json`: danh sách plugin của các nguồn gợi ý
 * (`scripts/official-featured.json`) để TRANG WEB hiển thị. Trình duyệt không đọc trực tiếp được
 * danh mục của nguồn (GitHub Release không gửi CORS), nên ta tải ở đây, lúc build.
 *
 * Đây chỉ là bản để XEM: không chứa gói, khoá hay link cài. Người dùng cài trong app, app tự tải
 * danh mục của nguồn và kiểm chữ ký. Chạy lại khi nguồn có plugin mới, rồi commit cùng nhau:
 *   node scripts/build-featured-list.mjs
 * Nguồn không tải được thì giữ nguyên mục cũ của nguồn đó (không xoá vì một lần mất mạng).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'docs', 'landing', 'registry', 'featured.json')
const sources = JSON.parse(readFileSync(join(root, 'scripts', 'official-featured.json'), 'utf8'))
const previous = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { sources: [] }

const pick = (e) => ({
  id: String(e.id),
  name: String(e.name ?? e.id),
  version: String(e.version ?? ''),
  description: typeof e.description === 'string' ? e.description : '',
  author: typeof e.author === 'string' ? e.author : null,
  category: typeof e.category === 'string' ? e.category : null,
  tags: Array.isArray(e.tags) ? e.tags.filter((t) => typeof t === 'string').slice(0, 8) : [],
  permissions: Array.isArray(e.permissions) ? e.permissions.filter((t) => typeof t === 'string') : [],
  access: e.access === 'restricted' ? 'restricted' : 'public',
  price: typeof e.price === 'string' ? e.price : null
})

const result = []
for (const s of sources) {
  try {
    const res = await fetch(s.catalogUrl, { redirect: 'follow' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const doc = await res.json()
    const payload = typeof doc.payload === 'string' ? JSON.parse(doc.payload) : doc.payload
    if (!Array.isArray(payload?.plugins)) throw new Error('no plugins array')
    result.push({ name: String(payload.name ?? s.name), plugins: payload.plugins.map(pick) })
    console.log(`${s.name}: ${payload.plugins.length} plugin`)
  } catch (e) {
    const old = previous.sources.find((x) => x.name === s.name)
    console.warn(`${s.name}: không tải được (${e.message}); ${old ? 'giữ mục cũ' : 'bỏ qua'}`)
    if (old) result.push(old)
  }
}
writeFileSync(out, JSON.stringify({ version: 1, updatedAt: new Date().toISOString().slice(0, 10), sources: result }, null, 2) + '\n')
