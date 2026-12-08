import { useEffect, useRef, useState } from 'react'
import {
  DOCKER_FOLLOW_MAX_LINES,
  DOCKER_PRUNE_BY_KIND,
  appendLogLines,
  dockerDiskTotals,
  dockerPruneCommand,
  dockerShellCommand,
  dockerSummary,
  dockerTone,
  formatDockerBytes,
  groupDockerContainers,
  type DockerActionDto,
  type DockerContainerDto,
  type DockerDiskKind,
  type DockerDiskResultDto,
  type DockerErrorCode,
  type DockerPruneKind,
  type DockerSummary,
  type DockerTone
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useTabsStore } from '../stores/tabs'
import { useToastsStore } from '../stores/toasts'
import { Button, ConfirmModal, Select } from './ui'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

/** Thứ tự hiển thị: cái cần để ý nhất đứng đầu. */
const TONES: readonly DockerTone[] = ['problem', 'running', 'paused', 'stopped']
const TONE_KEY: Record<DockerTone, I18nKey> = {
  problem: 'docker.toneProblem',
  running: 'docker.toneRunning',
  paused: 'docker.tonePaused',
  stopped: 'docker.toneStopped'
}
const TONE_BG: Record<DockerTone, string> = { problem: 'bg-danger', running: 'bg-success', paused: 'bg-warning', stopped: 'bg-edge-strong' }
const TONE_TEXT: Record<DockerTone, string> = { problem: 'text-danger', running: 'text-success', paused: 'text-warning', stopped: 'text-muted' }

const ERROR_KEY: Partial<Record<DockerErrorCode, I18nKey>> = {
  'not-installed': 'docker.errNotInstalled',
  permission: 'docker.errPermission',
  'daemon-down': 'docker.errDaemonDown',
  'sudo-password': 'docker.errSudoPassword'
}

const ACTION_KEY: Record<DockerActionDto, I18nKey> = { start: 'docker.start', stop: 'docker.stop', restart: 'docker.restart' }

/** Host nào chạy docker qua sudo — nhớ theo host vì đó là chuyện của từng máy, không phải của app. */
const SUDO_KEY = 'infra.docker.sudoHosts'
/** Quét fleet: mỗi host một kết nối SSH + ~2 giây `docker stats` — 4 luồng là đủ nhanh mà không dồn gate. */
const FLEET_CONCURRENCY = 4
const LOG_TAIL = 200
/** Bảng image: hiện chừng này dòng nặng nhất trước, phần còn lại sau một nút bấm. */
const IMAGES_SHOWN = 30

const DISK_KEY: Partial<Record<DockerDiskKind, I18nKey>> = {
  images: 'docker.diskImages',
  containers: 'docker.diskContainers',
  volumes: 'docker.diskVolumes',
  cache: 'docker.diskCache'
}
/** Màu theo LOẠI. Cố ý không dùng vàng/đỏ: trên màn này vàng đã có nghĩa "có thể thu hồi". */
const DISK_BG: Record<DockerDiskKind, string> = {
  images: 'bg-accent',
  containers: 'bg-success',
  volumes: 'bg-[#a78bfa]',
  cache: 'bg-edge-strong',
  other: 'bg-subtle'
}
const PRUNE_LABEL: Record<DockerPruneKind, I18nKey> = {
  containers: 'docker.pruneContainers',
  'dangling-images': 'docker.pruneDangling',
  'unused-images': 'docker.pruneUnused',
  cache: 'docker.pruneCache',
  volumes: 'docker.pruneVolumes'
}
const PRUNE_WARN: Record<DockerPruneKind, I18nKey> = {
  containers: 'docker.pruneContainersWarn',
  'dangling-images': 'docker.pruneDanglingWarn',
  'unused-images': 'docker.pruneUnusedWarn',
  cache: 'docker.pruneCacheWarn',
  volumes: 'docker.pruneVolumesWarn'
}

/**
 * Khung log có hai chế độ: `tail` (một lượt, N dòng cuối) và `follow` (`docker logs -f`, dòng
 * về liên tục cho tới khi user dừng). `live` chỉ có nghĩa ở `follow`.
 */
interface LogPane {
  name: string
  mode: 'tail' | 'follow'
  /** Chế độ tail: nguyên văn output; null = đang tải. */
  text: string | null
  /** Chế độ follow: tối đa `DOCKER_FOLLOW_MAX_LINES` dòng mới nhất. */
  lines: string[]
  live: 'starting' | 'live' | 'ended'
  /** Vì sao luồng dừng (lỗi kết nối, mã thoát khác 0) — để trống khi user tự dừng. */
  note?: string
}

