import { describe, expect, it } from 'vitest'
import { isReadOnlyCommand } from '../ai/readonlyGuard'
import { classifyMcpCommand, splitShellCommands } from './commandPolicy'

const level = (command: string): string => classifyMcpCommand(command).level

describe('classifyMcpCommand — tự chạy', () => {
  it.each([
    'uptime',
    'df -h',
    'free -m',
    'cat /var/log/nginx/error.log',
    'tail -n 200 /var/log/syslog',
    'tail -n 50 /var/log/nginx/*.log',
    'ls -la /var/www',
    'ps aux',
    'ps -ef',
    'ps -u deploy -o pid,etime,cmd',
    'ss -tlnp',
    'journalctl -u nginx --no-pager -n 100',
    'systemctl status nginx',
    'systemctl list-units --failed',
    'docker ps -a',
    'docker logs --tail 100 web',
    'kubectl get pods -A',
    'git log --oneline -5',
    'nginx -t',
    'php -v',
    'node --version',
    'date',
    'date +%s',
    'hostname',
    'hostname -f',
    'ip addr show',
    'top -b -n 1',
    'find /var/www -name index.php -mtime -1',
    'sudo tail -n 20 /var/log/messages',
    'sudo -n -u deploy ls /var/www',
    'timeout 5 ping -c 3 localhost',
    'LC_ALL=C sort /var/log/app.log',
    'uptime; free -m && df -h',
    'cat /var/log/app.log 2>/dev/null',
    'df -h 2>&1'
  ])('%s', (command) => {
    expect(classifyMcpCommand(command)).toEqual({ level: 'auto' })
  })

  it('dấu | và ; nằm trong nháy không cắt lệnh', () => {
    expect(level("grep -E 'error|warn;fatal' /var/log/app.log | tail -n 20")).toBe('auto')
    expect(splitShellCommands("grep 'a|b' f | wc -l").commands.map((words) => words.map((word) => word.text))).toEqual([
      ['grep', 'a|b', 'f'],
      ['wc', '-l']
    ])
  })

  it('wildcard trong nháy là mẫu của lệnh, không phải của shell', () => {
    expect(level("find /var/www -name '*.php'")).toBe('auto')
    expect(level("grep 'time.*out' /var/log/app.log")).toBe('auto')
  })

  it('grep -r chỉ tự chạy dưới /var/log', () => {
    expect(level('grep -rn timeout /var/log/nginx')).toBe('auto')
    expect(level('grep -rn timeout /etc')).toBe('approval')
    expect(level('grep -r timeout')).toBe('approval')
  })
})

describe('classifyMcpCommand — phải hỏi', () => {
  it.each([
    // trình thông dịch / chạy lệnh tuỳ ý — bộ lọc gốc để lọt hết
    "bash -c 'reboot'",
    'sh script.sh',
    'python3 -c "import os"',
    "awk 'BEGIN{system(\"id\")}' /dev/null",
    "sed -n '1,5p' /var/log/app.log",
    'ls /tmp | xargs cat',
    'env',
    'printenv',
    'ssh app-02 uptime',
    // client DB
    "mysql -e 'DROP DATABASE app'",
    'psql -c "select 1"',
    'redis-cli FLUSHALL',
    // tham số đổi trạng thái của lệnh "đọc"
    'ip link set eth0 down',
    'date -s 2020-01-01',
    'hostname new-name',
    'dmesg -C',
    'journalctl --vacuum-time=1s',
    'sort -o /etc/hosts /tmp/x',
    'uniq /tmp/a /etc/cron.d/x',
    'ss -K dst 10.20.30.40',
    // lệnh con mà bộ lọc gốc cho qua nhưng có nhánh ghi / in bí mật
    'docker network ls',
    'kubectl config view',
    'git branch -a',
    'git config --global user.name x',
    'nginx -s reload',
    'nginx',
    'top',
    // phép mở rộng của shell mà ở đây không theo được
    'cat $HOME/notes.txt',
    'cat "$(ls /tmp)"',
    'echo `id`',
    'cat /etc/sha\\dow',
    'cat /etc/{hosts,resolv.conf}',
    'cat < /etc/hosts',
    '(cd /tmp; ls)',
    'cat /etc/host*',
    'cat /var/log/../../etc/host*',
    'FOO=bar ls',
    'LD_PRELOAD=/tmp/x.so ls',
    'sudo -i',
    'sudo -e /etc/hosts',
    // chương trình lạ
    'curl http://example.com',
    '/tmp/tool --version',
    'certbot -v',
    'ps auxe',
    "echo 'abc"
  ])('%s', (command) => {
    expect(classifyMcpCommand(command)).toMatchObject({ level: 'approval', reason: { code: expect.any(String) } })
  })

  it('đọc file nhạy cảm luôn phải hỏi, kể cả khi lệnh là lệnh đọc quen thuộc', () => {
    for (const command of [
      'cat /etc/shadow',
      'sudo cat /etc/shadow',
      'cat /etc/sha"dow"',
      "cat /etc/sha''dow",
      'cd /etc && cat shadow',
      'cat ~/.ssh/id_ed25519',
      'ls ~/.ssh',
      'cat /var/www/app/.env',
      'cat /var/www/app/.env.production',
      'cat /etc/ssl/private/site.key',
      'cat ~/.aws/credentials',
      'cat /root/.my.cnf',
      'cat /var/www/html/wp-config.php',
      'tail ~/.bash_history',
      'cat /proc/1/environ',
      'kubectl get secret app -o yaml',
      'systemctl show-environment',
      'getent shadow',
      'grep password /etc/app/config.yml'
    ]) {
      expect(level(command), command).toBe('approval')
    }
  })
})

