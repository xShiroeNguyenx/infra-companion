import {
  diffSetupSnapshots,
  parseChangedFiles,
  parseRootProbe,
  parseSetupSnapshot,
  setupChangedFilesCommand,
  setupMarkerPath,
  SETUP_SNAPSHOT_COMMAND
} from '@infra/shared'
import { describe, expect, it } from 'vitest'

const OS = ['NAME="AlmaLinux"', 'VERSION="9.4 (Seafoam Ocelot)"', 'ID="almalinux"', 'VERSION_ID="9.4"', 'PRETTY_NAME="AlmaLinux 9.4 (Seafoam Ocelot)"']

function snapshot(parts: { rpm?: string[]; dpkg?: string[]; svc?: string[]; ports?: string[]; users?: string[] }): string {
  return [
    '@@OS',
    ...OS,
    '@@RPM',
    ...(parts.rpm ?? []),
    '@@DPKG',
    ...(parts.dpkg ?? []),
    '@@SVC',
    ...(parts.svc ?? []),
    '@@PORTS',
    ...(parts.ports ?? []),
    '@@USERS',
    ...(parts.users ?? []),
    '@@END'
  ].join('\n')
}

const BEFORE = snapshot({
  rpm: ['bash\t(none):5.1.8-9.el9', 'openssl\t1:3.0.7-27.el9', 'curl\t(none):7.76.1-29.el9'],
  svc: ['sshd.service                 enabled enabled', 'crond.service enabled enabled'],
  ports: ['tcp   LISTEN 0      128          0.0.0.0:22        0.0.0.0:*', 'udp   UNCONN 0      0          127.0.0.1:323       0.0.0.0:*'],
  users: ['root:x:0:0:root:/root:/bin/bash', 'deploy:x:1000:1000::/home/deploy:/bin/bash']
})

const AFTER = snapshot({
  rpm: [
    'bash\t(none):5.1.8-9.el9',
    'openssl\t1:3.0.8-1.el9',
    'nginx\t2:1.20.1-14.el9',
    'nginx-core\t2:1.20.1-14.el9',
    'git\t(none):2.43.5-1.el9'
  ],
  svc: ['sshd.service enabled enabled', 'crond.service enabled enabled', 'nginx.service enabled disabled', 'mysqld.service enabled disabled'],
  ports: [
    'tcp   LISTEN 0      128          0.0.0.0:22        0.0.0.0:*',
    'tcp   LISTEN 0      511          0.0.0.0:443       0.0.0.0:*',
    'tcp   LISTEN 0      70                 *:33060           *:*'
  ],
  users: ['root:x:0:0:root:/root:/bin/bash', 'deploy:x:1000:1000::/home/deploy:/bin/bash', 'nginx:x:991:991:Nginx web server:/var/lib/nginx:/sbin/nologin']
})

describe('parseSetupSnapshot — UDP ports', () => {
  it('bỏ cổng UDP trong dải cổng tạm (socket client của tiến trình khác), giữ cổng dịch vụ và WireGuard', () => {
    const snap = parseSetupSnapshot(
      snapshot({
        ports: [
          'udp   UNCONN 0      0            0.0.0.0:40000     0.0.0.0:*',
          'udp   UNCONN 0      0               [::]:60999        [::]:*',
          'udp   UNCONN 0      0            0.0.0.0:51820     0.0.0.0:*',
          'udp   UNCONN 0      0          127.0.0.1:323       0.0.0.0:*',
          'udp   UNCONN 0      0            0.0.0.0:61000     0.0.0.0:*',
          'tcp   LISTEN 0      128          0.0.0.0:40001     0.0.0.0:*'
        ]
      })
    )
    expect([...snap.ports].sort()).toEqual(['tcp 0.0.0.0:40001', 'udp 0.0.0.0:51820', 'udp 0.0.0.0:61000', 'udp 127.0.0.1:323'])
  })
})

describe('parseSetupSnapshot', () => {
  it('đọc hệ điều hành, gói rpm (bỏ epoch rỗng), dịch vụ, cổng, user', () => {
    const snap = parseSetupSnapshot(AFTER)
    expect(snap.os).toEqual({ id: 'almalinux', name: 'AlmaLinux 9.4 (Seafoam Ocelot)', version: '9.4' })
    expect(snap.packageManager).toBe('rpm')
    expect(snap.packages.get('bash')).toBe('5.1.8-9.el9')
    expect(snap.packages.get('nginx')).toBe('2:1.20.1-14.el9')
    expect(snap.services.has('nginx.service')).toBe(true)
    expect([...snap.ports]).toContain('tcp 0.0.0.0:443')
    expect(snap.users.get('nginx')).toBe(991)
  })

  it('máy Debian/Ubuntu: dùng dpkg, bỏ gói đã gỡ còn cấu hình (phiên bản rỗng)', () => {
    const snap = parseSetupSnapshot(snapshot({ dpkg: ['nginx\t1.24.0-2ubuntu7', 'libc6:amd64\t2.39-0ubuntu8', 'oldpkg\t'] }))
    expect(snap.packageManager).toBe('dpkg')
    expect([...snap.packages.keys()].sort()).toEqual(['libc6', 'nginx'])
  })

  it('kết dòng CRLF và output rỗng không làm hỏng', () => {
    expect(parseSetupSnapshot(AFTER.replace(/\n/g, '\r\n')).packages.size).toBe(5)
    const empty = parseSetupSnapshot('')
    expect(empty.os).toBeNull()
    expect(empty.packageManager).toBeNull()
  })

  it('lệnh chụp không dùng $ (đi qua host có login script)', () => {
    expect(SETUP_SNAPSHOT_COMMAND).not.toContain('$')
    expect(setupChangedFilesCommand('/var/tmp/x.mark')).not.toContain('$')
  })
})

