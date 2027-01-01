import { describe, expect, it } from 'vitest'
import {
  PasswordResponder,
  planExecAsLoginUser,
  planExecFromLoginSteps,
  planSftpExecFromLoginSteps,
  stripPasswordPrompts
} from './loginScript'

const OPTS = '-o StrictHostKeyChecking=no -o BatchMode=yes -o ConnectTimeout=10'
const OPTS_PW =
  '-o StrictHostKeyChecking=no -o ConnectTimeout=10 -o PreferredAuthentications=password,keyboard-interactive -o NumberOfPasswordPrompts=1 -o ControlPath=none -o ForwardX11=no'

describe('planExecFromLoginSteps (Bulk / Monitoring / MCP)', () => {
  it('trả null khi không có bước nào', () => {
    expect(planExecFromLoginSteps([], 'uptime')).toBeNull()
  })

  it('trả null khi login script không có hop ssh', () => {
    expect(planExecFromLoginSteps([{ send: 'export LANG=C' }], 'uptime')).toBeNull()
  })

  it('1 hop ssh không password → ssh <opts> <đích> <lệnh-đã-quote>, không mật khẩu nào phải nạp', () => {
    expect(planExecFromLoginSteps([{ send: 'ssh web-01' }], 'uptime')).toEqual({
      command: `ssh ${OPTS} web-01 'uptime'`,
      passwords: []
    })
  })

  it('KHÔNG được dính "-s sftp" (regression: monitoring từng bọc nhầm lệnh SFTP)', () => {
    const cmd = planExecFromLoginSteps([{ send: 'ssh web-01' }], 'cat /proc/loadavg')?.command
    expect(cmd).not.toContain('-s sftp')
    expect(cmd).toBe(`ssh ${OPTS} web-01 'cat /proc/loadavg'`)
  })

  // Chạy thật với OpenSSH: askpass.test.ts
  it('hop ssh có password → hỏi qua askpass, mật khẩu không nằm trong lệnh, không cần sshpass', () => {
    const plan = planExecFromLoginSteps([{ send: 'ssh deploy@web-01' }, { send: 'PW-SSH', secret: true }], 'uptime')
    expect(plan?.command).toMatch(/^env LC_ALL=C sh -c '[^']+' infra-askpass ssh /)
    expect(plan?.command.endsWith(` infra-askpass ssh ${OPTS_PW} deploy@web-01 'uptime'`)).toBe(true)
    expect(plan?.command).not.toMatch(/PW-SSH|sshpass/)
    expect(plan?.passwords).toEqual([{ prompt: '[ssh] password 1:', password: 'PW-SSH' }])
  })

  it('script askpass không có nháy đơn, $(…), $?, heredoc, dấu ! — đi được qua nhiều hop và csh', () => {
    const plan = planExecFromLoginSteps([{ send: 'ssh web-01' }, { send: 'PW', secret: true }], 'uptime')
    const script = /^env LC_ALL=C sh -c '([^']+)' infra-askpass/.exec(plan?.command ?? '')?.[1]
    expect(script).toBeDefined()
    expect(script).not.toMatch(/\$\(|\$\?|<<|!|\n/)
  })

  it('ssh và su xen kẽ → mật khẩu theo đúng thứ tự máy hỏi', () => {
    const plan = planExecFromLoginSteps(
      [
        { send: 'ssh web-01' },
        { send: 'PW-A', secret: true },
        { send: 'su - admin' },
        { send: 'PW-B', secret: true },
        { send: 'ssh web-02' },
        { send: 'PW-C', secret: true }
      ],
      'uptime'
    )
    expect(plan?.passwords).toEqual([
      { prompt: '[ssh] password 1:', password: 'PW-A' },
      { prompt: null, password: 'PW-B' },
      { prompt: '[ssh] password 3:', password: 'PW-C' }
    ])
    expect(plan?.command).not.toMatch(/PW-[ABC]/)
  })

  it('ba hop có password → lệnh không phình quá giới hạn một tham số của Linux (128 KB)', () => {
    const steps = ['web-01', 'web-02', 'web-03'].flatMap((h) => [{ send: `ssh ${h}` }, { send: 'PW', secret: true }])
    const command = `echo ${"'x' ".repeat(200)}`
    expect(planExecFromLoginSteps(steps, command)!.command.length).toBeLessThan(64 * 1024)
  })

  it('2 hop ssh lồng nhau, quote từng lớp', () => {
    const plan = planExecFromLoginSteps([{ send: 'ssh gate2' }, { send: 'ssh web-03' }], 'uptime')
    expect(plan?.command).toBe(`ssh ${OPTS} gate2 'ssh ${OPTS} web-03 '\\''uptime'\\'''`)
  })

  it('su có password → mật khẩu KHÔNG nằm trong lệnh mà đi kèm để nạp qua stdin', () => {
    const plan = planExecFromLoginSteps(
      [{ send: 'su - admin' }, { send: 'SUPW', secret: true }, { send: 'ssh web-03' }],
      'uptime'
    )
    expect(plan?.command).toBe(`su admin -c 'ssh ${OPTS} web-03 '\\''uptime'\\'''`)
    expect(plan?.command).not.toContain('SUPW')
    expect(plan?.command).not.toContain('echo')
    expect(plan?.passwords).toEqual([{ prompt: null, password: 'SUPW' }])
  })

  it('sudo có password → sudo -S với dấu nhắc riêng, mật khẩu không nằm trong lệnh', () => {
    const plan = planExecFromLoginSteps(
      [{ send: 'sudo -u admin -i' }, { send: 'SUDOPW', secret: true }, { send: 'ssh web-03' }],
      'uptime'
    )
    expect(plan?.command).toBe(`sudo -S -p '[sudo] password 1: ' -u admin bash -c 'ssh ${OPTS} web-03 '\\''uptime'\\'''`)
    expect(plan?.command).not.toContain('SUDOPW')
    expect(plan?.passwords).toEqual([{ prompt: '[sudo] password 1: ', password: 'SUDOPW' }])
  })

  it('nhiều bước có mật khẩu → đúng thứ tự máy hỏi (bước ngoài cùng trước)', () => {
    const plan = planExecFromLoginSteps(
      [
        { send: 'su admin' },
        { send: 'PW-A', secret: true },
        { send: 'ssh web-02' },
        { send: 'sudo -i' },
        { send: 'PW-B', secret: true },
        { send: 'ssh web-03' }
      ],
      'uptime'
    )
    expect(plan?.passwords).toEqual([
      { prompt: null, password: 'PW-A' },
      { prompt: '[sudo] password 2: ', password: 'PW-B' }
    ])
    expect(plan?.command).not.toMatch(/PW-A|PW-B/)
    expect(plan?.command.startsWith('su admin -c ')).toBe(true)
  })

  it('su/sudo đứng sau hop ssh cuối bị bỏ qua (chạy dưới user ssh) — và mật khẩu của nó cũng không đi kèm', () => {
    const plan = planExecFromLoginSteps([{ send: 'ssh web-01' }, { send: 'sudo -i' }, { send: 'PW', secret: true }], 'uptime')
    expect(plan).toEqual({ command: `ssh ${OPTS} web-01 'uptime'`, passwords: [] })
  })

  it('lệnh chứa single-quote được escape an toàn', () => {
    const cmd = planExecFromLoginSteps([{ send: 'ssh web-01' }], "echo 'xin chào'")?.command
    expect(cmd).toBe(`ssh ${OPTS} web-01 'echo '\\''xin chào'\\'''`)
  })
})

