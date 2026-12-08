import { describe, expect, test } from 'vitest'
import {
  PIN_LOCK_INITIAL,
  REMOTE_IDLE_MS,
  REMOTE_MAX_SESSION_MS,
  REMOTE_PIN_LOCK_MS,
  applyPinAttempt,
  checkPairOffer,
  formatRemoteFingerprint,
  formatRemoteSas,
  isValidRemotePin,
  normalizeDeviceName,
  pinAttemptAllowed,
  remoteCanControl,
  remoteCanSee,
  remoteCommandGate,
  remoteSessionExpiry,
  type PinLockState
} from '../../../shared/src/remote'
import { PAIR_MAX_FAILS } from '../../../shared/src/remoteCrypto'

const NOW = 1_800_000_000_000

describe('checkPairOffer', () => {
  const offer = { secret: 's', expiresAt: NOW + 1000, used: false, fails: 0 }

  test('còn hạn, chưa dùng → ok', () => {
    expect(checkPairOffer(offer, NOW)).toBe('ok')
  })

  test('không có / đã dùng / sai quá nhiều / hết hạn', () => {
    expect(checkPairOffer(null, NOW)).toBe('none')
    expect(checkPairOffer({ ...offer, used: true }, NOW)).toBe('used')
    expect(checkPairOffer({ ...offer, fails: PAIR_MAX_FAILS }, NOW)).toBe('exhausted')
    expect(checkPairOffer({ ...offer, fails: PAIR_MAX_FAILS - 1 }, NOW)).toBe('ok')
    expect(checkPairOffer(offer, NOW + 1000)).toBe('expired')
  })

  test('đã dùng thì nói "đã dùng" kể cả khi cũng đã hết hạn', () => {
    expect(checkPairOffer({ ...offer, used: true }, NOW + 5000)).toBe('used')
  })
})

describe('remoteSessionExpiry', () => {
  test('còn thao tác thì còn hạn', () => {
    expect(remoteSessionExpiry({ startedAt: NOW, lastActiveAt: NOW }, NOW + REMOTE_IDLE_MS - 1)).toBeNull()
  })

  test('im lặng đủ lâu → idle', () => {
    expect(remoteSessionExpiry({ startedAt: NOW, lastActiveAt: NOW }, NOW + REMOTE_IDLE_MS)).toBe('idle')
  })

  test('quá thời gian tối đa → max, dù vừa thao tác', () => {
    const now = NOW + REMOTE_MAX_SESSION_MS
    expect(remoteSessionExpiry({ startedAt: NOW, lastActiveAt: now - 1 }, now)).toBe('max')
  })
})

describe('PIN', () => {
  test('chỉ chữ số, 6–12 ký tự', () => {
    expect(isValidRemotePin('123456')).toBe(true)
    expect(isValidRemotePin('123456789012')).toBe(true)
    expect(isValidRemotePin('12345')).toBe(false)
    expect(isValidRemotePin('1234567890123')).toBe(false)
    expect(isValidRemotePin('12345a')).toBe(false)
    expect(isValidRemotePin(123456)).toBe(false)
  })

  test('sai 4 lần chưa khoá; lần 5 khoá 15 phút; hết khoá thử lại được', () => {
    let s: PinLockState = PIN_LOCK_INITIAL
    for (let i = 0; i < 4; i++) s = applyPinAttempt(s, false, NOW).state
    expect(pinAttemptAllowed(s, NOW)).toEqual({ ok: true })
    const fifth = applyPinAttempt(s, false, NOW)
    expect(fifth.revoke).toBe(false)
    expect(pinAttemptAllowed(fifth.state, NOW + 1)).toEqual({ ok: false, retryAt: NOW + REMOTE_PIN_LOCK_MS })
    expect(pinAttemptAllowed(fifth.state, NOW + REMOTE_PIN_LOCK_MS)).toEqual({ ok: true })
  })

  test('sai liên tiếp 10 lần → thu hồi', () => {
    let s: PinLockState = PIN_LOCK_INITIAL
    let revoke = false
    for (let i = 0; i < 10; i++) ({ state: s, revoke } = applyPinAttempt(s, false, NOW + i * REMOTE_PIN_LOCK_MS))
    expect(revoke).toBe(true)
  })

  test('đúng một lần là về 0 — gõ nhầm rải rác không cộng dồn thành thu hồi', () => {
    let s: PinLockState = PIN_LOCK_INITIAL
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 4; i++) s = applyPinAttempt(s, false, NOW).state
      const r = applyPinAttempt(s, true, NOW)
      expect(r.revoke).toBe(false)
      s = r.state
    }
    expect(s).toEqual({ fails: 0, lockedUntil: null })
  })
})

