import { describe, expect, it } from 'vitest'
import { compareVersions, shouldShowWhatsNew } from '@infra/shared'

describe('compareVersions', () => {
  it('compares numerically, not as text', () => {
    expect(compareVersions('0.6.10', '0.6.9')).toBeGreaterThan(0)
    expect(compareVersions('0.6.2', '0.6.2')).toBe(0)
    expect(compareVersions('0.5.9', '0.6.0')).toBeLessThan(0)
  })

  it('tolerates a leading v, a missing part and a pre-release suffix', () => {
    expect(compareVersions('v1.2', '1.2.0')).toBe(0)
    expect(compareVersions('1.3.0-beta.1', '1.2.9')).toBeGreaterThan(0)
  })
})

describe('shouldShowWhatsNew', () => {
  const base = { current: '0.6.2', lastSeen: '0.6.1', hasPriorState: true, hasNotes: true }

  it('shows after an update to a newer version', () => {
    expect(shouldShowWhatsNew(base)).toBe(true)
  })

  it('stays quiet on the same version and on a downgrade', () => {
    expect(shouldShowWhatsNew({ ...base, lastSeen: '0.6.2' })).toBe(false)
    expect(shouldShowWhatsNew({ ...base, lastSeen: '0.7.0' })).toBe(false)
  })

  it('stays quiet on a first install but shows when updating from a build that never recorded a version', () => {
    expect(shouldShowWhatsNew({ ...base, lastSeen: null, hasPriorState: false })).toBe(false)
    expect(shouldShowWhatsNew({ ...base, lastSeen: null, hasPriorState: true })).toBe(true)
  })

  it('never shows an empty dialog', () => {
    expect(shouldShowWhatsNew({ ...base, hasNotes: false })).toBe(false)
  })
})
