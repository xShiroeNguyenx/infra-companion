import type { PluginCheckFrameDto } from '@infra/shared'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CheckRunner, type CheckRunRequest, type CheckRunResult } from './checkRunner'

const req = (over: Partial<CheckRunRequest> = {}): CheckRunRequest => ({
  scheduleId: 's1',
  pluginId: 'disk-report',
  checkId: 'disk',
  entry: 'check.html',
  scripts: ['df'],
  target: { kind: 'host', id: 'app-01', label: 'app-01' },
  manual: false,
  ...over
})

function setup(open = true) {
  const frames: PluginCheckFrameDto[] = []
  const closed: string[] = []
  const stopped: string[] = []
  const results: CheckRunResult[] = []
  const runner = new CheckRunner({
    openFrame: (f) => (open && frames.push(f), open),
    closeFrame: (id) => void closed.push(id),
    stopWork: (id) => void stopped.push(id),
    onFinish: (r) => void results.push(r),
    deadlineMs: 1000
  })
  return { runner, frames, closed, stopped, results }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('CheckRunner', () => {
  test('báo xong thì dọn iframe và lệnh, chỉ kết thúc một lần', () => {
    const t = setup()
    const id = t.runner.start(req())!
    expect(t.frames).toEqual([{ runId: id, pluginId: 'disk-report', entry: 'check.html' }])
    expect(t.runner.isRunning('s1')).toBe(true)
    expect([...t.runner.runningTargets()]).toEqual(['host:app-01'])
    const ctx = t.runner.context('disk-report', id)!
    ctx.onScriptDone(null)
    ctx.report([{ key: 'a', level: 'danger', title: 'A', detail: null }])
    ctx.report([])
    ctx.fail('muộn')
    t.runner.frameLost(id)
    vi.advanceTimersByTime(5000)
    expect(t.results).toHaveLength(1)
    expect(t.results[0]).toMatchObject({ outcome: 'ok', scheduleId: 's1', signals: [{ key: 'a' }] })
    expect([t.closed, t.stopped]).toEqual([[id], [id]])
    expect(t.runner.size).toBe(0)
    expect(t.runner.context('disk-report', id)).toBeNull()
  })

  test('plugin khác không lấy được ngữ cảnh của lượt', () => {
    const t = setup()
    const id = t.runner.start(req())!
    expect(t.runner.context('other', id)).toBeNull()
    expect(t.runner.context('disk-report', 'chk_x')).toBeNull()
  })

  test('hết giờ, mất iframe, plugin báo hỏng → không kiểm được', () => {
    const t = setup()
    t.runner.start(req())
    vi.advanceTimersByTime(1000)
    t.runner.frameLost(t.runner.start(req())!)
    t.runner.context('disk-report', t.runner.start(req())!)!.fail('df failed')
    expect(t.results.map((r) => (r.outcome === 'ok' ? 'ok' : `${r.outcome}:${r.reason}:${r.message}`))).toEqual(['failed:deadline:null', 'failed:frame:null', 'failed:plugin-error:df failed'])
  })

  test('không nối được server mà vẫn báo rỗng thì không phải "ổn"; lý do là lỗi kết nối', () => {
    const t = setup()
    const first = t.runner.context('disk-report', t.runner.start(req())!)!
    first.onScriptDone('hostkey')
    first.report([])
    const locked = t.runner.context('disk-report', t.runner.start(req())!)!
    locked.onScriptDone('vault-locked')
    locked.fail('x')
    // Có ít nhất một script chạy tới nơi thì tin báo cáo của plugin
    const partly = t.runner.context('disk-report', t.runner.start(req())!)!
    partly.onScriptDone(null)
    partly.onScriptDone('timeout')
    partly.report([])
    expect(t.results.map((r) => (r.outcome === 'ok' ? 'ok' : `${r.outcome}:${r.reason}`))).toEqual(['failed:host-key', 'skipped:vault-locked', 'ok'])
  })

  test('abort theo điều kiện; không có cửa sổ thì không có lượt nào', () => {
    const t = setup()
    t.runner.start(req())
    t.runner.start(req({ scheduleId: 's2', pluginId: 'other', target: { kind: 'db', id: 'c1', label: 'db-01' } }))
    t.runner.abort((r) => r.pluginId === 'other', 'not-ready')
    expect(t.results).toMatchObject([{ scheduleId: 's2', outcome: 'skipped', reason: 'not-ready' }])
    expect(t.runner.size).toBe(1)
    const none = setup(false)
    expect(none.runner.start(req())).toBeNull()
    vi.advanceTimersByTime(5000)
    expect(none.results).toEqual([])
  })
})