describe('normalizeDeviceName', () => {
  test('bỏ ký tự điều khiển và ký tự đảo chiều, gộp khoảng trắng', () => {
    expect(normalizeDeviceName('  iPhone‮ gnp.exe \n 15 ')).toBe('iPhone gnp.exe 15')
    expect(normalizeDeviceName('a\u0000b​c')).toBe('abc')
  })

  test('rỗng hoặc không phải chuỗi → tên mặc định', () => {
    expect(normalizeDeviceName('   ')).toBe('Phone')
    expect(normalizeDeviceName(undefined)).toBe('Phone')
    expect(normalizeDeviceName(42, 'Điện thoại')).toBe('Điện thoại')
  })

  test('cắt theo ký tự, không cắt đôi emoji', () => {
    const name = normalizeDeviceName('📱'.repeat(60))
    expect([...name]).toHaveLength(40)
    expect(name).toBe('📱'.repeat(40))
  })
})

describe('định dạng hiển thị để so bằng mắt', () => {
  test('vân tay 16 ký tự → 4 nhóm cách bằng dấu cách, giữ nguyên `-`/`_` của base64url', () => {
    expect(formatRemoteFingerprint('q3V9kd2Mx7LpZa1R')).toBe('q3V9 kd2M x7Lp Za1R')
    expect(formatRemoteFingerprint('ab-_cd-_ef-_gh-_')).toBe('ab-_ cd-_ ef-_ gh-_')
    // không thêm dấu cách thừa ở cuối, chuỗi lẻ vẫn ổn
    expect(formatRemoteFingerprint('abcde')).toBe('abcd e')
    expect(formatRemoteFingerprint('')).toBe('')
  })

  test('mã 6 số tách đôi; dạng khác giữ nguyên', () => {
    expect(formatRemoteSas('482913')).toBe('482 913')
    expect(formatRemoteSas('012345')).toBe('012 345')
    expect(formatRemoteSas('12345')).toBe('12345')
    expect(formatRemoteSas('12a456')).toBe('12a456')
  })
})

describe('quyền host + cổng lệnh', () => {
  const auto = { level: 'auto' } as const
  const approval = { level: 'approval', reason: { code: 'unknown-command', name: 'curl' } } as const
  const blocked = { level: 'blocked', reason: 'writes to the system' } as const
  const base = { production: false, hostLabel: 'app-01' }

  test('thang quyền', () => {
    expect([remoteCanSee('hidden'), remoteCanSee('data'), remoteCanSee('ask'), remoteCanSee(undefined)]).toEqual([false, true, true, false])
    expect([remoteCanControl('data'), remoteCanControl('ask'), remoteCanControl('auto')]).toEqual([false, true, true])
  })

  test('host ẩn hoặc chỉ xem → từ chối, kèm lý do phân biệt', () => {
    expect(remoteCommandGate({ ...base, access: 'hidden', verdict: auto })).toEqual({ run: 'denied', reason: 'no-access' })
    expect(remoteCommandGate({ ...base, access: undefined, verdict: auto })).toEqual({ run: 'denied', reason: 'no-access' })
    expect(remoteCommandGate({ ...base, access: 'data', verdict: auto })).toEqual({ run: 'denied', reason: 'view-only' })
  })

  test('chỉ chạy thẳng khi lệnh chỉ-đọc VÀ host mức auto', () => {
    expect(remoteCommandGate({ ...base, access: 'auto', verdict: auto })).toEqual({ run: 'now' })
    expect(remoteCommandGate({ ...base, access: 'ask', verdict: auto })).toEqual({ run: 'confirm' })
  })

  test('lệnh ghi của chính chủ: không cấm, mà bắt xác nhận kèm lý do', () => {
    expect(remoteCommandGate({ ...base, access: 'auto', verdict: blocked })).toEqual({ run: 'confirm', reason: 'writes to the system' })
    expect(remoteCommandGate({ ...base, access: 'ask', verdict: approval })).toEqual({ run: 'confirm', reason: { code: 'unknown-command', name: 'curl' } })
  })

  test('host production → phải gõ lại tên host, kể cả lệnh chỉ-đọc ở mức ask', () => {
    expect(remoteCommandGate({ access: 'ask', verdict: auto, production: true, hostLabel: 'app-01' })).toEqual({ run: 'confirm', typePhrase: 'app-01' })
    // mức auto + chỉ-đọc thì vẫn chạy thẳng — đọc không đổi gì trên production
    expect(remoteCommandGate({ access: 'auto', verdict: auto, production: true, hostLabel: 'app-01' })).toEqual({ run: 'now' })
  })
})
