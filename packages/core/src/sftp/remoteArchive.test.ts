import { describe, expect, it } from 'vitest'
import {
  archiveFailureMessage,
  archiveFormatOf,
  assertEntryName,
  extractToolOf,
  planCompress,
  planExtract,
  shq,
  stripArchiveSuffix,
  uniqueName
} from '@infra/shared'
import { planExecAsLoginUser } from '../connection/loginScript'

const OPTS = '-o StrictHostKeyChecking=no -o BatchMode=yes -o ConnectTimeout=10'

describe('archiveFormatOf / stripArchiveSuffix', () => {
  it('nhận các đuôi được hỗ trợ, không phân biệt hoa thường', () => {
    expect(archiveFormatOf('site.tar.gz')).toBe('tar.gz')
    expect(archiveFormatOf('site.TGZ')).toBe('tar.gz')
    expect(archiveFormatOf('db.tar.bz2')).toBe('tar.bz2')
    expect(archiveFormatOf('db.tbz2')).toBe('tar.bz2')
    expect(archiveFormatOf('logs.tar.xz')).toBe('tar.xz')
    expect(archiveFormatOf('logs.txz')).toBe('tar.xz')
    expect(archiveFormatOf('raw.tar')).toBe('tar')
    expect(archiveFormatOf('Backup.ZIP')).toBe('zip')
  })

  it('không nhận file thường, .gz đơn lẻ, hay tên chỉ có đuôi', () => {
    expect(archiveFormatOf('notes.txt')).toBeNull()
    expect(archiveFormatOf('access.log.gz')).toBeNull()
    expect(archiveFormatOf('.zip')).toBeNull()
    expect(archiveFormatOf('tar')).toBeNull()
  })

  it('bỏ đúng đuôi dài nhất', () => {
    expect(stripArchiveSuffix('site.tar.gz')).toBe('site')
    expect(stripArchiveSuffix('v1.2.zip')).toBe('v1.2')
    expect(stripArchiveSuffix('notes.txt')).toBe('notes.txt')
  })
})

describe('uniqueName', () => {
  it('tên chưa có thì dùng nguyên', () => {
    expect(uniqueName(['a', 'b'], 'site', '.tar.gz')).toBe('site.tar.gz')
  })

  it('trùng thì thêm -2, -3… vào TRƯỚC đuôi', () => {
    expect(uniqueName(['site.tar.gz'], 'site', '.tar.gz')).toBe('site-2.tar.gz')
    expect(uniqueName(['site', 'site-2', 'site-3'], 'site')).toBe('site-4')
  })

  it('phân biệt hoa thường như hệ file Linux', () => {
    expect(uniqueName(['Site'], 'site')).toBe('site')
  })
})

describe('assertEntryName', () => {
  it('chặn đường dẫn, . / .., rỗng và ký tự điều khiển', () => {
    for (const bad of ['', '.', '..', 'a/b', '/etc', 'a\nb', 'a\u0000b']) {
      expect(() => assertEntryName(bad)).toThrow()
    }
  })

  it('cho qua tên lạ nhưng hợp lệ', () => {
    for (const ok of ['a b', "it's", '-rf', '$HOME', 'a;b', 'tên việt', '..hidden']) {
      expect(() => assertEntryName(ok)).not.toThrow()
    }
  })
})

describe('planCompress', () => {
  it('cd vào thư mục rồi tar với đường dẫn tương đối', () => {
    expect(planCompress('/var/www', 'site', ['site', 'other'])).toEqual({
      command: `cd '/var/www' && tar -czf './site.tar.gz' './site'`,
      output: 'site.tar.gz'
    })
  })

  it('đã có file nén cùng tên thì KHÔNG ghi đè — đổi tên đầu ra', () => {
    const plan = planCompress('/var/www', 'site', ['site', 'site.tar.gz'])
    expect(plan.output).toBe('site-2.tar.gz')
    expect(plan.command).toContain(`-czf './site-2.tar.gz' './site'`)
  })

  it('tên có nháy đơn, dấu cách, $ và ; vẫn chỉ là tên', () => {
    const plan = planCompress('/srv/my dir', "it's $HOME; rm -rf x", [])
    expect(plan.command).toBe(
      `cd '/srv/my dir' && tar -czf './it'\\''s $HOME; rm -rf x.tar.gz' './it'\\''s $HOME; rm -rf x'`
    )
  })

  it('tên bắt đầu bằng "-" không thành tuỳ chọn của tar (đã có ./ đứng trước)', () => {
    expect(planCompress('/tmp', '-rf', []).command).toBe(`cd '/tmp' && tar -czf './-rf.tar.gz' './-rf'`)
  })

  it('từ chối thư mục tương đối, tên là đường dẫn, và tên đầu ra quá dài', () => {
    expect(() => planCompress('var/www', 'site', [])).toThrow(/tuyệt đối/)
    expect(() => planCompress('/var/www', '../etc', [])).toThrow(/không hợp lệ/)
    expect(() => planCompress('/var/www', 'x'.repeat(250), [])).toThrow(/quá dài/)
  })
})

