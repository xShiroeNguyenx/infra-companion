import { describe, expect, test } from 'vitest'
import { PLUGIN_CATEGORIES, PLUGIN_TAGS_MAX, isCompatibleWithApp, localizedTitle, manifestApiVersion, parseManifestV2, validateManifestV2 } from './manifest'

function base(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    apiVersion: 2,
    id: 'disk-report',
    name: 'Disk report',
    version: '1.0.0',
    contributes: { tabs: [{ id: 'main', title: 'Disk report', entry: 'index.html' }] },
    ...over
  }
}

function errorsOf(raw: unknown, dir = 'disk-report'): string[] {
  const res = validateManifestV2(raw, dir)
  return res.ok ? [] : res.errors
}

describe('manifestApiVersion', () => {
  test('không khai = v1, 2 = v2, giá trị khác = lạ', () => {
    expect(manifestApiVersion({ id: 'x' })).toBe(1)
    expect(manifestApiVersion({ apiVersion: 2 })).toBe(2)
    expect(manifestApiVersion({ apiVersion: 3 })).toBeNull()
    expect(manifestApiVersion({ apiVersion: '2' })).toBeNull()
  })
})

describe('validateManifestV2 — hợp lệ', () => {
  test('manifest tối thiểu: mặc định category "other", không quyền', () => {
    const res = validateManifestV2(base(), 'disk-report')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.manifest.category).toBe('other')
    expect(res.manifest.permissions).toEqual([])
    expect(res.manifest.minAppVersion).toBeNull()
    expect(res.manifest.contributes.tabs[0]).toMatchObject({ id: 'main', entry: 'index.html', titles: {}, icon: null })
  })

  test('manifest đầy đủ', () => {
    const res = validateManifestV2(
      base({
        description: 'Thư mục nào đang ăn ổ đĩa',
        author: 'Someone',
        category: 'tools',
        icon: 'icon.svg',
        engines: { infra: '>=0.13.0' },
        permissions: ['hosts.exec', 'ai', 'ai'],
        background: 'bg.html',
        contributes: {
          tabs: [{ id: 'main', title: 'Disk report', titles: { vi: 'Báo cáo ổ đĩa', ja: 'ディスク' }, entry: 'ui/index.html', icon: '💽' }],
          commands: [{ id: 'disk-report.scan', title: 'Scan' }],
          scripts: [{ id: 'du-top', file: 'scripts/du-top.sh', interpreter: 'sh', description: 'Largest folders (read-only du)' }]
        }
      }),
      'disk-report'
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const m = res.manifest
    expect(m.icon).toEqual({ kind: 'file', value: 'icon.svg' })
    expect(m.contributes.tabs[0]!.icon).toEqual({ kind: 'emoji', value: '💽' })
    expect(m.minAppVersion).toBe('0.13.0')
    expect(m.permissions).toEqual(['hosts.exec', 'ai'])
    expect(localizedTitle(m.contributes.tabs[0]!, 'vi')).toBe('Báo cáo ổ đĩa')
    expect(localizedTitle(m.contributes.tabs[0]!, 'en')).toBe('Disk report')
  })

  test('plugin chỉ có trang nền (không tab) vẫn hợp lệ', () => {
    expect(errorsOf(base({ contributes: undefined, background: 'bg.html' }))).toEqual([])
  })
})

