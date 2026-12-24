import { describe, expect, it } from 'vitest'
import { CONN_SCAN_COMMAND, CONN_SCAN_MAX_LINES, connScanCommand, normalizeIp, parseConnScan, parseSocketLine, splitHostPort } from './connScan'

/** Ghép output giống lệnh thật: các mục cách nhau bằng dòng `@@tên`. */
function out(parts: { ip?: string; ss?: string[]; web?: string[]; webtotal?: string; tw?: string[]; banner?: string }): string {
  return [
    parts.banner ?? '',
    '@@ip',
    parts.ip ?? '',
    '@@ss',
    ...(parts.ss ?? []),
    '@@web',
    ...(parts.web ?? []),
    '@@webtotal',
    parts.webtotal ?? '0',
    '@@tw',
    ...(parts.tw ?? []),
    '@@end'
  ].join('\n')
}

describe('CONN_SCAN_COMMAND', () => {
  it('đi được qua login script: không awk, không $, không $(...), không heredoc', () => {
    expect(CONN_SCAN_COMMAND).not.toMatch(/\$/)
    expect(CONN_SCAN_COMMAND).not.toMatch(/\bawk\b/)
    expect(CONN_SCAN_COMMAND).not.toMatch(/<</)
    expect(CONN_SCAN_COMMAND).not.toMatch(/'/) // chỉ nháy kép, như lệnh đo của Monitoring
  })

  it('chỉ ĐỌC: không có lệnh nào ghi hay đổi trạng thái máy', () => {
    expect(CONN_SCAN_COMMAND).not.toMatch(/\b(rm|kill|tee|dd|mv|cp|chmod|chown|systemctl|service|iptables)\b/)
    expect(CONN_SCAN_COMMAND).not.toMatch(/>\s*\/(?!dev\/null)/)
  })

  it('tìm ss ở /usr/sbin và /sbin khi PATH của kênh exec thiếu chúng (user thường trên CentOS 7)', () => {
    for (const cmd of [CONN_SCAN_COMMAND, connScanCommand({ root: true })]) {
      // Mọi chỗ gọi ss trần đều có hai bản đường dẫn tuyệt đối đi sau, trước khi rơi về netstat
      for (const args of ['-tanp', '-tan', '-tin state established']) {
        const plain = cmd.split(`ss ${args} 2>/dev/null`).length - 1
        if (plain === 0) continue
        expect(cmd.split(`/usr/sbin/ss ${args} 2>/dev/null`).length - 1).toBeGreaterThan(0)
        expect(cmd.split(`/sbin/ss ${args} 2>/dev/null`).length - 1).toBeGreaterThan(0)
      }
      expect(cmd).toMatch(/\(ss -tin state established 2>\/dev\/null \|\| \/usr\/sbin\/ss -tin/)
      expect(cmd).toMatch(/\|\| \/sbin\/ss -tan 2>\/dev\/null \|\| netstat -tan/)
    }
  })

  it('có fallback netstat và có trần dòng', () => {
    expect(CONN_SCAN_COMMAND).toContain('netstat -tan')
    expect(CONN_SCAN_COMMAND).toContain(`head -n ${CONN_SCAN_MAX_LINES}`)
    expect(CONN_SCAN_COMMAND).toContain('grep -v -E "TIME.WAIT"')
  })
})

describe('connScanCommand — lưu lượng + sudo', () => {
  const root = connScanCommand({ root: true })

  it('bản sudo vẫn đi được qua login script và chỉ đọc', () => {
    for (const cmd of [CONN_SCAN_COMMAND, root]) {
      expect(cmd).not.toMatch(/\$/)
      expect(cmd).not.toMatch(/'/)
      expect(cmd).not.toMatch(/<</)
      expect(cmd).not.toMatch(/>\s*\/(?!dev\/null)/)
    }
  })

  it('sudo LUÔN là sudo -n (không bao giờ hỏi mật khẩu) và chỉ có ở bản root', () => {
    expect(CONN_SCAN_COMMAND).not.toMatch(/\bsudo\b/)
    const uses = root.match(/sudo[^|;&]*/g) ?? []
    expect(uses.length).toBeGreaterThan(0)
    for (const u of uses) expect(u).toMatch(/^sudo -n ss -tanp/)
    expect(root).toContain('echo ROOT-OK')
  })

  it('đoạn @@ti: ss -tin, bỏ kết nối vào web bằng grep -A1 (giữ cặp), trần dòng', () => {
    expect(CONN_SCAN_COMMAND).toContain('echo @@ti')
    expect(CONN_SCAN_COMMAND).toMatch(/\/sbin\/ss -tin state established 2>\/dev\/null\) \| tr -s " " \| grep -E -A1 /)
    expect(CONN_SCAN_COMMAND).toMatch(/grep -o -E "[^"]*bytes_\(acked\|received\)/)
    expect(CONN_SCAN_COMMAND).toContain('head -n 9000')
  })

  it('mẫu cổng "không phải web" của @@ti khớp đúng', () => {
    const m = /grep -E -A1 "([^"]+)"/.exec(CONN_SCAN_COMMAND)
    const re = new RegExp(m![1]!)
    const line = (port: number): string => `0 0 10.20.30.43:${port} 10.20.30.41:51234`
    for (const p of [1, 22, 79, 81, 99, 100, 442, 444, 543, 3306, 8080, 65535]) expect(re.test(line(p))).toBe(true)
    for (const p of [80, 443]) expect(re.test(line(p))).toBe(false)
    expect(re.test('ESTAB 0 0 [::ffff:10.20.30.43]:3306 [::ffff:10.20.30.41]:5000')).toBe(true)
    expect(re.test('\tcubic wscale:7,7 rto:204 bytes_acked:10')).toBe(false)
  })

  it('ROOT-OK: sudo chạy được → root true, không phải dòng socket; không có → false; không yêu cầu → null', () => {
    const ok = parseConnScan(out({ ss: ['LISTEN 0 128 *:3306 *:* users:(("mysqld",pid=1,fd=3))', 'ROOT-OK'] }), { root: true })
    expect(ok.root).toBe(true)
    expect(ok.listens.map((l) => l.process)).toEqual(['mysqld'])
    expect(parseConnScan(out({ ss: ['LISTEN 0 128 *:3306 *:*'] }), { root: true }).root).toBe(false)
    expect(parseConnScan(out({ ss: ['LISTEN 0 128 *:3306 *:*'] })).root).toBeNull()
  })
})

