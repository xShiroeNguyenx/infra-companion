import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SftpService, type PlannedTransfer } from './SftpService'
import { SESSION_CLOSED_CODE } from './transferQueue'

/**
 * Bước QUÉT (planDownload / planUpload) và bước truyền một file, chạy trên một SFTP giả trong
 * bộ nhớ — không cần server. Phiên được cắm thẳng vào `sessions` vì `open()` đòi kết nối thật.
 */

type Node = { kind: 'file'; size: number } | { kind: 'dir' } | { kind: 'link'; to: string } | { kind: 'socket' }

const MODE = {
  file: fs.constants.S_IFREG | 0o644,
  dir: fs.constants.S_IFDIR | 0o755,
  link: fs.constants.S_IFLNK | 0o777,
  socket: fs.constants.S_IFSOCK | 0o600
}

function fakeSftp(tree: Record<string, Node>) {
  const calls: string[] = []
  const made: string[] = []
  const resolve = (p: string): Node | undefined => {
    const node = tree[p]
    return node?.kind === 'link' ? tree[node.to] : node
  }
  const sftp = {
    stat(p: string, cb: (error: Error | null, stats?: unknown) => void) {
      const node = resolve(p)
      if (!node) return cb(Object.assign(new Error('No such file'), { code: 2 }))
      cb(null, { isDirectory: () => node.kind === 'dir', size: node.kind === 'file' ? node.size : 0 })
    },
    readdir(p: string, cb: (error: Error | null, list?: unknown[]) => void) {
      const prefix = p.endsWith('/') ? p : `${p}/`
      const list = Object.entries(tree)
        .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        .map(([key, node]) => ({
          filename: key.slice(prefix.length),
          attrs: { mode: MODE[node.kind], size: node.kind === 'file' ? node.size : 0, mtime: 0 }
        }))
      cb(null, [{ filename: '.', attrs: { mode: MODE.dir } }, { filename: '..', attrs: { mode: MODE.dir } }, ...list])
    },
    mkdir(p: string, cb: (error: Error | null) => void) {
      if (tree[p]) return cb(Object.assign(new Error('Failure'), { code: 4 }))
      tree[p] = { kind: 'dir' }
      made.push(p)
      cb(null)
    },
    fastGet(src: string, dst: string, opts: { step: (n: number) => void }, cb: (error?: Error | null) => void) {
      calls.push(`get ${src} -> ${dst}`)
      opts.step(5)
      cb(null)
    },
    fastPut(src: string, dst: string, opts: { step: (n: number) => void }, cb: (error?: Error | null) => void) {
      calls.push(`put ${src} -> ${dst}`)
      opts.step(7)
      cb(new Error('đứt giữa chừng'))
    }
  }
  return { sftp, calls, made }
}

function serviceWith(sftp: unknown): SftpService {
  const service = new SftpService()
  const sessions = (service as unknown as { sessions: Map<string, unknown> }).sessions
  sessions.set('s1', { id: 's1', sftp, client: {}, closeChain: () => undefined })
  return service
}

let tmp = ''
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'infra-sftp-plan-'))
})
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true })
})

describe('planDownload', () => {
  it('một file: đích là thư mục local + tên file', async () => {
    const { sftp } = fakeSftp({ '/srv/app.log': { kind: 'file', size: 42 } })
    const planned: PlannedTransfer[] = []
    await serviceWith(sftp).planDownload('s1', '/srv/app.log', tmp, (file) => planned.push(file))
    expect(planned).toEqual([
      { source: '/srv/app.log', target: path.join(tmp, 'app.log'), label: 'app.log ← /srv/app.log', total: 42 }
    ])
  })

  it('thư mục: liệt kê mọi file bên trong, tạo sẵn thư mục local kể cả thư mục rỗng', async () => {
    const { sftp } = fakeSftp({
      '/srv/site': { kind: 'dir' },
      '/srv/site/index.html': { kind: 'file', size: 10 },
      '/srv/site/css': { kind: 'dir' },
      '/srv/site/css/main.css': { kind: 'file', size: 20 },
      '/srv/site/empty': { kind: 'dir' }
    })
    const planned: PlannedTransfer[] = []
    await serviceWith(sftp).planDownload('s1', '/srv/site', tmp, (file) => planned.push(file))
    expect(planned.map((file) => [file.source, file.total])).toEqual([
      ['/srv/site/index.html', 10],
      ['/srv/site/css/main.css', 20]
    ])
    expect(planned[1]?.target).toBe(path.join(tmp, 'site', 'css', 'main.css'))
    expect(fs.statSync(path.join(tmp, 'site', 'empty')).isDirectory()).toBe(true)
  })

  it('symlink được đi theo: tới file thì tải file, tới thư mục thì vào trong', async () => {
    const { sftp } = fakeSftp({
      '/srv/d': { kind: 'dir' },
      '/srv/d/current.log': { kind: 'link', to: '/srv/real.log' },
      '/srv/d/shared': { kind: 'link', to: '/srv/shared' },
      '/srv/real.log': { kind: 'file', size: 77 },
      '/srv/shared': { kind: 'dir' },
      '/srv/d/shared/a.txt': { kind: 'file', size: 1 }
    })
    const planned: PlannedTransfer[] = []
    await serviceWith(sftp).planDownload('s1', '/srv/d', tmp, (file) => planned.push(file))
    expect(planned.map((file) => [file.source, file.total])).toEqual([
      ['/srv/d/current.log', 77],
      ['/srv/d/shared/a.txt', 1]
    ])
  })

  it('bỏ qua socket/fifo/thiết bị thay vì cố tải', async () => {
    const { sftp } = fakeSftp({
      '/run/d': { kind: 'dir' },
      '/run/d/app.sock': { kind: 'socket' },
      '/run/d/pid': { kind: 'file', size: 4 }
    })
    const planned: PlannedTransfer[] = []
    await serviceWith(sftp).planDownload('s1', '/run/d', tmp, (file) => planned.push(file))
    expect(planned.map((file) => file.source)).toEqual(['/run/d/pid'])
  })

  it('từ chối tên remote chứa "\\" — trên Windows nó sẽ ghi ra ngoài thư mục đích', async () => {
    const { sftp } = fakeSftp({
      '/srv/d': { kind: 'dir' },
      '/srv/d/..\\..\\evil.txt': { kind: 'file', size: 1 }
    })
    const planned: PlannedTransfer[] = []
    await expect(
      serviceWith(sftp).planDownload('s1', '/srv/d', tmp, (file) => planned.push(file))
    ).rejects.toThrow(/không an toàn/)
    expect(planned).toEqual([])
  })
})

