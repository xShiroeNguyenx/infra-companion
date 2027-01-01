import { describe, expect, test } from 'vitest'
import { describeExecFailure } from './execHint'
import { ASKPASS_NO_DIR, ASKPASS_REJECTED } from './loginScript'

describe('describeExecFailure', () => {
  test('hop ssh từ chối mật khẩu → nói rõ bước nào, bỏ phần rác quanh nó', () => {
    const out = describeExecFailure(
      `Warning: Permanently added 'web-02' (ED25519) to the list of known hosts.\r\n${ASKPASS_REJECTED}deploy@web-02's password: \nTerminated\n`
    )
    expect(out).toContain("deploy@web-02's password:")
    expect(out).toContain('mật khẩu')
    expect(out).not.toContain('Terminated')
  })
  test('máy trung gian không có chỗ đặt file tạm → nói đã thử những chỗ nào', () => {
    const out = describeExecFailure(`${ASKPASS_NO_DIR}\n`)
    expect(out).toContain('/tmp')
    expect(out).toContain('SSH key')
  })
  test('lỗi khác hoặc rỗng → null để nơi gọi giữ nguyên thông báo gốc', () => {
    expect(describeExecFailure('Timeout sau 60s')).toBeNull()
    expect(describeExecFailure('')).toBeNull()
    expect(describeExecFailure(undefined)).toBeNull()
    expect(describeExecFailure('ls: cannot open directory: Permission denied')).toBeNull()
  })
})
