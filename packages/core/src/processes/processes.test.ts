import { describe, expect, it } from 'vitest'
import {
  PROCESS_MAX,
  buildProcessTree,
  kernelThreadRoot,
  parseProcesses,
  processListCommand,
  sortProcesses,
  type ProcessInfoDto
} from '@infra/shared'

function proc(pid: number, ppid: number, command: string, over: Partial<ProcessInfoDto> = {}): ProcessInfoDto {
  return { pid, ppid, user: 'deploy', cpuPct: 0, memPct: 0, rssKb: 1024, elapsed: '01:00', command, ...over }
}

/** `pid(depth)` cho từng dòng — đủ để đọc cả hình dạng cây trong một dòng assert. */
function shape(rows: ReturnType<typeof buildProcessTree>): string[] {
  return rows.map((r) => `${r.proc.pid}@${r.depth}`)
}

describe('processListCommand', () => {
  it('lấy cả máy kèm PID cha, không cắt và không sắp xếp trên server', () => {
    const cmd = processListCommand()
    expect(cmd).toBe('ps -eo pid=,ppid=,user=,pcpu=,pmem=,rss=,etime=,comm=')
    // `| head` làm tổng theo user và cây cha–con sai mà không ai biết
    expect(cmd).not.toMatch(/head|--sort/)
    // Chạy qua host có login script: không $(), $? hay heredoc
    expect(cmd).not.toMatch(/\$\(|\$\?|<</)
  })

  it('trần số tiến trình đủ rộng cho máy thật', () => {
    expect(PROCESS_MAX).toBeGreaterThanOrEqual(2000)
  })
})

describe('parseProcesses', () => {
  it('đọc được PID cha và lệnh có khoảng trắng', () => {
    const out = parseProcesses(
      [
        '      1       0 root      0.0  0.1  11234 12-03:04:05 systemd',
        '    812       1 deploy   12.5  3.4 204800    02:11:09 node',
        '   9001     812 www-data  0.3  0.0   2048       00:42 Web Content',
        ''
      ].join('\n')
    )
    expect(out).toEqual([
      { pid: 1, ppid: 0, user: 'root', cpuPct: 0, memPct: 0.1, rssKb: 11234, elapsed: '12-03:04:05', command: 'systemd' },
      { pid: 812, ppid: 1, user: 'deploy', cpuPct: 12.5, memPct: 3.4, rssKb: 204800, elapsed: '02:11:09', command: 'node' },
      { pid: 9001, ppid: 812, user: 'www-data', cpuPct: 0.3, memPct: 0, rssKb: 2048, elapsed: '00:42', command: 'Web Content' }
    ])
  })

  it('bỏ qua dòng không đúng dạng (banner của login script, lỗi của ps)', () => {
    const out = parseProcesses(['Last login: Mon', 'ps: unknown option', '  7   1 root 0.0 0.0 0 00:01 kworker/0:1'].join('\n'))
    expect(out.map((p) => p.pid)).toEqual([7])
  })

  it('dòng thiếu cột PPID (output kiểu cũ) không được đọc lệch cột', () => {
    // 7 cột thay vì 8: nếu parse nhầm thì user sẽ thành "0.0" và cpu thành rss
    expect(parseProcesses('  812 deploy 12.5 3.4 204800 02:11:09 node')).toEqual([])
  })
})

describe('sortProcesses', () => {
  const list = [proc(10, 1, 'a', { cpuPct: 1, memPct: 9 }), proc(11, 1, 'b', { cpuPct: 5, memPct: 2 }), proc(12, 1, 'c', { cpuPct: 5, memPct: 4 }), proc(9, 1, 'd', { cpuPct: 1, memPct: 9 })]

  it('nặng nhất trước, hoà thì theo cột còn lại rồi tới PID', () => {
    expect(sortProcesses(list, 'cpu').map((p) => p.pid)).toEqual([12, 11, 9, 10])
    expect(sortProcesses(list, 'mem').map((p) => p.pid)).toEqual([9, 10, 12, 11])
  })

  it('không sửa mảng đầu vào, và số hỏng coi như 0', () => {
    const before = list.map((p) => p.pid)
    sortProcesses(list, 'cpu')
    expect(list.map((p) => p.pid)).toEqual(before)
    const odd = [proc(1, 0, 'x', { cpuPct: Number.NaN }), proc(2, 0, 'y', { cpuPct: 0.1 })]
    expect(sortProcesses(odd, 'cpu').map((p) => p.pid)).toEqual([2, 1])
  })
})

describe('buildProcessTree', () => {
  const fleet = [
    proc(1, 0, 'systemd', { cpuPct: 0.1, memPct: 0.2 }),
    proc(2, 0, 'kthreadd'),
    proc(20, 2, 'kworker/0:1'),
    proc(100, 1, 'sshd', { cpuPct: 0.1, memPct: 0.1 }),
    proc(200, 1, 'php-fpm', { cpuPct: 0.5, memPct: 1 }),
    proc(201, 200, 'php-fpm', { cpuPct: 20, memPct: 3 }),
    proc(202, 200, 'php-fpm', { cpuPct: 30, memPct: 3 }),
    proc(300, 1, 'mysqld', { cpuPct: 25, memPct: 40 }),
    proc(101, 100, 'sshd', { cpuPct: 0.2, memPct: 0.1 }),
    proc(102, 101, 'bash', { cpuPct: 0, memPct: 0.1 })
  ]

  it('cha trước, con ngay sau, thụt theo cấp', () => {
    const rows = buildProcessTree(fleet, { sortBy: 'cpu' })
    expect(shape(rows)).toEqual(['1@0', '200@1', '202@2', '201@2', '300@1', '100@1', '101@2', '102@3', '2@0', '20@1'])
    // Không tiến trình nào bị mất hay lặp
    expect(rows.map((r) => r.proc.pid).sort((a, b) => a - b)).toEqual(fleet.map((p) => p.pid).sort((a, b) => a - b))
  })

  it('anh em xếp theo TỔNG cả nhánh: master nhẹ với worker nặng đứng trên một tiến trình đơn', () => {
    const rows = buildProcessTree(fleet, { sortBy: 'cpu' })
    const fpm = rows.find((r) => r.proc.pid === 200)!
    // 0.5 + 20 + 30 — master chỉ dùng 0.5% nhưng cả nhánh dùng nhiều hơn mysqld (25%)
    expect(fpm).toMatchObject({ cpuTotal: 50.5, memTotal: 7, descendants: 2 })
    expect(rows.findIndex((r) => r.proc.pid === 200)).toBeLessThan(rows.findIndex((r) => r.proc.pid === 300))
    // Theo RAM thì thứ tự đảo lại
    const byMem = buildProcessTree(fleet, { sortBy: 'mem' })
    expect(byMem.findIndex((r) => r.proc.pid === 300)).toBeLessThan(byMem.findIndex((r) => r.proc.pid === 200))
  })

  it('tổng của gốc gồm mọi cấp con cháu, làm tròn một chữ số', () => {
    const root = buildProcessTree(fleet, { sortBy: 'cpu' })[0]!
    expect(root.proc.pid).toBe(1)
    expect(root.descendants).toBe(7)
    // 0.1 (systemd) + 0.1 + 0.2 + 0 (nhánh sshd) + 50.5 (nhánh php-fpm) + 25 (mysqld)
    expect(root.cpuTotal).toBe(75.9)
    expect(root.memTotal).toBe(47.5)
    // Lá: tổng = chính nó
    const leaf = buildProcessTree(fleet, { sortBy: 'cpu' }).find((r) => r.proc.pid === 300)!
    expect(leaf).toMatchObject({ cpuTotal: 25, descendants: 0, collapsed: false })
  })

  it('thu gọn thì ẩn con cháu nhưng vẫn giữ tổng của nhánh', () => {
    const rows = buildProcessTree(fleet, { sortBy: 'cpu', collapsed: new Set([200, 2]) })
    expect(shape(rows)).toEqual(['1@0', '200@1', '300@1', '100@1', '101@2', '102@3', '2@0'])
    expect(rows.find((r) => r.proc.pid === 200)).toMatchObject({ collapsed: true, cpuTotal: 50.5, descendants: 2 })
    expect(rows.find((r) => r.proc.pid === 2)).toMatchObject({ collapsed: true, descendants: 1 })
    // Thu gọn một lá không có nghĩa gì — không được đánh dấu collapsed
    const leaf = buildProcessTree(fleet, { sortBy: 'cpu', collapsed: new Set([300]) }).find((r) => r.proc.pid === 300)!
    expect(leaf.collapsed).toBe(false)
  })

  it('lọc giữ tiến trình khớp cùng tổ tiên của nó, và mở cả nhánh đang thu gọn', () => {
    const rows = buildProcessTree(fleet, { sortBy: 'cpu', collapsed: new Set([1, 100]), match: (p) => p.command === 'bash' })
    expect(shape(rows)).toEqual(['1@0', '100@1', '101@2', '102@3'])
    expect(rows.every((r) => !r.collapsed)).toBe(true)
  })

  it('lọc không khớp gì thì bảng rỗng', () => {
    expect(buildProcessTree(fleet, { sortBy: 'cpu', match: () => false })).toEqual([])
  })

  it('cha không có trong ảnh chụp (vừa thoát) thì con thành gốc', () => {
    const rows = buildProcessTree([proc(1, 0, 'systemd'), proc(500, 499, 'orphan', { cpuPct: 3 })], { sortBy: 'cpu' })
    expect(shape(rows)).toEqual(['500@0', '1@0'])
  })

  it('vòng lặp PPID không treo và không làm mất tiến trình nào', () => {
    const loop = [proc(1, 0, 'systemd'), proc(10, 11, 'a', { cpuPct: 1 }), proc(11, 10, 'b', { cpuPct: 2 }), proc(12, 11, 'c')]
    const rows = buildProcessTree(loop, { sortBy: 'cpu' })
    expect(rows.map((r) => r.proc.pid).sort((a, b) => a - b)).toEqual([1, 10, 11, 12])
    expect(new Set(rows.map((r) => r.proc.pid)).size).toBe(4)
  })

  it('tiến trình tự nhận mình là cha thì là gốc', () => {
    expect(shape(buildProcessTree([proc(5, 5, 'weird')], { sortBy: 'cpu' }))).toEqual(['5@0'])
  })

  it('PID trùng trong đầu vào chỉ lấy dòng đầu', () => {
    const rows = buildProcessTree([proc(1, 0, 'systemd'), proc(7, 1, 'first'), proc(7, 1, 'second')], { sortBy: 'cpu' })
    expect(rows.map((r) => r.proc.command)).toEqual(['systemd', 'first'])
  })

  it('cây sâu không tràn stack', () => {
    const deep = Array.from({ length: 6000 }, (_, i) => proc(i + 1, i, `p${i + 1}`, { cpuPct: 0.1 }))
    const rows = buildProcessTree(deep, { sortBy: 'cpu' })
    expect(rows).toHaveLength(6000)
    expect(rows[5999]).toMatchObject({ depth: 5999, descendants: 0 })
    expect(rows[0]?.descendants).toBe(5999)
  })

  it('không có tiến trình thì không có dòng nào', () => {
    expect(buildProcessTree([], { sortBy: 'cpu' })).toEqual([])
  })
})

describe('kernelThreadRoot', () => {
  it('nhận ra kthreadd bằng cả PID, PPID và tên', () => {
    expect(kernelThreadRoot([proc(1, 0, 'systemd'), proc(2, 0, 'kthreadd')])).toBe(2)
  })

  it('trong container PID 2 là tiến trình thường — không được coi là luồng nhân', () => {
    expect(kernelThreadRoot([proc(1, 0, 'node'), proc(2, 1, 'sh')])).toBeNull()
    expect(kernelThreadRoot([proc(1, 0, 'tini'), proc(2, 0, 'nginx')])).toBeNull()
    expect(kernelThreadRoot([])).toBeNull()
  })
})
