import { spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Server, type ServerChannel } from 'ssh2'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { probeShells, runInShell } from '../plugins/v2/shellForTests'
import { SftpService } from '../sftp/SftpService'
import type { ChainEndpoint } from './establish'
import { execOnce } from './execOnce'
import { execStream } from './execStream'
import { planSftpExecFromLoginSteps, type LoginStepLike } from './loginScript'

/**
 * Hop SSH dùng mật khẩu, chạy THẬT: client là app, mỗi "máy" là một sshd của ssh2 trên 127.0.0.1 (cổng
 * ephemeral) chạy lệnh nhận được bằng `sh` thật, và các hop bên trong dùng `ssh` của OpenSSH thật.
 * Ba máy gate → web-02 → web-03 là cùng một sshd, phân biệt bằng user.
 */
const { shell } = probeShells()
const canRun = shell !== undefined && runInShell(shell, 'command -v ssh').status === 0

// Bỏ qua im lặng là "xanh mà không kiểm gì": runner CI của cả 3 OS đều có sh và ssh
test.runIf(!!process.env.CI)('CI có sh và ssh để chạy thật', () => {
  expect(canRun).toBe(true)
})

/** Mật khẩu cố tình khó: nháy đơn, nháy kép, $VAR, $(…), backtick, dấu \, %, chữ có dấu. */
const PASSWORDS: Record<string, string> = {
  gate: 'pw-gate',
  web02: `it's "x" $HOME \\n %s`,
  web03: '$(id) `id` \\ !x ổ',
  // Máy chỉ bật keyboard-interactive (PAM), dấu nhắc bản địa hoá
  pam: 'pw-pam'
}
const KBD_ONLY = new Set(['pam'])

const hostKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' }
}).privateKey

let root = ''
let home = ''
let port = 0
let sshd: Server
/** HOME của mọi "máy"; test đổi được để giả home không ghi được. */
let remoteHome = ''
/** Lệnh chạy trước mọi lệnh trên các "máy", vd đổi PATH sang một `ssh` khác. */
let remoteProfile = ''
let commands: { user: string; command: string }[] = []
let attempts: { user: string; method: string; answer: string }[] = []

/** Chạy lệnh như sshd thật: nguyên byte của lệnh tới shell (qua file, xem `runInShell` về `-c` trên Windows). */
function runCommand(command: string, stream: ServerChannel): void {
  const file = join(root, `cmd-${commands.length}-${Math.random().toString(36).slice(2)}.sh`)
  writeFileSync(file, `HOME='${remoteHome}'; export HOME\n${remoteProfile}\n${command}\n`)
  // detached trên Unix = setsid: không có terminal điều khiển, đúng như kênh exec của sshd
  const child = spawn(shell!, [file], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
  child.stdin.on('error', () => undefined)
  stream.on('error', () => undefined)
  stream.pipe(child.stdin)
  child.stdout.pipe(stream, { end: false })
  child.stderr.pipe(stream.stderr, { end: false })
  child.on('close', (code) => {
    stream.exit(code ?? 1)
    stream.end()
  })
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'infra-askpass-test-'))
  home = join(root, 'home')
  mkdirSync(home)
  sshd = new Server({ hostKeys: [hostKey] }, (client) => {
    let user = ''
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      user = ctx.username
      const methods: ('password' | 'keyboard-interactive')[] = KBD_ONLY.has(user) ? ['keyboard-interactive'] : ['password', 'keyboard-interactive']
      if (ctx.method === 'password' && !KBD_ONLY.has(user)) {
        attempts.push({ user, method: ctx.method, answer: ctx.password })
        if (ctx.password === PASSWORDS[user]) ctx.accept()
        else ctx.reject(methods)
      } else if (ctx.method === 'keyboard-interactive') {
        ctx.prompt([{ prompt: 'パスワード: ', echo: false }], (answers) => {
          attempts.push({ user, method: ctx.method, answer: answers[0] ?? '' })
          if (answers[0] === PASSWORDS[user]) ctx.accept()
          else ctx.reject(methods)
        })
      } else ctx.reject(methods)
    })
    client.on('session', (acceptSession) => {
      const session = acceptSession()
      session.on('exec', (accept, _reject, info) => {
        commands.push({ user, command: info.command })
        runCommand(info.command, accept())
      })
      session.on('sftp', (accept) => {
        const sftp = accept()
        // sftp-server thật thoát khi stdin hết; không đóng ở đây thì `ssh` của hop trước sống mãi
        sftp.on('end', () => sftp.end())
        sftp.on('REALPATH', (id) => sftp.name(id, [{ filename: `/home/${user}`, longname: '', attrs: {} as never }]))
      })
    })
  })
  await new Promise<void>((resolve) => sshd.listen(0, '127.0.0.1', () => resolve()))
  port = (sshd.address() as AddressInfo).port
})

afterAll(() => {
  sshd.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
})

beforeEach(() => {
  commands = []
  attempts = []
  remoteHome = home.replaceAll('\\', '/')
  remoteProfile = ''
})

const accept = async (): Promise<boolean> => true
const gate = (): ChainEndpoint[] => [{ host: '127.0.0.1', port, username: 'gate', password: PASSWORDS['gate'], label: 'gate-01' }]
/** Bước ssh + mật khẩu. Không đụng ~/.ssh của người chạy test. */
const hop = (user: string, password = PASSWORDS[user]): LoginStepLike[] => [
  { send: `ssh -F /dev/null -o UserKnownHostsFile=/dev/null -p ${port} ${user}@127.0.0.1` },
  { send: password, secret: true }
]
/** File tạm còn lại trên "máy trung gian", sau khi chờ các `ssh` đang thoát dọn xong. */
async function leftovers(): Promise<string[]> {
  const list = (): string[] => readdirSync(home).filter((name) => name.startsWith('.infra-askpass'))
  for (let i = 0; i < 100 && list().length > 0; i++) await new Promise((r) => setTimeout(r, 50))
  return list()
}

