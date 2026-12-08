import { describe, expect, test } from 'vitest'
import {
  REMOTE_COMMAND_MAX_CHARS,
  REMOTE_INPUT_MAX_CHARS,
  REMOTE_TERM_KEYS,
  REMOTE_TERM_MAX_COLS,
  REMOTE_TERM_MIN_ROWS,
  checkRemoteCommand,
  parseHostArgs,
  parseSidArgs,
  parseTermCmdArgs,
  parseTermInputArgs,
  parseTermKeyArgs,
  parseTermOpenArgs,
  parseTermRawArgs,
  parseTermSize,
  remoteCommandKeystrokes,
  remoteKeyAllowed,
  type RemoteTermKey
} from '../../../shared/src/remoteOps'

describe('kiểm tham số từ điện thoại', () => {
  test('id chỉ nhận chữ, số, - và _', () => {
    expect(parseHostArgs({ hostId: 'a1-B_2' })).toEqual({ hostId: 'a1-B_2' })
    for (const bad of ['', '../x', 'a b', 'x'.repeat(81), 5, null, undefined]) {
      expect(parseHostArgs({ hostId: bad })).toBeNull()
    }
    expect(parseHostArgs(null)).toBeNull()
    expect(parseHostArgs(['a'])).toBeNull()
    expect(parseSidArgs({ sid: '6f1c2b3a-0000-4000-8000-000000000000' })).not.toBeNull()
  })

  test('cỡ terminal: phải là số nguyên, ngoài khoảng thì kẹp lại', () => {
    expect(parseTermSize({ cols: 80, rows: 24 })).toEqual({ cols: 80, rows: 24 })
    expect(parseTermSize({ cols: 9999, rows: 1 })).toEqual({ cols: REMOTE_TERM_MAX_COLS, rows: REMOTE_TERM_MIN_ROWS })
    expect(parseTermSize({ cols: 80.5, rows: 24 })).toBeNull()
    expect(parseTermSize({ cols: '80', rows: 24 })).toBeNull()
    expect(parseTermSize({ cols: Number.NaN, rows: 24 })).toBeNull()
  })

  test('mở terminal cần cả host lẫn cỡ', () => {
    expect(parseTermOpenArgs({ hostId: 'h1', cols: 60, rows: 30 })).toEqual({ hostId: 'h1', cols: 60, rows: 30 })
    expect(parseTermOpenArgs({ hostId: 'h1' })).toBeNull()
    expect(parseTermOpenArgs({ cols: 60, rows: 30 })).toBeNull()
  })

  test('ô lệnh: cờ xác nhận phải đúng kiểu, mặc định là chưa xác nhận', () => {
    expect(parseTermCmdArgs({ sid: 's1', command: 'ls' })).toEqual({ sid: 's1', command: 'ls', confirmed: false, typed: '' })
    expect(parseTermCmdArgs({ sid: 's1', command: 'ls', confirmed: true, typed: 'app-01' })).toEqual({
      sid: 's1',
      command: 'ls',
      confirmed: true,
      typed: 'app-01'
    })
    expect(parseTermCmdArgs({ sid: 's1', command: 'ls', confirmed: 'yes' })).toBeNull()
    expect(parseTermCmdArgs({ sid: 's1', command: 'x'.repeat(REMOTE_COMMAND_MAX_CHARS + 1) })).toBeNull()
    expect(parseTermCmdArgs({ sid: 's1', command: 42 })).toBeNull()
  })

  test('phím thô: không rỗng, không quá dài', () => {
    expect(parseTermInputArgs({ sid: 's1', data: 'q' })).toEqual({ sid: 's1', data: 'q' })
    expect(parseTermInputArgs({ sid: 's1', data: '' })).toBeNull()
    expect(parseTermInputArgs({ sid: 's1', data: 'x'.repeat(REMOTE_INPUT_MAX_CHARS + 1) })).toBeNull()
    expect(parseTermRawArgs({ sid: 's1', on: true })).toEqual({ sid: 's1', on: true })
    expect(parseTermRawArgs({ sid: 's1', on: 1 })).toBeNull()
  })

  test('phím đặc biệt: chỉ tên có trong bảng, không lấy thuộc tính kế thừa', () => {
    expect(parseTermKeyArgs({ sid: 's1', key: 'ctrl-c' })).toEqual({ sid: 's1', key: 'ctrl-c' })
    expect(parseTermKeyArgs({ sid: 's1', key: 'toString' })).toBeNull()
    expect(parseTermKeyArgs({ sid: 's1', key: '__proto__' })).toBeNull()
    expect(parseTermKeyArgs({ sid: 's1', key: 'ctrl-x' })).toBeNull()
  })
})

describe('phím đặc biệt', () => {
  test('ngoài chế độ phím thô chỉ cho Ctrl+C', () => {
    for (const key of Object.keys(REMOTE_TERM_KEYS) as RemoteTermKey[]) {
      expect(remoteKeyAllowed(key, true)).toBe(true)
      expect(remoteKeyAllowed(key, false)).toBe(key === 'ctrl-c')
    }
  })
})

describe('ô lệnh', () => {
  test('một dòng bình thường thì nhận, bỏ khoảng trắng hai đầu', () => {
    expect(checkRemoteCommand('  uptime  ')).toEqual({ ok: true, command: 'uptime' })
  })

  test('rỗng / quá dài', () => {
    expect(checkRemoteCommand('   ')).toEqual({ ok: false, reason: 'empty' })
    expect(checkRemoteCommand('x'.repeat(REMOTE_COMMAND_MAX_CHARS + 1))).toEqual({ ok: false, reason: 'too-long' })
  })

  test('chặn mọi ký tự điều khiển — xuống dòng lọt qua là shell chạy hai lệnh', () => {
    for (const bad of ['ls\nrm -rf /', 'ls\rrm x', 'a\x00b', 'a\x1b[Ab', 'a\x7fb', 'a\u0085b', 'a b', 'ls\tx']) {
      expect(checkRemoteCommand(bad)).toEqual({ ok: false, reason: 'control' })
    }
  })

  test('phím gửi đi xoá dòng đang gõ dở trước khi gõ lệnh', () => {
    expect(remoteCommandKeystrokes('uptime')).toBe('\x05\x15uptime\r')
  })
})
