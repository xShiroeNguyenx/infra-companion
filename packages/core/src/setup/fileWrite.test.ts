import { describe, expect, it } from 'vitest'
import { SETUP_MAX_FILE_BYTES } from '@infra/shared'
import {
  checkSetupPath,
  diffSetupText,
  isTextContent,
  normalizeSetupMode,
  parseSetupFileProbe,
  setupFileHazards,
  setupFileProbeCommand,
  setupStdinCommandScript,
  setupWriteFileScript
} from './fileWrite'
import { fillSetupSecrets, generateSetupSecret, maskSetupSecrets } from './secrets'

describe('checkSetupPath', () => {
  it('nhận đường dẫn tuyệt đối thường gặp', () => {
    expect(checkSetupPath('/etc/nginx/conf.d/app-01.conf')).toBeNull()
    expect(checkSetupPath('/opt/app/.env')).toBeNull()
  })

  it('từ chối đường dẫn tương đối, có .., ký tự lạ, thư mục hệ thống ảo', () => {
    expect(checkSetupPath('etc/hosts')).toMatch(/absolute/)
    expect(checkSetupPath('/etc/../root/x')).toMatch(/\.\./)
    expect(checkSetupPath('/etc//x')).toMatch(/empty/)
    expect(checkSetupPath("/etc/x'; rm -rf /")).toMatch(/only contain/)
    expect(checkSetupPath('/etc/x y')).toMatch(/only contain/)
    expect(checkSetupPath('/etc/x$(id)')).toMatch(/only contain/)
    expect(checkSetupPath('/proc/sys/kernel/x')).toMatch(/proc/)
    expect(checkSetupPath('/etc/nginx/')).toMatch(/directory/)
    expect(checkSetupPath(42)).toMatch(/required/)
  })
})

describe('normalizeSetupMode', () => {
  it('chuẩn hoá về 4 chữ số, từ chối thứ khác', () => {
    expect(normalizeSetupMode('644')).toBe('0644')
    expect(normalizeSetupMode('0600')).toBe('0600')
    expect(normalizeSetupMode('u+x')).toBeNull()
    expect(normalizeSetupMode('4755')).toBeNull()
    expect(normalizeSetupMode(undefined)).toBeNull()
  })
})

describe('probe file', () => {
  it('lệnh đọc không có dấu đô-la (đi qua login script)', () => {
    expect(setupFileProbeCommand('/etc/app.conf')).not.toContain('$')
  })

  it('đọc đủ các trạng thái', () => {
    expect(parseSetupFileProbe('INFRA_NO_DIR\n')).toEqual({ state: 'no-dir' })
    expect(parseSetupFileProbe('INFRA_NEW_FILE\n')).toEqual({ state: 'new' })
    expect(parseSetupFileProbe('0 777 root:root symbolic link\n')).toEqual({ state: 'not-regular', kind: 'symbolic link' })
    const body = Buffer.from('listen 80;\n')
    expect(parseSetupFileProbe(`${body.length} 644 root:root regular file\n${body.toString('base64')}\n`)).toEqual({
      state: 'file',
      size: body.length,
      mode: '0644',
      owner: 'root:root',
      content: body
    })
    expect(parseSetupFileProbe('0 600 root:root regular empty file\n\n')).toMatchObject({ state: 'file', size: 0 })
    expect(parseSetupFileProbe(`${SETUP_MAX_FILE_BYTES + 1} 644 root:root regular file\nAAAA\n`)).toEqual({ state: 'too-large', size: SETUP_MAX_FILE_BYTES + 1 })
  })

  it('nội dung đọc thiếu so với kích thước → không tin, trả null', () => {
    expect(parseSetupFileProbe(`100 644 root:root regular file\n${Buffer.from('abc').toString('base64')}\n`)).toBeNull()
    expect(parseSetupFileProbe('rác\n')).toBeNull()
  })

  it('nhận ra file nhị phân', () => {
    expect(isTextContent(Buffer.from('server { }\n'))).toBe(true)
    expect(isTextContent(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00]))).toBe(false)
    expect(isTextContent(Buffer.from([0xc3, 0x28]))).toBe(false)
  })
})

describe('diffSetupText', () => {
  it('giống hệt → không có dòng nào', () => {
    expect(diffSetupText('a\nb\n', 'a\nb\n')).toEqual({ lines: [], added: 0, removed: 0, truncated: false })
  })

  it('sửa một dòng giữa file: đúng một đoạn, có 3 dòng ngữ cảnh', () => {
    const before = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].join('\n')
    const after = before.replace('5', 'five')
    const d = diffSetupText(before, after)
    expect(d.added).toBe(1)
    expect(d.removed).toBe(1)
    expect(d.lines[0]).toEqual({ kind: '@', text: '-2,7 +2,7' })
    expect(d.lines.slice(1).map((l) => `${l.kind}${l.text}`)).toEqual([' 2', ' 3', ' 4', '-5', '+five', ' 6', ' 7', ' 8'])
  })

  it('file mới: toàn dòng thêm', () => {
    const d = diffSetupText('', 'a\nb\n')
    expect(d).toMatchObject({ added: 2, removed: 0 })
    expect(d.lines.map((l) => l.kind)).toEqual(['@', '+', '+'])
  })

  it('hai chỗ sửa xa nhau thành hai đoạn', () => {
    const before = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')
    const after = before.replace('line 2\n', 'LINE 2\n').replace('line 35', 'LINE 35')
    const d = diffSetupText(before, after)
    expect(d.lines.filter((l) => l.kind === '@')).toHaveLength(2)
    expect(d.added).toBe(2)
  })

  it('quá trần số dòng → cắt và báo', () => {
    const after = Array.from({ length: 50 }, (_, i) => `x${i}`).join('\n')
    const d = diffSetupText('', after, 3, 10)
    expect(d.truncated).toBe(true)
    expect(d.added).toBe(50)
  })

  it('khác nhau quá nhiều vẫn trả kết quả (thay cả file), không treo', () => {
    const before = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n')
    const after = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n')
    const d = diffSetupText(before, after)
    expect(d.added).toBe(3000)
    expect(d.removed).toBe(3000)
  })
})

