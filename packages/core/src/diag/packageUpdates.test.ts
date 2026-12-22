import { describe, expect, test } from 'vitest'
import type { HostUpdatesDto } from '@infra/shared'
import { countBySeverity, diffScans, scanToCsv, buildReportModel, reportToHtml, reportToMarkdown, distinctCves, fleetRisk, groupOf, keyPackages, needsReboot, scanCounts, summarizeFleet, summarizeUpdates } from '@infra/shared'
import {
  applyInstalledVersions,
  applySecurityInfo,
  applySecurityNames,
  cveInfoCommand,
  detectManagerCommand,
  parseCveDescriptions,
  parseInstalledVersions,
  parseManager,
  parseOsName,
  parseVulns,
  splitNevra,
  parseSecurityInfo,
  parseSecurityNames,
  parseUpdates,
  securityCount,
  securityListCommand,
  updatesCommand,
  type PackageManager,
  type PackageUpdate
} from './packageUpdates'

describe('dò package manager', () => {
  test('dùng `command -v` chứ không phải `which` (image tối giản không có which)', () => {
    expect(detectManagerCommand()).toContain('command -v')
    expect(detectManagerCommand()).not.toContain('which ')
  })

  test('có dự phòng đường dẫn tuyệt đối khi PATH của kênh exec thiếu /usr/sbin', () => {
    const cmd = detectManagerCommand()
    expect(cmd).toContain('test -x /usr/bin/dnf')
    // và `unknown` vẫn là phương án CUỐI
    expect(cmd.trim().endsWith('echo unknown')).toBe(true)
  })

  test('KHÔNG dùng $(…) hay backtick — hop login-script bóc mất một lớp quote', () => {
    const cmds = [detectManagerCommand(), ...(['apt', 'dnf', 'yum', 'apk'] as const).map((m) => updatesCommand(m) ?? '')]
    for (const cmd of cmds) {
      expect(cmd).not.toContain('$(')
      expect(cmd).not.toContain('`')
    }
  })

  test('đọc tên đầu tiên in ra', () => {
    expect(parseManager('apt\n')).toBe('apt')
    expect(parseManager(' dnf \n')).toBe('dnf')
    expect(parseManager('unknown\n')).toBe('unknown')
  })

  test('output lạ / rỗng → unknown chứ không ném', () => {
    expect(parseManager('')).toBe('unknown')
    expect(parseManager('bash: command not found\n')).toBe('unknown')
  })

  test('không dò được thì KHÔNG có lệnh nào để chạy', () => {
    expect(updatesCommand('unknown' as PackageManager)).toBeNull()
  })

  test('apt CỐ Ý không chạy `apt update` trước — đó là lệnh ghi, cần root', () => {
    const cmd = updatesCommand('apt')!
    expect(cmd).toContain('--upgradable')
    expect(cmd).not.toContain('apt update')
    expect(cmd).not.toContain('apt-get update')
  })

  test('không lệnh nào thật sự CÀI gì', () => {
    for (const m of ['apt', 'dnf', 'yum', 'apk'] as const) {
      const cmd = updatesCommand(m)!
      expect(cmd).not.toMatch(/\b(install|upgrade|dist-upgrade)\b/)
    }
  })

  test('dnf/yum PHẢI có -C — không thì nó tự đi mạng tải metadata và chết vì timeout', () => {
    // Đã dính thật: `dnf check-update` trần refresh cache hết hạn → vượt 60s trên máy nhiều repo
    expect(updatesCommand('dnf')).toContain('-C')
    expect(updatesCommand('yum')).toContain('-C')
  })

  test('không lệnh nào tự làm mới metadata', () => {
    for (const m of ['apt', 'dnf', 'yum', 'apk'] as const) {
      expect(updatesCommand(m)!).not.toMatch(/\b(makecache|refresh)\b/)
      expect(updatesCommand(m)!).not.toMatch(/\b(apt|apt-get|apk) update\b/)
    }
  })
})

describe('parseUpdates — apt', () => {
  const OUT = `Listing...
nginx/jammy-updates 1.18.0-6ubuntu14.4 amd64 [upgradable from: 1.18.0-6ubuntu14.3]
openssl/jammy-security 3.0.2-0ubuntu1.15 amd64 [upgradable from: 3.0.2-0ubuntu1.14]
curl/jammy-updates 7.81.0-1ubuntu1.16 amd64 [upgradable from: 7.81.0-1ubuntu1.15]
`

  test('đọc tên, bản đang cài và bản mới', () => {
    const rows = parseUpdates('apt', OUT)
    expect(rows).toHaveLength(3)
    const nginx = rows.find((r) => r.name === 'nginx')!
    expect(nginx.current).toBe('1.18.0-6ubuntu14.3')
    expect(nginx.candidate).toBe('1.18.0-6ubuntu14.4')
  })

  test('repo `-security` được đánh dấu và xếp lên đầu', () => {
    const rows = parseUpdates('apt', OUT)
    expect(rows[0]!.name).toBe('openssl')
    expect(rows[0]!.security).toBe(true)
    expect(securityCount(rows)).toBe(1)
  })

  test('dòng "Listing..." không thành một gói ma', () => {
    expect(parseUpdates('apt', OUT).some((r) => r.name.startsWith('Listing'))).toBe(false)
  })

  test('gói chưa cài (không có "upgradable from") vẫn đọc được, current = null', () => {
    const rows = parseUpdates('apt', 'foo/jammy 1.2.3 amd64\n')
    expect(rows[0]).toMatchObject({ name: 'foo', candidate: '1.2.3', current: null })
  })
})

