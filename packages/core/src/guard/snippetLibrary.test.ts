import { describe, expect, test } from 'vitest'
import {
  SNIPPET_CATEGORIES,
  SNIPPET_LIBRARY,
  effectiveSnippetCategory,
  librarySnippetInput,
  librarySnippetsPresent,
  snippetVariables,
  type SnippetDto
} from '@infra/shared'

describe('snippet library data', () => {
  test('ids and commands are unique, every entry has a known category and all three languages', () => {
    const ids = SNIPPET_LIBRARY.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    const scripts = SNIPPET_LIBRARY.map((s) => s.script.trim())
    expect(new Set(scripts).size).toBe(scripts.length)
    for (const item of SNIPPET_LIBRARY) {
      expect(SNIPPET_CATEGORIES).toContain(item.category)
      for (const lang of ['vi', 'en', 'ja'] as const) expect(item.label[lang].trim().length, `${item.id} ${lang}`).toBeGreaterThan(0)
      expect(item.script.trim().length).toBeGreaterThan(0)
    }
  })

  test('every category except "other" has at least two entries', () => {
    for (const c of SNIPPET_CATEGORIES.filter((x) => x !== 'other')) {
      expect(SNIPPET_LIBRARY.filter((s) => s.category === c).length, c).toBeGreaterThanOrEqual(2)
    }
  })

  test('no command that deletes data or powers off the machine', () => {
    const dangerous = /\brm\s|\bprune\b|\bmkfs|\bdd\s|\bdrop\s|\btruncate\b|\breboot\b|\bshutdown\b|\bpoweroff\b|\bhalt\b|\bkill(all)?\b|>\s*\/dev\/sd/i
    for (const item of SNIPPET_LIBRARY) expect(item.script, item.id).not.toMatch(dangerous)
  })

  test('no shell syntax that login-script hosts strip ($( ), $?, heredoc)', () => {
    for (const item of SNIPPET_LIBRARY) {
      expect(item.script, item.id).not.toMatch(/\$\(|\$\?|<<|`/)
    }
  })

  test('no real host, IP or domain: machine-specific parts are {{variables}}', () => {
    for (const item of SNIPPET_LIBRARY) {
      expect(item.script, item.id).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/)
      expect(item.script, item.id).not.toMatch(/\b[a-z0-9-]+\.(com|net|org|vn|jp|io)\b/i)
    }
    // Biến được hỏi lúc chạy; `{{.Names}}` của docker KHÔNG phải biến (không bị hỏi, giữ nguyên)
    expect(snippetVariables(SNIPPET_LIBRARY.find((s) => s.id === 'net-port')!.script)).toEqual(['host', 'port'])
    expect(snippetVariables(SNIPPET_LIBRARY.find((s) => s.id === 'ctr-ps')!.script)).toEqual([])
  })
})

describe('adding library entries', () => {
  const sn = (id: string, script: string): SnippetDto => ({ id, label: id, script })

  test('an entry is "present" when the same command already exists, whatever its name or spacing', () => {
    const present = librarySnippetsPresent(SNIPPET_LIBRARY, [sn('a', '  df   -h '), sn('b', 'free -m')])
    expect(present.has('sys-disk')).toBe(true)
    expect(present.has('sys-mem')).toBe(false)
    expect(present.size).toBe(1)
  })

  test('the input uses the chosen language and only pins the category when the command would land elsewhere', () => {
    const disk = SNIPPET_LIBRARY.find((s) => s.id === 'sys-disk')!
    expect(librarySnippetInput(disk, 'vi')).toEqual({ label: 'Dung lượng ổ đĩa', script: 'df -h', category: null, tags: [], description: '' })
    expect(librarySnippetInput(disk, 'ja').label).toBe('ディスク使用量')
    // Mọi mục, sau khi lưu, đều nằm đúng danh mục đã định trong thư viện
    for (const item of SNIPPET_LIBRARY) {
      const input = librarySnippetInput(item, 'en')
      expect(effectiveSnippetCategory({ script: input.script, category: input.category }), item.id).toBe(item.category)
    }
  })
})
