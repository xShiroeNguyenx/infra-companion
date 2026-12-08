import { describe, expect, test } from 'vitest'
import { REMOTE_TERM_MAX_COLS, REMOTE_TERM_MIN_ROWS } from '@infra/shared'
import { RemoteOpError } from './gateway'
import { REMOTE_TERM_TRIM_MARK, RemoteTerminalHub, decideRemoteCommand, keepTail, type RemoteTermOwner } from './terminalHub'

const A: RemoteTermOwner = { id: 'conn-a', deviceId: 'dev-a', deviceName: 'Phone A' }
const A2: RemoteTermOwner = { id: 'conn-a2', deviceId: 'dev-a', deviceName: 'Phone A' }
const B: RemoteTermOwner = { id: 'conn-b', deviceId: 'dev-b', deviceName: 'Phone B' }

interface Pushed {
  conn: string
  name: string
  data: Record<string, unknown>
}

function makeHub(
  opts: {
    maxPerDevice?: number
    flushMaxChars?: number
    backlogChars?: number
    pushDevice?: (deviceId: string, name: string, data: unknown) => void
  } = {}
) {
  const pushed: Pushed[] = []
  const written: Array<[string, string]> = []
  const resized: Array<[string, number, number]> = []
  const killed: string[] = []
  const timers: Array<() => void> = []
  let seq = 0
  let createGate: Promise<void> | null = null
  const hub = new RemoteTerminalHub({
    create: async ({ hostId }) => {
      if (createGate) await createGate
      seq += 1
      return { sid: `sid-${seq}`, title: `host ${hostId}` }
    },
    write: (sid, data) => written.push([sid, data]),
    resize: (sid, cols, rows) => resized.push([sid, cols, rows]),
    kill: (sid) => killed.push(sid),
    push: (conn, name, data) => pushed.push({ conn, name, data: data as Record<string, unknown> }),
    setTimer: (fn) => {
      timers.push(fn)
      return timers.length
    },
    clearTimer: () => {},
    now: () => 1_000 + seq,
    ...opts
  })
  return {
    hub,
    pushed,
    written,
    resized,
    killed,
    /** Chạy các nhịp đẩy đang chờ. */
    tick: () => {
      for (const fn of timers.splice(0)) fn()
    },
    gate: (p: Promise<void> | null) => {
      createGate = p
    }
  }
}

function errCode(fn: () => unknown): string | null {
  try {
    fn()
    return null
  } catch (error) {
    return error instanceof RemoteOpError ? error.code : `other: ${String(error)}`
  }
}

describe('RemoteTerminalHub — cách ly theo thiết bị', () => {
  test('thiết bị khác không đọc, gõ, đổi cỡ, đóng được phiên — lỗi y như id không tồn tại', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    expect(errCode(() => t.hub.attach(B, info.sid))).toBe('no-term')
    expect(errCode(() => t.hub.write(B, info.sid, 'id\r'))).toBe('no-term')
    expect(errCode(() => t.hub.resize(B, info.sid, 100, 30))).toBe('no-term')
    expect(errCode(() => t.hub.close(B, info.sid))).toBe('no-term')
    expect(errCode(() => t.hub.get(B, 'sid-nope'))).toBe('no-term')
    expect(t.hub.list('dev-b')).toEqual([])
    expect(t.written).toEqual([])
    expect(t.killed).toEqual([])
  })

  test('cùng thiết bị, kết nối khác (nối lại sau khi tắt màn hình) thì dùng được', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    t.hub.onData(info.sid, 'hello\r\n')
    const again = t.hub.attach(A2, info.sid)
    expect(again.backlog).toBe('hello\r\n')
    t.hub.write(A2, info.sid, 'x')
    expect(t.written).toEqual([[info.sid, 'x']])
  })

  test('output chỉ tới kết nối đang xem phiên đó', async () => {
    const t = makeHub()
    const a = await t.hub.open(A, 'h1', 80, 24)
    const b = await t.hub.open(B, 'h2', 80, 24)
    t.hub.onData(a.info.sid, 'A-out')
    t.hub.onData(b.info.sid, 'B-out')
    t.tick()
    expect(t.pushed).toEqual([
      { conn: 'conn-a', name: 'term.data', data: { sid: a.info.sid, data: 'A-out' } },
      { conn: 'conn-b', name: 'term.data', data: { sid: b.info.sid, data: 'B-out' } }
    ])
  })
})

