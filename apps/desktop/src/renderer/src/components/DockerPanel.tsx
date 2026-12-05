import { useEffect, useRef, useState } from 'react'
import {
  dockerShellCommand,
  dockerSummary,
  dockerTone,
  groupDockerContainers,
  type DockerActionDto,
  type DockerContainerDto,
  type DockerErrorCode,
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
 *    `docker stats`, start/stop/restart có xác nhận, xem log, và nút vào shell.
 *  - **Cả fleet**: mỗi host một ô với số container đang chạy / có sự cố — bấm ô để vào host đó.
 *    Quét chỉ chạy khi user bấm: nó mở một kết nối SSH tới TỪNG host.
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
  const [logs, setLogs] = useState<{ name: string; text: string | null } | null>(null)
  const [fleet, setFleet] = useState<Record<string, FleetCell>>({})
  const [scanning, setScanning] = useState(false)
  const gen = useRef(0)
  const fleetGen = useRef(0)

  // Tab bị đóng giữa lúc quét: bỏ kết quả về sau, không setState trên component đã gỡ
  useEffect(
    () => () => {
      gen.current += 1
      fleetGen.current += 1
    },
    []
  )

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

  const pickHost = (hid: string): void => {
    setHostId(hid)
    setRows(null)
    setTone(null)
    setLogs(null)
    setError(null)
    if (hid) void load(hid)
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
    setLogs({ name, text: null })
    try {
      const res = await window.infra.docker.logs(hostId, name, LOG_TAIL, sudoHosts.has(hostId))
      const body = res.stdout || res.stderr || res.error || t('docker.logsEmpty')
      setLogs((cur) => (cur?.name === name ? { name, text: body } : cur))
    } catch (e) {
      setLogs((cur) => (cur?.name === name ? { name, text: e instanceof Error ? e.message : String(e) } : cur))
    }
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

  const errorKey = error?.code ? ERROR_KEY[error.code] : undefined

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
                onClick={() => setMode(m)}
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
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={t('docker.filterPh')}
                className="border-edge bg-input text-content placeholder-subtle focus:border-accent min-w-40 flex-1 rounded border px-2 py-1 text-xs outline-none"
              />
              <label className="text-muted flex cursor-pointer items-center gap-1.5 text-xs" title={t('docker.sudoHint')}>
                <input
                  type="checkbox"
                  disabled={!hostId}
                  checked={sudoHosts.has(hostId)}
                  onChange={(e) => {
                    const next = setSudo(hostId, e.target.checked)
                    void load(hostId, next.has(hostId))
                  }}
                />
                sudo
              </label>
              <Button className="!px-2 !py-1 !text-xs" disabled={!hostId || busy} onClick={() => void load()} title={t('docker.refresh')}>
                {busy ? '…' : '↻'}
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
        {mode === 'host' && (
          <>
            {error && (
              <div className="border-danger/60 mb-3 rounded border px-3 py-2 text-xs">
                <p className="text-danger">{errorKey ? t(errorKey) : error.text}</p>
                {errorKey && <p className="text-subtle mt-1 font-mono text-[10px] break-all">{error.text}</p>}
                {error.code === 'permission' && !sudoHosts.has(hostId) && (
                  <Button
                    className="mt-2 !px-2 !py-1 !text-xs"
                    onClick={() => {
                      const next = setSudo(hostId, true)
                      void load(hostId, next.has(hostId))
                    }}
                  >
                    {t('docker.trySudo')}
                  </Button>
                )}
                {error.code === 'sudo-password' && sudoHosts.has(hostId) && (
                  <Button
                    className="mt-2 !px-2 !py-1 !text-xs"
                    onClick={() => {
                      const next = setSudo(hostId, false)
                      void load(hostId, next.has(hostId))
                    }}
                  >
                    {t('docker.dropSudo')}
                  </Button>
                )}
              </div>
            )}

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
              <div className="border-edge mt-2 rounded border">
                <div className="border-edge bg-panel flex items-center gap-2 border-b px-2 py-1">
                  <span className="text-subtle min-w-0 flex-1 truncate font-mono text-[10px]">
                    docker logs --tail {LOG_TAIL} {logs.name}
                  </span>
                  <button type="button" className="text-subtle hover:text-content cursor-pointer text-xs" title={t('docker.refresh')} onClick={() => void openLogs(logs.name)}>
                    ↻
                  </button>
                  <button type="button" className="text-subtle hover:text-content cursor-pointer text-xs" onClick={() => setLogs(null)}>
                    ✕
                  </button>
                </div>
                <pre className="text-muted max-h-72 overflow-auto p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap select-text">{logs.text ?? '…'}</pre>
              </div>
            )}

            <p className="text-subtle mt-3 max-w-4xl text-[10px] leading-relaxed">{t('docker.note')}</p>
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
                      pickHost(h.id)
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
    </div>
  )
}
