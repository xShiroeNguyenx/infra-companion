import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { runInThisContext, Script } from 'node:vm'
import { afterAll, describe, expect, test } from 'vitest'
import { classifyMcpCommand } from '../../mcp/commandPolicy'
import { discoverPluginsV2 } from './discover'
import { validatePluginParams } from './rpc'
import { buildScriptCommand } from './script'
import { probeShells, runInShell } from './shellForTests'

/**
 * Plugin mẫu + dự án mẫu trong `packages/plugin-sdk` là thứ người viết plugin chép theo, nên phải
 * luôn nạp được, luôn tuân đúng những gì README dặn, và script mẫu phải chạy thật ra đúng số.
 */

const SDK_DIR = resolve(__dirname, '../../../../plugin-sdk')
const EXAMPLES_DIR = join(SDK_DIR, 'examples')
const TEMPLATE_DIR = join(SDK_DIR, 'template')
const SDK_SOURCE = readFileSync(join(SDK_DIR, 'infra-plugin.js'), 'utf8')

function filesUnder(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...filesUnder(full))
    else out.push(full)
  }
  return out
}

const PACKAGE_DIRS = [...readdirSync(EXAMPLES_DIR).map((n) => join(EXAMPLES_DIR, n)), ...readdirSync(TEMPLATE_DIR).map((n) => join(TEMPLATE_DIR, n))]
const ALL_FILES = PACKAGE_DIRS.flatMap(filesUnder)
const rel = (p: string): string => relative(SDK_DIR, p).replaceAll('\\', '/')

describe('plugin mẫu nạp được', () => {
  test('mọi plugin mẫu đều hợp lệ, không gói nào hỏng', () => {
    const scan = discoverPluginsV2(EXAMPLES_DIR)
    expect(scan.invalid).toEqual([])
    expect(scan.valid.map((p) => p.id).sort()).toEqual(['access-log-analyzer', 'disk-check', 'hello-world', 'output-highlighter'])
  })

  test('dự án mẫu hợp lệ', () => {
    const scan = discoverPluginsV2(TEMPLATE_DIR)
    expect(scan.invalid).toEqual([])
    expect(scan.valid.map((p) => p.id)).toEqual(['my-plugin'])
  })

  test('script khai trong manifest ghép được thành lệnh', () => {
    for (const p of discoverPluginsV2(EXAMPLES_DIR).valid) {
      for (const s of p.manifest.contributes.scripts) {
        const source = readFileSync(join(p.dir, s.file), 'utf8')
        expect(buildScriptCommand({ interpreter: s.interpreter, source, vars: { lines: '10' }, positional: ['/var/log/x'] }).ok).toBe(true)
      }
    }
  })
})

describe('plugin mẫu làm đúng những gì README dặn', () => {
  test('mọi bản infra-plugin.js / .d.ts chép vào gói giống hệt bản gốc', () => {
    const copies = ALL_FILES.filter((f) => f.endsWith('infra-plugin.js'))
    expect(copies.length).toBe(PACKAGE_DIRS.length)
    for (const f of copies) expect(readFileSync(f, 'utf8'), rel(f)).toBe(SDK_SOURCE)
    const dts = readFileSync(join(SDK_DIR, 'infra-plugin.d.ts'), 'utf8')
    for (const f of ALL_FILES.filter((x) => x.endsWith('infra-plugin.d.ts'))) expect(readFileSync(f, 'utf8'), rel(f)).toBe(dts)
  })

  test('trang HTML: không script inline, không module, không on…=, SDK nạp trước, mọi file tham chiếu đều có', () => {
    for (const file of ALL_FILES.filter((f) => f.endsWith('.html'))) {
      // Bỏ comment trước: comment được phép nhắc tới <script> để giải thích
      const html = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '')
      const where = rel(file)
      expect(html, `${where}: script inline`).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i)
      expect(html, `${where}: type=module`).not.toMatch(/type=["']module["']/i)
      expect(html, `${where}: thuộc tính on…=`).not.toMatch(/\son[a-z]+=/i)
      const scripts = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!)
      expect(scripts[0], `${where}: infra-plugin.js phải nạp đầu tiên`).toBe('infra-plugin.js')
      for (const ref of [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]!)) {
        expect(ref, `${where}: ${ref} trỏ ra ngoài gói`).not.toMatch(/^[a-z]+:|^\/\//i)
        expect(() => statSync(join(file, '..', ref)), `${where}: thiếu ${ref}`).not.toThrow()
      }
    }
  })

  test('JS: cú pháp đúng, không fetch / localStorage / innerHTML', () => {
    for (const file of ALL_FILES.filter((f) => f.endsWith('.js') && !f.endsWith('infra-plugin.js'))) {
      const source = readFileSync(file, 'utf8')
      expect(() => new Script(source, { filename: rel(file) })).not.toThrow()
      expect(source, rel(file)).not.toMatch(/\bfetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|\.innerHTML\b|\beval\(/)
    }
  })

  test('ví dụ lệnh "chạy luôn" trong README đúng là chạy luôn theo chính sách MCP', () => {
    for (const cmd of ['df -h', 'uptime', 'tail -n 100 /var/log/syslog', 'ps aux']) expect(classifyMcpCommand(cmd), cmd).toEqual({ level: 'auto' })
    expect(classifyMcpCommand('rm -rf /tmp/x').level).toBe('blocked')
  })
})

