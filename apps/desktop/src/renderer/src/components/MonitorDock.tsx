import { useState, type ReactNode } from 'react'
import type { MetricSampleDto } from '@infra/shared'
import { useMonitorStore, type HostMonitor } from '../stores/monitor'
import { usePluginStore } from '../stores/plugins'
import { useTabsStore } from '../stores/tabs'
import { useT } from '../i18n'
import { useDraggablePanel } from '../lib/useDraggablePanel'
import { MonitorAutoStartButton } from './MonitorAutoStartButton'

/** Dashboard monitoring neo góc phải — mờ khi không rê chuột, KHÔNG backdrop nên
 *  vẫn thao tác terminal bình thường. Chỉ biến mất khi user bấm Dừng.
 *  Nút – thu nhỏ về pill 📊 góc DƯỚI phải (tránh đè pill plugin góc trên);
 *  chấm màu trên pill = trạng thái xấu nhất trong các host đang theo dõi.
 *  Khi có panel plugin (pill 🧩 neo top-14 right-3 z-40) → dock tụt xuống top-24
 *  để pill không che hàng nút – / Dừng của dock. */
export function MonitorDock() {
  const t = useT()
  const data = useMonitorStore((s) => s.data)
  const stop = useMonitorStore((s) => s.stop)
  const hasPluginPanel = usePluginStore((s) => s.panel !== null)
  const [minimized, setMinimized] = useState(false)
  const { panelRef, pos, headerHandlers } = useDraggablePanel()
  const monitors = Object.values(data)

  const detach = (): void => {
    void window.infra.monitor.openDetached(monitors.map((m) => ({ id: m.hostId, label: m.label })))
  }

  const openTab = (): void => useTabsStore.getState().openMonitorTab()

  if (minimized) {
    const anyError = monitors.some((m) => m.sample && !m.sample.ok)
    const anyPending = monitors.some((m) => !m.sample)
    const dot = anyError ? 'bg-danger' : anyPending ? 'bg-warning animate-pulse' : 'bg-success'
    return (
      <div
        // width/height auto: xoá kích thước inline mà CSS `resize` của panel để lại (React tái dùng
        // cùng DOM node khi đổi panel↔pill) → pill không bị phình thành ô tròn to
        style={{ width: 'auto', height: 'auto' }}
        className="bg-elevated/95 border-edge-strong absolute right-3 bottom-8 z-30 flex max-w-[280px] cursor-pointer items-center gap-2 rounded-full border py-1.5 pr-3 pl-3 opacity-75 shadow-2xl transition-opacity duration-150 hover:opacity-100"
        title={t('panel.restore')}
        onClick={() => setMinimized(false)}
      >
        <span className={`size-1.5 shrink-0 rounded-full ${dot}`} />
        <span className="text-content min-w-0 truncate text-xs">
          📊 {t('monitor.watching', { n: monitors.length })}
        </span>
      </div>
    )
  }

  return (
    <div
      ref={panelRef}
      style={pos ? { left: pos.x, top: pos.y } : undefined}
      className={`bg-elevated/95 border-edge-strong absolute z-30 flex w-[320px] max-w-[85vw] min-h-40 min-w-72 resize flex-col overflow-hidden rounded-lg border opacity-75 shadow-2xl transition-opacity duration-150 hover:opacity-100 ${
        hasPluginPanel ? 'max-h-[calc(100%-8.5rem)]' : 'max-h-[calc(100%-6rem)]'
      } ${pos ? '' : `right-3 ${hasPluginPanel ? 'top-24' : 'top-14'}`}`}
    >
      <div
        className="border-edge flex shrink-0 cursor-move items-center justify-between gap-2 border-b px-3 py-2 select-none"
        title={t('panel.dragHint')}
        {...headerHandlers}
      >
        <span className="text-subtle truncate text-[11px]">{t('monitor.watching', { n: monitors.length })}</span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            className="text-subtle hover:text-content px-1 text-sm leading-none"
            aria-label={t('monitor.openInTab')}
            title={t('monitor.openInTab')}
            onClick={openTab}
          >
            ⊞
          </button>
          <button
            className="text-subtle hover:text-content px-1 text-sm leading-none"
            aria-label={t('panel.detach')}
            title={t('panel.detach')}
            onClick={detach}
          >
            ⧉
          </button>
          <button
            className="text-subtle hover:text-content px-1 text-sm leading-none"
            aria-label={t('panel.minimize')}
            title={t('panel.minimize')}
            onClick={() => setMinimized(true)}
          >
            –
          </button>
          {/* Chỉ icon: header dock rộng 320px đã kín chữ "Đang theo dõi…" + 4 nút */}
          <MonitorAutoStartButton compact className="px-1.5 py-1" />
          <button
            className="ui-tbtn border-edge-strong text-muted hover:bg-hover rounded border px-2 py-0.5 text-xs font-medium"
            onClick={stop}
          >
            {t('monitor.stop')}
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
        {monitors.map((m) => (
          <MonitorCard key={m.hostId} monitor={m} />
        ))}
      </div>
      {/* Gợi ý kéo chỉnh cỡ: grip ◢ góc dưới-phải; pointer-events-none để không chặn grip resize gốc của trình duyệt */}
      <span
        aria-hidden
        className="text-subtle/60 pointer-events-none absolute right-0.5 bottom-0.5 text-[10px] leading-none"
      >
        ◢
      </span>
    </div>
  )
}