describe('RemoteTerminalHub — output', () => {
  test('gom nhiều mẩu thành một lần đẩy', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    t.hub.onData(info.sid, 'a')
    t.hub.onData(info.sid, 'b')
    t.hub.onData(info.sid, 'c')
    expect(t.pushed).toEqual([])
    t.tick()
    expect(t.pushed).toEqual([{ conn: 'conn-a', name: 'term.data', data: { sid: info.sid, data: 'abc' } }])
  })

  test('không ai xem thì không dồn hàng đợi, nhưng vẫn giữ backlog', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    t.hub.detachConnection('conn-a')
    t.hub.onData(info.sid, 'while away\r\n')
    t.tick()
    expect(t.pushed).toEqual([])
    expect(t.hub.attach(A2, info.sid).backlog).toBe('while away\r\n')
  })

  test('người mới vào không nhận trùng phần vừa nằm trong backlog', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    t.hub.onData(info.sid, 'one ')
    const late = t.hub.attach(A2, info.sid)
    expect(late.backlog).toBe('one ')
    t.hub.onData(info.sid, 'two')
    t.tick()
    const forA2 = t.pushed.filter((p) => p.conn === 'conn-a2').map((p) => p.data.data)
    const forA = t.pushed.filter((p) => p.conn === 'conn-a').map((p) => p.data.data)
    expect(forA2).toEqual(['two'])
    expect(forA.join('')).toBe('one two')
  })

  test('xả quá nhanh thì bỏ phần đầu, có dấu báo', async () => {
    const t = makeHub({ flushMaxChars: 20 })
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    t.hub.onData(info.sid, 'line-one-xxxxxxxx\nline-two\nline-three\n')
    t.tick()
    const data = String(t.pushed[0]?.data.data)
    expect(data.startsWith(REMOTE_TERM_TRIM_MARK)).toBe(true)
    expect(data.slice(REMOTE_TERM_TRIM_MARK.length)).toBe('line-three\n')
    // Lần sau không còn dấu
    t.hub.onData(info.sid, 'ok')
    t.tick()
    expect(t.pushed[1]?.data.data).toBe('ok')
  })

  test('backlog giữ phần cuối, cắt ở đầu dòng', () => {
    expect(keepTail('abc', 10)).toBe('abc')
    expect(keepTail('aaaa\nbbbb\ncc', 6)).toBe('cc')
    expect(keepTail('aaaa\nbbbb\ncc', 8)).toBe('bbbb\ncc')
    expect(keepTail('aaaa\nbbbb\ncc', 7)).toBe('cc')
    expect(keepTail('aaaabbbbcc', 4)).toBe('bbcc')
    // Xuống dòng là ký tự cuối → không có gì sau nó để giữ, cắt cứng
    expect(keepTail('aaaabbbb\n', 4)).toBe('bbb\n')
  })
})