describe('planExecAsLoginUser (nén/giải nén dưới đúng user của phiên SFTP)', () => {
  it('giữ su/sudo đứng sau hop ssh cuối, mật khẩu đi kèm', () => {
    const plan = planExecAsLoginUser([{ send: 'ssh web-01' }, { send: 'sudo -i' }, { send: 'PW', secret: true }], 'tar -cf a.tar b')
    expect(plan?.command).toBe(`ssh ${OPTS} web-01 'sudo -S -p '\\''[sudo] password 1: '\\'' bash -c '\\''tar -cf a.tar b'\\'''`)
    expect(plan?.command).not.toContain("'PW'")
    expect(plan?.passwords).toEqual([{ prompt: '[sudo] password 1: ', password: 'PW' }])
  })

  it('không có ssh/su/sudo → null', () => {
    expect(planExecAsLoginUser([{ send: 'export LANG=C' }], 'ls')).toBeNull()
  })
})

describe('PasswordResponder (trả lời dấu nhắc trên stderr)', () => {
  it('chỉ ghi mật khẩu khi THẤY dấu nhắc, không ghi sẵn từ đầu', () => {
    const responder = new PasswordResponder([{ prompt: null, password: 'PW' }])
    expect(responder.push('Last login: Mon\n')).toEqual([])
    expect(responder.done).toBe(false)
    expect(responder.push('Password: ')).toEqual(['PW\n'])
    expect(responder.done).toBe(true)
    // Trả lời xong thì thôi: dấu nhắc của chính lệnh bên trong không được nhận mật khẩu
    expect(responder.push('Enter password: ')).toEqual([])
  })

  it('dấu nhắc tới thành nhiều mẩu, và bản địa hoá', () => {
    const responder = new PasswordResponder([{ prompt: null, password: 'PW' }])
    expect(responder.push('パスワ')).toEqual([])
    expect(responder.push('ード: ')).toEqual(['PW\n'])
  })

  it('su rồi sudo → mỗi dấu nhắc một mật khẩu, đúng thứ tự', () => {
    const responder = new PasswordResponder([
      { prompt: null, password: 'A' },
      { prompt: '[sudo] password 2: ', password: 'B' }
    ])
    expect(responder.push('Password: ')).toEqual(['A\n'])
    expect(responder.push('[sudo] password 2: ')).toEqual(['B\n'])
    expect(responder.done).toBe(true)
  })

  it('bước sudo trước không hỏi (NOPASSWD) → dấu nhắc riêng của bước sau vẫn được nhận ra', () => {
    const responder = new PasswordResponder([
      { prompt: '[sudo] password 1: ', password: 'A' },
      { prompt: '[sudo] password 2: ', password: 'B' }
    ])
    expect(responder.push('[sudo] password 2: ')).toEqual(['B\n'])
    expect(responder.done).toBe(true)
  })

  it('bước sudo đang chờ dấu nhắc riêng thì KHÔNG trả lời một dấu nhắc chung lạ', () => {
    const responder = new PasswordResponder([{ prompt: '[sudo] password 1: ', password: 'A' }])
    expect(responder.push('Password: ')).toEqual([])
    expect(responder.done).toBe(false)
  })

  it('"password" nằm giữa một dòng output đã xuống dòng thì không phải dấu nhắc', () => {
    const responder = new PasswordResponder([{ prompt: null, password: 'PW' }])
    expect(responder.push('mysql: [Warning] Using a password on the command line interface can be insecure.\n')).toEqual([])
    expect(responder.done).toBe(false)
  })

  it('không có mật khẩu nào → xong ngay', () => {
    expect(new PasswordResponder([]).done).toBe(true)
  })
})