/** Trạng thái kết nối của một card: quyết định dải màu bên trái, chấm, icon máy chủ và quầng sáng. */
type CardTone = 'ok' | 'pending' | 'error'
const TONE_VAR: Record<CardTone, string> = { ok: 'var(--c-success)', pending: 'var(--c-warning)', error: 'var(--c-danger)' }
/** Icon máy chủ tô theo accent khi chạy tốt (giống ảnh mẫu), theo màu cảnh báo khi chưa nối được / lỗi. */
const ICON_VAR: Record<CardTone, string> = { ok: 'var(--c-accent)', pending: 'var(--c-warning)', error: 'var(--c-danger)' }

/**
 * Một card theo dõi realtime — dùng chung cho dock nổi góc phải, tab Monitoring (`large`), panel
 * đáy của theme Workbench và cửa sổ tách rời.
 *
 * Bố cục: dải màu trạng thái bên trái · icon máy chủ + tên + uptime · Load (số + thanh) · CPU / RAM /
 * Disk · dòng chẩn đoán CPU · mạng / kết nối / tiến trình nặng nhất · uptime từng service dạng chip.
 * Mọi màu lấy từ biến theme (`--c-*`) qua `color-mix` nên theme sáng cũng đúng; chuyển động duy nhất
 * là vòng quay lúc đang nối, và nó tắt khi hệ thống bật giảm chuyển động.
 *
 * `dense` = bản thấp cho panel đáy của Workbench (mặc định chỉ cao 240px): đầu card một dòng, Load
 * thành một dòng như CPU/RAM/Disk, không có đường load, các dòng phụ không xuống hàng (cắt bằng "…",
 * rê chuột đọc đủ). Không bỏ số liệu nào.
 *
 * Nút chart góc phải mở popup lịch sử (`MetricsHistoryModal`, 1 giờ – 7 ngày + sự kiện) chứ không bung chart
 * ngay trong card: bung tại chỗ làm card cao vọt — ở panel đáy là tràn panel, ở lưới là kéo cao cả
 * hàng card bên cạnh — mà popup vốn đã có đủ hơn (24h, RAM/Disk, ghim mốc).
 */