describe('RemoteTerminalHub — vòng đời', () => {
  test('cỡ terminal được kẹp, đổi cỡ chỉ gọi xuống khi thật sự khác', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 9999, 1)
    expect([info.cols, info.rows]).toEqual([REMOTE_TERM_MAX_COLS, REMOTE_TERM_MIN_ROWS])
    t.hub.resize(A, info.sid, REMOTE_TERM_MAX_COLS, REMOTE_TERM_MIN_ROWS)
    expect(t.resized).toEqual([])
    expect(t.hub.resize(A, info.sid, 100, 40)).toMatchObject({ cols: 100, rows: 40 })
    expect(t.resized).toEqual([[info.sid, 100, 40]])
  })

  test('trạng thái + thoát được đẩy xuống; phiên đã thoát không gõ được nhưng vẫn đọc được', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    t.hub.onStatus(info.sid, 'connected')
    t.hub.onData(info.sid, 'bye\r\n')
    t.hub.onExit(info.sid, 'logout')
    expect(t.pushed.map((p) => p.name)).toEqual(['term.status', 'term.data', 'term.exit'])
    expect(errCode(() => t.hub.write(A, info.sid, 'x'))).toBe('term-exited')
    expect(t.hub.attach(A, info.sid).backlog).toBe('bye\r\n')
    expect(t.hub.list('dev-a')[0]?.status).toBe('exited')
  })

  test('chế độ phím thô tắt khi phiên thoát', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    expect(t.hub.setRaw(A, info.sid, true).raw).toBe(true)
    t.hub.onExit(info.sid, null)
    expect(t.hub.get(A, info.sid).raw).toBe(false)
  })

  test('đóng phiên: giết phiên SSH, báo cho người đang xem, biến khỏi danh sách', async () => {
    const t = makeHub()
    const { info } = await t.hub.open(A, 'h1', 80, 24)
    t.hub.close(A, info.sid)
    expect(t.killed).toEqual([info.sid])
    expect(t.pushed).toEqual([{ conn: 'conn-a', name: 'term.exit', data: { sid: info.sid, reason: 'closed', closed: true } }])
    expect(t.hub.list('dev-a')).toEqual([])
    expect(t.hub.owns(info.sid)).toBe(false)
  })

  test('thu hồi thiết bị: đóng mọi phiên của nó, không đụng thiết bị khác', async () => {
    const t = makeHub()
    const a1 = await t.hub.open(A, 'h1', 80, 24)
    const a2 = await t.hub.open(A, 'h2', 80, 24)
    const b1 = await t.hub.open(B, 'h1', 80, 24)
    t.hub.closeDevice('dev-a')
    expect(t.killed.sort()).toEqual([a1.info.sid, a2.info.sid].sort())
    expect(t.hub.list('dev-a')).toEqual([])
    expect(t.hub.list('dev-b').map((i) => i.sid)).toEqual([b1.info.sid])
  })

  test('thu hồi đúng lúc đang kết nối: phiên vừa mở bị giết, không lọt vào danh sách', async () => {
    const t = makeHub()
    let release!: () => void
    t.gate(new Promise<void>((resolve) => (release = resolve)))
    const pending = t.hub.open(A, 'h1', 80, 24)
    t.hub.closeDevice('dev-a')
    release()
    await expect(pending).rejects.toMatchObject({ code: 'revoked' })
    expect(t.killed).toEqual(['sid-1'])
    expect(t.hub.list('dev-a')).toEqual([])
  })

  test('tắt tính năng đúng lúc đang kết nối cũng vậy', async () => {
    const t = makeHub()
    let release!: () => void
    t.gate(new Promise<void>((resolve) => (release = resolve)))
    const pending = t.hub.open(B, 'h1', 80, 24)
    t.hub.closeAll()
    release()
    await expect(pending).rejects.toMatchObject({ code: 'revoked' })
    expect(t.hub.liveCount()).toBe(0)
  })

  test('giới hạn số phiên mỗi thiết bị; phiên đã thoát nhường chỗ', async () => {
    const t = makeHub({ maxPerDevice: 2 })
    const first = await t.hub.open(A, 'h1', 80, 24)
    await t.hub.open(A, 'h1', 80, 24)
    await expect(t.hub.open(A, 'h1', 80, 24)).rejects.toMatchObject({ code: 'too-many-terms' })
    // Thiết bị khác không bị tính chung
    await t.hub.open(B, 'h1', 80, 24)
    t.hub.onExit(first.info.sid, null)
    const third = await t.hub.open(A, 'h1', 80, 24)
    expect(t.hub.list('dev-a').map((i) => i.sid)).not.toContain(first.info.sid)
    expect(t.hub.list('dev-a').map((i) => i.sid)).toContain(third.info.sid)
  })

  test('host bị đặt lại "Ẩn" → terminal tới nó đóng, host khác giữ nguyên', async () => {
    const t = makeHub()
    const toH1 = await t.hub.open(A, 'h1', 80, 24)
    const toH2 = await t.hub.open(B, 'h2', 80, 24)
    t.hub.retainHosts(new Set(['h2']))
    expect(t.killed).toEqual([toH1.info.sid])
    expect(t.hub.owns(toH1.info.sid)).toBe(false)
    expect(t.hub.owns(toH2.info.sid)).toBe(true)
    expect(t.pushed).toEqual([{ conn: 'conn-a', name: 'term.exit', data: { sid: toH1.info.sid, reason: 'no-access', closed: true } }])
  })

  test('sự kiện của phiên không thuộc điện thoại thì bỏ qua', () => {
    const t = makeHub()
    t.hub.onData('desktop-sid', 'secret')
    t.hub.onStatus('desktop-sid', 'connected')
    t.hub.onExit('desktop-sid', null)
    t.tick()
    expect(t.pushed).toEqual([])
  })

  test('có pushDevice: trạng thái/thoát tới cả thiết bị (kể cả phiên không xem), dữ liệu chỉ tới người xem', async () => {
    const toDevice: Array<{ device: string; name: string; data: Record<string, unknown> }> = []
    const t = makeHub({ pushDevice: (device, name, data) => toDevice.push({ device, name, data: data as Record<string, unknown> }) })
    const one = await t.hub.open(A, 'h1', 80, 24)
    const two = await t.hub.open(A, 'h2', 80, 24)
    t.hub.detach(A, two.info.sid) // open() tự gắn người mở; điện thoại tách phiên cũ khi chuyển
    t.hub.onData(one.info.sid, 'hello')
    t.hub.onData(two.info.sid, 'not watched')
    t.hub.onStatus(two.info.sid, 'connected')
    t.hub.onExit(two.info.sid, 'eof')
    t.tick()
    // dữ liệu: chỉ phiên đang xem, chỉ tới đúng kết nối
    expect(t.pushed.map((p) => [p.conn, p.name, p.data.sid])).toEqual([['conn-a', 'term.data', one.info.sid]])
    // trạng thái của phiên KHÔNG xem vẫn tới thiết bị chủ, không tới thiết bị khác
    expect(toDevice.map((p) => [p.device, p.name, p.data.sid])).toEqual([
      ['dev-a', 'term.status', two.info.sid],
      ['dev-a', 'term.exit', two.info.sid]
    ])
    t.hub.closeDevice('dev-a')
    expect(toDevice.slice(2).map((p) => [p.device, p.name, p.data.closed])).toEqual([
      ['dev-a', 'term.exit', true],
      ['dev-a', 'term.exit', true]
    ])
  })
})