function loadSudoHosts(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SUDO_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveSudoHosts(ids: Set<string>): void {
  try {
    localStorage.setItem(SUDO_KEY, JSON.stringify([...ids]))
  } catch {
    /* localStorage lỗi — chỉ mất persist */
  }
}

interface FleetCell {
  status: 'pending' | 'scanning' | 'done' | 'error'
  summary?: DockerSummary
  errorCode?: DockerErrorCode
  error?: string
}

function Meter({ value, max }: { value: number | null; max: number }) {
  if (value === null) return <span className="text-subtle">—</span>
  const warn = value >= 80
  return (
    <div className="flex items-center justify-end gap-1.5">
      <span className={warn ? 'text-warning' : 'text-content'}>{value.toFixed(1)}</span>
      <span className="bg-edge inline-block h-1.5 w-12 shrink-0 overflow-hidden rounded-sm">
        <span className={`block h-full rounded-sm ${warn ? 'bg-warning' : 'bg-accent'}`} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      </span>
    </div>
  )
}

/**
 * F06 — Trình duyệt Docker. Hai chế độ trong một tab:
 *
 *  - **Một host**: container gom theo compose project, ô đếm theo mức (bấm để lọc), CPU/RAM từ
 *    `docker stats`, start/stop/restart có xác nhận, xem log (một lượt hoặc theo dõi trực tiếp),
 *    nút vào shell; và màn **Dung lượng** (`docker system df` + image nặng nhất) kèm lệnh dọn.
 *  - **Cả fleet**: mỗi host một ô với số container đang chạy / có sự cố — bấm ô để vào host đó.
 *    Quét chỉ chạy khi user bấm: nó mở một kết nối SSH tới TỪNG host.
 *
 * Lệnh dọn (`docker … prune`) chỉ được CHÉP, và phải qua hộp xác nhận trước khi vào clipboard —
 * app không bao giờ tự chạy lệnh xoá. Theo dõi log là một lệnh chạy dài: nó PHẢI dừng khi đóng
 * khung, đổi host, đổi màn hoặc gỡ component (`stopFollow`), không thì `docker logs -f` chạy mồ côi.
 *
 * App không tự chạy gì ngoài lệnh đọc. Vào shell là CHÉP lệnh `docker exec -it …` rồi mở terminal
 * tới host, không tự gõ hộ: với host có login script, lúc tab báo "đã kết nối" có thể vẫn đang ở
 * máy gate, gõ sớm là lệnh rơi vào nhầm máy.
 */
export function DockerPanel() {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts).filter((h) => h.protocol === 'ssh')
  const groups = useDataStore((s) => s.groups)
  const push = useToastsStore((s) => s.push)

  const [mode, setMode] = useState<'host' | 'fleet'>('host')
  const [hostId, setHostId] = useState('')
  const [filter, setFilter] = useState('')
  const [tone, setTone] = useState<DockerTone | null>(null)
  const [rows, setRows] = useState<DockerContainerDto[] | null>(null)
  const [error, setError] = useState<{ text: string; code?: DockerErrorCode } | null>(null)
  const [busy, setBusy] = useState(false)
  const [sudoHosts, setSudoHosts] = useState<Set<string>>(loadSudoHosts)
  const [confirm, setConfirm] = useState<{ container: DockerContainerDto; action: DockerActionDto } | null>(null)
  const [logs, setLogs] = useState<LogPane | null>(null)
  const [fleet, setFleet] = useState<Record<string, FleetCell>>({})
  const [scanning, setScanning] = useState(false)
  const [view, setView] = useState<'containers' | 'disk'>('containers')
  const [disk, setDisk] = useState<DockerDiskResultDto | null>(null)
  const [diskBusy, setDiskBusy] = useState(false)
  const [allImages, setAllImages] = useState(false)
  const [prune, setPrune] = useState<DockerPruneKind | null>(null)
  const gen = useRef(0)
  const fleetGen = useRef(0)
  const diskGen = useRef(0)
  /** Phiên `docker logs -f` đang mở (id do main cấp). Ref chứ không phải state: callback sự kiện cần giá trị MỚI NHẤT. */
  const followId = useRef<string | null>(null)
  const followGen = useRef(0)
  const logBox = useRef<HTMLPreElement>(null)
  const logPane = useRef<HTMLDivElement>(null)
  /** Đang bám đáy khung log? User cuộn lên để đọc thì thôi không kéo xuống nữa. */
  const stick = useRef(true)

  /** Dừng phiên theo dõi (nếu có). Gọi được nhiều lần; cũng huỷ luôn một lượt mở còn đang dở. */
  const stopFollow = (): void => {
    followGen.current += 1
    const id = followId.current
    followId.current = null
    if (id) void window.infra.logTail.stop(id)
  }

  // Tab bị đóng giữa lúc quét: bỏ kết quả về sau, không setState trên component đã gỡ.
  // Phiên theo dõi log thì phải DỪNG thật — nó là một lệnh đang chạy trên server.
  useEffect(
    () => () => {
      gen.current += 1
      fleetGen.current += 1
      diskGen.current += 1
      followGen.current += 1
      if (followId.current) void window.infra.logTail.stop(followId.current)
      followId.current = null
    },
    []
  )

  // Dòng log về qua kênh sự kiện chung với công cụ xem log (F30) — lọc theo id của phiên mình mở
  useEffect(
    () =>
      window.infra.logTail.onEvent((event) => {
        if (followId.current === null || event.id !== followId.current) return
        if (event.kind === 'lines') {
          const incoming = event.lines.map((line) => line.text)
          setLogs((cur) => (cur?.mode === 'follow' ? { ...cur, lines: appendLogLines(cur.lines, incoming) } : cur))
          return
        }
        followId.current = null
        const note = event.error ?? (event.code !== null && event.code !== 0 ? `exit ${event.code}` : undefined)
        setLogs((cur) => (cur?.mode === 'follow' ? { ...cur, live: 'ended', note } : cur))
      }),
    []
  )

  // Bám đáy khi có dòng mới — trừ khi user đã cuộn lên
  useEffect(() => {
    const el = logBox.current
    if (el && logs?.mode === 'follow' && stick.current) el.scrollTop = el.scrollHeight
  }, [logs])

  // Khung log nằm dưới bảng container: mở cho container khác thì kéo nó vào tầm nhìn
  const logName = logs?.name
  useEffect(() => {
    if (logName) logPane.current?.scrollIntoView({ block: 'nearest' })
  }, [logName])

  const host = hosts.find((h) => h.id === hostId)
  const groupName = (groupId: string | null): string => groups.find((g) => g.id === groupId)?.name ?? ''
  // Cờ production kế thừa qua chuỗi group — chỉ cần MỘT nhóm trên đường lên gốc bật là tính
  const isProduction = ((): boolean => {
    const byId = new Map(groups.map((g) => [g.id, g]))
    const seen = new Set<string>()
    let current = host?.groupId ?? null
    while (current && !seen.has(current)) {
      seen.add(current)
      const group = byId.get(current)
      if (!group) break
      if (group.production) return true
      current = group.parentId
    }
    return false
  })()

  const setSudo = (hid: string, on: boolean): Set<string> => {
    const next = new Set(sudoHosts)
    if (on) next.add(hid)
    else next.delete(hid)
    setSudoHosts(next)
    saveSudoHosts(next)
    return next
  }

  const load = async (hid = hostId, sudo = sudoHosts.has(hid)): Promise<void> => {
    if (!hid) return
    const my = ++gen.current
    setBusy(true)
    setError(null)
    try {
      const res = await window.infra.docker.list(hid, sudo)
      if (my !== gen.current) return
      if (!res.ok) {
        setRows(null)
        setError({ text: res.error ?? 'unknown', code: res.errorCode })
        return
      }
      setRows(res.containers)
    } catch (e) {
      if (my === gen.current) setError({ text: e instanceof Error ? e.message : String(e) })
    } finally {
      if (my === gen.current) setBusy(false)
    }
  }

  const loadDisk = async (hid = hostId, sudo = sudoHosts.has(hid)): Promise<void> => {
    if (!hid) return
    const my = ++diskGen.current
    setDiskBusy(true)
    try {
      const res = await window.infra.docker.disk(hid, sudo)
      if (my === diskGen.current) setDisk(res)
    } catch (e) {
      if (my === diskGen.current) setDisk({ ok: false, usage: [], images: [], error: e instanceof Error ? e.message : String(e) })
    } finally {
      if (my === diskGen.current) setDiskBusy(false)
    }
  }

  /** Tải lại màn đang xem. Màn còn lại bị bỏ dữ liệu cũ để lần mở sau tự tải với đúng host/sudo. */
  const reload = (hid = hostId, sudo = sudoHosts.has(hid), v = view): void => {
    if (v === 'disk') {
      gen.current += 1
      setBusy(false)
      setRows(null)
      setError(null)
      void loadDisk(hid, sudo)
    } else {
      diskGen.current += 1
      setDiskBusy(false)
      setDisk(null)
      void load(hid, sudo)
    }
  }

  const pickHost = (hid: string, v = view): void => {
    stopFollow()
    gen.current += 1
    diskGen.current += 1
    setHostId(hid)
    setRows(null)
    setDisk(null)
    setBusy(false)
    setDiskBusy(false)
    setAllImages(false)
    setTone(null)
    setLogs(null)
    setError(null)
    if (hid) reload(hid, sudoHosts.has(hid), v)
  }

  const pickView = (v: 'containers' | 'disk'): void => {
    if (v === view) return
    // Khung log chỉ hiện ở màn Container — rời màn thì dừng theo dõi, không để lệnh chạy khuất mắt
    pauseFollow()
    setView(v)
    if (!hostId) return
    if (v === 'disk' && disk === null && !diskBusy) void loadDisk()
    if (v === 'containers' && rows === null && !busy) void load()
  }

  const runAction = async (container: DockerContainerDto, action: DockerActionDto): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.infra.docker.action(hostId, container.name, action, sudoHosts.has(hostId))
      if (!res.ok) setError({ text: (res.error ?? (res.stderr.trim() || res.stdout.trim())) || `docker ${action}` })
    } catch (e) {
      setError({ text: e instanceof Error ? e.message : String(e) })
    }
    setBusy(false)
    void load()
  }

  const openLogs = async (name: string): Promise<void> => {
    stopFollow()
    setLogs({ name, mode: 'tail', text: null, lines: [], live: 'ended' })
    const put = (text: string): void => setLogs((cur) => (cur?.name === name && cur.mode === 'tail' ? { ...cur, text } : cur))
    try {
      const res = await window.infra.docker.logs(hostId, name, LOG_TAIL, sudoHosts.has(hostId))
      put(res.stdout || res.stderr || res.error || t('docker.logsEmpty'))
    } catch (e) {
      put(e instanceof Error ? e.message : String(e))
    }
  }

  const startFollow = async (name: string): Promise<void> => {
    stopFollow()
    const my = followGen.current
    stick.current = true
    setLogs({ name, mode: 'follow', text: null, lines: [], live: 'starting' })
    const end = (note: string): void => setLogs((cur) => (cur?.name === name && cur.mode === 'follow' ? { ...cur, live: 'ended', note } : cur))
    try {
      const res = await window.infra.docker.follow(hostId, name, LOG_TAIL, sudoHosts.has(hostId))
      if (my !== followGen.current) {
        // Trong lúc chờ mở, user đã đóng khung / đổi host / mở container khác: phiên vừa tạo không
        // còn ai nghe — dừng ngay, không để `docker logs -f` chạy mồ côi trên server
        if (res.ok) void window.infra.logTail.stop(res.id)
        return
      }
      if (!res.ok) return end(res.error)
      followId.current = res.id
      setLogs((cur) => (cur?.name === name && cur.mode === 'follow' ? { ...cur, live: 'live' } : cur))
    } catch (e) {
      if (my === followGen.current) end(e instanceof Error ? e.message : String(e))
    }
  }

  /** Dừng theo dõi nhưng giữ những dòng đã về để đọc tiếp. */
  function pauseFollow(): void {
    stopFollow()
    setLogs((cur) => (cur?.mode === 'follow' && cur.live !== 'ended' ? { ...cur, live: 'ended', note: undefined } : cur))
  }

  const closeLogs = (): void => {
    stopFollow()
    setLogs(null)
  }

  const copyPrune = (kind: DockerPruneKind): void => {
    const command = dockerPruneCommand(kind, sudoHosts.has(hostId))
    if (!command) return
    void navigator.clipboard.writeText(command).then(() => push(t('docker.pruneCopied', { command }), 'info'))
  }

  const openShell = (name: string): void => {
    const command = dockerShellCommand(name, sudoHosts.has(hostId))
    if (!command) return
    void navigator.clipboard.writeText(command).then(() => push(t('docker.shellCopied', { command }), 'info'))
    void useTabsStore.getState().openSsh(hostId)
  }

  const scanFleet = async (): Promise<void> => {
    const my = ++fleetGen.current
    const targets = hosts.map((h) => h.id)
    setFleet(Object.fromEntries(targets.map((id) => [id, { status: 'pending' } satisfies FleetCell])))
    setScanning(true)
    const queue = [...targets]
    const worker = async (): Promise<void> => {
      for (;;) {
        const id = queue.shift()
        if (!id || my !== fleetGen.current) return
        setFleet((cur) => ({ ...cur, [id]: { status: 'scanning' } }))
        let cell: FleetCell
        try {
          const res = await window.infra.docker.list(id, sudoHosts.has(id))
          cell = res.ok
            ? { status: 'done', summary: dockerSummary(res.containers) }
            : { status: 'error', errorCode: res.errorCode, error: res.error }
        } catch (e) {
          cell = { status: 'error', error: e instanceof Error ? e.message : String(e) }
        }
        if (my !== fleetGen.current) return
        setFleet((cur) => ({ ...cur, [id]: cell }))
      }
    }
    await Promise.all(Array.from({ length: Math.min(FLEET_CONCURRENCY, targets.length) }, worker))
    if (my === fleetGen.current) setScanning(false)
  }

  const stopFleet = (): void => {
    fleetGen.current += 1
    setScanning(false)
    // Host chưa tới lượt hoặc đang quét dở: bỏ khỏi lưới thay vì để treo chữ "đang quét"
    setFleet((cur) => Object.fromEntries(Object.entries(cur).filter(([, c]) => c.status === 'done' || c.status === 'error')))
  }

  const summary = dockerSummary(rows ?? [])
  const needle = filter.trim().toLowerCase()
  const visible = (rows ?? []).filter(
    (c) =>
      (tone === null || dockerTone(c) === tone) &&
      (!needle || c.name.toLowerCase().includes(needle) || c.image.toLowerCase().includes(needle) || (c.project ?? '').toLowerCase().includes(needle))
  )
  const grouped = groupDockerContainers(visible)
  // CPU của một container có thể vượt 100% (nhiều lõi) → thang đo lấy theo giá trị lớn nhất đang thấy
  const cpuMax = Math.max(100, ...visible.map((c) => c.cpuPct ?? 0))

  const fleetDone = Object.values(fleet).filter((c) => c.status === 'done' || c.status === 'error').length
  const fleetTotal = Object.keys(fleet).length
  const fleetHosts = hosts
    .filter((h) => fleet[h.id])
    // Host có container sự cố đứng đầu, rồi host có container, rồi host lỗi/không có Docker
    .sort((a, b) => {
      const rank = (id: string): number => {
        const cell = fleet[id]
        if (!cell || cell.status !== 'done') return cell?.status === 'error' ? 3 : 2
        return (cell.summary?.problem ?? 0) > 0 ? 0 : 1
      }
      return rank(a.id) - rank(b.id) || a.label.localeCompare(b.label, undefined, { numeric: true })
    })

  const diskError = disk && !disk.ok ? { text: disk.error ?? 'unknown', code: disk.errorCode } : null
  const diskTotals = dockerDiskTotals(disk?.usage ?? [])
  const images = (disk?.images ?? []).filter((i) => !needle || `${i.repository}:${i.tag}`.toLowerCase().includes(needle) || i.id.toLowerCase().includes(needle))
  const imageMax = Math.max(1, ...images.map((i) => i.sizeBytes ?? 0))
  const shownImages = allImages ? images : images.slice(0, IMAGES_SHOWN)
  const pruneCommand = prune ? dockerPruneCommand(prune, sudoHosts.has(hostId)) : null

  const renderError = (err: { text: string; code?: DockerErrorCode }) => {
    const key = err.code ? ERROR_KEY[err.code] : undefined
    return (
      <div className="border-danger/60 mb-3 rounded border px-3 py-2 text-xs">
        <p className="text-danger">{key ? t(key) : err.text}</p>
        {key && <p className="text-subtle mt-1 font-mono text-[10px] break-all">{err.text}</p>}
        {err.code === 'permission' && !sudoHosts.has(hostId) && (
          <Button className="mt-2 !px-2 !py-1 !text-xs" onClick={() => reload(hostId, setSudo(hostId, true).has(hostId))}>
            {t('docker.trySudo')}
          </Button>
        )}
        {err.code === 'sudo-password' && sudoHosts.has(hostId) && (
          <Button className="mt-2 !px-2 !py-1 !text-xs" onClick={() => reload(hostId, setSudo(hostId, false).has(hostId))}>
            {t('docker.dropSudo')}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto px-4 py-3">
      <div className="mx-auto w-full max-w-[1400px]">
        <p className="text-muted mb-3 max-w-4xl text-xs leading-relaxed">{t('docker.desc')}</p>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="border-edge flex overflow-hidden rounded border text-xs" role="tablist">
            {(['host', 'fleet'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => {
                  if (m !== 'host') pauseFollow()
                  setMode(m)
                }}
                className={`cursor-pointer px-3 py-1 ${mode === m ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
              >
                {t(m === 'host' ? 'docker.modeHost' : 'docker.modeFleet')}
              </button>
            ))}
          </div>

          {mode === 'host' && (
            <>
              <Select className="!w-56" value={hostId} onChange={(e) => pickHost(e.target.value)}>
                <option value="">{t('procs.chooseHost')}</option>
                {hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.label}
                  </option>
                ))}
              </Select>
              <div className="border-edge flex overflow-hidden rounded border text-xs" role="tablist">
                {(['containers', 'disk'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={view === v}
                    onClick={() => pickView(v)}
                    className={`cursor-pointer px-3 py-1 ${view === v ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
                  >
                    {t(v === 'containers' ? 'docker.viewContainers' : 'docker.viewDisk')}
                  </button>
                ))}
              </div>
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={t(view === 'disk' ? 'docker.filterImagesPh' : 'docker.filterPh')}
                className="ui-field border-edge bg-input text-content placeholder-subtle focus:border-accent min-w-40 flex-1 rounded border px-2 py-1 text-xs outline-none"
              />
              <label className="text-muted flex cursor-pointer items-center gap-1.5 text-xs" title={t('docker.sudoHint')}>
                <input
                  type="checkbox"
                  disabled={!hostId}
                  checked={sudoHosts.has(hostId)}
                  onChange={(e) => {
                    // Lệnh theo dõi đang chạy được dựng với lựa chọn sudo CŨ — dừng, user mở lại nếu cần
                    pauseFollow()
                    reload(hostId, setSudo(hostId, e.target.checked).has(hostId))
                  }}
                />
                sudo
              </label>
              <Button className="!px-2 !py-1 !text-xs" disabled={!hostId || busy || diskBusy} onClick={() => reload()} title={t('docker.refresh')}>
                {busy || diskBusy ? '…' : '↻'}
              </Button>
            </>
          )}

          {mode === 'fleet' && (
            <>
              {scanning ? (
                <Button className="!px-3 !py-1 !text-xs" onClick={stopFleet}>
                  {t('docker.fleetStop')}
                </Button>
              ) : (
                <Button variant="primary" className="!px-3 !py-1 !text-xs" disabled={hosts.length === 0} onClick={() => void scanFleet()}>
                  {t('docker.fleetScan', { n: hosts.length })}
                </Button>
              )}
              {fleetTotal > 0 && (
                <span className="text-subtle text-xs tabular-nums">{t('docker.fleetProgress', { done: fleetDone, total: fleetTotal })}</span>
              )}
            </>
          )}
        </div>

        {/* ════ Một host ════ */}
        {mode === 'host' && view === 'containers' && (
          <>
            {error && renderError(error)}

            {summary.total > 0 && (
              <div className="mb-2">
                <div className="grid grid-cols-2 gap-1.5 @2xl:grid-cols-4">
                  {TONES.map((key) => {
                    const count = summary[key]
                    const on = tone === key
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={on}
                        disabled={count === 0}
                        onClick={() => setTone(on ? null : key)}
                        className={`bg-input flex items-center gap-2 rounded border px-2.5 py-1.5 text-left disabled:opacity-50 ${
                          on ? 'border-accent' : key === 'problem' && count > 0 ? 'border-danger/70 hover:bg-hover cursor-pointer' : 'border-edge hover:bg-hover cursor-pointer'
                        } ${count === 0 ? '!cursor-default' : ''}`}
                      >
                        <span className={`text-lg leading-none font-semibold tabular-nums ${count > 0 ? TONE_TEXT[key] : 'text-subtle'}`}>{count}</span>
                        <span className="text-muted min-w-0 truncate text-[11px]">{t(TONE_KEY[key])}</span>
                      </button>
                    )
                  })}
                </div>
                <div className="bg-app mt-1.5 flex h-1.5 overflow-hidden rounded-sm">
                  {TONES.map(
                    (key) => summary[key] > 0 && <div key={key} className={`h-full ${TONE_BG[key]}`} style={{ width: `${(summary[key] / summary.total) * 100}%` }} />
                  )}
                </div>
              </div>
            )}

            {rows === null && !error && (
              <p className="text-subtle border-edge rounded border px-3 py-8 text-center text-xs">{busy ? '…' : t('docker.pickFirst')}</p>
            )}
            {rows !== null && rows.length === 0 && (
              <p className="text-subtle border-edge rounded border px-3 py-8 text-center text-xs">{t('docker.empty')}</p>
            )}
            {rows !== null && rows.length > 0 && visible.length === 0 && (
              <p className="text-subtle border-edge rounded border px-3 py-8 text-center text-xs">{t('procs.empty')}</p>
            )}

            {grouped.map((group) => (
              <div key={group.project ?? ''} className="border-edge mb-2 overflow-hidden rounded border">
                <div className="bg-panel border-edge flex items-center gap-2 border-b px-2.5 py-1.5">
                  <span className="text-content text-xs font-medium">{group.project ?? t('docker.standalone')}</span>
                  {group.project !== null && <span className="text-subtle text-[10px]">compose</span>}
                  <span className="text-subtle ml-auto text-[10px] tabular-nums">{t('docker.count', { n: group.containers.length })}</span>
                </div>
                <div className="overflow-x-auto">
                  {/* table-fixed + colgroup: mỗi compose project là một bảng riêng, để tự co thì cột
                      của các bảng lệch nhau và mắt không dò dọc được */}
                  <table className="w-full min-w-[640px] table-fixed text-[11px]">
                    <colgroup>
                      <col className="w-[18%]" />
                      <col className="w-[20%]" />
                      <col className="w-[18%]" />
                      <col className="hidden @4xl:table-column" />
                      <col className="w-[104px]" />
                      <col className="w-[104px]" />
                      <col className="hidden w-[150px] @5xl:table-column" />
                      <col className="w-[116px]" />
                    </colgroup>
                    <thead className="text-subtle text-left">
                      <tr>
                        <th className="px-2 py-1 font-medium">{t('docker.colName')}</th>
                        <th className="px-2 py-1 font-medium">{t('docker.colImage')}</th>
                        <th className="px-2 py-1 font-medium">{t('docker.colStatus')}</th>
                        <th className="hidden px-2 py-1 font-medium @4xl:table-cell">{t('docker.colPorts')}</th>
                        <th className="px-2 py-1 text-right font-medium">CPU %</th>
                        <th className="px-2 py-1 text-right font-medium">RAM %</th>
                        <th className="hidden px-2 py-1 text-right font-medium @5xl:table-cell">RAM</th>
                        <th className="px-2 py-1" />
                      </tr>
                    </thead>
                    <tbody className="divide-edge/60 divide-y">
                      {group.containers.map((c) => {
                        const kind = dockerTone(c)
                        const up = c.state === 'running' || c.state === 'paused' || c.state === 'restarting'
                        return (
                          <tr key={c.id} className="hover:bg-hover">
                            <td className="px-2 py-1">
                              <div className="flex items-center gap-1.5">
                                <span className={`inline-block size-1.5 shrink-0 rounded-full ${TONE_BG[kind]}`} />
                                <span className="text-content truncate font-mono" title={c.name}>
                                  {c.name}
                                </span>
                              </div>
                            </td>
                            <td className="text-subtle max-w-56 truncate px-2 py-1 font-mono" title={c.image}>
                              {c.image}
                            </td>
                            <td className={`max-w-56 truncate px-2 py-1 ${kind === 'problem' ? 'text-danger' : 'text-muted'}`} title={c.status}>
                              {c.status}
                            </td>
                            <td className="text-subtle hidden max-w-64 truncate px-2 py-1 font-mono @4xl:table-cell" title={c.ports}>
                              {c.ports || '—'}
                            </td>
                            <td className="px-2 py-1 text-right font-mono">
                              <Meter value={c.cpuPct} max={cpuMax} />
                            </td>
                            <td className="px-2 py-1 text-right font-mono">
                              <Meter value={c.memPct} max={100} />
                            </td>
                            <td className="text-muted hidden px-2 py-1 text-right font-mono whitespace-nowrap @5xl:table-cell">{c.memUsage ?? '—'}</td>
                            <td className="px-2 py-1 text-right whitespace-nowrap">
                              {!up && (
                                <button type="button" className="text-subtle hover:text-success cursor-pointer px-1" title={t('docker.start')} onClick={() => setConfirm({ container: c, action: 'start' })}>
                                  ▶
                                </button>
                              )}
                              {up && (
                                <button type="button" className="text-subtle hover:text-danger cursor-pointer px-1" title={t('docker.stop')} onClick={() => setConfirm({ container: c, action: 'stop' })}>
                                  ⏹
                                </button>
                              )}
                              <button type="button" className="text-subtle hover:text-warning cursor-pointer px-1" title={t('docker.restart')} onClick={() => setConfirm({ container: c, action: 'restart' })}>
                                ↻
                              </button>
                              <button type="button" className="text-subtle hover:text-content cursor-pointer px-1" title={t('docker.logs')} onClick={() => void openLogs(c.name)}>
                                📜
                              </button>
                              {c.state === 'running' && (
                                <button type="button" className="text-subtle hover:text-content cursor-pointer px-1 font-mono" title={t('docker.shell')} onClick={() => openShell(c.name)}>
                                  &gt;_
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}

            {logs && (
              <div ref={logPane} className="border-edge mt-2 rounded border">
                <div className="border-edge bg-panel flex flex-wrap items-center gap-2 border-b px-2 py-1">
                  <span className="text-subtle min-w-0 flex-1 truncate font-mono text-[10px]">
                    docker logs {logs.mode === 'follow' ? '-f ' : ''}--tail {LOG_TAIL} {logs.name}
                  </span>
                  {logs.mode === 'follow' && (
                    <span className={`flex items-center gap-1 text-[10px] ${logs.live === 'live' ? 'text-success' : 'text-subtle'}`}>
                      {logs.live === 'live' && <span className="bg-success inline-block size-1.5 rounded-full" />}
                      {t(logs.live === 'live' ? 'docker.followLive' : logs.live === 'starting' ? 'docker.followStarting' : 'docker.followEnded')}
                    </span>
                  )}
                  {logs.mode === 'follow' && logs.live !== 'ended' ? (
                    <button type="button" className="border-edge text-muted hover:text-content cursor-pointer rounded border px-1.5 py-0.5 text-[10px]" onClick={pauseFollow}>
                      ⏸ {t('docker.followStop')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="border-edge text-muted hover:text-content cursor-pointer rounded border px-1.5 py-0.5 text-[10px]"
                      title={t('docker.followHint')}
                      onClick={() => void startFollow(logs.name)}
                    >
                      ▶ {t('docker.follow')}
                    </button>
                  )}
                  {logs.mode === 'tail' && (
                    <button type="button" className="text-subtle hover:text-content cursor-pointer text-xs" title={t('docker.refresh')} onClick={() => void openLogs(logs.name)}>
                      ↻
                    </button>
                  )}
                  <button type="button" className="text-subtle hover:text-content cursor-pointer text-xs" onClick={closeLogs}>
                    ✕
                  </button>
                </div>
                <pre
                  ref={logBox}
                  onScroll={(e) => {
                    const el = e.currentTarget
                    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
                  }}
                  className="text-muted max-h-72 overflow-auto p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap select-text"
                >
                  {logs.mode === 'tail'
                    ? (logs.text ?? '…')
                    : logs.lines.length > 0
                      ? logs.lines.join('\n')
                      : logs.live === 'starting'
                        ? '…'
                        : logs.live === 'live'
                          ? t('docker.followWaiting')
                          : ''}
                </pre>
                {logs.mode === 'follow' && (logs.note || logs.lines.length >= DOCKER_FOLLOW_MAX_LINES) && (
                  <div className="border-edge text-subtle border-t px-2 py-1 text-[10px]">
                    {logs.note && <span className="text-danger mr-2 font-mono break-all">{logs.note}</span>}
                    {logs.lines.length >= DOCKER_FOLLOW_MAX_LINES && t('docker.followCapped', { n: DOCKER_FOLLOW_MAX_LINES })}
                  </div>
                )}
              </div>
            )}

            <p className="text-subtle mt-3 max-w-4xl text-[10px] leading-relaxed">{t('docker.note')}</p>
          </>
        )}

        {/* ════ Một host — dung lượng ════ */}
        {mode === 'host' && view === 'disk' && (
          <>
            {diskError && renderError(diskError)}
            {disk === null && (
              <p className="text-subtle border-edge rounded border px-3 py-8 text-center text-xs">{t(diskBusy ? 'docker.diskLoading' : 'docker.diskPick')}</p>
            )}

            {disk?.ok && (
              <>
                <div className="ui-well border-edge bg-input mb-2 rounded border px-3 py-2">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-content text-lg leading-none font-semibold tabular-nums">{formatDockerBytes(diskTotals.sizeBytes)}</span>
                    <span className="text-muted text-[11px]">{t('docker.diskTotal')}</span>
                    <span className="text-warning ml-auto text-sm font-medium tabular-nums">{formatDockerBytes(diskTotals.reclaimBytes)}</span>
                    <span className="text-muted text-[11px]">{t('docker.diskReclaim')}</span>
                  </div>
                  <div className="bg-app mt-2 flex h-2 overflow-hidden rounded-sm">
                    {disk.usage.map(
                      (u) =>
                        (u.sizeBytes ?? 0) > 0 && (
                          <div
                            key={u.label}
                            className={`h-full ${DISK_BG[u.kind]}`}
                            style={{ width: `${((u.sizeBytes ?? 0) / Math.max(1, diskTotals.sizeBytes)) * 100}%` }}
                            title={`${DISK_KEY[u.kind] ? t(DISK_KEY[u.kind]!) : u.label}: ${formatDockerBytes(u.sizeBytes)}`}
                          />
                        )
                    )}
                  </div>
                </div>

                <div className="mb-3 grid gap-2 @2xl:grid-cols-2 @5xl:grid-cols-4">
                  {disk.usage.map((u) => {
                    const size = u.sizeBytes ?? 0
                    const reclaim = Math.min(size, u.reclaimBytes ?? 0)
                    const kindKey = DISK_KEY[u.kind]
                    return (
                      <div key={u.label} className="ui-well border-edge bg-input flex flex-col gap-1.5 rounded border px-2.5 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className={`inline-block size-2 shrink-0 rounded-sm ${DISK_BG[u.kind]}`} />
                          <span className="text-content min-w-0 truncate text-xs font-medium">{kindKey ? t(kindKey) : u.label}</span>
                          {u.total !== null && (
                            <span className="text-subtle ml-auto text-[10px] whitespace-nowrap tabular-nums">
                              {t('docker.diskInUse', { active: u.active ?? '?', total: u.total })}
                            </span>
                          )}
                        </div>
                        <span className="text-content text-base leading-none font-semibold tabular-nums">{formatDockerBytes(u.sizeBytes)}</span>
                        {/* Phần vàng = Docker cho là bỏ được; phần còn lại đang có container dùng */}
                        <span className="bg-app flex h-1.5 overflow-hidden rounded-sm">
                          {size > 0 && <span className="bg-edge-strong h-full" style={{ width: `${((size - reclaim) / size) * 100}%` }} />}
                          {size > 0 && reclaim > 0 && <span className="bg-warning h-full" style={{ width: `${(reclaim / size) * 100}%` }} />}
                        </span>
                        <span className={`text-[11px] tabular-nums ${reclaim > 0 ? 'text-warning' : 'text-subtle'}`}>
                          {u.reclaimBytes === null ? '—' : t('docker.diskReclaimOf', { size: formatDockerBytes(u.reclaimBytes) })}
                        </span>
                        <div className="mt-auto flex flex-wrap gap-1 pt-0.5">
                          {DOCKER_PRUNE_BY_KIND[u.kind].map((kind) => (
                            <button
                              key={kind}
                              type="button"
                              onClick={() => setPrune(kind)}
                              title={dockerPruneCommand(kind, sudoHosts.has(hostId)) ?? undefined}
                              className="ui-tbtn border-edge text-muted hover:text-content hover:bg-hover cursor-pointer rounded border px-1.5 py-0.5 text-[10px]"
                            >
                              📋 {t(PRUNE_LABEL[kind])}
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>

                {disk.images.length > 0 && (
                  <div className="border-edge mb-2 overflow-hidden rounded border">
                    <div className="bg-panel border-edge flex items-center gap-2 border-b px-2.5 py-1.5">
                      <span className="text-content text-xs font-medium">{t('docker.imagesTitle')}</span>
                      <span className="text-subtle ml-auto text-[10px] tabular-nums">
                        {images.length === disk.images.length ? images.length : `${images.length}/${disk.images.length}`}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[560px] table-fixed text-[11px]">
                        <colgroup>
                          <col />
                          <col className="w-[110px]" />
                          <col className="hidden w-[130px] @3xl:table-column" />
                          <col className="w-[200px]" />
                        </colgroup>
                        <thead className="text-subtle text-left">
                          <tr>
                            <th className="px-2 py-1 font-medium">{t('docker.colImage')}</th>
                            <th className="px-2 py-1 font-medium">ID</th>
                            <th className="hidden px-2 py-1 font-medium @3xl:table-cell">{t('docker.colCreated')}</th>
                            <th className="px-2 py-1 text-right font-medium">{t('docker.colSize')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-edge/60 divide-y">
                          {shownImages.map((i, index) => (
                            <tr key={`${i.id}:${i.repository}:${i.tag}:${index}`} className="hover:bg-hover">
                              <td className="px-2 py-1">
                                <div className="flex items-center gap-1.5">
                                  <span className={`truncate font-mono ${i.dangling ? 'text-subtle' : 'text-content'}`} title={`${i.repository}:${i.tag}`}>
                                    {i.repository}
                                    <span className="text-subtle">:{i.tag}</span>
                                  </span>
                                  {i.dangling && <span className="border-warning/60 text-warning shrink-0 rounded border px-1 text-[9px]">{t('docker.imgDangling')}</span>}
                                </div>
                              </td>
                              <td className="text-subtle truncate px-2 py-1 font-mono">{i.id.replace(/^sha256:/, '').slice(0, 12)}</td>
                              <td className="text-subtle hidden truncate px-2 py-1 @3xl:table-cell">{i.created || '—'}</td>
                              <td className="px-2 py-1">
                                <div className="flex items-center justify-end gap-1.5 font-mono">
                                  <span className="text-content whitespace-nowrap">{formatDockerBytes(i.sizeBytes)}</span>
                                  <span className="bg-edge inline-block h-1.5 w-20 shrink-0 overflow-hidden rounded-sm">
                                    <span className="bg-accent block h-full rounded-sm" style={{ width: `${((i.sizeBytes ?? 0) / imageMax) * 100}%` }} />
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {images.length === 0 && <p className="text-subtle px-3 py-4 text-center text-xs">{t('procs.empty')}</p>}
                    {!allImages && images.length > IMAGES_SHOWN && (
                      <button type="button" className="text-muted hover:text-content hover:bg-hover border-edge w-full cursor-pointer border-t px-2 py-1 text-[11px]" onClick={() => setAllImages(true)}>
                        {t('docker.imgShowAll', { n: images.length })}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}

            <p className="text-subtle mt-3 max-w-4xl text-[10px] leading-relaxed">{t('docker.diskNote')}</p>
          </>
        )}

        {/* ════ Cả fleet ════ */}
        {mode === 'fleet' && (
          <>
            {fleetTotal === 0 && <p className="text-subtle border-edge rounded border px-3 py-8 text-center text-xs">{t('docker.fleetHint')}</p>}
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
              {fleetHosts.map((h) => {
                const cell = fleet[h.id]!
                const s = cell.summary
                const problem = (s?.problem ?? 0) > 0
                const errKey = cell.errorCode ? ERROR_KEY[cell.errorCode] : undefined
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      setMode('host')
                      setView('containers')
                      pickHost(h.id, 'containers')
                    }}
                    title={cell.status === 'error' ? cell.error : undefined}
                    className={`bg-input hover:bg-hover flex cursor-pointer flex-col gap-1 rounded border px-2.5 py-2 text-left ${
                      problem ? 'border-danger/70' : cell.status === 'done' && (s?.running ?? 0) > 0 ? 'border-success/50' : 'border-edge'
                    }`}
                  >
                    <span className="text-content truncate text-xs font-medium">{h.label}</span>
                    <span className="text-subtle truncate text-[10px]">{groupName(h.groupId) || ' '}</span>
                    {cell.status === 'pending' && <span className="text-subtle text-[11px]">{t('docker.fleetPending')}</span>}
                    {cell.status === 'scanning' && <span className="text-accent-fg text-[11px]">{t('docker.fleetScanning')}</span>}
                    {cell.status === 'error' && (
                      <span className="text-subtle line-clamp-2 text-[11px] leading-snug">{errKey ? t(errKey) : (cell.error ?? '').slice(0, 80)}</span>
                    )}
                    {cell.status === 'done' && s && s.total === 0 && <span className="text-subtle text-[11px]">{t('docker.fleetNone')}</span>}
                    {cell.status === 'done' && s && s.total > 0 && (
                      <>
                        <span className="flex items-baseline gap-1.5">
                          <span className="text-success text-lg leading-none font-semibold tabular-nums">{s.running}</span>
                          <span className="text-muted text-[11px]">{t('docker.fleetRunning', { total: s.total })}</span>
                        </span>
                        <span className={`text-[11px] ${problem ? 'text-danger' : 'text-subtle'}`}>
                          {problem ? t('docker.fleetProblem', { n: s.problem }) : t('docker.fleetOk')}
                        </span>
                        <span className="bg-app flex h-1 overflow-hidden rounded-sm">
                          {TONES.map((key) => s[key] > 0 && <span key={key} className={`h-full ${TONE_BG[key]}`} style={{ width: `${(s[key] / s.total) * 100}%` }} />)}
                        </span>
                      </>
                    )}
                  </button>
                )
              })}
            </div>
            <p className="text-subtle mt-3 max-w-4xl text-[10px] leading-relaxed">{t('docker.fleetNote')}</p>
          </>
        )}
      </div>

      {confirm && (
        <ConfirmModal
          title={`docker ${confirm.action}`}
          message={
            <>
              {t('docker.confirm', { action: confirm.action, name: confirm.container.name, host: host?.label ?? '' })}
              {isProduction && <div className="text-danger mt-2 font-medium">{t('docker.confirmProduction')}</div>}
            </>
          }
          confirmLabel={t(ACTION_KEY[confirm.action])}
          onConfirm={() => {
            const c = confirm
            setConfirm(null)
            void runAction(c.container, c.action)
          }}
          onCancel={() => setConfirm(null)}
        />
      )}

      {prune && pruneCommand && (
        <ConfirmModal
          title={t('docker.pruneTitle')}
          message={
            <>
              <code className="bg-app text-content block rounded px-2 py-1 font-mono text-xs break-all select-text">{pruneCommand}</code>
              <div className="mt-2">{t(PRUNE_WARN[prune])}</div>
              <div className="text-muted mt-2 text-xs">{t('docker.pruneNote', { host: host?.label ?? '' })}</div>
              {isProduction && <div className="text-danger mt-2 font-medium">{t('docker.confirmProduction')}</div>}
            </>
          }
          confirmLabel={t('docker.pruneCopy')}
          onConfirm={() => {
            const kind = prune
            setPrune(null)
            copyPrune(kind)
          }}
          onCancel={() => setPrune(null)}
        />
      )}
    </div>
  )
}