export function MonitorCard({ monitor, large, dense }: { monitor: HostMonitor; large?: boolean; dense?: boolean }) {
  const t = useT()
  const s = monitor.sample
  const tone: CardTone = !s ? 'pending' : s.ok ? 'ok' : 'error'
  const toneVar = TONE_VAR[tone]
  // Tab riêng dùng large: card/chart/chữ to hơn cho dễ đọc (dock góc phải giữ cỡ gọn).
  const sub = large ? 'text-[11px]' : 'text-[10px]'
  const load = s?.ok ? loadPct(s.load1, s.cpuCount) : null
  return (
    <div
      className={`border-edge-strong hover:border-accent/50 relative flex flex-col overflow-hidden rounded-lg border shadow-sm transition-colors ${
        large ? 'p-4 pl-5' : dense ? 'px-2.5 py-2 pl-3.5' : 'p-3 pl-4'
      }`}
      style={{ background: 'linear-gradient(160deg, color-mix(in srgb, var(--c-elevated) 90%, var(--c-accent)), var(--c-input) 70%)' }}
    >
      {/* Dải trạng thái chạy hết chiều cao + quầng màu mờ ở góc trên trái */}
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: toneVar }} />
      <span
        aria-hidden
        className="pointer-events-none absolute -top-12 -left-12 size-36 rounded-full blur-2xl"
        style={{ background: `color-mix(in srgb, ${toneVar} 14%, transparent)` }}
      />

      <div className={`relative flex items-center ${large ? 'mb-3 gap-3' : dense ? 'mb-1.5 gap-2' : 'mb-2.5 gap-2.5'}`}>
        <ServerStackIcon color={ICON_VAR[tone]} size={large ? 44 : dense ? 28 : 32} />
        {/* dense: tên và uptime chung một dòng */}
        <div className={`min-w-0 flex-1 ${dense ? 'flex items-baseline gap-2' : ''}`}>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={`${large ? 'size-2' : 'size-1.5'} shrink-0 rounded-full`} style={{ background: toneVar }} />
            <span className={`text-content min-w-0 truncate font-semibold ${large ? 'text-base' : dense ? 'text-xs' : 'text-[13px]'}`}>{monitor.label}</span>
          </div>
          {(!s || s.uptimeSec != null) && (
            <div className={`text-subtle truncate ${large ? 'text-xs' : dense ? 'shrink-0 text-[10px]' : 'text-[11px]'}`}>
              {!s ? t('monitor.connecting') : `up ${formatUptime(s.uptimeSec!)}`}
            </div>
          )}
        </div>
        {!s ? (
          // Đang nối: vòng quay thay cho nút chart — chưa có số liệu thì chart cũng chưa có gì
          <span
            aria-hidden
            className={`${large ? 'size-5' : 'size-4'} shrink-0 rounded-full border-2 motion-safe:animate-spin`}
            style={{ borderColor: `color-mix(in srgb, ${toneVar} 30%, transparent)`, borderTopColor: toneVar }}
          />
        ) : (
          <button
            type="button"
            className={`border-edge-strong bg-input/60 text-muted hover:border-accent/60 hover:text-content shrink-0 cursor-pointer rounded-md border p-1`}
            title={t('monitor.historyOpen')}
            aria-label={t('monitor.historyOpen')}
            onClick={() => useMonitorStore.getState().setHistoryHost(monitor.hostId)}
          >
            <IconChart size={large ? 18 : 14} />
          </button>
        )}
      </div>

      {!s && <ConnectingArt large={large} dense={dense} color={toneVar} />}
      {s && !s.ok && <p className={`text-danger relative break-words ${large ? 'text-sm' : 'text-[11px]'}`}>{s.error}</p>}
      {s?.ok && dense && <DenseBody s={s} load={load} />}
      {s?.ok && !dense && (
        <div className={`relative ${large ? 'space-y-3' : 'space-y-2.5'}`}>
          {/* Load: số lớn bên phải, thanh dày ở dưới, đường load gần đây mờ phía sau */}
          <div className="cursor-help" title={t('monitor.tip.load')}>
            <div className={`flex items-baseline justify-between gap-2 ${large ? 'text-sm' : 'text-xs'}`}>
              <span className="text-content min-w-0 truncate">Load {s.loadText ?? ''}</span>
              <span className={`text-content shrink-0 font-semibold tabular-nums ${large ? 'text-base' : 'text-sm'}`}>{load === null ? '—' : `${load}%`}</span>
            </div>
            <MeterBar pct={load} thick large={large} />
            <Sparkline values={monitor.loadHistory} cpuCount={s.cpuCount} big={large} />
          </div>

          <div className={large ? 'space-y-2' : 'space-y-1.5'}>
            {/* CPU thật từ /proc/stat (null ở poll đầu) — phân biệt thiếu CPU / nghẽn I/O / bị steal */}
            {s.cpuPct !== null && <MetricRow icon={<IconCpu />} label="CPU" pct={s.cpuPct} tip={t('monitor.tip.cpu')} large={large} />}
            <MetricRow icon={<IconRam />} label="RAM" pct={s.memUsedPct} tip={t('monitor.tip.ram')} large={large} />
            <MetricRow icon={<IconDisk />} label={`Disk ${s.diskMount ?? '/'}`} pct={s.diskUsedPct} tip={t('monitor.tip.disk')} large={large} />
          </div>

          {/* Dòng chẩn đoán CPU: ai đang ăn (us/sy), nghẽn đĩa (wa), bị hypervisor trộm (st).
              Mỗi thông số có tooltip giải thích — hover để đọc. */}
          {s.cpuUserPct !== null && (
            <div className={`text-subtle flex flex-wrap gap-x-2.5 tabular-nums ${sub}`}>
              <span className="cursor-help" title={t('monitor.tip.us')}>us {s.cpuUserPct}</span>
              <span className="cursor-help" title={t('monitor.tip.sy')}>sy {s.cpuSystemPct ?? '—'}</span>
              <span className={`cursor-help ${(s.cpuIowaitPct ?? 0) >= 20 ? 'text-warning font-semibold' : ''}`} title={t('monitor.tip.wa')}>
                wa {s.cpuIowaitPct ?? '—'}
              </span>
              <span className={`cursor-help ${(s.cpuStealPct ?? 0) >= 10 ? 'text-danger font-semibold' : ''}`} title={t('monitor.tip.st')}>
                st {s.cpuStealPct ?? '—'}
              </span>
              {s.runQueue !== null && s.runQueue > (s.cpuCount ?? 1) && (
                <span className="text-warning cursor-help" title={t('monitor.tip.r')}>r {s.runQueue}</span>
              )}
              {(s.swapUsedMb ?? 0) > 0 && (
                <span className="cursor-help" title={t('monitor.tip.swap')}>swap {s.swapUsedMb}MB</span>
              )}
            </div>
          )}

          {(s.netRxKbps !== null || s.tcpConns !== null || s.topProc || (s.inodeUsedPct ?? 0) >= 70) && (
            <div className={`border-edge/70 text-muted flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2 tabular-nums ${large ? 'text-xs' : 'text-[11px]'}`}>
              {s.netRxKbps !== null && (
                <span className="flex cursor-help items-center gap-1" title={t('monitor.tip.net')}>
                  <IconNet />
                  ↓ {fmtRate(s.netRxKbps)} · ↑ {fmtRate(s.netTxKbps ?? 0)}
                </span>
              )}
              {s.tcpConns !== null && (
                <span className="flex cursor-help items-center gap-1" title={t('monitor.tip.conn')}>
                  <IconConn />
                  {s.tcpConns} conn
                </span>
              )}
              {(s.inodeUsedPct ?? 0) >= 70 && (
                <span className="text-warning cursor-help" title={t('monitor.tip.inode')}>inode {s.inodeUsedPct}%</span>
              )}
              {s.topProc && (
                <span className="min-w-0 cursor-help truncate" title={t('monitor.tip.top')}>[{s.topProc}]</span>
              )}
            </div>
          )}

          {/* Uptime service (httpd/java/nginx…) — khác uptime server: service restart là thấy ngay ở đây */}
          {s.services && s.services.length > 0 && (
            <div className="flex cursor-help flex-wrap gap-1.5" title={t('monitor.tip.svc')}>
              {s.services.map((svc) => (
                <span key={svc.name} className={`border-edge bg-input/70 text-muted rounded-full border px-2 py-0.5 tabular-nums ${sub}`}>
                  ⟳ {svc.name} {formatUptime(svc.uptimeSec)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Kbps → chuỗi gọn: 850 Kb/s, 12.3 Mb/s. */
function fmtRate(kbps: number): string {
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mb/s`
  return `${kbps} Kb/s`
}

/**
 * Thân card bản `dense` (panel đáy Workbench): bốn dòng thanh Load/CPU/RAM/Disk, rồi ba dòng phụ KHÔNG
 * xuống hàng — số tải + chẩn đoán CPU, mạng + kết nối + tiến trình, chip service (thừa thì ẩn, rê chuột
 * xem đủ). Đủ thấp để vừa panel cao mặc định 240px.
 */
function DenseBody({ s, load }: { s: MetricSampleDto; load: number | null }) {
  const t = useT()
  const services = s.services ?? []
  return (
    <div className="relative space-y-1.5">
      <div className="space-y-[3px]">
        <MetricRow icon={<IconLoad />} label="Load" pct={load} tip={`${t('monitor.tip.load')}\n${s.loadText ?? ''}`} />
        {s.cpuPct !== null && <MetricRow icon={<IconCpu />} label="CPU" pct={s.cpuPct} tip={t('monitor.tip.cpu')} />}
        <MetricRow icon={<IconRam />} label="RAM" pct={s.memUsedPct} tip={t('monitor.tip.ram')} />
        <MetricRow icon={<IconDisk />} label={`Disk ${s.diskMount ?? '/'}`} pct={s.diskUsedPct} tip={t('monitor.tip.disk')} />
      </div>

      {/* Một dòng: số tải 1/5/15 phút rồi chẩn đoán CPU — span inline để "…" cắt gọn cuối dòng */}
      <div className="text-subtle truncate text-[10px] tabular-nums">
        <span className="text-muted cursor-help" title={t('monitor.tip.load')}>{s.loadText ?? ''}</span>
        {s.cpuUserPct !== null && (
          <>
            <span className="cursor-help" title={t('monitor.tip.us')}> · us {s.cpuUserPct}</span>
            <span className="cursor-help" title={t('monitor.tip.sy')}> sy {s.cpuSystemPct ?? '—'}</span>
            <span className={`cursor-help ${(s.cpuIowaitPct ?? 0) >= 20 ? 'text-warning font-semibold' : ''}`} title={t('monitor.tip.wa')}> wa {s.cpuIowaitPct ?? '—'}</span>
            <span className={`cursor-help ${(s.cpuStealPct ?? 0) >= 10 ? 'text-danger font-semibold' : ''}`} title={t('monitor.tip.st')}> st {s.cpuStealPct ?? '—'}</span>
          </>
        )}
        {s.runQueue !== null && s.runQueue > (s.cpuCount ?? 1) && <span className="text-warning cursor-help" title={t('monitor.tip.r')}> r {s.runQueue}</span>}
        {(s.swapUsedMb ?? 0) > 0 && <span className="cursor-help" title={t('monitor.tip.swap')}> swap {s.swapUsedMb}MB</span>}
      </div>

      {(s.netRxKbps !== null || s.tcpConns !== null || s.topProc || (s.inodeUsedPct ?? 0) >= 70) && (
        <div className="text-muted truncate text-[10px] tabular-nums">
          {s.netRxKbps !== null && (
            <span className="cursor-help" title={t('monitor.tip.net')}>↓ {fmtRate(s.netRxKbps)} · ↑ {fmtRate(s.netTxKbps ?? 0)}</span>
          )}
          {s.tcpConns !== null && <span className="cursor-help" title={t('monitor.tip.conn')}>{s.netRxKbps !== null ? '  ·  ' : ''}{s.tcpConns} conn</span>}
          {(s.inodeUsedPct ?? 0) >= 70 && <span className="text-warning cursor-help" title={t('monitor.tip.inode')}>  ·  inode {s.inodeUsedPct}%</span>}
          {s.topProc && <span className="cursor-help" title={t('monitor.tip.top')}>  ·  [{s.topProc}]</span>}
        </div>
      )}

      {/* Chip service: tối đa MỘT hàng (chip rơi xuống hàng 2 bị ẩn), danh sách đủ nằm ở tooltip */}
      {services.length > 0 && (
        <div
          className="flex max-h-[18px] cursor-help flex-wrap gap-1 overflow-hidden"
          title={`${t('monitor.tip.svc')}\n${services.map((svc) => `${svc.name} ${formatUptime(svc.uptimeSec)}`).join('\n')}`}
        >
          {services.map((svc) => (
            <span key={svc.name} className="border-edge bg-input/70 text-muted rounded-full border px-1.5 text-[10px] leading-4 tabular-nums">
              ⟳ {svc.name} {formatUptime(svc.uptimeSec)}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** Lúc chưa có số liệu: máy chủ trong vòng tròn, hai bên là nhịp tim — để card không trống trơn. */
function ConnectingArt({ large, dense, color }: { large?: boolean; dense?: boolean; color: string }) {
  const beat = (flip: boolean) => (
    <svg viewBox="0 0 60 20" className={`${large ? 'h-6 w-20' : dense ? 'h-4 w-10' : 'h-5 w-14'} shrink-0`} aria-hidden style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M0 10h26l4-7 5 14 4-7h21" fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" opacity="0.8" />
    </svg>
  )
  return (
    // flex-1: card nằm trong lưới bị kéo cao bằng card bên cạnh thì hình vẫn ở giữa phần trống
    <div className={`relative flex flex-1 items-center justify-center ${large ? 'min-h-32' : dense ? 'min-h-16' : 'min-h-24'}`}>
      {beat(false)}
      <span
        className={`flex items-center justify-center rounded-full border-2 ${large ? 'size-20' : dense ? 'size-11' : 'size-14'}`}
        style={{ borderColor: color, boxShadow: `0 0 18px color-mix(in srgb, ${color} 45%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}
      >
        <ServerStackIcon color="var(--c-accent)" size={large ? 44 : dense ? 24 : 30} />
      </span>
      {beat(true)}
    </div>
  )
}

/**
 * Chồng ba khối máy chủ nhìn nghiêng (isometric), tô ba mặt sáng/vừa/tối từ MỘT màu — đổi màu theo
 * trạng thái mà không cần ảnh. Đèn nhỏ ở mặt trước mỗi khối cho ra dáng máy chủ.
 */
function ServerStackIcon({ color, size }: { color: string; size: number }) {
  const top = `color-mix(in srgb, ${color} 55%, white)`
  const left = color
  const right = `color-mix(in srgb, ${color} 60%, black)`
  // Vẽ từ khối dưới lên để khối trên đè khối dưới
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className="shrink-0" aria-hidden>
      {[22, 14, 6].map((y) => (
        <g key={y}>
          <polygon points={`4,${y + 6} 20,${y + 12} 20,${y + 17} 4,${y + 11}`} fill={left} />
          <polygon points={`20,${y + 12} 36,${y + 6} 36,${y + 11} 20,${y + 17}`} fill={right} />
          <polygon points={`20,${y} 36,${y + 6} 20,${y + 12} 4,${y + 6}`} fill={top} />
          <line x1="7" y1={y + 9.2} x2="11" y2={y + 10.7} stroke="white" strokeOpacity="0.75" strokeWidth="1" strokeLinecap="round" />
        </g>
      ))}
    </svg>
  )
}

/** Một dòng icon · nhãn · thanh · %. Màu thanh theo ngưỡng: xanh ≤70, vàng ≤90, đỏ trên 90. */
function MetricRow({ icon, label, pct, tip, large }: { icon: ReactNode; label: string; pct: number | null; tip?: string; large?: boolean }) {
  return (
    <div className={`flex items-center gap-2 ${large ? 'text-xs' : 'text-[11px]'} ${tip ? 'cursor-help' : ''}`} title={tip}>
      <span className="text-subtle shrink-0">{icon}</span>
      <span className={`text-muted shrink-0 truncate ${large ? 'w-20' : 'w-14'}`}>{label}</span>
      <div className="min-w-0 flex-1">
        <MeterBar pct={pct} large={large} inline />
      </div>
      <span className={`text-content shrink-0 text-right tabular-nums ${large ? 'w-11' : 'w-9'}`}>{pct === null ? '—' : `${pct}%`}</span>
    </div>
  )
}

function meterColor(value: number): string {
  return value > 90 ? 'var(--c-danger)' : value > 70 ? 'var(--c-warning)' : 'var(--c-success)'
}

/** Thanh bo tròn, phần đầy đổ màu đậm dần về phía phải. `inline` = nằm giữa một dòng (không cách trên). */
function MeterBar({ pct, thick, large, inline }: { pct: number | null; thick?: boolean; large?: boolean; inline?: boolean }) {
  const value = pct ?? 0
  const color = meterColor(value)
  const h = thick ? (large ? 'h-2.5' : 'h-2') : large ? 'h-2' : 'h-1.5'
  return (
    <div className={`${h} bg-hover overflow-hidden rounded-full ${inline ? '' : 'mt-1'}`}>
      <div
        className="h-full rounded-full"
        style={{ width: `${Math.min(100, value)}%`, background: `linear-gradient(90deg, color-mix(in srgb, ${color} 55%, transparent), ${color})` }}
      />
    </div>
  )
}

/** Đường load ~1 phút gần đây, tô mờ bên dưới; trục đứng ít nhất bằng số core. */
function Sparkline({ values, cpuCount, big }: { values: number[]; cpuCount: number | null; big?: boolean }) {
  const h = big ? 'h-10' : 'h-6'
  if (values.length < 2) return null
  const max = Math.max(...values, cpuCount ?? 1)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - (v / max) * 27}`)
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={`${h} mt-1 w-full`} aria-hidden>
      <polygon points={`0,30 ${pts.join(' ')} 100,30`} fill="var(--c-accent)" fillOpacity="0.12" />
      <polyline points={pts.join(' ')} fill="none" stroke="var(--c-accent-fg)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/* Icon nét mảnh, màu theo chữ xung quanh */
const ICON_PROPS = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

function IconLoad() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M1.5 8.5h3l2-5 3 9 2-4h3" />
    </svg>
  )
}

function IconCpu() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="4" y="4" width="8" height="8" rx="1.2" />
      <rect x="6.5" y="6.5" width="3" height="3" rx="0.4" />
      <path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2" />
    </svg>
  )
}

function IconRam() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="1.5" y="4.5" width="13" height="6.5" rx="1" />
      <path d="M4.5 7v1.5M7 7v1.5M9.5 7v1.5M12 7v1.5M4 11v1.5M12 11v1.5" />
    </svg>
  )
}

function IconDisk() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="2" y="2" width="12" height="12" rx="1.5" />
      <circle cx="8" cy="7.5" r="3" />
      <path d="M8 7.5l2.5 4" />
    </svg>
  )
}

function IconNet() {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="8" cy="3.5" r="1.8" />
      <circle cx="3.5" cy="12.5" r="1.8" />
      <circle cx="12.5" cy="12.5" r="1.8" />
      <path d="M8 5.3v3.2M8 8.5L4.6 11M8 8.5l3.4 2.5" />
    </svg>
  )
}

function IconConn() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M6.5 9.5l3-3" />
      <path d="M7.2 4.6l1.3-1.3a2.6 2.6 0 0 1 3.7 3.7l-1.3 1.3M8.8 11.4l-1.3 1.3a2.6 2.6 0 0 1-3.7-3.7l1.3-1.3" />
    </svg>
  )
}

function IconChart({ size }: { size: number }) {
  return (
    <svg {...ICON_PROPS} width={size} height={size}>
      <path d="M2 13.5h12" />
      <path d="M3 11l3.5-4 3 2.5L14 4" />
    </svg>
  )
}

function loadPct(load: number | null, cpuCount: number | null): number | null {
  if (load === null) return null
  return Math.round((load / (cpuCount ?? 1)) * 100)
}

function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  if (d > 0) return `${d}d ${h}h`
  const m = Math.floor((sec % 3600) / 60)
  return `${h}h ${m}m`
}
