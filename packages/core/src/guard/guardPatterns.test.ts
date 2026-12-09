import { describe, expect, test } from 'vitest'
import { GUARD_PATTERN_MAX, GUARD_PATTERN_MAX_LENGTH, parseGuardPatternList } from '@infra/shared'

describe('parseGuardPatternList', () => {
  test('one pattern per line, trimmed, CRLF ok, blanks and duplicates dropped', () => {
    expect(parseGuardPatternList('rm -rf\r\n  mkfs  \n\n\nrm -rf\n/>\s*\/dev\/sd/\n')).toEqual(['rm -rf', 'mkfs', '/>\s*\/dev\/sd/'])
  })

  test('empty clipboard gives an empty list', () => {
    expect(parseGuardPatternList('')).toEqual([])
    expect(parseGuardPatternList('\n  \n')).toEqual([])
  })

  test('skips over-long lines and caps the count', () => {
    expect(parseGuardPatternList('x'.repeat(GUARD_PATTERN_MAX_LENGTH + 1) + '\nreboot')).toEqual(['reboot'])
    const many = Array.from({ length: GUARD_PATTERN_MAX + 50 }, (_, i) => `cmd-${i}`).join('\n')
    expect(parseGuardPatternList(many)).toHaveLength(GUARD_PATTERN_MAX)
  })
})