describe('validateManifestV2 — từ chối', () => {
  test.each([
    ['thiếu apiVersion', { apiVersion: undefined }, 'apiVersion'],
    ['id khác tên thư mục', { id: 'other' }, 'trùng tên thư mục'],
    ['version không semver', { version: '1.0' }, 'semver'],
    ['category lạ', { category: 'games' }, 'category'],
    ['quyền lạ (fail closed)', { permissions: ['network'] }, 'không hỗ trợ'],
    ['engines sai dạng', { engines: { infra: '^1.0.0' } }, 'engines.infra'],
    ['background không phải .html', { background: 'bg.js' }, 'background'],
    ['icon là đường dẫn thoát gói', { icon: '../icon.svg' }, 'icon'],
    ['icon là HTML', { icon: '<img>' }, 'icon']
  ])('%s', (_name, over, needle) => {
    expect(errorsOf(base(over)).join('\n')).toContain(needle)
  })

  test('không tab, không trang nền → plugin không làm gì được', () => {
    expect(errorsOf(base({ contributes: {} })).join('\n')).toContain('ít nhất một tab')
  })

  test('lệnh phải mang tiền tố id plugin', () => {
    const errs = errorsOf(base({ contributes: { tabs: [{ id: 'main', title: 'T', entry: 'index.html' }], commands: [{ id: 'other.scan', title: 'Scan' }] } }))
    expect(errs.join('\n')).toContain('disk-report.ten-lenh')
  })

  test('lệnh trùng id', () => {
    const errs = errorsOf(
      base({
        contributes: {
          tabs: [{ id: 'main', title: 'T', entry: 'index.html' }],
          commands: [
            { id: 'disk-report.scan', title: 'A' },
            { id: 'disk-report.scan', title: 'B' }
          ]
        }
      })
    )
    expect(errs.join('\n')).toContain('trùng')
  })

  test('script cần quyền hosts.exec', () => {
    const errs = errorsOf(
      base({
        contributes: {
          tabs: [{ id: 'main', title: 'T', entry: 'index.html' }],
          scripts: [{ id: 'du', file: 'scripts/du.sh', interpreter: 'sh', description: 'du' }]
        }
      })
    )
    expect(errs.join('\n')).toContain('hosts.exec')
  })

  test.each([
    ['interpreter lạ', { id: 'du', file: 'du.sh', interpreter: 'python', description: 'x' }, 'interpreter'],
    ['file .sql mà interpreter sh', { id: 'du', file: 'du.sql', interpreter: 'sh', description: 'x' }, '.sql'],
    ['file không phải .sh/.awk', { id: 'du', file: 'du.py', interpreter: 'sh', description: 'x' }, '.sh/.awk'],
    ['thiếu mô tả (người dùng phải đọc được lúc cài)', { id: 'du', file: 'du.sh', interpreter: 'sh' }, 'description']
  ])('script: %s', (_name, script, needle) => {
    const errs = errorsOf(
      base({ permissions: ['hosts.exec'], contributes: { tabs: [{ id: 'main', title: 'T', entry: 'index.html' }], scripts: [script] } })
    )
    expect(errs.join('\n')).toContain(needle)
  })

  test('tiêu đề theo ngôn ngữ chỉ nhận vi, en, ja', () => {
    const errs = errorsOf(base({ contributes: { tabs: [{ id: 'main', title: 'T', titles: { fr: 'Rapport' }, entry: 'index.html' }] } }))
    expect(errs.join('\n')).toContain('"fr"')
  })

  test('tab entry thoát gói', () => {
    const errs = errorsOf(base({ contributes: { tabs: [{ id: 'main', title: 'T', entry: '../x.html' }] } }))
    expect(errs.join('\n')).toContain('entry')
  })

  test('JSON hỏng không throw', () => {
    const res = parseManifestV2('{ nope', 'disk-report')
    expect(res.ok).toBe(false)
  })
})

describe('isCompatibleWithApp', () => {
  test('so phiên bản app tối thiểu', () => {
    expect(isCompatibleWithApp({ minAppVersion: null }, '0.1.0')).toBe(true)
    expect(isCompatibleWithApp({ minAppVersion: '0.13.0' }, '0.13.0')).toBe(true)
    expect(isCompatibleWithApp({ minAppVersion: '0.13.0' }, '0.14.2')).toBe(true)
    expect(isCompatibleWithApp({ minAppVersion: '0.13.0' }, '0.12.9')).toBe(false)
  })
})