// ── Access Log Analyzer: script chạy thật + phần phân tích output ─────────────────────────────

interface Section {
  rows: Array<{ count: number; value: string }>
  note: string | null
  raw: string[]
}
interface Parsed {
  sections: Record<number, Section>
  linesRead: number | null
  error: string | null
}
interface ReportModule {
  parse(lines: string[]): Parsed
  toMarkdown(result: Parsed, meta: Record<string, string>, titles: Record<number, string>, t: (key: string) => string): string
  SECTION_COUNT: number
}

function loadReport(): ReportModule {
  const source = readFileSync(join(EXAMPLES_DIR, 'access-log-analyzer', 'report.js'), 'utf8')
  const mod = { exports: {} as unknown }
  ;(runInThisContext(`(function (module) {\n${source}\n})`) as (m: typeof mod) => void)(mod)
  return mod.exports as ReportModule
}

/**
 * 100 dòng log combined, địa chỉ chỉ lấy từ dải tài liệu (RFC 5737). Thứ tự cố định để mọi bảng có
 * số chắc chắn: .10 gọi 60 lần, .11 25 lần, 198.51.100.7 15 lần; phút 10:15 / 10:16 / 10:17.
 */
function makeLog(prefix: string): string {
  const groups = [
    { n: 60, ip: '203.0.113.10', url: '/search?q=a', ua: 'python-requests/2.31', asn: 'Example Hosting', status: (i: number) => (i < 50 ? 200 : 404) },
    { n: 25, ip: '203.0.113.11', url: '/index.html', ua: 'Mozilla/5.0 (X11)', asn: 'Example ISP', status: (i: number) => (i < 20 ? 200 : 403) },
    { n: 15, ip: '198.51.100.7', url: '/admin', ua: 'curl/8.0', asn: null, status: () => 404 }
  ]
  const lines: string[] = []
  for (const g of groups) {
    for (let i = 0; i < g.n; i++) {
      const idx = lines.length
      const minute = idx < 40 ? '15' : idx < 75 ? '16' : '17'
      const asn = g.asn ? ` | ASN_ORGANIZATION: ${g.asn}` : ''
      lines.push(`${prefix}${g.ip} - - [18/Dec/2026:10:${minute}:${String(idx % 60).padStart(2, '0')} +0000] "GET ${g.url} HTTP/1.1" ${g.status(i)} 512 "-" "${g.ua}"${asn}`)
    }
  }
  return lines.join('\n') + '\n'
}

describe('Access Log Analyzer — phân tích output', () => {
  const report = loadReport()

  test('tách mục, dòng đếm, ghi chú IP, dòng DONE và lỗi', () => {
    const parsed = report.parse(['@@SECTION 1@@', '     60 203.0.113.10', '', '@@SECTION 6@@', 'IP 203.0.113.10', '     60 /search', '@@DONE 100@@'])
    expect(parsed.sections[1]!.rows).toEqual([{ count: 60, value: '203.0.113.10' }])
    expect(parsed.sections[6]).toMatchObject({ note: '203.0.113.10', rows: [{ count: 60, value: '/search' }] })
    expect(parsed.linesRead).toBe(100)
    expect(parsed.error).toBeNull()
    expect(report.parse(['@@ERROR unreadable@@']).error).toBe('unreadable')
  })

  test('báo cáo Markdown: thoát | trong ô, mục chưa chạy ghi rõ', () => {
    const parsed = report.parse(['@@SECTION 3@@', '      2 /a|b', '@@DONE 2@@'])
    const md = report.toMarkdown(parsed, { host: 'app-01', path: '/var/log/x', sampleLines: '2', when: 'now' }, { 1: 'S1', 2: 'S2', 3: 'S3', 4: 'S4', 5: 'S5', 6: 'S6', 7: 'S7' }, (k) => `<${k}>`)
    expect(md).toContain('| 2 | /a\\|b |')
    expect(md).toContain('## S1\n\n_<notRun>_')
    expect(md).toContain('- <host>: app-01')
  })
})

