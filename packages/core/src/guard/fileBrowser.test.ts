import { describe, expect, test } from 'vitest'
import {
  DEFAULT_SORT,
  EMPTY_SELECTION,
  MAX_BOOKMARKS,
  RECENT_WINDOW_MS,
  browseEntries,
  categoryCounts,
  clickSelection,
  fileCategory,
  fileExtension,
  nextSort,
  normalizeBookmarks,
  pathLeaf,
  pruneSelection,
  toggleBookmark,
  type FileEntryDto
} from '@infra/shared'

const NOW = 1_800_000_000_000
const DAY = 24 * 60 * 60_000

function file(name: string, size = 10, ageDays = 30): FileEntryDto {
  return { name, kind: 'file', size, mtimeMs: NOW - ageDays * DAY }
}
function dir(name: string, ageDays = 30): FileEntryDto {
  return { name, kind: 'dir', size: 4096, mtimeMs: NOW - ageDays * DAY }
}
const names = (list: FileEntryDto[]): string[] => list.map((e) => e.name)

describe('fileCategory', () => {
  test('theo đuôi file', () => {
    expect(fileCategory('server.ts')).toBe('code')
    expect(fileCategory('deploy.sh')).toBe('code')
    expect(fileCategory('app.yaml')).toBe('config')
    expect(fileCategory('README.md')).toBe('document')
    expect(fileCategory('photo.JPG')).toBe('image')
    expect(fileCategory('data.bin')).toBe('other')
    expect(fileCategory('noext')).toBe('other')
  })

  test('file nén nhiều đuôi dùng chung bộ nhận dạng với tính năng giải nén', () => {
    expect(fileCategory('site.tar.gz')).toBe('archive')
    expect(fileCategory('backup.tgz')).toBe('archive')
    expect(fileCategory('release.7z')).toBe('archive')
  })

  test('dotfile và tên cấu hình quen không có đuôi', () => {
    expect(fileCategory('.bashrc')).toBe('config')
    expect(fileCategory('.gitignore')).toBe('config')
    expect(fileCategory('.env.production')).toBe('config')
    expect(fileCategory('Dockerfile')).toBe('config')
    expect(fileCategory('Makefile')).toBe('config')
  })

  test('fileExtension', () => {
    expect(fileExtension('a.TXT')).toBe('txt')
    expect(fileExtension('trailing.')).toBe('')
    expect(fileExtension('none')).toBe('')
  })
})

describe('browseEntries', () => {
  const entries = [file('b.ts'), dir('logs'), file('a.md', 500, 1), file('z.png', 50, 2), dir('app', 3), file('.env', 5, 40)]
  const base = { view: 'all' as const, categories: [], sort: DEFAULT_SORT, now: NOW }

  test('Tất cả: thư mục trước, rồi tên theo thứ tự tự nhiên', () => {
    expect(names(browseEntries(entries, base))).toEqual(['app', 'logs', '.env', 'a.md', 'b.ts', 'z.png'])
  })

  test('so tên theo số, không theo chữ', () => {
    expect(names(browseEntries([file('app-10'), file('app-9'), file('app-1')], base))).toEqual(['app-1', 'app-9', 'app-10'])
  })

  test('Thư mục / Tệp tin', () => {
    expect(names(browseEntries(entries, { ...base, view: 'dirs' }))).toEqual(['app', 'logs'])
    expect(names(browseEntries(entries, { ...base, view: 'files' }))).toEqual(['.env', 'a.md', 'b.ts', 'z.png'])
  })

  test('Gần đây: chỉ mục sửa trong 7 ngày, thư mục KHÔNG bị dồn lên đầu', () => {
    const list = browseEntries(entries, { ...base, view: 'recent', sort: { key: 'mtime', dir: 'desc' } })
    expect(names(list)).toEqual(['a.md', 'z.png', 'app'])
    const edge = browseEntries([file('edge', 1, RECENT_WINDOW_MS / DAY)], { ...base, view: 'recent' })
    expect(names(edge)).toEqual(['edge'])
  })

  test('lọc loại chỉ áp cho file — thư mục vẫn hiện để còn đi vào', () => {
    expect(names(browseEntries(entries, { ...base, categories: ['code', 'image'] }))).toEqual(['app', 'logs', 'b.ts', 'z.png'])
    expect(names(browseEntries(entries, { ...base, view: 'files', categories: ['config'] }))).toEqual(['.env'])
  })

  test('sắp theo kích thước giảm dần; thư mục xếp theo tên vì kích thước của chúng vô nghĩa', () => {
    const list = browseEntries(entries, { ...base, sort: { key: 'size', dir: 'desc' } })
    expect(names(list)).toEqual(['app', 'logs', 'a.md', 'z.png', 'b.ts', '.env'])
  })

  test('Đánh dấu không liệt kê thư mục hiện tại', () => {
    expect(browseEntries(entries, { ...base, view: 'bookmarks' })).toEqual([])
  })

  test('không sửa mảng gốc', () => {
    const copy = [...entries]
    browseEntries(entries, { ...base, sort: { key: 'name', dir: 'desc' } })
    expect(entries).toEqual(copy)
  })
})

