import { describe, expect, it } from 'vitest'
import {
  DOCKER_STATS_MARK,
  clampLogTail,
  classifyDockerError,
  dockerActionCommand,
  dockerListCommand,
  dockerLogsCommand,
  dockerShellCommand,
  dockerSummary,
  dockerTone,
  groupDockerContainers,
  isDockerRef,
  parseDockerList,
  readDockerStatus,
  type DockerContainerDto
} from '@infra/shared'

const ID_WEB = 'a'.repeat(64)
const ID_DB = 'b'.repeat(64)
const ID_JOB = 'c'.repeat(64)

function psLine(fields: Record<string, string>): string {
  return JSON.stringify({ Image: 'nginx:1.27', Ports: '', Labels: '', ...fields })
}

function container(over: Partial<DockerContainerDto>): DockerContainerDto {
  return {
    id: ID_WEB,
    name: 'web',
    image: 'nginx:1.27',
    state: 'running',
    status: 'Up 3 hours',
    health: null,
    exitCode: null,
    ports: '',
    project: null,
    service: null,
    cpuPct: null,
    memPct: null,
    memUsage: null,
    ...over
  }
}

describe('isDockerRef', () => {
  it('nhận tên và ID hợp lệ', () => {
    expect(isDockerRef('web')).toBe(true)
    expect(isDockerRef('shop_web-1')).toBe(true)
    expect(isDockerRef('app.v2')).toBe(true)
    expect(isDockerRef(ID_WEB)).toBe(true)
  })

  it('từ chối mọi thứ có thể chèn lệnh', () => {
    for (const bad of ['', 'web; rm -rf /', 'web && id', 'web|cat', '$(id)', '`id`', 'web name', '-rm', '../x', "web'", 'a\nb', 'x'.repeat(129)])
      expect(isDockerRef(bad), bad).toBe(false)
  })
})