describe('decideRemoteCommand', () => {
  const base = { production: false, hostLabel: 'app-01', confirmed: false, typed: '' }

  test('lệnh chỉ-đọc ở host mức auto thì chạy luôn', () => {
    expect(decideRemoteCommand({ ...base, access: 'auto', command: ' uptime ' })).toEqual({ action: 'run', command: 'uptime' })
  })

  test('mức ask thì lệnh chỉ-đọc cũng phải xác nhận', () => {
    expect(decideRemoteCommand({ ...base, access: 'ask', command: 'uptime' })).toMatchObject({ action: 'confirm', typePhrase: null })
    expect(decideRemoteCommand({ ...base, access: 'ask', command: 'uptime', confirmed: true })).toEqual({ action: 'run', command: 'uptime' })
  })

  test('lệnh thay đổi hệ thống: xác nhận kèm lý do, kể cả ở mức auto', () => {
    const d = decideRemoteCommand({ ...base, access: 'auto', command: 'rm -rf /tmp/x' })
    expect(d.action).toBe('confirm')
    expect(d.action === 'confirm' && d.reason).toBeTruthy()
  })

  test('production: phải gõ lại đúng tên host', () => {
    const prod = { ...base, production: true, access: 'auto' as const, command: 'systemctl restart nginx' }
    expect(decideRemoteCommand(prod)).toMatchObject({ action: 'confirm', typePhrase: 'app-01' })
    expect(decideRemoteCommand({ ...prod, confirmed: true, typed: 'app-02' })).toEqual({ action: 'denied', reason: 'phrase-mismatch' })
    expect(decideRemoteCommand({ ...prod, confirmed: true, typed: 'APP-01' })).toEqual({ action: 'denied', reason: 'phrase-mismatch' })
    expect(decideRemoteCommand({ ...prod, confirmed: true, typed: 'app-01' })).toEqual({
      action: 'run',
      command: 'systemctl restart nginx'
    })
  })

  test('không có quyền điều khiển thì từ chối dù điện thoại nói đã xác nhận', () => {
    expect(decideRemoteCommand({ ...base, access: 'data', command: 'uptime', confirmed: true })).toEqual({
      action: 'denied',
      reason: 'view-only'
    })
    expect(decideRemoteCommand({ ...base, access: 'hidden', command: 'uptime', confirmed: true })).toEqual({
      action: 'denied',
      reason: 'no-access'
    })
    expect(decideRemoteCommand({ ...base, access: undefined, command: 'uptime', confirmed: true })).toEqual({
      action: 'denied',
      reason: 'no-access'
    })
  })

  test('nhiều dòng thì từ chối trước khi phân loại', () => {
    expect(decideRemoteCommand({ ...base, access: 'auto', command: 'uptime\nrm -rf /', confirmed: true })).toEqual({
      action: 'invalid',
      reason: 'control'
    })
  })
})
