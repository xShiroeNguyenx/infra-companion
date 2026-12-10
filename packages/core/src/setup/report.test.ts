import {
  diffSetupSnapshots,
  parseSetupSnapshot,
  renderSetupReport,
  setupReportFileName,
  setupReportFolderName,
  type SetupSessionDto
} from '@infra/shared'
import { describe, expect, it } from 'vitest'

const T0 = new Date(2026, 11, 10, 14, 5, 0).getTime()

function session(partial: Partial<SetupSessionDto> = {}): SetupSessionDto {
  return {
    id: 's1',
    hostId: 'h1',
    hostLabel: 'app-01',
    status: 'finished',
    approvalMode: 'each',
    request: 'Cài Nginx\nMở cổng 443',
    startedAt: T0,
    expiresAt: T0 + 7_200_000,
    endedAt: T0 + 35 * 60_000,
    os: { id: 'almalinux', name: 'AlmaLinux 9.4 (Seafoam Ocelot)', version: '9.4' },
    jobTimeoutMinutes: 30,
    plan: { status: 'recorded', steps: [{ title: 'Cài Nginx', commands: ['dnf install -y nginx'] }, { title: 'Kiểm tra', commands: ['curl -sI http://127.0.0.1'] }] },
    jobs: [
      {
        id: 'j1',
        seq: 1,
        step: 0,
        planIndex: 0,
        command: 'dnf install -y nginx',
        hazards: [],
        status: 'done',
        approvedBy: 'user',
        requestedAt: T0 + 60_000,
        startedAt: T0 + 61_000,
        endedAt: T0 + 89_000,
        exitCode: 0,
        lines: 40,
        timeoutMinutes: 30
      },
      {
        id: 'j2',
        seq: 2,
        step: 1,
        planIndex: 0,
        command: "grep -c 'a|b' /etc/x",
        editedCommand: "grep -c 'a|b' /etc/y",
        hazards: [],
        status: 'failed',
        approvedBy: 'user',
        requestedAt: T0 + 120_000,
        startedAt: T0 + 121_000,
        endedAt: T0 + 122_000,
        exitCode: 2,
        lines: 1,
        timeoutMinutes: 30,
        detail: 'exit 2'
      },
      {
        id: 'j3',
        seq: 3,
        step: null,
        planIndex: null,
        command: 'echo ```',
        hazards: [],
        status: 'denied',
        approvedBy: null,
        requestedAt: T0 + 200_000,
        lines: 0,
        timeoutMinutes: 30
      }
    ],
    changedFiles: ['/etc/nginx/nginx.conf'],
    watching: true,
    rejectedClients: [],
    secrets: [],
    agentClient: 'claude-code',
    agentSummary: 'Đã cài **Nginx**.',
    ...partial
  }
}

const BEFORE = parseSetupSnapshot('@@RPM\nbash\t(none):5.1.8-9.el9\n@@SVC\n@@PORTS\n@@USERS\nroot:x:0:0::/root:/bin/bash\n@@END')
const AFTER = parseSetupSnapshot(
  '@@RPM\nbash\t(none):5.1.8-9.el9\nnginx\t2:1.20.1-14.el9\n@@SVC\nnginx.service enabled disabled\n@@PORTS\ntcp LISTEN 0 511 0.0.0.0:443 0.0.0.0:*\n@@USERS\nroot:x:0:0::/root:/bin/bash\nnginx:x:991:991::/var/lib/nginx:/sbin/nologin\n@@END'
)

describe('renderSetupReport', () => {
  const text = renderSetupReport({
    lang: 'vi',
    appVersion: 'v0.10.0',
    session: session(),
    diff: diffSetupSnapshots(BEFORE, AFTER),
    failedTails: { j2: ['grep: /etc/y: No such file or directory'] }
  })

  it('tiêu đề, bảng tổng quan, yêu cầu dạng trích dẫn', () => {
    expect(text).toContain('# Biên bản cài đặt: app-01')
    expect(text).toContain('| Máy | app-01 (AlmaLinux 9.4 (Seafoam Ocelot)) |')
    expect(text).toContain('| Bắt đầu | 2026-12-10 14:05:00 |')
    expect(text).toContain('(35 phút 00 giây)')
    expect(text).toContain('| Lệnh | 2 đã chạy · 1 lỗi · 1 bị từ chối |')
    expect(text).toContain('> Cài Nginx\n> Mở cổng 443')
  })

  it('phần agent viết được ghi rõ là của agent', () => {
    expect(text).toContain('_Phần này do agent viết._\n\nĐã cài **Nginx**.')
  })

  it('phần app tự đo: gói, dịch vụ, cổng, user, file', () => {
    expect(text).toContain('| nginx | 2:1.20.1-14.el9 |')
    expect(text).toContain('- Bật mới: `nginx.service`')
    expect(text).toContain('- Mở mới: `tcp 0.0.0.0:443`')
    expect(text).toContain('`nginx` (uid 991)')
    expect(text).toContain('- `/etc/nginx/nginx.conf`')
  })

  it('kế hoạch và từng lệnh, có lệnh đã sửa và output lệnh lỗi', () => {
    expect(text).toContain('1. ✅ Cài Nginx (1/1) — xong')
    expect(text).toContain('2. ❌ Kiểm tra (0/1) — lỗi')
    expect(text).toContain("```bash\ngrep -c 'a|b' /etc/y\n```")
    expect(text).toContain('_Bạn đã sửa lệnh trước khi duyệt. Lệnh agent gửi:_')
    expect(text).toContain('grep: /etc/y: No such file or directory')
  })

  it('lệnh chứa ``` vẫn nằm trọn trong khối code', () => {
    expect(text).toContain('````bash\necho ```\n````')
  })

  it('không chụp được hiện trạng sau → nói rõ, không bịa', () => {
    const noDiff = renderSetupReport({ lang: 'vi', appVersion: 'v0.10.0', session: session(), diff: null, failedTails: {} })
    expect(noDiff).toContain('Không chụp được hiện trạng máy sau phiên')
  })

  it('đủ 3 ngôn ngữ', () => {
    for (const [lang, title] of [
      ['en', '# Setup report: app-01'],
      ['ja', '# セットアップ記録: app-01']
    ] as const) {
      expect(renderSetupReport({ lang, appVersion: 'v0.10.0', session: session(), diff: null, failedTails: {} })).toContain(title)
    }
  })
})

describe('tên file / thư mục biên bản', () => {
  it('tên file theo giờ địa phương', () => {
    expect(setupReportFileName(T0)).toBe('2026-12-10_14-05.md')
  })

  it('nhãn host có ký tự Windows cấm', () => {
    expect(setupReportFolderName('web:01 / prod?')).toBe('web_01 _ prod_')
    expect(setupReportFolderName('...')).toBe('host')
  })
})