describe('dựng lệnh', () => {
  it('lệnh liệt kê không dùng $(...) / $? / heredoc — phải qua được host có login script', () => {
    for (const sudo of [false, true]) {
      const cmd = dockerListCommand(sudo)
      expect(cmd).not.toMatch(/\$\(|\$\?|<</)
      expect(cmd).toContain(DOCKER_STATS_MARK)
      expect(cmd).toContain('ps -a')
      expect(cmd).toContain('stats --no-stream')
    }
  })

  it('sudo luôn là `sudo -n` ở kênh exec: cần mật khẩu thì lỗi ngay, không treo', () => {
    expect(dockerListCommand(true)).toContain('sudo -n docker ps')
    expect(dockerListCommand(true)).toContain('sudo -n docker stats')
    expect(dockerListCommand(false)).not.toContain('sudo')
    expect(dockerActionCommand('web', 'restart', true)).toBe('sudo -n docker restart web')
  })

  it('hành động chỉ nhận start/stop/restart và tên hợp lệ', () => {
    expect(dockerActionCommand('web', 'stop', false)).toBe('docker stop web')
    expect(dockerActionCommand('web; id', 'stop', false)).toBeNull()
    expect(dockerActionCommand('web', 'rm' as never, false)).toBeNull()
    expect(dockerActionCommand('web', 'exec' as never, false)).toBeNull()
  })

  it('log: kẹp số dòng và từ chối tên lạ', () => {
    expect(dockerLogsCommand('web', 200, false)).toBe('docker logs --tail 200 --timestamps web 2>&1')
    expect(dockerLogsCommand('web', 9_999_999, false)).toContain('--tail 1000 ')
    expect(dockerLogsCommand('web', -5, false)).toContain('--tail 10 ')
    expect(dockerLogsCommand('web', Number.NaN, false)).toContain('--tail 200 ')
    expect(dockerLogsCommand('$(id)', 50, false)).toBeNull()
    expect(clampLogTail(120.6)).toBe(121)
  })

  it('lệnh vào shell là để dán vào terminal: sudo thường, không -n', () => {
    expect(dockerShellCommand('web', false)).toBe('docker exec -it web sh')
    expect(dockerShellCommand('web', true)).toBe('sudo docker exec -it web sh')
    expect(dockerShellCommand('web x', false)).toBeNull()
  })
})

describe('readDockerStatus', () => {
  it('đọc từ cột STATUS khi không có trường State (Docker cũ)', () => {
    expect(readDockerStatus('Up 3 hours')).toEqual({ state: 'running', health: null, exitCode: null })
    expect(readDockerStatus('Exited (1) 2 days ago')).toEqual({ state: 'exited', health: null, exitCode: 1 })
    expect(readDockerStatus('Restarting (127) 4 seconds ago').state).toBe('restarting')
    expect(readDockerStatus('Created').state).toBe('created')
    expect(readDockerStatus('Dead').state).toBe('dead')
    expect(readDockerStatus('Removal In Progress').state).toBe('removing')
    expect(readDockerStatus('gì đó lạ').state).toBe('unknown')
  })

  it('paused nằm trong ngoặc của một dòng Up', () => {
    expect(readDockerStatus('Up 3 hours (Paused)').state).toBe('paused')
    expect(readDockerStatus('Up 3 hours (Paused)', 'running').state).toBe('paused')
  })

  it('sức khoẻ', () => {
    expect(readDockerStatus('Up 2 minutes (healthy)').health).toBe('healthy')
    expect(readDockerStatus('Up 2 minutes (unhealthy)').health).toBe('unhealthy')
    expect(readDockerStatus('Up 5 seconds (health: starting)').health).toBe('starting')
  })

  it('trường State hợp lệ thì được tin; giá trị lạ thì rơi về STATUS', () => {
    expect(readDockerStatus('Exited (0) 1 hour ago', 'exited')).toEqual({ state: 'exited', health: null, exitCode: 0 })
    expect(readDockerStatus('Up 1 hour', 'weird').state).toBe('running')
  })
})

describe('parseDockerList', () => {
  const stdout = [
    psLine({ ID: ID_WEB, Names: 'shop-web-1', State: 'running', Status: 'Up 3 hours (healthy)', Ports: '0.0.0.0:80->80/tcp', Labels: 'com.docker.compose.project=shop,com.docker.compose.service=web,maintainer=x' }),
    psLine({ ID: ID_DB, Names: 'shop-db-1', Image: 'mysql:8', State: 'running', Status: 'Up 3 hours', Labels: 'com.docker.compose.service=db,com.docker.compose.project=shop' }),
    psLine({ ID: ID_JOB, Names: 'cleanup', Image: 'alpine', State: 'exited', Status: 'Exited (1) 5 minutes ago' }),
    DOCKER_STATS_MARK,
    JSON.stringify({ ID: ID_WEB, Name: 'shop-web-1', CPUPerc: '1.25%', MemPerc: '0.61%', MemUsage: '12.3MiB / 1.9GiB' }),
    // stats bản cũ cắt ID còn 12 ký tự
    JSON.stringify({ Container: ID_DB.slice(0, 12), Name: 'shop-db-1', CPUPerc: '12.00%', MemPerc: '30.50%', MemUsage: '600MiB / 1.9GiB' })
  ].join('\n')

  it('đọc container, nhãn compose và ghép stats', () => {
    const { containers, message } = parseDockerList(stdout)
    expect(message).toBe('')
    expect(containers.map((c) => c.name)).toEqual(['shop-web-1', 'shop-db-1', 'cleanup'])
    expect(containers[0]).toMatchObject({ project: 'shop', service: 'web', health: 'healthy', cpuPct: 1.25, memPct: 0.61, memUsage: '12.3MiB / 1.9GiB', ports: '0.0.0.0:80->80/tcp' })
    expect(containers[1]).toMatchObject({ project: 'shop', service: 'db', cpuPct: 12, memPct: 30.5 })
    expect(containers[2]).toMatchObject({ project: null, state: 'exited', exitCode: 1, cpuPct: null, memUsage: null })
  })

  it('thiếu hẳn phần stats vẫn ra danh sách', () => {
    const { containers } = parseDockerList(psLine({ ID: ID_WEB, Names: 'web', Status: 'Up 1 minute' }))
    expect(containers).toHaveLength(1)
    expect(containers[0]?.cpuPct).toBeNull()
  })

  it('dòng không phải JSON trở thành message, không làm hỏng các dòng còn lại', () => {
    const out = ['WARNING: something', psLine({ ID: ID_WEB, Names: 'web', Status: 'Up 1 minute' }), '{broken', DOCKER_STATS_MARK].join('\n')
    const { containers, message } = parseDockerList(out)
    expect(containers).toHaveLength(1)
    expect(message).toBe('WARNING: something\n{broken')
  })

  it('không có quyền: không có container nào, message giữ nguyên văn để phân loại', () => {
    const out = `permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock\n${DOCKER_STATS_MARK}\n`
    const { containers, message } = parseDockerList(out)
    expect(containers).toEqual([])
    expect(classifyDockerError(message)).toBe('permission')
  })

  it('bỏ dòng thiếu ID hoặc tên; lấy tên đầu khi Names có nhiều tên', () => {
    const out = [psLine({ ID: '', Names: 'x', Status: 'Up' }), psLine({ ID: ID_WEB, Names: 'web,db/web', Status: 'Up 1 minute' })].join('\n')
    expect(parseDockerList(out).containers.map((c) => c.name)).toEqual(['web'])
  })
})

describe('classifyDockerError', () => {
  it('phân loại các thông báo thường gặp', () => {
    expect(classifyDockerError('bash: docker: command not found')).toBe('not-installed')
    expect(classifyDockerError('sh: 1: docker: not found')).toBe('not-installed')
    expect(classifyDockerError('sudo: docker: command not found')).toBe('not-installed')
    expect(classifyDockerError('Got permission denied while trying to connect to the Docker daemon socket')).toBe('permission')
    expect(classifyDockerError('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?')).toBe('daemon-down')
    expect(classifyDockerError('sudo: a password is required')).toBe('sudo-password')
    expect(classifyDockerError('sudo: a terminal is required to read the password')).toBe('sudo-password')
    expect(classifyDockerError('something else')).toBe('other')
    expect(classifyDockerError('')).toBe('other')
  })
})

describe('dockerTone / dockerSummary', () => {
  it('sự cố: restart lặp, dead, unhealthy, thoát với mã lỗi', () => {
    expect(dockerTone({ state: 'restarting', health: null, exitCode: null })).toBe('problem')
    expect(dockerTone({ state: 'dead', health: null, exitCode: null })).toBe('problem')
    expect(dockerTone({ state: 'running', health: 'unhealthy', exitCode: null })).toBe('problem')
    expect(dockerTone({ state: 'exited', health: null, exitCode: 1 })).toBe('problem')
    expect(dockerTone({ state: 'exited', health: null, exitCode: 137 })).toBe('problem')
  })

  it('dừng bình thường KHÔNG phải sự cố: mã 0, 143 (SIGTERM của docker stop), hoặc không đọc được mã', () => {
    expect(dockerTone({ state: 'exited', health: null, exitCode: 0 })).toBe('stopped')
    expect(dockerTone({ state: 'exited', health: null, exitCode: 143 })).toBe('stopped')
    expect(dockerTone({ state: 'exited', health: null, exitCode: null })).toBe('stopped')
    expect(dockerTone({ state: 'created', health: null, exitCode: null })).toBe('stopped')
  })

  it('đang chạy / tạm dừng', () => {
    expect(dockerTone({ state: 'running', health: 'healthy', exitCode: null })).toBe('running')
    expect(dockerTone({ state: 'running', health: 'starting', exitCode: null })).toBe('running')
    expect(dockerTone({ state: 'paused', health: null, exitCode: null })).toBe('paused')
  })

  it('đếm theo mức', () => {
    const list = [container({}), container({ name: 'b', state: 'exited', exitCode: 2 }), container({ name: 'c', state: 'exited', exitCode: 0 }), container({ name: 'd', state: 'paused' })]
    expect(dockerSummary(list)).toEqual({ problem: 1, running: 1, paused: 1, stopped: 1, total: 4 })
    expect(dockerSummary([])).toEqual({ problem: 0, running: 0, paused: 0, stopped: 0, total: 0 })
  })
})

describe('groupDockerContainers', () => {
  it('gom theo compose project, container lẻ đứng cuối, sự cố nổi lên đầu nhóm', () => {
    const groups = groupDockerContainers([
      container({ name: 'solo-b' }),
      container({ name: 'shop-web', project: 'shop' }),
      container({ name: 'blog-web', project: 'blog' }),
      container({ name: 'shop-worker', project: 'shop', state: 'restarting' }),
      container({ name: 'solo-a', state: 'exited', exitCode: 0 }),
      container({ name: 'shop-db', project: 'shop' })
    ])
    expect(groups.map((g) => g.project)).toEqual(['blog', 'shop', null])
    expect(groups[1]?.containers.map((c) => c.name)).toEqual(['shop-worker', 'shop-db', 'shop-web'])
    expect(groups[2]?.containers.map((c) => c.name)).toEqual(['solo-b', 'solo-a'])
  })

  it('không có container thì không có nhóm nào', () => {
    expect(groupDockerContainers([])).toEqual([])
  })
})
