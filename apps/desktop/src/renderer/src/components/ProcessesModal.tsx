import { useEffect, useRef, useState } from 'react'
import { buildProcessTree, kernelThreadRoot, loadByUser, sortProcesses, type ProcessInfoDto } from '@infra/shared'
import { useDataStore } from '../stores/data'
import { Button, ConfirmModal, ModalOrPanel, Select } from './ui'
import { OpenInTabButton } from './OpenInTabButton'
import { useT } from '../i18n'

const REFRESH_MS = 5_000
/** Chế độ danh sách: hiện chừng này tiến trình nặng nhất trước, phần còn lại sau một nút bấm. */
const LIST_SHOWN = 100
/** Chế độ cây: mỗi cấp thụt vào chừng này px; cắt ở một độ sâu để cột lệnh không bị đẩy ra khỏi bảng. */
const INDENT_PX = 14
const INDENT_MAX_DEPTH = 12
/** Thanh theo user: vẽ riêng ngần này user nặng nhất, còn lại gộp thành "khác". */
const USERS_SHOWN = 5
/** Đậm dần theo thứ hạng — user nặng nhất đậm nhất. Không dùng màu trạng thái (đỏ/vàng) vì đây không phải cảnh báo. */
const USER_MIX = [90, 65, 45, 30, 18]