// ── Disk check: phép kiểm định kỳ mẫu ─────────────────────────────────────────────────────────

interface DiskModule {
  parse(lines: string[]): { space: Array<{ mount: string; used: number }>; inodes: Array<{ mount: string; used: number }>; complete: boolean }
  signals(parsed: unknown, t: (key: string, vars: Record<string, unknown>) => string): Array<{ key: string; level: string; title: string; detail: string | null }>
}

function loadDiskCheck(): DiskModule {
  const mod = { exports: {} as unknown }
  ;(runInThisContext(`(function (module) {\n${readFileSync(join(EXAMPLES_DIR, 'disk-check', 'disk.js'), 'utf8')}\n})`) as (m: typeof mod) => void)(mod)
  return mod.exports as DiskModule
}

describe('Disk check — dấu hiệu', () => {
  const disk = loadDiskCheck()
  const t = (key: string, vars: Record<string, unknown>): string => `${key} ${Object.values(vars).join(' ')}`
  const OUT = [
    '@@SPACE@@',
    'Filesystem     1024-blocks      Used Available Capacity Mounted on',
    '/dev/sda1         41152736  39900000   1252736      97% /',
    '/dev/sdb1        104857600  92274688  12582912      88% /var/lib/mysql data',
    '/dev/sdc1        104857600  10485760  94371840      10% /backup',
    'tmpfs              4015000   4015000         0     100% /run',
    '/dev/loop3           56960     56960         0     100% /snap/core/1',
    '@@INODES@@',
    'Filesystem        Inodes  IUsed   IFree IUse% Mounted on',
    '/dev/sda1        2621440 2500000  121440   96% /',
    '@@DONE@@'
  ]

  test('ngưỡng 85 / 95, bỏ tmpfs và loop, key không chứa số đo, app nhận được', () => {
    const signals = disk.signals(disk.parse(OUT), t)
    expect(signals.map((s) => [s.key, s.level])).toEqual([
      ['space:/', 'danger'],
      ['inodes:/', 'danger'],
      ['space:/var/lib/mysql data', 'warn']
    ])
    expect(signals[0]).toMatchObject({ title: 'space / 97', detail: 'free 1.2 GB 39 GB' })
    expect(validatePluginParams('checks.report', { runId: 'chk_1', signals })).toMatchObject({ ok: true })
  })

  test('output cụt hoặc rỗng → không trọn vẹn, plugin phải báo không kiểm được', () => {
    expect(disk.parse(OUT.slice(0, 4)).complete).toBe(false)
    expect(disk.parse(['@@SPACE@@', '@@INODES@@', '@@DONE@@']).complete).toBe(false)
    expect(disk.parse(OUT).complete).toBe(true)
  })
})

const { shell, probes } = probeShells()
const canRun = shell !== undefined

test.runIf(!!process.env.CI)('CI có sh để chạy script mẫu', () => {
  expect(shell).toBeDefined()
})
test.runIf(!canRun && probes.some((p) => !p.missing))('sh có trên máy nhưng chạy thử không được (script mẫu)', () => {
  expect.fail(probes.map((p) => `${p.candidate}: ${p.detail}`).join('\n'))
})

