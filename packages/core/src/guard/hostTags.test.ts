import { describe, expect, test } from 'vitest'
import {
  HOST_TAG_MAX,
  HOST_TAG_PRESETS,
  applyHostTagChange,
  detectEnv,
  filterHosts,
  hostHasAllTags,
  hostHasTag,
  hostTagCounts,
  hostTagInfo,
  hostTagViews,
  hostTagsMatch,
  isProductionHost,
  normalizeHostTags,
  parseStoredHostTags
} from '@infra/shared'

const groups = [
  { id: 'g-prod', name: 'Production', parentId: null, production: true },
  { id: 'g-db', name: 'DB', parentId: 'g-prod', production: false },
  { id: 'g-stg', name: 'Staging', parentId: null, production: false }
]

describe('normalizeHostTags', () => {
  test('gõ tắt và viết hoa đều quy về nhãn có sẵn', () => {
    expect(normalizeHostTags(['PROD'])).toEqual(['production'])
    expect(normalizeHostTags(['prd'])).toEqual(['production'])
    expect(normalizeHostTags(['Stg', 'Dev', 'testing', 'LOCAL'])).toEqual(['staging', 'development', 'test', 'local'])
  })

  test('nhãn có sẵn đứng trước, nhãn tự đặt giữ thứ tự và cách viết', () => {
    expect(normalizeHostTags(['Khách A', 'staging', 'web', 'production'])).toEqual(['production', 'staging', 'Khách A', 'web'])
  })

  test('bỏ trùng (không phân biệt hoa thường), rỗng, quá dài, sai kiểu, ký tự điều khiển', () => {
    expect(normalizeHostTags([' web ', 'Web', '#cache', 'a\u0000b', '  ', 42, null, 'x'.repeat(25)])).toEqual(['web', 'cache', 'a b'])
    expect(normalizeHostTags('production')).toEqual([])
    expect(normalizeHostTags(undefined)).toEqual([])
  })

  test('tối đa HOST_TAG_MAX nhãn', () => {
    expect(normalizeHostTags(Array.from({ length: 20 }, (_, i) => `t${i}`))).toHaveLength(HOST_TAG_MAX)
  })

  test('đọc từ vault: JSON hỏng hay NULL thành mảng rỗng', () => {
    expect(parseStoredHostTags('["prod","web"]')).toEqual(['production', 'web'])
    expect(parseStoredHostTags('{oops')).toEqual([])
    expect(parseStoredHostTags('{"a":1}')).toEqual([])
    expect(parseStoredHostTags(null)).toEqual([])
  })
})

describe('isProductionHost', () => {
  test('nhãn trên host hoặc cờ của nhóm (kể cả nhóm cha) đều tính', () => {
    expect(isProductionHost({ groupId: null, tags: ['production'] }, groups)).toBe(true)
    expect(isProductionHost({ groupId: 'g-stg', tags: ['prod'] }, groups)).toBe(true)
    expect(isProductionHost({ groupId: 'g-db', tags: [] }, groups)).toBe(true)
    expect(isProductionHost({ groupId: 'g-db' }, groups)).toBe(true)
  })

  test('nhãn staging không hạ được mức an toàn của nhóm production', () => {
    expect(isProductionHost({ groupId: 'g-db', tags: ['staging'] }, groups)).toBe(true)
  })

  test('không nhãn, không cờ thì không phải', () => {
    expect(isProductionHost({ groupId: 'g-stg', tags: ['staging'] }, groups)).toBe(false)
    expect(isProductionHost({ groupId: null }, groups)).toBe(false)
    // Nhãn tự đặt có chứa chữ "production" không phải là nhãn Production
    expect(isProductionHost({ groupId: null, tags: ['pre-production'] }, groups)).toBe(false)
  })
})