describe('planExtract', () => {
  it('tar.gz: tạo thư mục mới bằng mkdir (không -p) rồi giải vào đó', () => {
    expect(planExtract('/var/www', 'site.tar.gz', ['site.tar.gz'])).toEqual({
      command: `cd '/var/www' && mkdir './site' && tar -xzf './site.tar.gz' -C './site'`,
      output: 'site'
    })
  })

  it('thư mục trùng tên đã có thì giải vào thư mục khác, không đổ đè', () => {
    const plan = planExtract('/var/www', 'site.tar.gz', ['site.tar.gz', 'site'])
    expect(plan.output).toBe('site-2')
    expect(plan.command).toContain(`mkdir './site-2' && tar -xzf './site.tar.gz' -C './site-2'`)
    expect(plan.command).not.toContain('mkdir -p')
  })

  it('khai cờ nén theo từng định dạng', () => {
    expect(planExtract('/d', 'a.tar', []).command).toContain(`tar -xf './a.tar'`)
    expect(planExtract('/d', 'a.tbz2', []).command).toContain(`tar -xjf './a.tbz2'`)
    expect(planExtract('/d', 'a.tar.xz', []).command).toContain(`tar -xJf './a.tar.xz'`)
  })

  it('zip dùng unzip -o để không bao giờ dừng lại hỏi', () => {
    expect(planExtract('/d', 'a.zip', []).command).toBe(`cd '/d' && mkdir './a' && unzip -q -o './a.zip' -d './a'`)
  })

  it('từ chối file không phải định dạng hỗ trợ', () => {
    expect(() => planExtract('/d', 'notes.txt', [])).toThrow(/Không phải file nén/)
  })

  it('lệnh không chứa cấu trúc dễ gãy khi bọc nhiều lớp quote', () => {
    for (const plan of [planCompress('/d', 'a', []), planExtract('/d', 'a.zip', []), planExtract('/d', 'a.tgz', [])]) {
      expect(plan.command).not.toMatch(/\$|`|<<|\n/)
    }
  })
})

describe('archiveFailureMessage / extractToolOf', () => {
  it('mã 127 = server chưa cài công cụ', () => {
    expect(archiveFailureMessage('unzip', 127, 'bash: unzip: command not found')).toBe('Server chưa cài `unzip`.')
  })

  it('lấy dòng nói nguyên nhân, bỏ qua câu kết chung chung của tar', () => {
    const stderr = 'tar: ./site: Cannot open: Permission denied\ntar: Exiting with failure status due to previous errors\n'
    expect(archiveFailureMessage('tar', 2, stderr)).toBe('tar: ./site: Cannot open: Permission denied')
  })

  it('chỉ có câu kết chung chung thì vẫn trả câu đó thay vì rỗng', () => {
    expect(archiveFailureMessage('tar', 2, 'tar: Exiting with failure status due to previous errors\n')).toBe(
      'tar: Exiting with failure status due to previous errors'
    )
  })

  it('cắt dòng lỗi quá dài', () => {
    expect(archiveFailureMessage('tar', 2, 'x'.repeat(500))).toHaveLength(301)
  })

  it('không có stderr thì nói mã thoát, hoặc nói bị ngắt', () => {
    expect(archiveFailureMessage('tar', 1, '')).toBe('Lệnh thoát với mã 1.')
    expect(archiveFailureMessage('tar', null, '  \n')).toBe('Lệnh bị ngắt trước khi xong.')
  })

  it('zip cần unzip, còn lại cần tar', () => {
    expect(extractToolOf('zip')).toBe('unzip')
    expect(extractToolOf('tar.xz')).toBe('tar')
  })
})

describe('planExecAsLoginUser (chạy lệnh ở đúng chỗ phiên SFTP đang đứng)', () => {
  const CMD = `cd '/d' && tar -czf './a.tar.gz' './a'`

  it('không có ssh/su/sudo → null (chạy thẳng trên endpoint)', () => {
    expect(planExecAsLoginUser([], CMD)).toBeNull()
    expect(planExecAsLoginUser([{ send: 'export LANG=C' }], CMD)).toBeNull()
  })

  it('1 hop ssh → bọc một lớp quote', () => {
    expect(planExecAsLoginUser([{ send: 'ssh web-01' }], CMD)?.command).toBe(`ssh ${OPTS} web-01 ${shq(CMD)}`)
  })

  it('su SAU hop ssh cuối được giữ — lệnh chạy dưới user đã su, không phải user ssh', () => {
    const plan = planExecAsLoginUser(
      [{ send: 'ssh web-02' }, { send: 'su - deploy' }, { send: 'PW', secret: true }],
      CMD
    )
    expect(plan?.command).toBe(`ssh ${OPTS} web-02 ${shq(`su deploy -c ${shq(CMD)}`)}`)
    expect(plan?.passwords).toEqual([{ prompt: null, password: 'PW' }])
  })

  it('chỉ có sudo (không ssh) → sudo bash -c ngay trên endpoint', () => {
    expect(planExecAsLoginUser([{ send: 'sudo -i' }], CMD)?.command).toBe(`sudo bash -c ${shq(CMD)}`)
  })

  it('su TRƯỚC hop ssh bọc bên ngoài hop đó', () => {
    const plan = planExecAsLoginUser(
      [{ send: 'su admin' }, { send: 'PW', secret: true }, { send: 'ssh web-03' }],
      CMD
    )
    expect(plan?.command).toBe(`su admin -c ${shq(`ssh ${OPTS} web-03 ${shq(CMD)}`)}`)
  })

  it('mật khẩu sudo không nằm trong lệnh — chỉ có dấu nhắc riêng, mật khẩu đi kèm plan', () => {
    const plan = planExecAsLoginUser([{ send: 'ssh web-02' }, { send: 'sudo -u deploy -i' }, { send: 'PW', secret: true }], CMD)
    expect(plan?.command).not.toContain('cat')
    expect(plan?.command).not.toContain("'PW'")
    expect(plan?.command).toContain('sudo -S -p')
    expect(plan?.command).toContain('-u deploy bash -c')
    expect(plan?.passwords).toEqual([{ prompt: '[sudo] password 1: ', password: 'PW' }])
  })
})
