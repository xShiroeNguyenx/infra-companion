import { useEffect, useState } from 'react'
import type { McpActivityDto, McpStateDto } from '@infra/shared'
import { Button } from '../ui'
import { useT } from '../../i18n'
import { useDataStore } from '../../stores/data'
import { useTabsStore } from '../../stores/tabs'
import { MCP_OUTCOME_LABEL, MCP_OUTCOME_STYLE, ipcErrorText, mcpClientName, mcpStatusView } from '../../lib/mcpView'

/**
 * Tab 🔌 AI (MCP) của panel đáy Workbench: AI bên ngoài đang chạy gì lên server, liếc thấy được
 * trong lúc vẫn gõ ở terminal phía trên.
 *
 * Chỉ có phần "đang diễn ra": trạng thái + công tắc + nhật ký. Cổng, token, cấu hình client, quyền
 * từng host và sơ đồ là việc làm một lần (sơ đồ lại cần chiều cao mà panel này không có), nên ở
 * lại trang MCP — nút "Cài đặt…" mở trang đó. Duyệt lệnh vẫn bằng hộp hỏi của PromptsHost: lệnh
 * chờ duyệt làm AI đứng im nên cần thứ bắt mắt; panel này chỉ đếm (trên tiêu đề tab).
 *
 * Tab luôn MOUNTED (BottomPanel ẩn bằng `hidden`), nên nghe sự kiện suốt; mỗi lần tab hiện ra thì
 * lấy lại từ main, vì trang MCP có thể vừa xoá nhật ký mà không có sự kiện nào báo việc đó.
 */

/** Giữ bao nhiêu lời gọi trong bộ nhớ / vẽ bao nhiêu dòng — cùng mức với trang MCP. */
const KEEP = 300
const SHOWN = 100

function shortTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  return sameDay
    ? d.toLocaleTimeString()
    : d.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function McpActivityPane({ active }: { readonly active: boolean }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const [state, setState] = useState<McpStateDto | null>(null)
  const [activity, setActivity] = useState<McpActivityDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** Dòng đang mở rộng — giữ theo chính object (lấy lại danh sách thì mọi dòng gập lại, chấp nhận được). */
  const [expanded, setExpanded] = useState<ReadonlySet<McpActivityDto>>(new Set())

  useEffect(() => {
    const offState = window.infra.mcp.onState(setState)
    const offActivity = window.infra.mcp.onActivity((entry) => setActivity((prev) => [entry, ...prev].slice(0, KEEP)))
    return () => {
      offState()
      offActivity()
    }
  }, [])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    window.infra.mcp
      .get()
      .then((next) => {
        if (!cancelled) setState(next)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(ipcErrorText(err))
      })
    void window.infra.mcp.activity().then((list) => {
      if (!cancelled) setActivity(list.slice(0, KEEP))
    })
    return () => {
      cancelled = true
    }
  }, [active])

  if (!state) return <div className="text-subtle p-3 text-xs">{error ?? '…'}</div>

  const { settings } = state
  const status = mcpStatusView(state, t)
  // Đếm trên danh bạ hiện có: map của settings có thể còn id của host đã xoá.
  const shared = hosts.filter((host) => (settings.hosts[host.id] ?? 'hidden') !== 'hidden').length
  const noHosts = settings.enabled && shared === 0

  const toggle = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setState(await window.infra.mcp.setEnabled(!settings.enabled))
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const toggleRow = (entry: McpActivityDto): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(entry)) next.delete(entry)
      else next.add(entry)
      return next
    })

  return (
    <div className="flex min-h-0 flex-1 flex-col p-3">
      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`flex min-w-0 items-center gap-1.5 text-[11px] ${status.className}`}>
          <span className="size-1.5 shrink-0 rounded-full bg-current" />
          <span className="truncate">{status.text}</span>
        </span>
        {settings.enabled && !noHosts && (
          <span className="text-subtle text-[11px]">{t('workbench.bottomMcpShared', { n: shared, total: hosts.length })}</span>
        )}
        {noHosts && <span className="text-warning text-[11px]">{t('workbench.bottomMcpNoHosts')}</span>}
        {error && <span className="text-danger text-[11px]">{error}</span>}
        <div className="flex-1" />
        <Button
          className="!px-2 !py-1 !text-xs"
          title={t('workbench.bottomMcpSettingsTip')}
          onClick={() => useTabsStore.getState().openToolTab('mcp')}
        >
          {t('workbench.bottomMcpSettings')}
        </Button>
        <Button
          variant={settings.enabled ? 'default' : 'primary'}
          className="!px-2 !py-1 !text-xs"
          disabled={busy}
          onClick={() => void toggle()}
        >
          {settings.enabled ? t('workbench.bottomMcpTurnOff') : t('workbench.bottomMcpTurnOn')}
        </Button>
      </div>

      {activity.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4 text-center">
          <p className="text-subtle max-w-lg text-xs leading-relaxed">
            {!settings.enabled ? t('workbench.bottomMcpOff') : noHosts ? t('workbench.bottomMcpNoHosts') : t('workbench.bottomMcpEmpty')}
          </p>
        </div>
      ) : (
        <div className="ui-mcplist @container border-edge bg-input divide-edge/70 min-h-0 flex-1 divide-y overflow-y-auto rounded-md border font-mono text-[11px]">
          {activity.slice(0, SHOWN).map((entry, index) => {
            const open = expanded.has(entry)
            return (
              <button
                key={`${entry.ts}-${index}`}
                type="button"
                aria-expanded={open}
                onClick={() => toggleRow(entry)}
                className="hover:bg-hover block w-full px-2.5 py-1 text-left"
              >
                <span className="flex min-w-0 items-baseline gap-2.5">
                  <span className="text-subtle w-20 shrink-0 text-[10px] tabular-nums">{shortTime(entry.ts)}</span>
                  <span className={`min-w-[4.5rem] shrink-0 font-semibold ${MCP_OUTCOME_STYLE[entry.outcome]}`}>
                    {t(MCP_OUTCOME_LABEL[entry.outcome])}
                  </span>
                  {entry.hostLabel && <span className="text-muted max-w-48 shrink-0 truncate">{entry.hostLabel}</span>}
                  <span className={`min-w-0 flex-1 ${open ? 'break-all whitespace-pre-wrap' : 'truncate'}`}>
                    {entry.command ? <span className="text-content">$ {entry.command}</span> : <span className="text-muted">{entry.tool}</span>}
                  </span>
                  {/* Hẹp thì nhường chỗ cho lệnh — lý do vẫn xem được khi bấm mở dòng */}
                  {!open && entry.detail && <span className="text-subtle hidden max-w-[35%] shrink truncate @3xl:block">{entry.detail}</span>}
                  <span className="text-subtle max-w-40 shrink-0 truncate text-[10px]">{mcpClientName(entry.client, t)}</span>
                </span>
                {open && (
                  <span className="text-subtle mt-0.5 block pl-[10.75rem] break-all whitespace-pre-wrap">
                    {[entry.detail, entry.command ? entry.tool : null, new Date(entry.ts).toLocaleString()].filter(Boolean).join(' · ')}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