describe('hiện và đếm nhãn', () => {
  test('cờ của nhóm hiện thành Production kế thừa, không hiện hai lần khi host cũng có', () => {
    expect(hostTagViews({ groupId: 'g-db', tags: ['web'] }, groups).map((v) => [v.id, v.inherited])).toEqual([
      ['production', true],
      ['web', false]
    ])
    expect(hostTagViews({ groupId: 'g-db', tags: ['production'] }, groups).map((v) => [v.id, v.inherited])).toEqual([['production', false]])
  })

  test('đếm gộp nhãn kế thừa và nhãn khác hoa thường; nhãn có sẵn trước', () => {
    const hosts = [
      { groupId: 'g-db', tags: ['Web'] },
      { groupId: null, tags: ['production', 'web'] },
      { groupId: null, tags: ['cache', 'local'] },
      { groupId: null }
    ]
    expect(hostTagCounts(hosts, groups).map((c) => [c.label, c.count])).toEqual([
      ['Production', 2],
      ['Local', 1],
      ['cache', 1],
      ['Web', 2]
    ])
  })

  test('lọc theo nhãn gồm cả host kế thừa từ nhóm', () => {
    expect(hostHasTag({ groupId: 'g-db' }, groups, 'production')).toBe(true)
    expect(hostHasTag({ groupId: null, tags: ['Web'] }, groups, 'web')).toBe(true)
    // Lọc nhiều nhãn: phải có TẤT CẢ; hoa thường không quan trọng; nhãn kế thừa từ nhóm production vẫn tính
    expect(hostHasAllTags({ groupId: null, tags: ['Web', 'db'] }, groups, ['web', 'DB'])).toBe(true)
    expect(hostHasAllTags({ groupId: null, tags: ['Web'] }, groups, ['web', 'db'])).toBe(false)
    expect(hostHasAllTags({ groupId: 'g-db', tags: ['db'] }, groups, ['production', 'db'])).toBe(true)
    expect(hostHasAllTags({ groupId: null }, groups, [])).toBe(true)
    expect(hostHasTag({ groupId: null, tags: ['web'] }, groups, 'production')).toBe(false)
  })

  test('cùng một nhãn tự đặt luôn cùng màu, bất kể hoa thường', () => {
    expect(hostTagInfo('Web').tone).toBe(hostTagInfo('web').tone)
    expect(hostTagInfo('web').preset).toBe(false)
    expect(new Set(HOST_TAG_PRESETS.map((p) => p.tone)).size).toBe(HOST_TAG_PRESETS.length)
  })
})

describe('tìm theo nhãn', () => {
  const host = { label: 'app-01', hostname: '203.0.113.10', username: 'deploy', groupId: null, tags: ['staging', 'web'] }

  test('khớp tên đầy đủ, bản viết tắt và nhãn tự đặt', () => {
    expect(filterHosts([host], 'stag')).toHaveLength(1)
    expect(filterHosts([host], 'STG')).toHaveLength(1)
    expect(filterHosts([host], 'web')).toHaveLength(1)
    expect(filterHosts([host], 'prod')).toHaveLength(0)
  })

  test('host không có trường tags (main bản cũ) không làm hỏng ô tìm', () => {
    const { tags: _tags, ...old } = host
    expect(filterHosts([old], 'app')).toHaveLength(1)
    expect(hostTagsMatch(old, 'web')).toBe(false)
    expect(hostTagsMatch(host, '')).toBe(false)
  })
})

describe('applyHostTagChange', () => {
  test('thêm và bỏ cùng lúc, bỏ bằng cách viết nào cũng được', () => {
    expect(applyHostTagChange(['staging', 'web'], ['prod'], ['STG'])).toEqual(['production', 'web'])
  })

  test('vượt giới hạn thì trả null chứ không lặng lẽ bỏ bớt', () => {
    const full = Array.from({ length: HOST_TAG_MAX }, (_, i) => `t${i}`)
    expect(applyHostTagChange(full, ['production'], [])).toBeNull()
    expect(applyHostTagChange(full, ['production'], ['t0'])).toHaveLength(HOST_TAG_MAX)
    expect(applyHostTagChange(full, ['T1'], [])).toEqual(full)
  })
})

describe('sơ đồ hạ tầng', () => {
  test('nhãn user gắn thắng phần đoán theo tên', () => {
    expect(detectEnv('app-01', 'g-prod', groups, ['staging'])).toBe('staging')
    expect(detectEnv('app-stg-01', null, groups, ['production'])).toBe('prod')
    expect(detectEnv('app-01', 'g-prod', groups, ['web'])).toBe('prod')
    expect(detectEnv('app-01', null, groups, undefined)).toBe('none')
  })
})
