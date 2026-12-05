/**
 * F06 — Trình duyệt Docker: toàn bộ phần DỰNG LỆNH, PARSE và PHÂN LOẠI nằm ở đây dưới dạng hàm
 * thuần (test ở `packages/core/src/docker/docker.test.ts`). Main chỉ việc chạy lệnh qua kênh exec
 * sẵn có rồi đưa output vào; renderer chỉ vẽ.
 *
 * Mọi lệnh ở đây chạy qua cả host có login script, nên KHÔNG dùng `$(...)`, `$?` hay heredoc —
 * mỗi hop bọc thêm một lớp quote và bóc mất (CLAUDE.md mục 4).
 */

export type DockerState = 'running' | 'restarting' | 'paused' | 'exited' | 'created' | 'dead' | 'removing' | 'unknown'
export type DockerHealth = 'healthy' | 'unhealthy' | 'starting' | null

export interface DockerContainerDto {
  /** ID đầy đủ (64 hex) — `docker ps --no-trunc`. */
  id: string
  name: string
  image: string
  state: DockerState
  /** Nguyên văn cột STATUS: "Up 3 hours (healthy)", "Exited (137) 2 days ago"… */
  status: string
  health: DockerHealth
  /** Mã thoát khi `state = exited`; null khi không đọc được hoặc đang chạy. */
  exitCode: number | null
  /** Nguyên văn cột PORTS. */
  ports: string
  /** `com.docker.compose.project` — null nếu container không thuộc compose nào. */
  project: string | null
  /** `com.docker.compose.service`. */
  service: string | null
  /** Từ `docker stats` — null với container không chạy, hoặc khi stats không đọc được. */
  cpuPct: number | null
  memPct: number | null
  /** "12.3MiB / 1.9GiB" nguyên văn. */
  memUsage: string | null
}

/** Mức cần để ý, dùng cho màu và ô đếm. */
export type DockerTone = 'problem' | 'running' | 'paused' | 'stopped'

export type DockerErrorCode = 'not-installed' | 'permission' | 'daemon-down' | 'sudo-password' | 'other'

export interface DockerListResultDto {
  ok: boolean
  containers: DockerContainerDto[]
  error?: string
  errorCode?: DockerErrorCode
}

export type DockerActionDto = 'start' | 'stop' | 'restart'

/** Dòng ngăn giữa output của `docker ps` và `docker stats` trong cùng một lượt exec. */
export const DOCKER_STATS_MARK = '__IC_DOCKER_STATS__'

const STATES: readonly DockerState[] = ['running', 'restarting', 'paused', 'exited', 'created', 'dead', 'removing']

/** `sudo -n`: không bao giờ hỏi mật khẩu — cần mật khẩu thì lỗi ngay thay vì treo kênh exec. */
function docker(sudo: boolean): string {
  return sudo ? 'sudo -n docker' : 'docker'
}

/**
 * Tên hoặc ID container hợp lệ theo luật đặt tên của Docker. Mọi lệnh có tham số container đều
 * phải qua hàm này: tên đi THẲNG vào lệnh shell, không có cách parameterize.
 */
export function isDockerRef(ref: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(ref)
}

/**
 * Một lượt exec lấy cả danh sách lẫn tài nguyên. `2>&1` ở `ps` để lỗi (không có quyền, daemon
 * tắt…) về cùng stdout và phân loại được; `stats` thì bỏ stderr — thiếu stats chỉ mất hai cột số.
 */
export function dockerListCommand(sudo: boolean): string {
  const d = docker(sudo)
  return `${d} ps -a --no-trunc --format '{{json .}}' 2>&1; echo ${DOCKER_STATS_MARK}; ${d} stats --no-stream --no-trunc --format '{{json .}}' 2>/dev/null`
}

export function dockerActionCommand(ref: string, action: DockerActionDto, sudo: boolean): string | null {
  if (!isDockerRef(ref)) return null
  if (action !== 'start' && action !== 'stop' && action !== 'restart') return null
  return `${docker(sudo)} ${action} ${ref}`
}

