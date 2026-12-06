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
 * `docker logs -f`: chạy mãi cho tới khi kênh exec bị đóng, nên CHỈ dùng qua đường stream (có nút
 * dừng và tự dọn khi đóng cửa sổ) — không bao giờ qua `execOnce`, ở đó nó chỉ dừng khi hết giờ.
 */
export function dockerFollowCommand(ref: string, tail: number, sudo: boolean): string | null {
  if (!isDockerRef(ref)) return null
  return `${docker(sudo)} logs -f --tail ${clampLogTail(tail)} --timestamps ${ref} 2>&1`
}

/** Khung theo dõi log giữ tối đa chừng này dòng — container ồn ào không được ăn hết RAM của app. */
export const DOCKER_FOLLOW_MAX_LINES = 2000

/** Nối dòng mới vào khung log, bỏ bớt dòng CŨ NHẤT khi vượt trần. Trả mảng mới (không sửa đầu vào). */
export function appendLogLines(current: readonly string[], incoming: readonly string[], max = DOCKER_FOLLOW_MAX_LINES): string[] {
  const all = current.concat(incoming)
  return all.length > max ? all.slice(all.length - max) : all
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

// ───────────────────────── Dung lượng đĩa ─────────────────────────

/** Dòng ngăn giữa output của `docker system df` và `docker images`. */
export const DOCKER_IMAGES_MARK = '__IC_DOCKER_IMAGES__'

export type DockerDiskKind = 'images' | 'containers' | 'volumes' | 'cache' | 'other'

export interface DockerDiskUsageDto {
  kind: DockerDiskKind
  /** Nguyên văn cột TYPE ("Images", "Local Volumes"…) — dùng khi `kind = other`. */
  label: string
  total: number | null
  active: number | null
  sizeBytes: number | null
  /** Phần Docker cho là bỏ được (không container nào đang dùng). */
  reclaimBytes: number | null
}

export interface DockerImageDto {
  /** ID rút gọn như `docker images` in ra. */
  id: string
  repository: string
  tag: string
  sizeBytes: number | null
  /** "3 weeks ago" nguyên văn. */
  created: string
  /** Image `<none>:<none>` — lớp cũ còn sót sau khi build/pull bản mới. */
  dangling: boolean
}

export interface DockerDiskResultDto {
  ok: boolean
  usage: DockerDiskUsageDto[]
  images: DockerImageDto[]
  error?: string
  errorCode?: DockerErrorCode
}

/**
 * Một lượt exec: tổng theo loại + danh sách image. `2>&1` ở `system df` để lỗi về stdout và
 * phân loại được; thiếu danh sách image thì chỉ mất bảng chi tiết.
 */
export function dockerDiskCommand(sudo: boolean): string {
  const d = docker(sudo)
  return `${d} system df --format '{{json .}}' 2>&1; echo ${DOCKER_IMAGES_MARK}; ${d} images --format '{{json .}}' 2>/dev/null`
}

const SIZE_UNITS: Record<string, number> = {
  b: 1,
  kb: 1e3,
  mb: 1e6,
  gb: 1e9,
  tb: 1e12,
  pb: 1e15,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
  pib: 1024 ** 5
}

/**
 * "1.2GB", "133MB", "0B", "1.2GB (60%)", "12.3MiB" → byte. Docker in dung lượng đĩa theo hệ thập
 * phân (kB/MB/GB) còn RAM theo hệ nhị phân (MiB/GiB) — đọc được cả hai. Không đọc được → null,
 * KHÔNG phải 0: "không biết" và "trống" là hai chuyện khác nhau trên một màn dung lượng.
 */
export function parseDockerSize(value: string): number | null {
  const m = value.trim().match(/^([\d.]+)\s*([kmgtp]?i?b)(?![a-z])/i)
  if (!m) return null
  const n = Number(m[1])
  const unit = SIZE_UNITS[m[2]!.toLowerCase()]
  if (!Number.isFinite(n) || unit === undefined) return null
  return Math.round(n * unit)
}

/** Byte → chữ, cùng hệ thập phân với Docker để số trên màn khớp với số gõ lệnh ra. */
export function formatDockerBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—'
  const units = ['B', 'kB', 'MB', 'GB', 'TB', 'PB']
  let value = Math.max(0, bytes)
  let i = 0
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000
    i += 1
  }
  return `${i === 0 || value >= 100 ? Math.round(value) : value.toFixed(value >= 10 ? 1 : 2)} ${units[i]}`
}