describe.skipIf(!canRun)('Access Log Analyzer — script chạy thật trong sh', () => {
  const report = loadReport()
  const source = readFileSync(join(EXAMPLES_DIR, 'access-log-analyzer', 'scripts', 'analyze.sh'), 'utf8')
  const dir = mkdtempSync(join(tmpdir(), 'alog-'))
  const plain = join(dir, 'access.log')
  const vhost = join(dir, 'vhost_access.log')
  writeFileSync(plain, makeLog(''))
  writeFileSync(vhost, makeLog('www.example.com:443 '))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  /** Chạy đúng lệnh app ghép cho `hosts.runScript`. */
  function analyze(path: string, vars: Record<string, string>): { parsed: Parsed; status: number | null; stderr: string } {
    const built = buildScriptCommand({ interpreter: 'sh', source, vars, positional: [path.replaceAll('\\', '/')] })
    if (!built.ok) throw new Error(built.error)
    const res = runInShell(shell!, built.command, 60_000)
    return { parsed: report.parse(res.stdout.split('\n')), status: res.status, stderr: res.stderr }
  }

  test('log combined chuẩn: đủ 7 bảng với số đúng', { timeout: 90_000 }, () => {
    const { parsed, status, stderr } = analyze(plain, { lines: '50000' })
    expect(status, stderr).toBe(0)
    expect(parsed.error).toBeNull()
    expect(parsed.linesRead).toBe(100)
    const s = parsed.sections
    expect(s[1]!.rows).toEqual([
      { count: 60, value: '203.0.113.10' },
      { count: 25, value: '203.0.113.11' },
      { count: 15, value: '198.51.100.7' }
    ])
    expect(s[2]!.rows).toEqual([
      { count: 40, value: '18/Dec/2026:10:15' },
      { count: 35, value: '18/Dec/2026:10:16' },
      { count: 25, value: '18/Dec/2026:10:17' }
    ])
    expect(s[3]!.rows.map((r) => r.value)).toEqual(['/search?q=a', '/index.html', '/admin'])
    expect(s[4]!.rows).toEqual([
      { count: 60, value: 'python-requests/2.31' },
      { count: 25, value: 'Mozilla/5.0 (X11)' },
      { count: 15, value: 'curl/8.0' }
    ])
    expect(s[5]!.rows).toEqual([
      { count: 70, value: '200' },
      { count: 25, value: '404' },
      { count: 5, value: '403' }
    ])
    expect(s[6]).toMatchObject({ note: '203.0.113.10', rows: [{ count: 60, value: '/search?q=a' }] })
    expect(s[7]!.rows).toEqual([
      { count: 60, value: 'Example Hosting' },
      { count: 25, value: 'Example ISP' }
    ])
  })

  test('log có vhost:port đứng đầu: tự dò lệch cột', { timeout: 90_000 }, () => {
    const { parsed, status } = analyze(vhost, { lines: '50000' })
    expect(status).toBe(0)
    expect(parsed.sections[1]!.rows[0]).toEqual({ count: 60, value: '203.0.113.10' })
    expect(parsed.sections[3]!.rows[0]).toEqual({ count: 60, value: 'www.example.com:443/search?q=a' })
    expect(parsed.sections[5]!.rows[0]).toEqual({ count: 70, value: '200' })
  })

  test('lines chỉ lấy N dòng cuối; only chạy đúng một mục', { timeout: 90_000 }, () => {
    const tail = analyze(plain, { lines: '50' }).parsed
    expect(tail.linesRead).toBe(50)
    expect(tail.sections[1]!.rows[0]).toEqual({ count: 25, value: '203.0.113.11' })
    const one = analyze(plain, { lines: '50000', only: '5' }).parsed
    expect(Object.keys(one.sections)).toEqual(['5'])
  })

  test('file không đọc được: báo unreadable, thoát 3; lines sai: báo lỗi', { timeout: 90_000 }, () => {
    const missing = analyze(join(dir, 'khong-co.log'), {})
    expect(missing.parsed.error).toBe('unreadable')
    expect(missing.status).toBe(3)
    expect(analyze(plain, { lines: '5; rm -rf /' }).parsed.error).toBe('bad-lines')
  })
})

describe.skipIf(!canRun)('Disk check — script chạy thật trong sh', () => {
  test('ra ít nhất một ổ đĩa và chạy trọn', { timeout: 90_000 }, () => {
    const source = readFileSync(join(EXAMPLES_DIR, 'disk-check', 'scripts', 'df.sh'), 'utf8')
    const built = buildScriptCommand({ interpreter: 'sh', source, vars: {}, positional: [] })
    if (!built.ok) throw new Error(built.error)
    const res = runInShell(shell!, built.command, 60_000)
    expect(res.status, res.stderr).toBe(0)
    expect(loadDiskCheck().parse(res.stdout.split(/\r?\n/)).complete, res.stdout).toBe(true)
  })
})
