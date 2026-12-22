import { describe, expect, test } from 'vitest'
import { describeExecFailure } from './execHint'

describe('describeExecFailure', () => {
  test('gate thiếu sshpass → nói rõ phải cài gì ở đâu', () => {
    const out = describeExecFailure("env: ‘sshpass’: No such file or directory")
    expect(out).toContain('sshpass')
    expect(out).toContain('gate')
  })
  test('lỗi khác hoặc rỗng → null để nơi gọi giữ nguyên thông báo gốc', () => {
    expect(describeExecFailure('Timeout sau 60s')).toBeNull()
    expect(describeExecFailure('')).toBeNull()
    expect(describeExecFailure(undefined)).toBeNull()
    expect(describeExecFailure('sshpass: Failed to run command: Permission denied')).toBeNull()
  })
})