/** Số + thanh ngang ngay trong ô: lướt mắt theo cột là thấy tiến trình nào trội. */
function Meter({ value, max, warn }: { value: number; max: number; warn: boolean }) {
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
 * F33 — Process viewer kiểu top: list process của 1 host SSH qua kênh exec riêng
 * (không đụng terminal đang mở, xuyên login-script như Bulk). Sort CPU/RAM, filter,
 * kill có confirm (TERM trước; KILL cho tiến trình cứng đầu). Linux only.
 *
 * Main trả về CẢ MÁY (kèm PID cha), nên "theo user" là số thật của máy và có thêm chế độ CÂY:
 * cha trước, con thụt vào, mỗi nhánh kèm tổng của cả nhánh — thấy được `php-fpm` master nhẹ
 * tênh nhưng 30 worker của nó đang ăn hết CPU. Dựng cây là hàm thuần ở `@infra/shared`.
 */
export function ProcessesModal({ onClose, embedded }: { onClose?: () => void; embedded?: boolean }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts).filter((h) => h.protocol === 'ssh')
  const [hostId, setHostId] = useState('')
  const [sortBy, setSortBy] = useState<'cpu' | 'mem'>('cpu')
  const [filter, setFilter] = useState('')
  const [auto, setAuto] = useState(false)
  const [rows, setRows] = useState<ProcessInfoDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmKill, setConfirmKill] = useState<{ proc: ProcessInfoDto; signal: 'TERM' | 'KILL' } | null>(null)
  const [total, setTotal] = useState(0)
  const [mode, setMode] = useState<'list' | 'tree'>('list')
  const [showAll, setShowAll] = useState(false)
  /** PID mà user đã bấm đổi trạng thái mở/gọn so với mặc định (mặc định: chỉ nhánh luồng nhân thu gọn). */
  const [toggled, setToggled] = useState<Set<number>>(new Set())
  // Đổi host/sort giữa chừng → response cũ về muộn không được đè kết quả mới
  const gen = useRef(0)

  const load = async (hid = hostId, sort = sortBy): Promise<void> => {
    if (!hid) return
    const my = ++gen.current
    setBusy(true)
    setError(null)
    const res = await window.infra.hostTools.listProcesses(hid, sort)
    if (my !== gen.current) return
    setBusy(false)
    if (!res.ok) {
      setError(res.error ?? 'unknown')
      return
    }
    setRows(res.processes)
    setTotal(res.total)
  }

  // Auto-refresh 5s khi bật (chỉ khi đã chọn host)
  useEffect(() => {
    if (!auto || !hostId) return
    const timer = setInterval(() => void load(), REFRESH_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, hostId, sortBy])

  const kill = async (proc: ProcessInfoDto, signal: 'TERM' | 'KILL'): Promise<void> => {
    const res = await window.infra.hostTools.killProcess(hostId, proc.pid, signal)
    if (!res.ok) setError(res.error ?? res.stderr ?? 'kill lỗi')
    else void load()
  }

  const needle = filter.trim().toLowerCase()
  const matches = (p: ProcessInfoDto): boolean =>
    !needle || p.command.toLowerCase().includes(needle) || p.user.toLowerCase().includes(needle) || String(p.pid) === needle
  // Sắp lại ở đây để đổi CPU/RAM là thấy ngay, không phải chờ lượt tải mới
  const filtered = sortProcesses((rows ?? []).filter(matches), sortBy)
  const listRows = showAll ? filtered : filtered.slice(0, LIST_SHOWN)

  const kernelPid = kernelThreadRoot(rows ?? [])
  const collapsed = new Set(toggled)
  if (kernelPid !== null) {
    if (toggled.has(kernelPid)) collapsed.delete(kernelPid)
    else collapsed.add(kernelPid)
  }
  const tree = mode === 'tree' ? buildProcessTree(rows ?? [], { sortBy, collapsed, match: needle ? matches : undefined }) : []
  const toggle = (pid: number): void =>
    setToggled((cur) => {
      const next = new Set(cur)
      if (next.has(pid)) next.delete(pid)
      else next.add(pid)
      return next
    })
  const shownCount = mode === 'tree' ? tree.length : filtered.length

  const killButtons = (p: ProcessInfoDto) => (
    <>
      <button className="text-subtle hover:text-danger rounded px-1 opacity-0 group-hover:opacity-100" title={t('procs.kill')} onClick={() => setConfirmKill({ proc: p, signal: 'TERM' })}>
        ✕
      </button>
      <button
        className="text-subtle hover:text-danger rounded px-1 text-[10px] font-semibold opacity-0 group-hover:opacity-100"
        title={t('procs.kill9')}
        onClick={() => setConfirmKill({ proc: p, signal: 'KILL' })}
      >
        -9
      </button>
    </>
  )

  // Thang của thanh = tiến trình lớn nhất trong danh sách, nhưng không dưới 10%: máy đang rảnh thì
  // không được vẽ ra một cột thanh đầy.
  const cpuMax = Math.max(10, ...(rows ?? []).map((p) => p.cpuPct))
  const memMax = Math.max(10, ...(rows ?? []).map((p) => p.memPct))
  const users = loadByUser(rows ?? [], sortBy)
  const userValue = (u: (typeof users)[number]): number => (sortBy === 'cpu' ? u.cpuPct : u.memPct)
  const userTotal = users.reduce((n, u) => n + userValue(u), 0)
  const userParts = [
    ...users.slice(0, USERS_SHOWN).map((u, i) => ({ key: u.user, label: u.user, value: userValue(u), count: u.count, mix: USER_MIX[i]! })),
    ...(users.length > USERS_SHOWN
      ? [{ key: '\u0000rest', label: t('procs.otherUsers', { n: users.length - USERS_SHOWN }), value: users.slice(USERS_SHOWN).reduce((n, u) => n + userValue(u), 0), count: users.slice(USERS_SHOWN).reduce((n, u) => n + u.count, 0), mix: 0 }]
      : [])
  ].filter((part) => part.value > 0)

  return (
    <ModalOrPanel
      embedded={embedded}
      title={t('procs.title')}
      onClose={onClose}
      headerExtra={embedded ? undefined : <OpenInTabButton kind="processes" onDone={onClose} />}
    >
      <div className={embedded ? 'w-full max-w-[1100px]' : 'w-[760px] max-w-full'}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Select
            className="!w-56"
            value={hostId}
            onChange={(e) => {
              setHostId(e.target.value)
              setRows(null)
              setTotal(0)
              setShowAll(false)
              setToggled(new Set())
              if (e.target.value) void load(e.target.value)
            }}
          >
            <option value="">{t('procs.chooseHost')}</option>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.label}
              </option>
            ))}
          </Select>
          {/* Sort segmented: CPU | RAM */}
          <div className="border-edge-strong flex overflow-hidden rounded border text-xs">
            {(['cpu', 'mem'] as const).map((k) => (
              <button
                key={k}
                className={`px-2.5 py-1 ${sortBy === k ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
                onClick={() => {
                  setSortBy(k)
                  if (hostId) void load(hostId, k)
                }}
              >
                {k === 'cpu' ? 'CPU' : 'RAM'}
              </button>
            ))}
          </div>
          {/* Danh sách phẳng | cây cha–con */}
          <div className="border-edge-strong flex overflow-hidden rounded border text-xs">
            {(['list', 'tree'] as const).map((k) => (
              <button
                key={k}
                className={`px-2.5 py-1 ${mode === k ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
                title={k === 'tree' ? t('procs.treeHint') : undefined}
                onClick={() => setMode(k)}
              >
                {t(k === 'list' ? 'procs.modeList' : 'procs.modeTree')}
              </button>
            ))}
          </div>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('procs.filterPh')}
            className="ui-field border-edge bg-input text-content placeholder-subtle focus:border-accent min-w-0 flex-1 rounded border px-2 py-1 text-xs outline-none"
          />
          <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            {t('procs.auto')}
          </label>
          <Button className="!px-2 !py-1 !text-xs" disabled={!hostId || busy} onClick={() => void load()}>
            {busy ? '…' : '↻'}
          </Button>
        </div>

        {error && <p className="text-danger mb-2 text-xs">{error}</p>}
        {rows !== null && total > rows.length && <p className="text-warning mb-2 text-xs">{t('procs.capped', { total, n: rows.length })}</p>}

        {/* Ai đang ăn CPU / RAM — theo cột đang sắp xếp. Bấm một user để lọc bảng theo user đó. */}
        {userParts.length > 0 && userTotal > 0 && (
          <div className="ui-well border-edge bg-input mb-2 rounded border px-2 py-1.5">
            <div className="text-subtle mb-1 flex items-baseline gap-2 text-[10px]">
              <span className="font-semibold tracking-wider uppercase">{t(sortBy === 'cpu' ? 'procs.byUserCpu' : 'procs.byUserMem')}</span>
              <span className="min-w-0 flex-1 truncate">{t('procs.byUserNote', { n: rows?.length ?? 0 })}</span>
            </div>
            <div className="bg-app flex h-3 overflow-hidden rounded-sm">
              {userParts.map((part) => (
                <div
                  key={part.key}
                  className="h-full border-r border-[var(--c-input)] last:border-r-0"
                  title={`${part.label} · ${part.value.toFixed(1)}%`}
                  style={{ width: `${(part.value / userTotal) * 100}%`, background: part.mix ? `color-mix(in srgb, var(--c-accent) ${part.mix}%, var(--c-input))` : 'var(--c-edge-strong)' }}
                />
              ))}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]">
              {userParts.map((part) => {
                const body = (
                  <>
                    <span className="inline-block size-2 shrink-0 rounded-sm" style={{ background: part.mix ? `color-mix(in srgb, var(--c-accent) ${part.mix}%, var(--c-input))` : 'var(--c-edge-strong)' }} />
                    <span className="text-content">{part.label}</span>
                    <span className="text-subtle tabular-nums">
                      {part.value.toFixed(1)}% · {part.count}
                    </span>
                  </>
                )
                return part.mix ? (
                  <button
                    key={part.key}
                    type="button"
                    className={`hover:bg-hover inline-flex cursor-pointer items-center gap-1 rounded px-1 ${filter.trim() === part.key ? 'bg-hover' : ''}`}
                    onClick={() => setFilter(filter.trim() === part.key ? '' : part.key)}
                  >
                    {body}
                  </button>
                ) : (
                  <span key={part.key} className="inline-flex items-center gap-1 px-1">
                    {body}
                  </span>
                )
              })}
            </div>
          </div>
        )}

        {/* Mở thành tab thì bảng được cả chiều cao cửa sổ; trong hộp thoại thì giữ 55vh */}
        <div className={`border-edge overflow-y-auto rounded border ${embedded ? 'max-h-[max(320px,calc(100vh-330px))]' : 'max-h-[55vh]'}`}>
          {mode === 'tree' && (
            <table className="w-full table-fixed text-[11px]">
              <colgroup>
                <col />
                <col className="w-[64px]" />
                <col className="w-[84px]" />
                <col className="w-[104px]" />
                <col className="w-[104px]" />
                <col className="w-[112px]" />
                <col className="w-[56px]" />
              </colgroup>
              <thead className="bg-panel text-subtle sticky top-0 z-10 text-left">
                <tr>
                  <th className="px-2 py-1.5 font-medium">COMMAND</th>
                  <th className="px-2 py-1.5 font-medium">PID</th>
                  <th className="px-2 py-1.5 font-medium">USER</th>
                  <th className="px-2 py-1.5 text-right font-medium">CPU%</th>
                  <th className="px-2 py-1.5 text-right font-medium">MEM%</th>
                  <th className="px-2 py-1.5 text-right font-medium" title={t('procs.branchHint')}>
                    {t('procs.colBranch')}
                  </th>
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-edge/60 divide-y">
                {tree.map((row) => {
                  const p = row.proc
                  const branch = sortBy === 'cpu' ? row.cpuTotal : row.memTotal
                  const hit = needle !== '' && matches(p)
                  return (
                    <tr key={p.pid} className="group hover:bg-hover">
                      <td className="px-2 py-1">
                        <div className="flex items-center" style={{ paddingLeft: Math.min(row.depth, INDENT_MAX_DEPTH) * INDENT_PX }}>
                          {row.descendants > 0 ? (
                            <button
                              type="button"
                              className="text-muted hover:text-content w-4 shrink-0 cursor-pointer text-left text-xs leading-none disabled:cursor-default disabled:opacity-40"
                              // Đang lọc thì nhánh luôn mở (hàm dựng cây bỏ qua trạng thái thu gọn) — nút không có tác dụng
                              disabled={needle !== ''}
                              title={t(row.collapsed ? 'procs.expand' : 'procs.collapse')}
                              onClick={() => toggle(p.pid)}
                            >
                              {row.collapsed ? '▸' : '▾'}
                            </button>
                          ) : (
                            <span className="text-edge-strong w-4 shrink-0 text-[10px]">·</span>
                          )}
                          <span className={`truncate font-mono ${hit ? 'text-accent-fg' : needle ? 'text-subtle' : 'text-content'}`} title={p.command}>
                            {p.command}
                          </span>
                          {row.collapsed && <span className="text-subtle ml-1.5 shrink-0 text-[10px] tabular-nums">+{row.descendants}</span>}
                        </div>
                      </td>
                      <td className="text-muted px-2 py-1 font-mono">{p.pid}</td>
                      <td className="text-muted truncate px-2 py-1">{p.user}</td>
                      <td className="px-2 py-1 text-right font-mono">
                        <Meter value={p.cpuPct} max={cpuMax} warn={p.cpuPct >= 50} />
                      </td>
                      <td className="px-2 py-1 text-right font-mono">
                        <Meter value={p.memPct} max={memMax} warn={p.memPct >= 30} />
                      </td>
                      <td className="px-2 py-1 text-right font-mono whitespace-nowrap">
                        {row.descendants > 0 ? (
                          <span title={t('procs.branchTitle', { n: row.descendants })}>
                            <span className={branch >= 50 ? 'text-warning' : 'text-content'}>{branch.toFixed(1)}</span>
                            <span className="text-subtle"> · {row.descendants + 1}</span>
                          </span>
                        ) : (
                          <span className="text-subtle">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">{killButtons(p)}</td>
                    </tr>
                  )
                })}
                {rows !== null && tree.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-subtle px-2 py-6 text-center">
                      {t('procs.empty')}
                    </td>
                  </tr>
                )}
                {rows === null && (
                  <tr>
                    <td colSpan={7} className="text-subtle px-2 py-6 text-center">
                      {busy ? '…' : t('procs.pickFirst')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
          {mode === 'list' && (
          <table className="w-full text-[11px]">
            <thead className="bg-panel text-subtle sticky top-0 text-left">
              <tr>
                <th className="px-2 py-1.5 font-medium">PID</th>
                <th className="px-2 py-1.5 font-medium">USER</th>
                <th className="px-2 py-1.5 text-right font-medium">CPU%</th>
                <th className="px-2 py-1.5 text-right font-medium">MEM%</th>
                <th className="px-2 py-1.5 text-right font-medium">RSS</th>
                <th className="px-2 py-1.5 font-medium">TIME</th>
                <th className="px-2 py-1.5 font-medium">COMMAND</th>
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody className="divide-edge/60 divide-y">
              {listRows.map((p) => (
                <tr key={p.pid} className="group hover:bg-hover">
                  <td className="text-muted px-2 py-1 font-mono" title={`PPID ${p.ppid}`}>
                    {p.pid}
                  </td>
                  <td className="text-muted px-2 py-1">{p.user}</td>
                  <td className="px-2 py-1 text-right font-mono">
                    <Meter value={p.cpuPct} max={cpuMax} warn={p.cpuPct >= 50} />
                  </td>
                  <td className="px-2 py-1 text-right font-mono">
                    <Meter value={p.memPct} max={memMax} warn={p.memPct >= 30} />
                  </td>
                  <td className="text-muted px-2 py-1 text-right font-mono">{fmtRss(p.rssKb)}</td>
                  <td className="text-subtle px-2 py-1 font-mono">{p.elapsed}</td>
                  <td className="text-content max-w-48 truncate px-2 py-1 font-mono" title={p.command}>
                    {p.command}
                  </td>
                  <td className="px-2 py-1 text-right whitespace-nowrap">{killButtons(p)}</td>
                </tr>
              ))}
              {rows !== null && filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-subtle px-2 py-6 text-center">
                    {t('procs.empty')}
                  </td>
                </tr>
              )}
              {rows === null && (
                <tr>
                  <td colSpan={8} className="text-subtle px-2 py-6 text-center">
                    {busy ? '…' : t('procs.pickFirst')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          )}
        </div>
        {rows !== null && (
          <div className="text-subtle mt-1 flex items-center gap-2 text-[10px]">
            <span className="tabular-nums">{t('procs.shown', { n: mode === 'list' ? listRows.length : shownCount, total: rows.length })}</span>
            {mode === 'list' && !showAll && filtered.length > LIST_SHOWN && (
              <button type="button" className="text-accent-fg cursor-pointer hover:underline" onClick={() => setShowAll(true)}>
                {t('procs.showAll', { n: filtered.length })}
              </button>
            )}
            {mode === 'tree' && <span className="min-w-0 flex-1 truncate">{t('procs.treeNote')}</span>}
          </div>
        )}
        <p className="text-subtle mt-2 text-[10px] leading-relaxed">{t('procs.note')}</p>
      </div>

      {confirmKill && (
        <ConfirmModal
          title={confirmKill.signal === 'KILL' ? t('procs.kill9') : t('procs.kill')}
          message={t('procs.killConfirm', {
            signal: confirmKill.signal,
            pid: confirmKill.proc.pid,
            cmd: confirmKill.proc.command
          })}
          onConfirm={() => {
            const target = confirmKill
            setConfirmKill(null)
            void kill(target.proc, target.signal)
          }}
          onCancel={() => setConfirmKill(null)}
        />
      )}
    </ModalOrPanel>
  )
}

/** RSS KB → chuỗi gọn (MB/GB). */
function fmtRss(kb: number): string {
  if (kb >= 1_048_576) return `${(kb / 1_048_576).toFixed(1)}G`
  if (kb >= 1024) return `${Math.round(kb / 1024)}M`
  return `${kb}K`
}