describe('classifyMcpCommand — lý do dạng mã (hộp duyệt dịch theo ngôn ngữ của app)', () => {
  it.each([
    ["bash -c 'reboot'", { code: 'interpreter', name: 'bash' }],
    ['psql -c "select 1"', { code: 'db-client', name: 'psql' }],
    ['printenv', { code: 'prints-secrets', name: 'printenv' }],
    ['ip link set eth0 down', { code: 'state-change', name: 'ip', arg: 'set' }],
    ['docker network ls', { code: 'subcommand', name: 'docker' }],
    ['nginx -s reload', { code: 'flags-only', name: 'nginx' }],
    ['top', { code: 'top-batch', name: 'top' }],
    ['cat $HOME/notes.txt', { code: 'shell-vars' }],
    ['cat /etc/{hosts,resolv.conf}', { code: 'shell-syntax' }],
    ["echo 'abc", { code: 'unclosed-quote' }],
    ['cat /etc/host*', { code: 'wildcard', arg: '/etc/host*' }],
    ['FOO=bar ls', { code: 'prefix' }],
    ['curl http://example.com', { code: 'unknown-command', name: 'curl' }],
    ['ps auxe', { code: 'ps-env' }],
    ['uniq /tmp/a /etc/cron.d/x', { code: 'uniq-output' }],
    ['grep -r timeout /etc', { code: 'grep-recursive' }],
    ['uptime\nls', { code: 'multiline' }],
    ['cat /etc/shadow', { code: 'sensitive', what: 'system-passwords' }],
    ['cat ~/.ssh/id_ed25519', { code: 'sensitive', what: 'ssh-keys' }],
    ['systemctl show-environment', { code: 'sensitive', what: 'systemd-env' }]
  ])('%s', (command, reason) => {
    expect(classifyMcpCommand(command)).toEqual({ level: 'approval', reason })
  })
})

describe('classifyMcpCommand — chặn', () => {
  it.each([
    '',
    'rm -rf /var/www',
    'systemctl restart nginx',
    'echo x > /etc/hosts',
    'cat a | tee /etc/hosts',
    'docker rm -f web',
    'docker exec web id',
    'kubectl delete pod web',
    'apt-get install -y nginx',
    'sudo reboot',
    'find / -name x -delete',
    'timeout 5 rm -rf /tmp/x',
    'uptime; rm -f /tmp/x'
  ])('%s', (command) => {
    expect(classifyMcpCommand(command)).toMatchObject({ level: 'blocked', reason: expect.any(String) })
  })
})

describe('isReadOnlyCommand — wrapper timeout', () => {
  it('bóc `timeout N` để thấy lệnh thật đứng sau', () => {
    expect(isReadOnlyCommand('timeout 5 rm -rf /tmp/x').ok).toBe(false)
    expect(isReadOnlyCommand('timeout -s KILL 5 systemctl restart nginx').ok).toBe(false)
    expect(isReadOnlyCommand('timeout 5 df -h').ok).toBe(true)
  })
})