describe('diffSetupSnapshots', () => {
  it('gói mới cài / nâng cấp / gỡ, dịch vụ bật mới, cổng mở mới, user mới', () => {
    const diff = diffSetupSnapshots(parseSetupSnapshot(BEFORE), parseSetupSnapshot(AFTER))
    expect(diff.installed.map((pkg) => pkg.name)).toEqual(['git', 'nginx', 'nginx-core'])
    expect(diff.upgraded).toEqual([{ name: 'openssl', from: '1:3.0.7-27.el9', to: '1:3.0.8-1.el9' }])
    expect(diff.removed).toEqual([{ name: 'curl', version: '7.76.1-29.el9' }])
    expect(diff.servicesEnabled).toEqual(['mysqld.service', 'nginx.service'])
    expect(diff.servicesDisabled).toEqual([])
    expect(diff.portsOpened).toEqual(['tcp *:33060', 'tcp 0.0.0.0:443'])
    expect(diff.portsClosed).toEqual(['udp 127.0.0.1:323'])
    expect(diff.usersAdded).toEqual([{ name: 'nginx', uid: 991 }])
  })
})

describe('file cấu hình đã sửa', () => {
  const marker = setupMarkerPath('3f2a9c1b-77aa-4e10-9d55-0b1c2d3e4f50')

  it('đường dẫn tệp mốc chỉ có chữ thường và số', () => {
    expect(marker).toMatch(/^\/var\/tmp\/infra-companion-setup-[a-z0-9]+\.mark$/)
  })

  it('bỏ tệp mốc, lịch sử shell, cache tự sinh; sắp xếp và bỏ trùng', () => {
    const text = [
      '/etc/nginx/nginx.conf',
      marker,
      '/root/.bash_history',
      '/etc/ld.so.cache',
      '/etc/my.cnf.d/server.cnf',
      '/etc/nginx/nginx.conf',
      '/home/deploy/.cache/pip/x',
      'find: ‘/var/www’: No such file or directory'
    ].join('\n')
    expect(parseChangedFiles(text, marker)).toEqual(['/etc/my.cnf.d/server.cnf', '/etc/nginx/nginx.conf'])
  })

  it('server đang chạy: bỏ session, log, cache của ứng dụng; giữ file cấu hình trong thư mục ứng dụng', () => {
    const text = [
      // Laravel ghi session thành file mang đúng session id — không bao giờ được vào biên bản
      '/home/deploy/app/storage/framework/sessions/' + 'x'.repeat(40),
      '/home/deploy/app/storage/logs/laravel-2026-01-01.log',
      '/home/deploy/app/storage/logs/worker/2026-01-01/worker.log',
      '/var/www/site/cache/page-1.html',
      '/opt/app/node_modules/left-pad/package.json',
      '/srv/app/uploads/avatar.png',
      '/home/deploy/app/public/index.php',
      '/home/deploy/.mysql_history',
      '/root/.npm/_cacache/index-v5/aa',
      '/var/www/site/tmp/x.json',
      // cấu hình thật trong thư mục ứng dụng
      '/home/deploy/app/.env',
      '/home/deploy/app/config/app.php',
      '/home/deploy/.ssh/authorized_keys',
      '/opt/tomcat/conf/server.xml',
      '/var/www/site/.htaccess',
      '/srv/app/docker-compose.yml',
      // ngoài thư mục ứng dụng: giữ như cũ
      '/etc/httpd/conf.d/ssl.conf',
      '/usr/local/bin/composer',
      '/root/.my.cnf'
    ].join('\n')
    expect(parseChangedFiles(text, marker)).toEqual([
      '/etc/httpd/conf.d/ssl.conf',
      '/home/deploy/.ssh/authorized_keys',
      '/home/deploy/app/.env',
      '/home/deploy/app/config/app.php',
      '/opt/tomcat/conf/server.xml',
      '/root/.my.cnf',
      '/srv/app/docker-compose.yml',
      '/usr/local/bin/composer',
      '/var/www/site/.htaccess'
    ])
  })
})

describe('parseRootProbe', () => {
  it('root sẵn', () => {
    expect(parseRootProbe('0\n')).toEqual({ uid: 0, sudoNoPassword: false })
  })
  it('user thường có sudo không mật khẩu', () => {
    expect(parseRootProbe('1000\nsudo-nopasswd-ok\n')).toEqual({ uid: 1000, sudoNoPassword: true })
  })
  it('output lạ', () => {
    expect(parseRootProbe('Last login: Mon\n')).toEqual({ uid: null, sudoNoPassword: false })
  })
})