describe('validateManifestV2 — danh mục và nhãn (lọc ở Plugin Center)', () => {
  test.each(PLUGIN_CATEGORIES.map((c) => [c]))('danh mục %s hợp lệ', (category) => {
    const res = validateManifestV2(base({ category }), 'disk-report')
    expect(res.ok && res.manifest.category).toBe(category)
  })

  test('nhãn: cắt khoảng trắng, bỏ trùng không phân biệt hoa thường, giữ thứ tự', () => {
    const res = validateManifestV2(base({ tags: [' Log ', 'nginx', 'LOG', 'Phân tích'] }), 'disk-report')
    expect(res.ok && res.manifest.tags).toEqual(['Log', 'nginx', 'Phân tích'])
  })

  test('không khai nhãn → mảng rỗng', () => {
    const res = validateManifestV2(base(), 'disk-report')
    expect(res.ok && res.manifest.tags).toEqual([])
  })

  test.each([
    ['quá nhiều nhãn', Array.from({ length: PLUGIN_TAGS_MAX + 1 }, (_, i) => `t${i}`)],
    ['không phải mảng', 'log'],
    ['nhãn rỗng', ['']],
    ['nhãn quá dài', ['x'.repeat(25)]],
    ['nhãn chứa HTML', ['<b>hot</b>']],
    ['nhãn chứa ký tự điều khiển', ['a\u0007b']]
  ])('từ chối %s', (_name, tags) => {
    expect(errorsOf(base({ tags })).join('\n')).toContain('tags')
  })
})

describe('contributes.checks', () => {
  const check = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ id: 'disk', title: 'Disk', entry: 'check.html', target: 'host', scripts: ['df'], ...over })
  const withChecks = (checks: unknown, over: Record<string, unknown> = {}): Record<string, unknown> =>
    base({
      permissions: ['hosts.exec', 'db.query'],
      contributes: {
        scripts: [
          { id: 'df', file: 'df.sh', interpreter: 'sh', description: 'df' },
          { id: 'orders', file: 'orders.sql', interpreter: 'sql', description: 'orders' }
        ],
        checks
      },
      ...over
    })

  test('hợp lệ: mặc định 30 phút, tối thiểu 5; plugin chỉ có phép kiểm cũng được', () => {
    const res = validateManifestV2(withChecks([check(), check({ id: 'orders', target: 'db', scripts: ['orders', 'orders'], defaultEveryMinutes: 60, minEveryMinutes: 1, titles: { vi: 'Đơn hàng' } })]), 'disk-report')
    if (!res.ok) throw new Error(res.errors.join('; '))
    expect(res.manifest.contributes.checks).toEqual([
      { id: 'disk', title: 'Disk', titles: {}, entry: 'check.html', target: 'host', scripts: ['df'], defaultEveryMinutes: 30, minEveryMinutes: 5 },
      { id: 'orders', title: 'Disk', titles: { vi: 'Đơn hàng' }, entry: 'check.html', target: 'db', scripts: ['orders'], defaultEveryMinutes: 60, minEveryMinutes: 5 }
    ])
  })

  test('không khai thì là mảng rỗng', () => {
    const res = validateManifestV2(base(), 'disk-report')
    expect(res.ok && res.manifest.contributes.checks).toEqual([])
  })

  test.each([
    ['không phải mảng', {}, 'mảng tối đa 8'],
    ['quá 8 phép kiểm', Array.from({ length: 9 }, (_, i) => check({ id: `c${i}` })), 'mảng tối đa 8'],
    ['trùng id', [check(), check()], 'trùng'],
    ['trang không phải .html', [check({ entry: 'check.js' })], '.entry'],
    ['target lạ', [check({ target: 'cluster' })], '.target'],
    ['không có script', [check({ scripts: [] })], 'ít nhất một'],
    ['script chưa khai', [check({ scripts: ['gone'] })], 'không có script "gone"'],
    ['kiểm host bằng script SQL', [check({ scripts: ['orders'] })], 'không hợp với target'],
    ['kiểm DB bằng script shell', [check({ target: 'db' })], 'không hợp với target'],
    ['chu kỳ không phải số nguyên', [check({ defaultEveryMinutes: 2.5 })], 'defaultEveryMinutes']
  ])('từ chối: %s', (_name, checks, needle) => {
    expect(errorsOf(withChecks(checks)).join('\n')).toContain(needle)
  })
})
