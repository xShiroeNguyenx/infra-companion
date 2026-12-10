import { classifySetupCommand, splitSetupCommand } from '@infra/shared'
import { describe, expect, it } from 'vitest'

const hazards = (command: string): string[] => classifySetupCommand(command).hazards

describe('classifySetupCommand — lệnh cài đặt thường không bị gắn nhãn', () => {
  it.each([
    'dnf install -y nginx',
    'dnf -y update',
    'systemctl enable --now nginx',
    'systemctl restart nginx',
    'firewall-cmd --permanent --add-port=443/tcp && firewall-cmd --reload',
    'firewall-cmd --permanent --add-service=https',
    'iptables -L -n',
    'curl -fsSLO https://example.com/app.tar.gz',
    'rm -rf ./build',
    'rm -f /etc/nginx/conf.d/default.conf',
    "echo 'xin chào' > /tmp/hello.txt",
    'git clone https://example.com/repo.git /srv/app',
    'useradd -r -s /sbin/nologin tomcat'
  ])('%s', (command) => {
    const verdict = classifySetupCommand(command)
    expect(verdict.blocked).toBeNull()
    expect(verdict.hazards).toEqual([])
  })
})

describe('classifySetupCommand — có thể làm mất kết nối', () => {
  it.each([
    'systemctl restart sshd',
    'sudo systemctl stop sshd.service',
    'systemctl enable --now firewalld',
    "sed -i 's/^#Port 22/Port 2222/' /etc/ssh/sshd_config",
    'echo "PasswordAuthentication no" >> /etc/ssh/sshd_config.d/10-hardening.conf',
    'reboot',
    'sudo shutdown -r now',
    'systemctl reboot',
    'iptables -P INPUT DROP',
    'ufw enable',
    'firewall-cmd --set-default-zone=drop',
    'firewall-cmd --permanent --remove-service=ssh',
    'nmcli con down eth0',
    'ip link set eth0 down',
    'passwd deploy',
    'usermod -L deploy',
    'pkill sshd'
  ])('%s', (command) => {
    expect(hazards(command)).toContain('lockout')
  })
})

describe('classifySetupCommand — chạy script tải từ mạng', () => {
  it.each([
    'curl -fsSL https://get.example.com | sh',
    'curl -fsSL https://get.example.com | sudo bash -s -- --version 2',
    'wget -qO- https://example.com/install.sh | bash',
    'bash <(curl -s https://example.com/i.sh)',
    'curl https://example.com/x.py | python3'
  ])('%s', (command) => {
    expect(hazards(command)).toContain('remote-script')
  })
})

describe('classifySetupCommand — phá dữ liệu', () => {
  it.each([
    'rm -rf /var/lib/mysql',
    'rm -r -f /opt/old',
    'rm --recursive --force /srv/data',
    'mkfs.xfs /dev/vdb',
    'dd if=/dev/zero of=/dev/vdb bs=1M count=10',
    'wipefs -a /dev/vdb',
    'mysql -e "DROP DATABASE app"',
    'chmod -R 777 /var'
  ])('%s', (command) => {
    expect(hazards(command)).toContain('destructive')
  })
})

describe('classifySetupCommand — chặn cứng', () => {
  it.each(['rm -rf /', 'sudo rm -fr /*', 'rm -rf --no-preserve-root /', 'chmod -R 777 /', 'chown -R deploy /', ':(){ :|:& };:', 'ls; rm -rf /'])(
    '%s',
    (command) => {
      expect(classifySetupCommand(command).blocked).not.toBeNull()
    }
  )
})

describe('classifySetupCommand — thứ hiện ra khác thứ chạy', () => {
  it('ký tự vô hình', () => {
    expect(hazards(`ls${String.fromCharCode(0x200b)} -la`)).toContain('hidden-chars')
  })
  it('xuống dòng giữa lệnh', () => {
    expect(hazards('echo ok\nrm -rf /tmp/x')).toContain('hidden-chars')
  })
  it('chữ Cyrillic trong tên lệnh', () => {
    expect(hazards(`r${String.fromCharCode(0x043c)} -rf /tmp/x`)).toContain('hidden-chars')
  })
  it('chữ tiếng Việt trong THAM SỐ thì không sao', () => {
    expect(hazards("echo 'Cài đặt xong'")).toEqual([])
  })
})

describe('classifySetupCommand — chứa bí mật', () => {
  it('mật khẩu MySQL trên dòng lệnh', () => {
    expect(hazards('mysql -uroot -pS3cretValue -e "select 1"')).toContain('secret')
  })
})

describe('splitSetupCommand', () => {
  it('tách theo ; && || | nhưng giữ nguyên trong nháy', () => {
    expect(splitSetupCommand(`echo "a; b" && ls -la | wc -l; echo 'x|y'`)).toEqual([
      ['echo', 'a; b'],
      ['ls', '-la'],
      ['wc', '-l'],
      ['echo', 'x|y']
    ])
  })
})