describe('planUpload', () => {
  it('thư mục: tạo thư mục remote và liệt kê file theo đúng cây', async () => {
    await fsp.mkdir(path.join(tmp, 'site', 'css'), { recursive: true })
    await fsp.mkdir(path.join(tmp, 'site', 'empty'))
    await fsp.writeFile(path.join(tmp, 'site', 'index.html'), '0123456789')
    await fsp.writeFile(path.join(tmp, 'site', 'css', 'main.css'), 'abc')
    const { sftp, made } = fakeSftp({ '/var/www': { kind: 'dir' } })
    const planned: PlannedTransfer[] = []
    await serviceWith(sftp).planUpload('s1', path.join(tmp, 'site'), '/var/www', (file) => planned.push(file))

    expect(planned.map((file) => [file.target, file.total]).sort()).toEqual([
      ['/var/www/site/css/main.css', 3],
      ['/var/www/site/index.html', 10]
    ])
    expect(made.sort()).toEqual(['/var/www/site', '/var/www/site/css', '/var/www/site/empty'])
  })

  it('thư mục remote đã có sẵn thì dùng luôn, không coi là lỗi', async () => {
    await fsp.mkdir(path.join(tmp, 'site'))
    await fsp.writeFile(path.join(tmp, 'site', 'a.txt'), 'x')
    const { sftp, made } = fakeSftp({ '/var/www': { kind: 'dir' }, '/var/www/site': { kind: 'dir' } })
    const planned: PlannedTransfer[] = []
    await serviceWith(sftp).planUpload('s1', path.join(tmp, 'site'), '/var/www', (file) => planned.push(file))
    expect(planned.map((file) => file.target)).toEqual(['/var/www/site/a.txt'])
    expect(made).toEqual([])
  })

  it('đích trùng tên với một FILE có sẵn thì báo lỗi thay vì nuốt', async () => {
    await fsp.mkdir(path.join(tmp, 'site'))
    const { sftp } = fakeSftp({ '/var/www': { kind: 'dir' }, '/var/www/site': { kind: 'file', size: 1 } })
    await expect(
      serviceWith(sftp).planUpload('s1', path.join(tmp, 'site'), '/var/www', () => undefined)
    ).rejects.toThrow('Failure')
  })
})

describe('transferFile', () => {
  it('download gọi fastGet với đúng nguồn/đích và chuyển tiến độ ra ngoài', async () => {
    const { sftp, calls } = fakeSftp({})
    const progress: number[] = []
    await serviceWith(sftp).transferFile('s1', 'download', '/srv/a', 'C:\\dl\\a', (n) => progress.push(n))
    expect(calls).toEqual(['get /srv/a -> C:\\dl\\a'])
    expect(progress).toEqual([5])
  })

  it('upload lỗi thì reject với lỗi của ssh2', async () => {
    const { sftp, calls } = fakeSftp({})
    await expect(
      serviceWith(sftp).transferFile('s1', 'upload', 'C:\\up\\a', '/srv/a', () => undefined)
    ).rejects.toThrow('đứt giữa chừng')
    expect(calls).toEqual(['put C:\\up\\a -> /srv/a'])
  })

  it('phiên đã đóng: lỗi mang mã để hàng đợi không thử lại', async () => {
    const service = new SftpService()
    let caught: unknown
    try {
      await service.transferFile('không-có', 'download', '/a', '/b', () => undefined)
    } catch (error) {
      caught = error
    }
    expect((caught as { code?: string }).code).toBe(SESSION_CLOSED_CODE)
  })
})