describe('stripPasswordPrompts (dấu nhắc mật khẩu của su/sudo ở đầu stderr)', () => {
  it('bóc dấu nhắc dính liền vào dòng lỗi thật đầu tiên — kể cả bản địa hoá', () => {
    expect(stripPasswordPrompts('Password: ls: cannot access /x: No such file or directory\n')).toBe('ls: cannot access /x: No such file or directory\n')
    expect(stripPasswordPrompts('パスワード:ls: cannot access /x\n')).toBe('ls: cannot access /x\n')
    expect(stripPasswordPrompts('パスワード：')).toBe('')
    expect(stripPasswordPrompts('Mật khẩu: \ngrep: /x: Permission denied\n')).toBe('grep: /x: Permission denied\n')
    expect(stripPasswordPrompts('[sudo] password for deploy: tail: cannot open /x\n')).toBe('tail: cannot open /x\n')
    expect(stripPasswordPrompts('[sudo] deploy のパスワード: ')).toBe('')
    expect(stripPasswordPrompts("deploy@gate-01's password: ")).toBe('')
    expect(stripPasswordPrompts('Mot de passe : cat: /x\n')).toBe('cat: /x\n')
  })

  it('bóc được dấu nhắc riêng app đặt cho sudo', () => {
    expect(stripPasswordPrompts('[sudo] password 1: df: /x\n')).toBe('df: /x\n')
  })

  it('dấu nhắc askpass bóc được cả khi nằm giữa stderr', () => {
    expect(
      stripPasswordPrompts("Warning: Permanently added 'web-02' (RSA) to the list of known hosts.\r\n[ssh] password 1:\n[ssh] password 2:\nls: /x\n")
    ).toBe("Warning: Permanently added 'web-02' (RSA) to the list of known hosts.\r\nls: /x\n")
    expect(stripPasswordPrompts('[ssh] password 2:')).toBe('')
  })

  it('nhiều hop → bóc lần lượt từng dấu nhắc', () => {
    expect(stripPasswordPrompts("deploy@gate-01's password: \nPassword: [sudo] password for admin: df: /x\n")).toBe('df: /x\n')
  })

  it('không đụng stderr bình thường, và không bóc dấu nhắc nằm GIỮA output', () => {
    for (const text of [
      '',
      'ls: cannot access /x: No such file or directory\n',
      'grep: /etc/shadow: Permission denied\n',
      'cat: password.txt: No such file or directory\n',
      'ERROR 1045 (28000): Access denied for user (using password: YES)\n',
      'su: Authentication failure\n',
      'warning: something\nPassword: late\n'
    ]) {
      expect(stripPasswordPrompts(text)).toBe(text)
    }
  })
})