describe('normalizeIp / splitHostPort', () => {
  it('chuẩn hoá các dạng địa chỉ ss/netstat in ra', () => {
    expect(normalizeIp('[::ffff:10.20.30.40]')).toBe('10.20.30.40')
    expect(normalizeIp('::ffff:10.20.30.40')).toBe('10.20.30.40')
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1')
    expect(normalizeIp('127.0.0.1%lo')).toBe('127.0.0.1')
    expect(normalizeIp('*')).toBe('*')
    expect(normalizeIp('0.0.0.0')).toBe('*')
    expect(normalizeIp('[::]')).toBe('*')
    expect(normalizeIp('::')).toBe('*')
  })

  it('tách cổng đúng với IPv6 có và không có ngoặc', () => {
    expect(splitHostPort('10.20.30.40:3306')).toEqual({ ip: '10.20.30.40', port: 3306 })
    expect(splitHostPort('[::ffff:10.20.30.40]:3306')).toEqual({ ip: '10.20.30.40', port: 3306 })
    expect(splitHostPort('::ffff:10.20.30.40:3306')).toEqual({ ip: '10.20.30.40', port: 3306 })
    expect(splitHostPort(':::80')).toEqual({ ip: '*', port: 80 })
    expect(splitHostPort('[::]:*')).toEqual({ ip: '*', port: null })
    expect(splitHostPort('*:*')).toEqual({ ip: '*', port: null })
    expect(splitHostPort('10.20.30.40:99999')).toBeNull()
    expect(splitHostPort('garbage')).toBeNull()
  })
})