describe('parseUpdates — dnf/yum', () => {
  const OUT = `
nginx.x86_64                 1:1.20.1-14.el9_2            appstream
openssl-libs.x86_64          1:3.0.7-24.el9_3             baseos-security
tzdata.noarch                2024a-1.el9                  baseos
`

  test('bóc kiến trúc khỏi tên gói', () => {
    const rows = parseUpdates('dnf', OUT)
    expect(rows.map((r) => r.name).sort()).toEqual(['nginx', 'openssl-libs', 'tzdata'])
  })

  test('repo có "security" được đánh dấu', () => {
    expect(parseUpdates('dnf', OUT).find((r) => r.name === 'openssl-libs')!.security).toBe(true)
  })

  test('yum dùng chung parser với dnf', () => {
    expect(parseUpdates('yum', OUT)).toHaveLength(3)
  })

  test('dnf không nói bản đang cài → current = null, không bịa', () => {
    expect(parseUpdates('dnf', OUT).every((r) => r.current === null)).toBe(true)
  })
})

describe('parseUpdates — apk', () => {
  test('đọc dạng `pkg-1.2.3 < 1.2.4`', () => {
    const rows = parseUpdates('apk', 'nginx-1.24.0-r6 < 1.24.0-r7\nbusybox-1.36.1-r5 < 1.36.1-r7\n')
    expect(rows.find((r) => r.name === 'nginx')).toMatchObject({ current: '1.24.0-r6', candidate: '1.24.0-r7' })
  })
})

describe('bảo mật trên dnf — tên repo KHÔNG nói được', () => {
  test('dnf/yum có lệnh updateinfo riêng, apt/apk thì không cần', () => {
    // Repo RHEL chỉ là baseos/appstream → dò theo tên repo cho ra "435 gói, 0 bảo mật"
    expect(securityListCommand('dnf')).toContain('updateinfo list --security')
    expect(securityListCommand('yum')).toContain('updateinfo list --security')
    expect(securityListCommand('apt')).toBeNull()
    expect(securityListCommand('apk')).toBeNull()
  })

  test('lệnh updateinfo cũng phải -C, không đi mạng', () => {
    expect(securityListCommand('dnf')).toContain('-C')
  })

  test('bóc được tên gói khỏi NEVRA', () => {
    const out = `RHSA-2024:1234 Important/Sec. openssl-1:3.0.7-24.el9.x86_64
RHSA-2024:5678 Moderate/Sec.  kernel-core-5.14.0-427.el9.x86_64
`
    expect([...parseSecurityNames(out)].sort()).toEqual(['kernel-core', 'openssl'])
  })

  test('output rỗng / rác → tập rỗng, không ném', () => {
    expect(parseSecurityNames('').size).toBe(0)
    expect(parseSecurityNames('Khong co gi\n').size).toBe(0)
  })

  test('gán cờ security theo tên, gói khác giữ nguyên', () => {
    const updates = parseUpdates('dnf', 'openssl.x86_64 1:3.0.7-24.el9 baseos\nacl.x86_64 2.3.1-4.el9 baseos\n')
    const marked = applySecurityNames(updates, new Set(['openssl']))
    expect(marked.find((u) => u.name === 'openssl')!.security).toBe(true)
    expect(marked.find((u) => u.name === 'acl')!.security).toBe(false)
  })

  test('danh sách rỗng thì trả về nguyên mảng cũ', () => {
    const updates = parseUpdates('dnf', 'acl.x86_64 2.3.1-4.el9 baseos\n')
    expect(applySecurityNames(updates, new Set())).toBe(updates)
  })
})