function count(value: unknown): number | null {
  const raw = typeof value === 'number' ? String(value) : text(value)
  if (!/^\d+$/.test(raw.trim())) return null
  return Number(raw)
}

function diskKind(type: string): DockerDiskKind {
  const s = type.toLowerCase()
  if (s.includes('image')) return 'images'
  if (s.includes('container')) return 'containers'
  if (s.includes('volume')) return 'volumes'
  if (s.includes('cache')) return 'cache'
  return 'other'
}

/**
 * Parse output của `dockerDiskCommand`. `message` là các dòng không phải JSON ở phần
 * `system df` (lỗi của docker/sudo/shell). Image xếp lớn trước — thứ user cần thấy là cái nặng nhất.
 */
export function parseDockerDisk(stdout: string): { usage: DockerDiskUsageDto[]; images: DockerImageDto[]; message: string } {
  const cut = stdout.indexOf(DOCKER_IMAGES_MARK)
  const dfBlock = cut >= 0 ? stdout.slice(0, cut) : stdout
  const imagesBlock = cut >= 0 ? stdout.slice(cut + DOCKER_IMAGES_MARK.length) : ''

  const df = parseJsonLines(dfBlock)
  const usage: DockerDiskUsageDto[] = []
  for (const row of df.rows) {
    const label = text(row.Type)
    if (!label) continue
    usage.push({
      kind: diskKind(label),
      label,
      total: count(row.TotalCount),
      active: count(row.Active),
      sizeBytes: parseDockerSize(text(row.Size)),
      reclaimBytes: parseDockerSize(text(row.Reclaimable))
    })
  }

  const images: DockerImageDto[] = []
  for (const row of parseJsonLines(imagesBlock).rows) {
    const id = text(row.ID)
    if (!id) continue
    const repository = text(row.Repository) || '<none>'
    const tag = text(row.Tag) || '<none>'
    images.push({
      id,
      repository,
      tag,
      sizeBytes: parseDockerSize(text(row.Size)),
      created: text(row.CreatedSince),
      dangling: repository === '<none>' && tag === '<none>'
    })
  }
  images.sort((a, b) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) || a.repository.localeCompare(b.repository) || a.tag.localeCompare(b.tag))

  return { usage, images, message: df.other.join('\n') }
}

export interface DockerDiskTotals {
  sizeBytes: number
  reclaimBytes: number
}

/** Tổng các loại đọc được số. Loại nào không đọc được thì bỏ qua, không tính là 0 một cách âm thầm ở nơi hiển thị từng dòng. */
export function dockerDiskTotals(usage: readonly DockerDiskUsageDto[]): DockerDiskTotals {
  let sizeBytes = 0
  let reclaimBytes = 0
  for (const u of usage) {
    sizeBytes += u.sizeBytes ?? 0
    reclaimBytes += u.reclaimBytes ?? 0
  }
  return { sizeBytes, reclaimBytes }
}

export type DockerPruneKind = 'containers' | 'dangling-images' | 'unused-images' | 'cache' | 'volumes'

/** Lệnh dọn ứng với từng loại ở `docker system df`. Image có hai mức: chỉ lớp sót, hoặc mọi image không dùng. */
export const DOCKER_PRUNE_BY_KIND: Record<DockerDiskKind, readonly DockerPruneKind[]> = {
  images: ['dangling-images', 'unused-images'],
  containers: ['containers'],
  volumes: ['volumes'],
  cache: ['cache'],
  other: []
}

const PRUNE: Record<DockerPruneKind, string> = {
  containers: 'container prune',
  'dangling-images': 'image prune',
  'unused-images': 'image prune -a',
  cache: 'builder prune',
  volumes: 'volume prune'
}

/**
 * Lệnh dọn — để user DÁN vào terminal, app KHÔNG BAO GIỜ tự chạy (CLAUDE.md mục 4), và renderer
 * phải hỏi xác nhận trước khi đưa vào clipboard. Cố ý KHÔNG có `-f`: thiếu nó Docker tự hỏi lại
 * "Are you sure?" trong terminal, tức là còn một chốt nữa ngay tại máy sắp bị xoá. `sudo` thường
 * (không `-n`) vì trong terminal có người gõ mật khẩu được.
 */
export function dockerPruneCommand(kind: DockerPruneKind, sudo: boolean): string | null {
  const sub = Object.prototype.hasOwnProperty.call(PRUNE, kind) ? PRUNE[kind] : undefined
  if (!sub) return null
  return `${sudo ? 'sudo ' : ''}docker ${sub}`
}