describe('parseSocketLine', () => {
  it('đọc ss -tanp (có tiến trình) và bỏ dòng tiêu đề', () => {
    expect(parseSocketLine('State Recv-Q Send-Q Local Address:Port Peer Address:Port Process')).toBeNull()
    const l = parseSocketLine('ESTAB 0 0 10.20.30.41:51234 10.20.30.43:3306 users:(("java",pid=2211,fd=88))')
    expect(l).toEqual({
      state: 'estab',
      local: { ip: '10.20.30.41', port: 51234 },
      peer: { ip: '10.20.30.43', port: 3306 },
      process: 'java'
    })
  })

  it('đọc ss có cột Netid và ss không có tiến trình', () => {
    expect(parseSocketLine('tcp LISTEN 0 128 *:3306 *:*')?.state).toBe('listen')
    expect(parseSocketLine('SYN-SENT 0 1 10.20.30.41:40000 10.20.30.43:3306')?.state).toBe('syn-sent')
    expect(parseSocketLine('CLOSE-WAIT 1 0 10.20.30.41:40001 10.20.30.43:6379')?.process).toBeNull()
  })

  it('đọc netstat -tan (CentOS 6 không có ss)', () => {
    expect(parseSocketLine('Proto Recv-Q Send-Q Local Address Foreign Address State')).toBeNull()
    expect(parseSocketLine('Active Internet connections (servers and established)')).toBeNull()
    expect(parseSocketLine('tcp 0 0 0.0.0.0:3306 0.0.0.0:* LISTEN')).toEqual({
      state: 'listen',
      local: { ip: '*', port: 3306 },
      peer: { ip: '*', port: null },
      process: null
    })
    expect(parseSocketLine('tcp 0 0 10.20.30.43:3306 10.20.30.41:51234 ESTABLISHED')?.state).toBe('estab')
    expect(parseSocketLine('tcp6 0 0 :::8080 :::* LISTEN 991/java')?.process).toBe('java')
    expect(parseSocketLine('tcp 0 0 10.20.30.41:40000 10.20.30.43:3306 SYN_SENT')?.state).toBe('syn-sent')
  })

  it('bỏ trạng thái không dùng (FIN-WAIT, LAST-ACK…)', () => {
    expect(parseSocketLine('FIN-WAIT-2 0 0 10.20.30.41:40000 10.20.30.43:3306')).toBeNull()
    expect(parseSocketLine('LAST-ACK 0 0 10.20.30.41:40000 10.20.30.43:3306')).toBeNull()
  })
})

describe('parseConnScan', () => {
  it('phân hướng vào/ra theo cổng đang nghe và gộp theo đầu kia', () => {
    const scan = parseConnScan(
      out({
        banner: 'Welcome to app-03\nLast login: yesterday',
        ip: '10.20.30.43 172.17.0.1 fe80::1%eth0',
        ss: [
          'State Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
          'LISTEN 0 128 *:3306 *:* users:(("mysqld",pid=1,fd=20))',
          'LISTEN 0 128 127.0.0.1:11211 *:*',
          'LISTEN 0 128 [::1]:11211 [::]:*',
          'ESTAB 0 0 10.20.30.43:3306 10.20.30.41:51000 users:(("mysqld",pid=1,fd=30))',
          'ESTAB 0 0 10.20.30.43:3306 10.20.30.41:51001 users:(("mysqld",pid=1,fd=31))',
          'ESTAB 0 0 10.20.30.43:3306 10.20.30.42:52000 users:(("mysqld",pid=1,fd=32))',
          'ESTAB 0 0 10.20.30.43:40100 10.20.30.44:6379',
          'SYN-SENT 0 1 10.20.30.43:40101 10.20.30.45:6379'
        ]
      })
    )
    expect(scan.ips).toEqual(['10.20.30.43', '172.17.0.1', 'fe80::1'])
    expect(scan.listens).toEqual([
      { port: 3306, loopbackOnly: false, process: 'mysqld' },
      { port: 11211, loopbackOnly: true, process: null }
    ])
    const in41 = scan.conns.find((c) => c.dir === 'in' && c.peerIp === '10.20.30.41')
    expect(in41).toEqual({ dir: 'in', localPort: 3306, peerIp: '10.20.30.41', peerPort: 0, state: 'estab', count: 2, process: 'mysqld' })
    expect(scan.conns.find((c) => c.dir === 'out' && c.peerIp === '10.20.30.44')).toMatchObject({ peerPort: 6379, state: 'estab', count: 1 })
    expect(scan.conns.find((c) => c.dir === 'out' && c.peerIp === '10.20.30.45')).toMatchObject({ state: 'syn-sent' })
    expect(scan.truncated).toBe(false)
  })

  it('đọc bảng gộp kết nối vào web + con số tổng', () => {
    const scan = parseConnScan(
      out({
        ss: ['LISTEN 0 511 *:443 *:*', 'LISTEN 0 511 *:80 *:*'],
        web: ['    120 10.20.30.41:443 203.0.113.10', '     30 [::ffff:10.20.30.41]:80 [::ffff:203.0.113.11]', 'rev: command not found'],
        webtotal: '500'
      })
    )
    expect(scan.conns).toEqual([
      { dir: 'in', localPort: 443, peerIp: '203.0.113.10', peerPort: 0, state: 'estab', count: 120, process: null },
      { dir: 'in', localPort: 80, peerIp: '203.0.113.11', peerPort: 0, state: 'estab', count: 30, process: null }
    ])
    expect(scan.webTotal).toBe(500)
  })

  it('đánh dấu bị cắt khi chạm trần dòng', () => {
    const lines = Array.from({ length: CONN_SCAN_MAX_LINES }, (_, i) => `ESTAB 0 0 10.20.30.41:${20000 + i} 10.20.30.43:3306`)
    expect(parseConnScan(out({ ss: lines })).truncated).toBe(true)
  })

  it('output không có mục nào (lệnh hỏng) → bảng rỗng, không ném lỗi', () => {
    const scan = parseConnScan('bash: ss: command not found')
    expect(scan).toEqual({ ips: [], listens: [], conns: [], webTotal: null, truncated: false, root: null, outTimeWait: [] })
  })

  it('đọc bảng TIME-WAIT chiều ra; IPv4 viết kiểu IPv6 cộng dồn vào cùng đầu kia; dòng rác bị bỏ', () => {
    const scan = parseConnScan(
      out({ tw: ['    180 10.20.30.44:80', '     12 [::ffff:10.20.30.44]:80', '      7 10.20.30.45:3306', '      3 *:*', 'sort: write failed'] })
    )
    expect(scan.outTimeWait).toEqual([
      { peerIp: '10.20.30.44', peerPort: 80, count: 192 },
      { peerIp: '10.20.30.45', peerPort: 3306, count: 7 }
    ])
    // TIME-WAIT không thành cạnh của sơ đồ
    expect(scan.conns).toEqual([])
  })
})

