import { describe, expect, test } from 'vitest'
import { changedLineRefs, formatConfigDiff, type ConfigDiffRow } from '@infra/shared'

/** Thực thi ở `packages/shared` — renderer dùng, không import được `@infra/core` (CLAUDE.md §5). */

const rows: ConfigDiffRow[] = [
  { type: 'same', left: 'a', leftNo: 1, right: 'a', rightNo: 1 },
  { type: 'change', left: 'dim=768', leftNo: 2, right: 'dim=1024', rightNo: 2 },
  { type: 'same', left: 'c', leftNo: 3, right: 'c', rightNo: 3 },
  { type: 'del', left: 'old', leftNo: 4 },
  { type: 'add', right: 'new', rightNo: 4 }
]

describe('formatConfigDiff', () => {
  test('headers, one hunk marker per run of changes, identical lines dropped', () => {
    expect(formatConfigDiff(rows, 'app-01', 'app-02', '/etc/app.conf')).toBe(
      ['--- app-01 /etc/app.conf', '+++ app-02 /etc/app.conf', '@@', '-2: dim=768', '+2: dim=1024', '@@', '-4: old', '+4: new', ''].join('\n')
    )
  })

  test('identical files give only the headers', () => {
    expect(formatConfigDiff([rows[0]!], 'a', 'b')).toBe('--- a\n+++ b\n')
  })
})

describe('changedLineRefs', () => {
  test('lists the non-identical rows with their row index and line number', () => {
    expect(changedLineRefs(rows)).toEqual([
      { index: 1, line: 2, type: 'change', text: 'dim=1024' },
      { index: 3, line: 4, type: 'del', text: 'old' },
      { index: 4, line: 4, type: 'add', text: 'new' }
    ])
  })
})