test('nextSort: cùng cột thì đảo, cột mới thì về chiều mặc định của cột', () => {
  expect(nextSort(DEFAULT_SORT, 'name')).toEqual({ key: 'name', dir: 'desc' })
  expect(nextSort(DEFAULT_SORT, 'size')).toEqual({ key: 'size', dir: 'desc' })
  expect(nextSort({ key: 'size', dir: 'desc' }, 'type')).toEqual({ key: 'type', dir: 'asc' })
})

test('categoryCounts chỉ đếm file', () => {
  expect(categoryCounts([file('a.ts'), file('b.ts'), dir('src'), file('c.zip')])).toEqual({
    code: 2,
    config: 0,
    document: 0,
    archive: 1,
    image: 0,
    other: 0
  })
})

describe('clickSelection', () => {
  const order = ['a', 'b', 'c', 'd', 'e']

  test('bấm thường chỉ chọn dòng đó', () => {
    expect(clickSelection({ selected: ['a', 'b'], anchor: 'a' }, order, 'd', {})).toEqual({ selected: ['d'], anchor: 'd' })
  })

  test('Ctrl/ô tick thêm rồi bỏ', () => {
    const one = clickSelection(EMPTY_SELECTION, order, 'b', { toggle: true })
    const two = clickSelection(one, order, 'd', { toggle: true })
    expect(two.selected).toEqual(['b', 'd'])
    expect(clickSelection(two, order, 'b', { toggle: true }).selected).toEqual(['d'])
  })

  test('Shift chọn đoạn theo thứ tự đang hiện, cả hai chiều, mốc giữ nguyên', () => {
    const start = clickSelection(EMPTY_SELECTION, order, 'b', {})
    const down = clickSelection(start, order, 'd', { range: true })
    expect(down).toEqual({ selected: ['b', 'c', 'd'], anchor: 'b' })
    expect(clickSelection(down, order, 'a', { range: true }).selected).toEqual(['a', 'b'])
  })

  test('Ctrl+Shift cộng đoạn vào vùng đã chọn', () => {
    const s = { selected: ['e'], anchor: 'a' }
    expect(clickSelection(s, order, 'b', { range: true, toggle: true }).selected).toEqual(['e', 'a', 'b'])
  })

  test('Shift khi chưa có mốc → như bấm thường', () => {
    expect(clickSelection(EMPTY_SELECTION, order, 'c', { range: true })).toEqual({ selected: ['c'], anchor: 'c' })
  })

  test('pruneSelection bỏ dòng không còn hiện, giữ nguyên object khi không đổi', () => {
    const s = { selected: ['a', 'x'], anchor: 'x' }
    expect(pruneSelection(s, order)).toEqual({ selected: ['a'], anchor: null })
    const same = { selected: ['a'], anchor: 'a' }
    expect(pruneSelection(same, order)).toBe(same)
  })
})

describe('đánh dấu thư mục', () => {
  test('bật lên đầu, bấm lại thì bỏ', () => {
    const one = toggleBookmark(['/srv'], '/var/log')
    expect(one).toEqual(['/var/log', '/srv'])
    expect(toggleBookmark(one, '/srv')).toEqual(['/var/log'])
  })

  test('quá giới hạn thì bỏ mục cũ nhất; đường dẫn rỗng không thêm', () => {
    const full = Array.from({ length: MAX_BOOKMARKS }, (_, i) => `/d${i}`)
    const next = toggleBookmark(full, '/new')
    expect(next).toHaveLength(MAX_BOOKMARKS)
    expect(next[0]).toBe('/new')
    expect(next).not.toContain(`/d${MAX_BOOKMARKS - 1}`)
    expect(toggleBookmark(['/a'], '')).toEqual(['/a'])
  })

  test('đọc dữ liệu đã lưu hỏng không làm vỡ', () => {
    expect(normalizeBookmarks('nope')).toEqual([])
    expect(normalizeBookmarks(['/a', 3, '', '/a', '/b'])).toEqual(['/a', '/b'])
  })

  test('pathLeaf cho cả đường dẫn Linux lẫn Windows', () => {
    expect(pathLeaf('/var/log/nginx/')).toBe('nginx')
    expect(pathLeaf('/')).toBe('/')
    expect(pathLeaf('C:\\Users\\deploy')).toBe('deploy')
    expect(pathLeaf('C:\\')).toBe('C:\\')
  })
})