describe('planSftpExecFromLoginSteps (SFTP qua gate)', () => {
  it('1 hop ssh → mở subsystem sftp của máy đích', () => {
    expect(planSftpExecFromLoginSteps([{ send: 'ssh web-01' }])).toEqual({ command: `ssh ${OPTS} web-01 -s sftp`, passwords: [] })
  })

  it('su có password → lệnh không chứa mật khẩu, không còn "{ echo PASS; cat; }"', () => {
    const plan = planSftpExecFromLoginSteps([{ send: 'su admin' }, { send: 'PW', secret: true }, { send: 'ssh web-03' }])
    expect(plan?.command).toBe(`su admin -c 'ssh ${OPTS} web-03 -s sftp'`)
    expect(plan?.passwords).toEqual([{ prompt: null, password: 'PW' }])
  })

  it('trả null khi không có hop ssh lẫn su/sudo', () => {
    expect(planSftpExecFromLoginSteps([{ send: 'export LANG=C' }])).toBeNull()
    expect(planSftpExecFromLoginSteps([])).toBeNull()
  })

  // su/sudo SAU hop ssh cuối từng bị BỎ QUA im lặng → SFTP chạy dưới user ssh,
  // sửa file của user su bị Permission denied (bug báo ở v0.1.18)
  describe('su/sudo sau hop ssh cuối → chạy sftp-server dưới user đích', () => {
    it('sudo -i không có ssh → sudo bash -c <probe> ngay trên endpoint', () => {
      const cmd = planSftpExecFromLoginSteps([{ send: 'sudo -i' }])?.command
      expect(cmd).toContain('sudo bash -c')
      expect(cmd).toContain('sftp-server')
      expect(cmd).not.toContain('-s sftp')
    })

    it('su có password không có ssh → "su … -c <probe>", mật khẩu đi kèm', () => {
      const plan = planSftpExecFromLoginSteps([{ send: 'su admin' }, { send: 'PW', secret: true }])
      expect(plan?.command).toMatch(/^su admin -c '/)
      expect(plan?.command).toContain('/usr/libexec/openssh/sftp-server')
      expect(plan?.command).not.toContain('-s sftp')
      expect(plan?.passwords).toEqual([{ prompt: null, password: 'PW' }])
    })

    it('[ssh web-02, su admin+PW] → probe chạy qua su TRÊN web-02, không phải subsystem', () => {
      const plan = planSftpExecFromLoginSteps([{ send: 'ssh web-02' }, { send: 'su admin' }, { send: 'PW', secret: true }])
      expect(plan?.command).toMatch(new RegExp(`^ssh ${OPTS} web-02 '`))
      expect(plan?.command).toContain('su admin -c')
      expect(plan?.command).toContain('sftp-server')
      expect(plan?.command).not.toContain('-s sftp')
      expect(plan?.command).not.toContain("'PW'")
    })

    it('su TRƯỚC ssh cuối vẫn dùng subsystem như cũ (không đổi hành vi)', () => {
      const plan = planSftpExecFromLoginSteps([{ send: 'su admin' }, { send: 'PW', secret: true }, { send: 'ssh web-03' }])
      expect(plan?.command).toBe(`su admin -c 'ssh ${OPTS} web-03 -s sftp'`)
      expect(plan?.command).not.toContain('sftp-server')
    })
  })
})