describe('setupFileHazards', () => {
  it('file SSH / sudo / mạng mang nhãn có thể mất kết nối', () => {
    expect(setupFileHazards('/etc/ssh/sshd_config')).toEqual(['lockout'])
    expect(setupFileHazards('/etc/sudoers.d/deploy')).toEqual(['lockout'])
    expect(setupFileHazards('/root/.ssh/authorized_keys')).toEqual(['lockout'])
    expect(setupFileHazards('/etc/nginx/nginx.conf')).toEqual([])
  })
})

describe('script ghi file', () => {
  const base = {
    path: '/etc/app.conf',
    tmpPath: '/etc/app.conf.infra-tmp-ab12',
    backupPath: '/etc/app.conf.infra-bak-20261210',
    size: 12,
    sha256: 'a'.repeat(64),
    mode: null,
    pgidFile: '/var/tmp/x-1.pgid'
  }

  it('không có dấu đô-la, nội dung KHÔNG nằm trong lệnh', () => {
    const s = setupWriteFileScript({ ...base, expect: { kind: 'same', sha256: 'b'.repeat(64) } })
    expect(s).not.toContain('$')
    expect(s).toContain(`head -c 12 > '${base.tmpPath}'`)
  })

  it('file đã có: kiểm chưa bị đổi, sao lưu, giữ quyền rồi mới mv', () => {
    const s = setupWriteFileScript({ ...base, expect: { kind: 'same', sha256: 'b'.repeat(64) } })
    const order = ['grep -qx ' + 'b'.repeat(64), 'head -c', 'grep -qx ' + 'a'.repeat(64), 'cp -p', 'chmod --reference', 'mv -f', 'restorecon']
    const at = order.map((needle) => s.indexOf(needle))
    expect(at.every((n) => n >= 0)).toBe(true)
    expect([...at].sort((x, y) => x - y)).toEqual(at)
  })

  it('file mới: từ chối nếu file xuất hiện sau khi duyệt, quyền mặc định 0644', () => {
    const s = setupWriteFileScript({ ...base, expect: { kind: 'new' } })
    expect(s).toContain("if test -e '/etc/app.conf'")
    expect(s).toContain('chmod 0644')
    expect(s).not.toContain('cp -p')
  })

  it('quyền xin riêng được áp', () => {
    expect(setupWriteFileScript({ ...base, mode: '0600', expect: { kind: 'new' } })).toContain('chmod 0600')
  })

  it('lệnh có bí mật: script nhận qua stdin, không chứa gì của lệnh', () => {
    const s = setupStdinCommandScript('/var/tmp/x-2.pgid', '/var/tmp/x-2.sh', 99)
    expect(s).toContain('head -c 99 > /var/tmp/x-2.sh')
    expect(s).toContain('bash /var/tmp/x-2.sh < /dev/null')
    expect(s).not.toContain('$')
  })
})

describe('bí mật giữ chỗ', () => {
  const values = new Map([
    ['db_password', 'S3cretValue99'],
    ['app_key', 'k3yk3yk3y']
  ])

  it('thay đúng giá trị, tên không phân biệt hoa thường', () => {
    expect(fillSetupSecrets("mysql -p'{{secret:db_password}}' -e x", values)).toBe("mysql -p'S3cretValue99' -e x")
    expect(fillSetupSecrets('KEY={{secret:APP_KEY}}', values)).toBe('KEY=k3yk3yk3y')
  })

  it('thiếu giá trị thì ném lỗi, không để chỗ giữ trơn đi xuống máy', () => {
    expect(() => fillSetupSecrets('{{secret:missing}}', values)).toThrow(/missing/)
  })

  it('che giá trị trong output thành chỗ giữ', () => {
    expect(maskSetupSecrets('password is S3cretValue99 ok', values)).toBe('password is {{secret:db_password}} ok')
    expect(maskSetupSecrets('nothing here', new Map())).toBe('nothing here')
  })

  it('sinh mật khẩu 24 ký tự chữ số, mỗi lần một khác', () => {
    const a = generateSetupSecret()
    expect(a).toMatch(/^[A-Za-z0-9]{24}$/)
    expect(generateSetupSecret()).not.toBe(a)
  })
})