/** Số dòng log lấy về — kẹp để một giá trị lạ từ renderer không thành `--tail 99999999`. */
export function clampLogTail(n: number): number {
  if (!Number.isFinite(n)) return 200
  return Math.min(1000, Math.max(10, Math.round(n)))
}

export function dockerLogsCommand(ref: string, tail: number, sudo: boolean): string | null {
  if (!isDockerRef(ref)) return null
  return `${docker(sudo)} logs --tail ${clampLogTail(tail)} --timestamps ${ref} 2>&1`
}

/**
 * Lệnh vào shell của container — để user DÁN vào terminal, app không tự chạy. Ở đây là `sudo`
 * thường (không `-n`): trong terminal có người ngồi gõ mật khẩu được.
 */
export function dockerShellCommand(ref: string, sudo: boolean): string | null {
  if (!isDockerRef(ref)) return null
  return `${sudo ? 'sudo ' : ''}docker exec -it ${ref} sh`
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function percent(value: unknown): number | null {
  const m = text(value).match(/^\s*([\d.]+)\s*%/)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) ? n : null
}

function label(labels: string, key: string): string | null {
  for (const part of labels.split(',')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq) === key) return part.slice(eq + 1) || null
  }
  return null
}

/**
 * Trạng thái + sức khoẻ + mã thoát đọc từ cột STATUS. Docker cũ (trước 20.10) không có trường
 * `State` trong `--format json`, nên cột STATUS mới là nguồn luôn có; `State` chỉ dùng khi hợp lệ.
 */
export function readDockerStatus(status: string, rawState = ''): Pick<DockerContainerDto, 'state' | 'health' | 'exitCode'> {
  const s = status.trim()
  const given = rawState.trim().toLowerCase() as DockerState
  let state: DockerState = 'unknown'
  if (STATES.includes(given)) state = given
  else if (/^up\b/i.test(s)) state = 'running'
  else if (/^restarting\b/i.test(s)) state = 'restarting'
  else if (/^exited\b/i.test(s)) state = 'exited'
  else if (/^created\b/i.test(s)) state = 'created'
  else if (/^dead\b/i.test(s)) state = 'dead'
  else if (/^removal\b/i.test(s)) state = 'removing'
  // "Up 3 hours (Paused)" — bản cũ báo State = running cho container đang paused
  if (state === 'running' && /\(paused\)/i.test(s)) state = 'paused'

  let health: DockerHealth = null
  if (/\(unhealthy\)/i.test(s)) health = 'unhealthy'
  else if (/\(healthy\)/i.test(s)) health = 'healthy'
  else if (/health:\s*starting/i.test(s)) health = 'starting'

  const exit = s.match(/^exited\s*\((-?\d+)\)/i)
  return { state, health, exitCode: exit ? Number(exit[1]) : null }
}

function parseJsonLines(block: string): { rows: Array<Record<string, unknown>>; other: string[] } {
  const rows: Array<Record<string, unknown>> = []
  const other: string[] = []
  for (const raw of block.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('{')) {
      try {
        const value: unknown = JSON.parse(line)
        if (value && typeof value === 'object') {
          rows.push(value as Record<string, unknown>)
          continue
        }
      } catch {
        /* dòng không phải JSON — coi như thông báo của shell/docker */
      }
    }
    other.push(line)
  }
  return { rows, other }
}

/**
 * Parse output của `dockerListCommand`. `message` là những dòng KHÔNG phải JSON ở phần `ps` —
 * thông báo lỗi của docker/sudo/shell — để nơi gọi phân loại bằng `classifyDockerError`.
 */