describe('mức độ + CVE trên dnf/yum (updateinfo)', () => {
  // Hai dạng dòng thật của dnf 4: cột đầu là advisory (list --security) hoặc CVE (--with-cve)
  const OUT = `Last metadata expiration check: 1:02:03 ago on Mon 21 Dec 2026.
RHSA-2024:1234 Important/Sec. openssl-1:3.0.7-24.el9.x86_64
RHSA-2024:1234 Important/Sec. openssl-libs-1:3.0.7-24.el9.x86_64
RHSA-2024:9999 Critical/Sec.  kernel-core-5.14.0-427.el9.x86_64
RHSA-2024:5555 Moderate/Sec.  kernel-core-5.14.0-427.el9.x86_64
ALSA-2024:0042 Low/Sec.       vim-minimal-2:8.2.2637-20.el9.x86_64
FEDORA-2024-1a2b3c4d5e None/Sec. tzdata-2024a-1.fc40.noarch
CVE-2024-0727 Important/Sec. openssl-1:3.0.7-24.el9.x86_64
CVE-2023-5678 Important/Sec. openssl-1:3.0.7-24.el9.x86_64
CVE-2024-1086 Critical/Sec.  kernel-core-5.14.0-427.el9.x86_64
CVE-2024-0727 Important/Sec. openssl-1:3.0.7-24.el9.x86_64
`

  test('một lệnh, hai lần đọc: advisory + mức độ, rồi CVE; vẫn -C và không $(…)', () => {
    const dnf = securityListCommand('dnf')!
    expect(dnf).toContain('updateinfo list --security --with-cve')
    expect(dnf.match(/-C/g)).toHaveLength(2)
    expect(securityListCommand('yum')).toContain('updateinfo list cves')
    for (const c of [dnf, securityListCommand('yum')!]) {
      expect(c).not.toMatch(/\$\(|`|<</)
      expect(c).not.toMatch(/makecache|upgrade|install|--refresh/)
    }
  })

  test('gộp theo tên gói: mức CAO NHẤT, advisory và CVE không trùng, sắp theo số', () => {
    const info = parseSecurityInfo(OUT)
    expect(info.get('kernel-core')).toEqual({ severity: 'critical', advisories: ['RHSA-2024:5555', 'RHSA-2024:9999'], cves: ['CVE-2024-1086'] })
    expect(info.get('openssl')).toEqual({ severity: 'important', advisories: ['RHSA-2024:1234'], cves: ['CVE-2023-5678', 'CVE-2024-0727'] })
    expect(info.get('vim-minimal')!.severity).toBe('low')
  })

  test('không khai mức (None/Sec.) → null, KHÔNG đoán', () => {
    expect(parseSecurityInfo(OUT).get('tzdata')).toEqual({ severity: null, advisories: ['FEDORA-2024-1a2b3c4d5e'], cves: [] })
  })

  test('dòng rác (metadata expiration, lỗi lẫn vào) không thành gói ma', () => {
    const info = parseSecurityInfo(OUT + 'Error: Unknown argument --with-cve\nNo match for argument: cves\n')
    expect([...info.keys()].sort()).toEqual(['kernel-core', 'openssl', 'openssl-libs', 'tzdata', 'vim-minimal'])
  })

  test('máy không hiểu --with-cve: vẫn có advisory + mức độ, CVE rỗng', () => {
    const only = OUT.split('\n').filter((l) => !l.startsWith('CVE-')).join('\n')
    expect(parseSecurityInfo(only).get('openssl')).toEqual({ severity: 'important', advisories: ['RHSA-2024:1234'], cves: [] })
  })

  test('gán vào danh sách cập nhật và xếp: bảo mật trước, Critical trước Important, gói thường cuối', () => {
    const updates = parseUpdates('dnf', 'acl.x86_64 2.3.1-4.el9 baseos\nopenssl.x86_64 1:3.0.7-24.el9 baseos\nkernel-core.x86_64 5.14.0-427.el9 baseos\ntzdata.noarch 2024a-1.fc40 updates\n')
    const out = applySecurityInfo(updates, parseSecurityInfo(OUT))
    expect(out.map((u) => u.name)).toEqual(['kernel-core', 'openssl', 'tzdata', 'acl'])
    expect(out[0]).toMatchObject({ security: true, severity: 'critical', cves: ['CVE-2024-1086'] })
    expect(out[3]).toMatchObject({ security: false })
    expect(out[3]!.cves).toBeUndefined()
  })

  test('không có thông tin bảo mật thì trả về nguyên mảng cũ', () => {
    const updates = parseUpdates('dnf', 'acl.x86_64 2.3.1-4.el9 baseos\n')
    expect(applySecurityInfo(updates, new Map())).toBe(updates)
  })

  test('tóm tắt: đếm gói bảo mật theo mức, CVE đếm KHÁC NHAU, apt thì vào "chưa rõ mức"', () => {
    const updates = applySecurityInfo(
      parseUpdates('dnf', 'openssl.x86_64 1:3.0.7-24.el9 baseos\nopenssl-libs.x86_64 1:3.0.7-24.el9 baseos\nkernel-core.x86_64 5.14.0-427.el9 baseos\nacl.x86_64 2.3.1-4.el9 baseos\n'),
      parseSecurityInfo(OUT + 'CVE-2024-0727 Important/Sec. openssl-libs-1:3.0.7-24.el9.x86_64\n')
    )
    expect(countBySeverity(updates)).toEqual({ critical: 1, important: 2, moderate: 0, low: 0, unknown: 0 })
    expect(distinctCves(updates)).toBe(3)
    const apt = parseUpdates('apt', 'openssl/jammy-security 3.0.2-0ubuntu1.15 amd64 [upgradable from: 3.0.2-0ubuntu1.14]\n')
    expect(countBySeverity(apt)).toEqual({ critical: 0, important: 0, moderate: 0, low: 0, unknown: 1 })
    expect(summarizeUpdates(apt).cves).toBe(0)
  })

  test('fleet: đếm máy có bản vá Critical', () => {
    const crit = applySecurityInfo(parseUpdates('dnf', 'kernel-core.x86_64 5.14.0-427.el9 baseos\n'), parseSecurityInfo(OUT))
    const imp = applySecurityInfo(parseUpdates('dnf', 'openssl.x86_64 1:3.0.7-24.el9 baseos\n'), parseSecurityInfo(OUT))
    expect(summarizeFleet([{ updates: crit }, { updates: imp }, { updates: crit, error: 'mất kết nối' }]).criticalHosts).toBe(1)
  })
})

describe('summarizeUpdates — trả lời "tình hình thế nào"', () => {
  const make = (names: string[], security: string[] = []): PackageUpdate[] =>
    names.map((name) => ({ name, current: null, candidate: '1.0', security: security.includes(name) }))

  test('xếp gói vào nhóm theo tên, nhận cả tên Debian lẫn RHEL', () => {
    expect(groupOf('kernel-core')).toBe('kernel')
    expect(groupOf('linux-image-amd64')).toBe('kernel')
    expect(groupOf('glibc')).toBe('core')
    expect(groupOf('libc6')).toBe('core')
    expect(groupOf('openssl')).toBe('core')
    expect(groupOf('nginx')).toBe('web')
    expect(groupOf('php-fpm')).toBe('web')
    expect(groupOf('mariadb-server')).toBe('db')
    expect(groupOf('python3-libs')).toBe('runtime')
    expect(groupOf('acl')).toBe('other')
  })

  test('kernel → phải khởi động lại; glibc/systemd cũng vậy', () => {
    // Vá kernel mà không reboot thì máy vẫn chạy bản cũ — tức là "đã vá" nhưng chưa hết lỗ hổng
    expect(needsReboot(make(['kernel-core']))).toBe(true)
    expect(needsReboot(make(['glibc']))).toBe(true)
    expect(needsReboot(make(['systemd']))).toBe(true)
    expect(needsReboot(make(['acl', 'nginx']))).toBe(false)
  })

  test('nhóm xếp theo mức đáng chú ý, kernel trước, other cuối', () => {
    const s = summarizeUpdates(make(['acl', 'nginx', 'kernel-core', 'glibc']))
    expect(s.groups.map((g) => g.group)).toEqual(['kernel', 'core', 'web', 'other'])
  })

  test('nhóm rỗng KHÔNG xuất hiện', () => {
    expect(summarizeUpdates(make(['acl'])).groups.map((g) => g.group)).toEqual(['other'])
  })

  test('đếm tổng và đếm bảo mật', () => {
    const s = summarizeUpdates(make(['openssl', 'acl', 'nginx'], ['openssl']))
    expect(s.total).toBe(3)
    expect(s.security).toBe(1)
  })

  test('tên trong mỗi nhóm sắp xếp ổn định', () => {
    const s = summarizeUpdates(make(['zlib', 'acl', 'bash']))
    expect(s.groups[0]!.names).toEqual(['acl', 'bash', 'zlib'])
  })

  test('không có gói nào → tóm tắt rỗng, không ném', () => {
    expect(summarizeUpdates([])).toEqual({
      total: 0,
      security: 0,
      bySeverity: { critical: 0, important: 0, moderate: 0, low: 0, unknown: 0 },
      cves: 0,
      needsReboot: false,
      groups: []
    })
  })
})

describe('parseUpdates — chung', () => {
  test('cùng gói ở nhiều repo chỉ tính một lần', () => {
    const dup = `nginx/jammy-updates 1.18.0-2 amd64 [upgradable from: 1.18.0-1]
nginx/jammy-backports 1.18.0-3 amd64 [upgradable from: 1.18.0-1]
`
    expect(parseUpdates('apt', dup)).toHaveLength(1)
  })

  test('output rỗng → mảng rỗng (máy đã vá đủ, không phải lỗi)', () => {
    expect(parseUpdates('apt', '')).toEqual([])
    expect(parseUpdates('dnf', '')).toEqual([])
  })

  test('manager unknown → rỗng, không cố parse bừa', () => {
    expect(parseUpdates('unknown', 'nginx/jammy 1.2.3 amd64\n')).toEqual([])
  })

  test('output rác không sinh ra gói nào', () => {
    expect(parseUpdates('apt', 'bash: apt: command not found\nsudo: a password is required\n')).toEqual([])
  })

  test('không có bản bảo mật nào → securityCount = 0', () => {
    expect(securityCount(parseUpdates('apt', 'curl/jammy 1.2.3 amd64\n'))).toBe(0)
  })
})

describe('summarizeFleet — mấy con số đứng đầu màn hình', () => {
  const host = (names: string[], security: string[] = [], error?: string) => ({
    updates: names.map((name) => ({ name, current: null, candidate: '1.0', security: security.includes(name) })),
    error
  })

  test('đếm máy cần vá / đã đủ / lỗi tách bạch', () => {
    const s = summarizeFleet([host(['acl']), host([]), host([], [], 'mất kết nối')])
    expect(s).toMatchObject({ scanned: 3, needPatch: 1, clean: 1, failed: 1 })
  })

  test('máy lỗi KHÔNG bị tính là "đã cập nhật đủ"', () => {
    // Máy lỗi có updates = [] nên nếu chỉ xét độ dài mảng thì nó thành "đã đủ" — sai theo
    // hướng làm người ta yên tâm, đúng loại sai tệ nhất ở một màn hình về vá lỗi
    const s = summarizeFleet([host([], [], 'không dò được package manager')])
    expect(s.clean).toBe(0)
    expect(s.failed).toBe(1)
  })

  test('đếm cả số MÁY và số GÓI bảo mật', () => {
    const s = summarizeFleet([host(['openssl', 'acl'], ['openssl']), host(['glibc'], ['glibc']), host(['acl'])])
    expect(s.securityHosts).toBe(2)
    expect(s.securityPackages).toBe(2)
  })

  test('đếm số máy phải khởi động lại', () => {
    const s = summarizeFleet([host(['kernel-core']), host(['nginx']), host(['systemd'])])
    expect(s.rebootHosts).toBe(2)
  })

  test('chưa quét gì → toàn số 0, không ném', () => {
    expect(summarizeFleet([])).toMatchObject({ scanned: 0, needPatch: 0, clean: 0, failed: 0 })
  })
})

describe('màn "Cần vá gì" bản mới: hệ điều hành, bản đang cài, bảng CVE, mô tả', () => {
  test('lệnh dò đọc kèm tên hệ điều hành, không dấu nháy, không $(…)', () => {
    const cmd = detectManagerCommand()
    expect(cmd).toContain('/etc/os-release')
    expect(cmd).not.toMatch(/['"`]|\$\(/)
  })

  test('parseManager bỏ qua dòng PRETTY_NAME đứng trước', () => {
    expect(parseManager('PRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"\ndnf\n')).toBe('dnf')
    expect(parseManager('PRETTY_NAME="Ubuntu 22.04.4 LTS"\napt\n')).toBe('apt')
    expect(parseManager('PRETTY_NAME="X"\nunknown\n')).toBe('unknown')
  })

  test('parseOsName bỏ nháy và tên mã trong ngoặc', () => {
    expect(parseOsName('PRETTY_NAME="AlmaLinux 8.8 (Sapphire Caracal)"\ndnf\n')).toBe('AlmaLinux 8.8')
    expect(parseOsName('PRETTY_NAME="Ubuntu 22.04.4 LTS"\napt')).toBe('Ubuntu 22.04.4 LTS')
    expect(parseOsName('dnf\n')).toBeNull()
    expect(parseOsName('PRETTY_NAME=""\n')).toBeNull()
  })

  test('splitNevra bỏ epoch và arch', () => {
    expect(splitNevra('openssl-1:3.0.7-24.el9.x86_64')).toEqual({ name: 'openssl', version: '3.0.7-24.el9' })
    expect(splitNevra('kernel-core-5.14.0-427.el9.x86_64')).toEqual({ name: 'kernel-core', version: '5.14.0-427.el9' })
    expect(splitNevra('tzdata-2024a-1.el9.noarch')).toEqual({ name: 'tzdata', version: '2024a-1.el9' })
    expect(splitNevra('gpg-pubkey-fd431d51-4ae0493b')).toBeNull()
    expect(splitNevra('Last metadata expiration check')).toBeNull()
  })

  const SEC = `RHSA-2024:1111 Important/Sec. openssl-1:3.0.7-27.el9.x86_64
RHSA-2024:1111 Important/Sec. openssl-libs-1:3.0.7-27.el9.x86_64
RHSA-2024:2222 Critical/Sec.  kernel-core-5.14.0-503.el9.x86_64
CVE-2024-0727  Important/Sec. openssl-1:3.0.7-27.el9.x86_64
CVE-2024-0727  Important/Sec. openssl-libs-1:3.0.7-27.el9.x86_64
CVE-2023-5678  Moderate/Sec.  openssl-1:3.0.7-27.el9.x86_64
CVE-2024-1086  Critical/Sec.  kernel-core-5.14.0-503.el9.x86_64
CVE-2024-1086  Important/Sec. kernel-core-5.14.0-490.el9.x86_64
INFRA_RPM_QA
openssl-3.0.7-24.el9.x86_64
openssl-libs-3.0.7-24.el9.x86_64
kernel-core-5.14.0-362.el9.x86_64
kernel-core-5.14.0-427.el9.x86_64
gpg-pubkey-fd431d51-4ae0493b
`

  test('lệnh bảo mật đọc kèm `rpm -qa` sau dòng mốc, vẫn không đi mạng', () => {
    const c = securityListCommand('dnf')!
    expect(c).toContain('echo INFRA_RPM_QA; rpm -qa')
    expect(c).not.toMatch(/\$\(|`|<<|makecache|--refresh|install|upgrade/)
  })

  test('bản đang cài: kernel nhiều bản → lấy bản lớn nhất; không có mốc → rỗng', () => {
    const m = parseInstalledVersions(SEC)
    expect(m.get('openssl')).toBe('3.0.7-24.el9')
    expect(m.get('kernel-core')).toBe('5.14.0-427.el9')
    expect(m.has('gpg-pubkey')).toBe(false)
    // Phần updateinfo đứng trước mốc KHÔNG bị đọc nhầm thành gói đang cài
    expect(m.size).toBe(3)
    expect(parseInstalledVersions('openssl-3.0.7-24.el9.x86_64\n').size).toBe(0)
  })

  test('điền bản đang cài cho dnf mà không đè giá trị có sẵn', () => {
    const ups: PackageUpdate[] = [
      { name: 'openssl', current: null, candidate: '1:3.0.7-27.el9', security: true },
      { name: 'zlib', current: '1.2', candidate: '1.3', security: false }
    ]
    const out = applyInstalledVersions(ups, new Map([['openssl', '3.0.7-24.el9'], ['zlib', '9.9']]))
    expect(out[0]!.current).toBe('3.0.7-24.el9')
    expect(out[1]!.current).toBe('1.2')
  })

  test('parseSecurityInfo vẫn đúng khi output có thêm phần rpm -qa', () => {
    expect(parseSecurityInfo(SEC).get('openssl')?.cves).toEqual(['CVE-2023-5678', 'CVE-2024-0727'])
    expect(parseSecurityInfo(SEC).has('gpg-pubkey')).toBe(false)
  })

  test('bảng lỗ hổng: một dòng mỗi CVE, gộp gói, mức cao nhất, bản vá lớn nhất, mức cao trước', () => {
    const v = parseVulns(SEC)
    expect(v.map((x) => x.id)).toEqual(['CVE-2024-1086', 'CVE-2024-0727', 'CVE-2023-5678'])
    expect(v[0]).toEqual({ id: 'CVE-2024-1086', severity: 'critical', packages: [{ name: 'kernel-core', fixed: '5.14.0-503.el9' }] })
    expect(v[1]!.packages.map((p) => p.name)).toEqual(['openssl', 'openssl-libs'])
    expect(v[1]!.packages[0]!.fixed).toBe('3.0.7-27.el9')
    expect(parseVulns('')).toEqual([])
  })

  test('lệnh mô tả CVE chỉ có ở dnf/yum, -C, chỉ đọc', () => {
    expect(cveInfoCommand('apt')).toBeNull()
    for (const m of ['dnf', 'yum'] as const) {
      const c = cveInfoCommand(m)!
      expect(c).toContain('-C')
      expect(c).toContain('updateinfo info')
      expect(c).not.toMatch(/\$\(|`|<<|makecache|--refresh|install|upgrade/)
    }
  })

  const INFO_DNF = `===============================================================================
  Important: openssl security update
===============================================================================
  Update ID: RHSA-2024:1111
       Type: security
    Updated: 2024-03-01 00:00:00
       Bugs: 2257571 - CVE-2024-0727 openssl: denial of service via null dereference
           : 2248616 - CVE-2023-5678 openssl: Generating excessively long X9.42 DH keys
       CVEs: CVE-2024-0727
           : CVE-2023-5678
           : CVE-2023-9999
Description: OpenSSL is a toolkit that implements the Secure Sockets Layer.
           : 
           : Security Fix(es):
           : 
           : * openssl: denial of service via null dereference (CVE-2024-0727)
           : 
           : For more details about the security issue(s), see the CVE page(s).
   Severity: Important
===============================================================================
  Critical: kernel security update
===============================================================================
  Update ID: RHSA-2024:2222
       CVEs: CVE-2024-1086
Description: The kernel packages contain the Linux kernel.
           : 
           : * kernel: use-after-free in netfilter nf_tables when processing
           : verdict parameters (CVE-2024-1086)
   Severity: Critical
`

  test('mô tả: ưu tiên dòng `* …(CVE)`, rồi dòng Bugs, rồi tiêu đề advisory; nối dòng gãy', () => {
    const d = parseCveDescriptions(INFO_DNF)
    expect(d.get('CVE-2024-0727')).toBe('openssl: denial of service via null dereference')
    expect(d.get('CVE-2023-5678')).toBe('openssl: Generating excessively long X9.42 DH keys')
    expect(d.get('CVE-2023-9999')).toBe('openssl security update')
    expect(d.get('CVE-2024-1086')).toBe('kernel: use-after-free in netfilter nf_tables when processing verdict parameters')
  })

  test('mô tả: định dạng yum (EL7) `Khoá : giá trị`', () => {
    const yum = `===============================================================================
  sudo security update
===============================================================================
  Update ID : RHSA-2021:0221
    Release : 0
       Type : security
       CVEs : CVE-2021-3156
Description : The sudo packages contain the sudo utility.
            : * sudo: Heap buffer overflow in argument parsing
            : (CVE-2021-3156)
   Severity : Important
`
    expect(parseCveDescriptions(yum).get('CVE-2021-3156')).toBe('sudo: Heap buffer overflow in argument parsing')
  })

  test('output rác / rỗng → không ném, không mô tả', () => {
    expect(parseCveDescriptions('').size).toBe(0)
    expect(parseCveDescriptions('Error: cache only mode\n').size).toBe(0)
  })
})

describe('tóm tắt rủi ro cả fleet + gói cốt lõi', () => {
  const u = (name: string, severity: PackageUpdate['severity'] = null, security = true): PackageUpdate => ({ name, current: null, candidate: '1', security, severity })

  test('đếm theo MÃ CVE khác nhau, lấy mức cao nhất giữa các máy', () => {
    const r = fleetRisk([
      { updates: [], vulns: [{ id: 'CVE-1', severity: 'important', packages: [] }, { id: 'CVE-2', severity: 'low', packages: [] }] },
      { updates: [], vulns: [{ id: 'CVE-1', severity: 'critical', packages: [] }] },
      { updates: [], vulns: [{ id: 'CVE-9', severity: 'critical', packages: [] }], error: 'mất kết nối' }
    ])
    expect(r).toEqual({ basis: 'cve', total: 2, bySeverity: { critical: 1, important: 0, moderate: 0, low: 1, unknown: 0 } })
  })

  test('không máy nào có CVE (apt) → đếm gói bảo mật', () => {
    const r = fleetRisk([{ updates: [u('openssl'), u('acl', null, false)] }])
    expect(r.basis).toBe('package')
    expect(r.total).toBe(1)
    expect(r.bySeverity.unknown).toBe(1)
  })

  test('gói cốt lõi: mỗi họ một gói, theo thứ tự kernel → glibc → openssl, rồi lấp bằng mức cao', () => {
    const ups = [u('zlib', 'critical'), u('openssl-libs', 'important'), u('openssl', 'important'), u('kernel-core', 'moderate'), u('kernel', 'moderate'), u('acl', null, false), u('glibc', 'low')]
    expect(keyPackages(ups).map((x) => x.name)).toEqual(['kernel', 'glibc', 'openssl', 'zlib'])
    expect(keyPackages(ups, 2).map((x) => x.name)).toEqual(['kernel', 'glibc'])
    expect(keyPackages([u('acl', null, false)])).toEqual([])
  })

  test('summarizeFleet đếm tổng số gói trên các máy quét được', () => {
    expect(summarizeFleet([{ updates: [u('a'), u('b')] }, { updates: [u('c')] }, { updates: [u('x')], error: 'e' }]).packages).toBe(3)
  })
})

describe('scanCounts — số liệu lưu vào lịch sử quét', () => {
  test('khớp với summarizeFleet + fleetRisk, máy lỗi không tính vào gói/CVE', () => {
    const rows = [
      {
        updates: [{ name: 'openssl', current: null, candidate: '2', security: true, severity: 'critical' as const }],
        vulns: [{ id: 'CVE-1', severity: 'critical' as const, packages: [] }, { id: 'CVE-2', severity: 'low' as const, packages: [] }]
      },
      { updates: [], error: 'mất kết nối' }
    ]
    expect(scanCounts(rows)).toEqual({
      hosts: 2,
      failed: 1,
      needPatch: 1,
      packages: 1,
      securityPackages: 1,
      critical: 1,
      important: 0,
      moderate: 0,
      low: 1
    })
  })
})

describe('so sánh hai lần quét + báo cáo', () => {
  const vuln = (id: string, severity: 'critical' | 'low' = 'critical') => ({ id, severity, packages: [{ name: 'openssl', fixed: '2' }] })
  const row = (hostId: string, ids: string[], over: Partial<HostUpdatesDto> = {}): HostUpdatesDto => ({
    hostId,
    manager: 'dnf',
    updates: [{ name: 'openssl', current: '1', candidate: '2', security: true, severity: 'critical' }],
    vulns: ids.map((i) => vuln(i)),
    ...over
  })

  test('CVE mới / đã vá / còn nguyên, tính theo từng máy', () => {
    const d = diffScans([row('h1', ['CVE-1', 'CVE-2']), row('h2', ['CVE-1'])], [row('h1', ['CVE-2', 'CVE-3']), row('h2', ['CVE-1'])])
    expect(d.added.map((i) => `${i.hostId}:${i.id}`)).toEqual(['h1:CVE-3'])
    expect(d.fixed.map((i) => `${i.hostId}:${i.id}`)).toEqual(['h1:CVE-1'])
    expect(d.remaining).toBe(2)
    expect(d.compared).toEqual(['h1', 'h2'])
  })

  test('máy lỗi ở một lần quét KHÔNG bị tính là "đã vá hết"', () => {
    const d = diffScans([row('h1', ['CVE-1'])], [{ hostId: 'h1', manager: 'unknown', updates: [], error: 'mất kết nối' }])
    expect(d.fixed).toEqual([])
    expect(d.skipped).toEqual([{ hostId: 'h1', reason: 'error-new' }])
  })

  test('máy chỉ có ở một lần quét thì được liệt kê là bỏ qua', () => {
    const d = diffScans([row('a', ['CVE-1'])], [row('b', ['CVE-1'])])
    expect(d.skipped.map((s) => s.reason).sort()).toEqual(['only-new', 'only-old'])
    expect(d.compared).toEqual([])
  })

  test('apt (không có CVE) so theo gói bảo mật', () => {
    const apt = (names: string[]): HostUpdatesDto => ({ hostId: 'h', manager: 'apt', updates: names.map((name) => ({ name, current: null, candidate: '2', security: true })) })
    const d = diffScans([apt(['a', 'b'])], [apt(['b', 'c'])])
    expect(d.added.map((i) => i.id)).toEqual(['c'])
    expect(d.fixed.map((i) => i.id)).toEqual(['a'])
  })

  test('mục gấp xếp trước', () => {
    const o = row('h', [])
    const n = row('h', [], { vulns: [vuln('CVE-9', 'low'), vuln('CVE-1', 'critical')] })
    expect(diffScans([o], [n]).added.map((i) => i.id)).toEqual(['CVE-1', 'CVE-9'])
  })

  test('CSV: đủ máy (cả máy sạch, máy lỗi) và chặn công thức Excel', () => {
    const csv = scanToCsv(
      [row('h1', ['CVE-1']), { hostId: 'h2', manager: 'dnf', updates: [] }, { hostId: 'h3', manager: 'unknown', updates: [], error: 'x,y' }],
      (id) => (id === 'h1' ? '=cmd|calc' : id)
    )
    const lines = csv.trim().split('\r\n')
    expect(lines[0]).toBe('host,status,severity,id,kind,package,installed,fixed')
    expect(lines[1]).toBe("'=cmd|calc,vulnerable,Critical,CVE-1,cve,openssl,1,2")
    expect(lines[2]).toContain('h2,up-to-date')
    expect(lines[3]).toBe('h3,error,,,,,,"x,y"')
  })

  describe('báo cáo gửi đi (HTML/Markdown)', () => {
    const tr = (k: string, p?: Record<string, string | number>): string => (p ? `${k}${JSON.stringify(p)}` : k)
    const at = Date.UTC(2026, 11, 22, 9, 42)
    const many = Array.from({ length: 20 }, (_, i) => `CVE-${i}`)
    const rows: HostUpdatesDto[] = [row('app|01', many), { hostId: 'h2', manager: 'unknown', updates: [], error: 'timeout' }, { hostId: 'h3', manager: 'dnf', updates: [] }]

    test('mô hình: mã báo cáo, số tổng, máy lỗi/sạch xếp sau máy cần vá, cắt top 10', () => {
      const m = buildReportModel({ rows, labelOf: (id) => id, generatedAt: at })
      expect(m.reportId).toBe('RPT-20261222-0942')
      expect(m.single).toBe(false)
      expect(m.hosts.map((h) => h.hostId)).toEqual(['app|01', 'h2', 'h3'])
      expect(m.hosts[0]!.top).toHaveLength(10)
      expect(m.hosts[0]!.topTotal).toBe(20)
      expect(m.risk.bySeverity.critical).toBe(20)
      expect(m.overall).toBe('critical')
    })

    test('Markdown: bảng đủ cột, escape |, ghi chú còn lại', () => {
      const m = buildReportModel({ rows, labelOf: (id) => id, generatedAt: at, descriptions: { 'app|01': { 'CVE-0': 'a | b\nc' } } })
      const md = reportToMarkdown(m, tr)
      expect(md).toContain('# pkg.rpt.title')
      expect(md).toContain('RPT-20261222-0942')
      expect(md).toContain('## app\\|01')
      expect(md).toContain('a \\| b c')
      expect(md).toContain('pkg.rpt.moreItems{"n":10}')
      expect(md).toContain('pkg.rpt.hostStatus.error')
    })

    test('HTML: tự đứng riêng (không script, không tải ngoài) và escape chuỗi từ máy remote', () => {
      const evil = '<img src=x onerror=alert(1)>'
      const r: HostUpdatesDto[] = [row('h1', ['CVE-1'])]
      const m = buildReportModel({ rows: r, labelOf: () => evil, generatedAt: at, descriptions: { h1: { 'CVE-1': '<script>alert(2)</script>' } } })
      const html = reportToHtml(m, tr)
      expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(html).not.toMatch(/<script/i)
      expect(html).not.toContain(evil)
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
      expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;')
      expect(html).not.toMatch(/(src|href)=["']https?:/i)
      expect(m.single).toBe(true)
    })

    test('quét sạch: trạng thái clean, không khuyến nghị gấp', () => {
      const m = buildReportModel({ rows: [{ hostId: 'h3', manager: 'dnf', updates: [] }], labelOf: (id) => id, generatedAt: at })
      expect(m.overall).toBe('clean')
      expect(reportToMarkdown(m, tr)).toContain('pkg.rpt.next.none')
    })
  })
})