describe('connScanCommand — TIME-WAIT chiều ra (@@tw)', () => {
  it('gộp sẵn trên server theo đầu kia, có trần dòng, vẫn đi được qua login script', () => {
    expect(CONN_SCAN_COMMAND).toContain('echo @@tw')
    expect(CONN_SCAN_COMMAND).toMatch(/grep -E "TIME\.WAIT" \| grep -E "[^"]+" \| cut -d " " -f 5 \| sort \| uniq -c \| sort -rn \| head -n 200/)
    // Danh sách chính vẫn bỏ TIME-WAIT
    expect(CONN_SCAN_COMMAND).toContain('grep -v -E "TIME.WAIT"')
  })

  it('mẫu "kết nối ra" chỉ khớp khi cổng LOCAL thuộc dải ephemeral 32768–65535', () => {
    const m = /grep -E "TIME\.WAIT" \| grep -E "([^"]+)"/.exec(CONN_SCAN_COMMAND)
    const re = new RegExp(m![1]!)
    const ss = (local: number): string => `TIME-WAIT 0 0 10.20.30.43:${local} 10.20.30.44:80`
    for (const p of [32768, 32769, 32799, 32800, 39999, 40000, 51234, 59999, 60999, 64999, 65499, 65529, 65535]) expect(re.test(ss(p))).toBe(true)
    for (const p of [22, 80, 443, 3306, 8080, 32767, 32700]) expect(re.test(ss(p))).toBe(false)
    // netstat (cột 4 cũng là local) và IPv6 của ss
    expect(re.test('tcp 0 0 10.20.30.43:45678 10.20.30.44:80 TIME_WAIT')).toBe(true)
    expect(re.test('TIME-WAIT 0 0 [::ffff:10.20.30.43]:45678 [::ffff:10.20.30.44]:80')).toBe(true)
    // Kết nối VÀO web đã đóng (cổng local 80, cổng ephemeral nằm ở đầu kia) không phải kết nối ra
    expect(re.test('TIME-WAIT 0 0 10.20.30.43:80 203.0.113.10:51234')).toBe(false)
  })
})