// Mỗi ca mở cả chục tiến trình thật: máy Windows đang bận có lúc mất 10 giây
describe.skipIf(!canRun)('hop SSH dùng mật khẩu, máy trung gian không có sshpass', { timeout: 60_000 }, () => {
  test('ba chặng: lệnh chạy ở máy cuối, mã thoát và stderr đúng, không để lại file tạm', async () => {
    const res = await execOnce(gate(), `printf '%s' 'it'\\''s $HOME "ok"'; echo loi-that >&2; exit 7`, accept, {
      loginSteps: [...hop('web02'), ...hop('web03')],
      timeoutMs: 50_000
    })
    expect(res.status).toBe('done')
    expect(res.stdout).toBe(`it's $HOME "ok"`)
    expect(res.code).toBe(7)
    expect(res.stderr).toContain('loi-that')
    expect(res.stderr).not.toContain('[ssh] password')
    expect(commands.map((c) => c.user)).toEqual(['gate', 'web02', 'web03'])
    expect(await leftovers()).toEqual([])
  })

  test('mật khẩu không nằm trong lệnh của bất kỳ máy nào', async () => {
    const plain = [...hop('web02', 'sai-mat-khau-A'), ...hop('web03', 'sai-mat-khau-B')]
    expect(planSftpExecFromLoginSteps(plain)?.command).not.toMatch(/sai-mat-khau/)
    await execOnce(gate(), 'true', accept, { loginSteps: [...hop('web02'), ...hop('pam')], timeoutMs: 50_000 })
    expect(commands).toHaveLength(3)
    for (const { command } of commands) expect(command).not.toContain(PASSWORDS['pam'])
  })

  test('SFTP mở được ở máy cuối', async () => {
    const service = new SftpService()
    try {
      const opened = await service.open(gate(), accept, planSftpExecFromLoginSteps([...hop('web02'), ...hop('web03')]) ?? undefined)
      expect(opened.home).toBe('/home/web03')
    } finally {
      service.closeAll()
      expect(await leftovers()).toEqual([])
    }
  })

  test('dữ liệu qua stdin tới nơi nguyên vẹn, không bị bước hỏi mật khẩu nuốt mất', async () => {
    const payload = Array.from({ length: 4_000 }, (_, i) => `dòng ${i} ${'x'.repeat(40)}`)
    const lines: string[] = []
    const info = await new Promise<{ code: number | null; error?: string }>((resolve) => {
      execStream(gate(), 'cat', accept, {
        loginSteps: [...hop('web02'), ...hop('web03')],
        stdinData: `${payload.join('\n')}\n`,
        onLines: (chunk, source) => {
          if (source === 'stdout') lines.push(...chunk)
        },
        onClose: resolve
      })
    })
    expect(info).toMatchObject({ code: 0 })
    expect(lines).toEqual(payload)
  })

  test('máy chỉ nhận keyboard-interactive, dấu nhắc không phải tiếng Anh', async () => {
    const res = await execOnce(gate(), 'echo vao-duoc', accept, { loginSteps: hop('pam'), timeoutMs: 50_000 })
    expect(res.stdout.trim()).toBe('vao-duoc')
  })

  test('sai mật khẩu → báo rõ bước nào, chỉ MỘT lần đăng nhập hỏng, không treo', async () => {
    const res = await execOnce(gate(), 'true', accept, { loginSteps: [...hop('web02'), ...hop('web03', 'sai')], timeoutMs: 50_000 })
    expect(res.error).toContain('không nhận mật khẩu')
    expect(res.code).not.toBe(0)
    expect(attempts.filter((a) => a.user === 'web03')).toEqual([{ user: 'web03', method: 'password', answer: 'sai' }])
    expect(await leftovers()).toEqual([])
  })

  test('SFTP với mật khẩu sai → cùng câu giải thích đó', async () => {
    const service = new SftpService()
    await expect(service.open(gate(), accept, planSftpExecFromLoginSteps(hop('web02', 'sai')) ?? undefined)).rejects.toThrow('không nhận mật khẩu')
  })

  test('OpenSSH trước 8.4 (RHEL 7/8) chưa biết SSH_ASKPASS_REQUIRE → vẫn hỏi qua askpass', async () => {
    const bin = join(root, 'old-ssh')
    mkdirSync(bin)
    const shim = join(bin, 'ssh')
    writeFileSync(shim, '#!/bin/sh\necho old-ssh >&2\nunset SSH_ASKPASS_REQUIRE\nPATH="$REAL_PATH"; exec ssh "$@"\n')
    chmodSync(shim, 0o755)
    remoteProfile = `REAL_PATH="$PATH"; export REAL_PATH; cd '${bin.replaceAll('\\', '/')}' && PATH="$(pwd):$PATH"; export PATH`
    const res = await execOnce(gate(), 'echo vao-duoc', accept, { loginSteps: [...hop('web02'), ...hop('web03')], timeoutMs: 50_000 })
    expect(res.stdout.trim()).toBe('vao-duoc')
    expect(res.stderr).toContain('old-ssh')
  })

  test('home không ghi được (sau su/sudo) → dùng /tmp', async () => {
    remoteHome = '/khong-co-thu-muc-nay'
    const res = await execOnce(gate(), 'echo vao-duoc', accept, { loginSteps: hop('web02'), timeoutMs: 50_000 })
    expect(res.stdout.trim()).toBe('vao-duoc')
  })
})