export function parseDockerList(stdout: string): { containers: DockerContainerDto[]; message: string } {
  const cut = stdout.indexOf(DOCKER_STATS_MARK)
  const psBlock = cut >= 0 ? stdout.slice(0, cut) : stdout
  const statsBlock = cut >= 0 ? stdout.slice(cut + DOCKER_STATS_MARK.length) : ''

  const ps = parseJsonLines(psBlock)
  const containers: DockerContainerDto[] = []
  for (const row of ps.rows) {
    const id = text(row.ID)
    // `Names` có thể là "a,b" khi container được link — tên đầu là tên chính
    const name = text(row.Names).split(',')[0]?.trim() ?? ''
    if (!id || !name) continue
    const status = text(row.Status)
    const labels = text(row.Labels)
    containers.push({
      id,
      name,
      image: text(row.Image),
      ...readDockerStatus(status, text(row.State)),
      status,
      ports: text(row.Ports),
      project: label(labels, 'com.docker.compose.project'),
      service: label(labels, 'com.docker.compose.service'),
      cpuPct: null,
      memPct: null,
      memUsage: null
    })
  }

  for (const row of parseJsonLines(statsBlock).rows) {
    const id = text(row.ID) || text(row.Container)
    const name = text(row.Name)
    // stats cắt ID còn 12 ký tự ở bản cũ (bỏ qua --no-trunc) → khớp theo tiền tố, rồi mới tới tên
    const target = containers.find((c) => (id.length >= 12 && c.id.startsWith(id)) || (name !== '' && c.name === name))
    if (!target) continue
    target.cpuPct = percent(row.CPUPerc)
    target.memPct = percent(row.MemPerc)
    target.memUsage = text(row.MemUsage) || null
  }

  return { containers, message: ps.other.join('\n') }
}

/** Đổi thông báo lỗi của docker/sudo/shell thành một lý do mà UI nói được bằng lời. */
export function classifyDockerError(message: string): DockerErrorCode {
  if (/a password is required|a terminal is required|no tty present|sudo: .*askpass/i.test(message)) return 'sudo-password'
  if (/permission denied/i.test(message)) return 'permission'
  if (/cannot connect to the docker daemon|is the docker daemon running/i.test(message)) return 'daemon-down'
  if (/docker: (command )?not found|docker: no such file|command not found: docker|sudo: docker: command not found/i.test(message))
    return 'not-installed'
  return 'other'
}

/**
 * Mã thoát 143 = dừng êm bằng SIGTERM (kết quả bình thường của `docker stop`) nên không tính là
 * sự cố. 137 (SIGKILL) thì CÓ: nó là dấu hiệu của OOM-kill, và từ `docker ps` không phân biệt
 * được với một lần `docker stop` phải kill cứng — thà báo thừa còn hơn giấu một lần hết RAM.
 */
export function dockerTone(c: Pick<DockerContainerDto, 'state' | 'health' | 'exitCode'>): DockerTone {
  if (c.state === 'restarting' || c.state === 'dead' || c.health === 'unhealthy') return 'problem'
  if (c.state === 'exited' && c.exitCode !== null && c.exitCode !== 0 && c.exitCode !== 143) return 'problem'
  if (c.state === 'running') return 'running'
  if (c.state === 'paused') return 'paused'
  return 'stopped'
}

export type DockerSummary = Record<DockerTone, number> & { total: number }

export function dockerSummary(containers: readonly DockerContainerDto[]): DockerSummary {
  const out: DockerSummary = { problem: 0, running: 0, paused: 0, stopped: 0, total: containers.length }
  for (const c of containers) out[dockerTone(c)] += 1
  return out
}

export interface DockerGroup {
  /** Tên compose project; null = các container chạy lẻ. */
  project: string | null
  containers: DockerContainerDto[]
}

const TONE_ORDER: Record<DockerTone, number> = { problem: 0, running: 1, paused: 2, stopped: 3 }

/**
 * Gom theo compose project: project theo tên, nhóm container lẻ đứng cuối. Trong mỗi nhóm cái có
 * sự cố nổi lên đầu, rồi tới đang chạy, rồi theo tên.
 */
export function groupDockerContainers(containers: readonly DockerContainerDto[]): DockerGroup[] {
  const map = new Map<string, DockerGroup>()
  for (const c of containers) {
    const key = c.project ?? ''
    let group = map.get(key)
    if (!group) {
      group = { project: c.project, containers: [] }
      map.set(key, group)
    }
    group.containers.push(c)
  }
  const groups = [...map.values()]
  for (const group of groups)
    group.containers.sort((a, b) => TONE_ORDER[dockerTone(a)] - TONE_ORDER[dockerTone(b)] || a.name.localeCompare(b.name))
  return groups.sort((a, b) => {
    if (a.project === null) return 1
    if (b.project === null) return -1
    return a.project.localeCompare(b.project)
  })
}
