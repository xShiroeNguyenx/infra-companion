import { PLUGIN_CHECK_REASONS } from '@infra/shared'
import { describe, expect, test } from 'vitest'
import { checkDangerMessage, checkEventToAppEvent, checkReasonText } from './checkEvents'
import type { CheckEvent } from './checkState'

const names = { target: 'app-01', check: 'Dung lượng đĩa', plugin: 'Disk check' }
const issue = (kind: 'new' | 'worse', level: 'danger' | 'warn', title = '/ đã dùng 97%', detail: string | null = 'MARKER-DETAIL'): CheckEvent => ({ kind, level, key: 'space:/', title, detail })
const resolved = (level: 'danger' | 'warn'): CheckEvent => ({ kind: 'resolved', level, key: 'space:/', title: '/ đã dùng 97%', since: 1 })

describe('checkEventToAppEvent', () => {
  test('mức, loại và câu', () => {
    const of = (e: CheckEvent) => {
      const r = checkEventToAppEvent(e, names, 'h1')
      return [r.kind, r.severity, r.title]
    }
    expect(of(issue('new', 'danger'))).toEqual(['alert', 'critical', '🔴 [app-01] Dung lượng đĩa: / đã dùng 97%'])
    expect(of(issue('new', 'warn'))).toEqual(['alert', 'warning', '⚠ [app-01] Dung lượng đĩa: / đã dùng 97%'])
    expect(of({ kind: 'baseline', danger: 1, warn: 2 })).toEqual(['alert', 'critical', '⚠ [app-01] Dung lượng đĩa: 3 vấn đề có sẵn lúc bật kiểm tra (1 nguy hiểm, 2 cảnh báo)'])
    expect(of(resolved('danger'))[0]).toBe('recover')
    expect(of({ kind: 'failing', reason: 'auth', streak: 3 })).toEqual(['alert', 'warning', '⚠ [app-01] Dung lượng đĩa: không kiểm được 3 lượt liền (đăng nhập thất bại)'])
    expect(of({ kind: 'working' })[0]).toBe('recover')
  })

  test('chi tiết không vào events.db, bí mật trong tiêu đề bị che', () => {
    const r = checkEventToAppEvent(issue('new', 'danger', 'curl -u deploy:MARKER-PASS https://example.com lỗi'), names, null)
    expect(JSON.stringify(r)).not.toContain('MARKER')
    expect(r).toMatchObject({ source: 'check', hostId: null })
  })

  test('mã lý do nào cũng có câu', () => {
    for (const r of PLUGIN_CHECK_REASONS) expect(checkReasonText(r), r).toBeTruthy()
  })
})

describe('checkDangerMessage', () => {
  test('chỉ mức nguy hiểm; "đã hết" tuỳ nơi gửi; tóm tắt lúc bật không gửi', () => {
    const all: CheckEvent[] = [issue('new', 'warn'), { kind: 'baseline', danger: 2, warn: 0 }, { kind: 'failing', reason: 'auth', streak: 3 }, resolved('warn')]
    expect(checkDangerMessage(all, names, { resolved: true })).toBeNull()
    expect(checkDangerMessage([resolved('danger')], names, { resolved: true })).toContain('đã hết')
    expect(checkDangerMessage([resolved('danger')], names, { resolved: false })).toBeNull()
  })

  test('nhiều vấn đề gộp một tin', () => {
    const msg = checkDangerMessage(Array.from({ length: 8 }, () => issue('new', 'danger')), names, { resolved: true })!
    expect(msg.split('\n')).toHaveLength(6)
    expect(msg).toContain('và 3 vấn đề nữa')
  })
})
