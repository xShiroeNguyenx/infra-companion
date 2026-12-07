import { useEffect, useId, useState, type CSSProperties } from 'react'
import type { Pane } from '../../stores/tabs'
import { NavGlyph } from '../../components/icons'
import { useT } from '../../i18n'
import artServer from '../../assets/terminal/connect-server.webp?inline'
import artMascot from '../../assets/terminal/connect-mascot.webp?inline'
import { TermGlyph, type TermGlyphId } from './TermGlyph'

/** Sau mốc này mới hiện "đã chờ n giây": kết nối bình thường xong trước đó, đếm từ 0 chỉ gây sốt ruột. */
const SHOW_ELAPSED_AFTER_S = 3

/**
 * Màn "đang kết nối" phủ lên MỘT pane cho tới khi phiên lên `connected`.
 *
 * - Thanh tiến trình là loại CHẠY VÒNG (không phần trăm): SSH không báo mình đã đi được bao xa
 *   (DNS → TCP → bắt tay → xác thực → mở shell), một con số % ở đây sẽ là số bịa.
 * - Ba nút đều làm được NGAY lúc đang kết nối: ghi log / ghi hình bắt từ byte đầu tiên (có cả lời
 *   chào khi đăng nhập — bật sau khi vào được shell là đã lỡ đoạn đó), và huỷ.
 * - Hiện dần sau ~150ms (CSS): phiên local / máy gần xong gần như tức thì, không để cả màn hình
 *   nháy hình lên rồi biến mất.
 * - Pane nhỏ (split nhiều pane) thì CSS container query lần lượt giấu nhân vật, hình, rồi các nút —
 *   giữ lại đích kết nối và thanh chạy, là hai thứ còn ý nghĩa ở mọi cỡ.
 */
export function ConnectingScreen({
  pane,
  logging,
  recording,
  onToggleLog,
  onToggleRecord,
  onCancel
}: {
  pane: Pane
  logging: boolean
  recording: boolean
  onToggleLog: () => void
  onToggleRecord: () => void
  onCancel: () => void
}) {
  const t = useT()
  const waveId = `connwave${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])

  // subtitle = "user@host:port" (SSH) / "telnet host:port" / cổng serial; title = tên host đã lưu
  const target = pane.subtitle ?? pane.title
  const showHostPill = pane.subtitle !== undefined && pane.title !== pane.subtitle

  return (
    <div className="ui-connect bg-app/85 absolute inset-0 z-20 flex flex-col items-center justify-center overflow-hidden px-4 text-center">
      {/* Sóng sáng chạy ngang đáy khung — trang trí của Neon, không bắt chuột */}
      <svg
        className="ui-neon-only ui-connect-waves pointer-events-none absolute inset-x-0 bottom-0 h-2/5 w-full"
        viewBox="0 0 1000 300"
        preserveAspectRatio="none"
        aria-hidden
      >
        <defs>
          <linearGradient id={waveId} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#c084fc" stopOpacity="0.55" />
            <stop offset="0.55" stopColor="#6366f1" stopOpacity="0.2" />
            <stop offset="1" stopColor="#22d3ee" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[
          'M0 110 C 180 150, 300 290, 600 268 S 880 220, 1000 250',
          'M0 160 C 200 190, 330 300, 640 284 S 900 250, 1000 276',
          'M0 70 C 160 120, 260 260, 520 262 S 840 240, 1000 228'
        ].map((d, i) => (
          <path key={i} d={d} fill="none" stroke={`url(#${waveId})`} strokeWidth={i === 0 ? 1.8 : 1} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>

      <img src={artServer} alt="" draggable={false} className="ui-neon-only ui-connect-art pointer-events-none w-64 max-w-[60%] select-none" />
      <span className="ui-classic-only ui-connect-art border-accent/40 bg-accent/10 text-accent mb-1 flex size-16 items-center justify-center rounded-full border">
        <NavGlyph id="hosts" size={30} />
      </span>

      <div className="text-muted mt-3 flex items-center gap-2 text-xs">
        <span className="ui-connect-dot bg-warning size-2 shrink-0 animate-pulse rounded-full" />
        {t('terminal.connectingTo')}
      </div>
      <div className="ui-connect-target text-content mt-1 max-w-full font-mono text-base font-semibold break-all">{target}</div>
      {showHostPill && (
        <span className="ui-connect-pill border-edge-strong text-muted mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-0.5 text-[11px]">
          <NavGlyph id="hosts" size={13} />
          <span className="truncate">{pane.title}</span>
        </span>
      )}

      <div className="ui-connect-bar bg-edge mt-4 h-1.5 w-full max-w-sm overflow-hidden rounded-full" role="progressbar" aria-label={t('terminal.connectingPhase')}>
        <span className="ui-connect-fill bg-accent" />
      </div>
      <p className="ui-connect-phase text-subtle mt-2 text-[11px]">
        {t('terminal.connectingPhase')}
        {elapsed >= SHOW_ELAPSED_AFTER_S && <span className="tabular-nums"> · {t('terminal.connectingElapsed', { n: elapsed })}</span>}
      </p>

      <div className="ui-connect-actions mt-5 flex flex-wrap justify-center gap-2">
        <ConnectAction
          id="log"
          label={logging ? t('tabs.logging') : t('tabs.log')}
          title={t('terminal.connectLogTip')}
          on={logging}
          onClick={onToggleLog}
        />
        <ConnectAction
          id="record"
          label={recording ? t('tabs.recording') : t('tabs.record')}
          title={t('terminal.connectRecordTip')}
          on={recording}
          onClick={onToggleRecord}
        />
        <ConnectAction id="cancel" label={t('common.cancel')} title={t('terminal.connectCancelTip')} on={false} onClick={onCancel} />
      </div>

      <img src={artMascot} alt="" draggable={false} className="ui-neon-only ui-connect-mascot pointer-events-none absolute right-0 bottom-0 w-56 select-none" />
    </div>
  )
}

function ConnectAction({ id, label, title, on, onClick }: { id: TermGlyphId; label: string; title: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={`ui-connect-btn flex min-w-20 flex-col items-center gap-1.5 rounded-md border px-3 py-2 text-[11px] ${
        on ? 'border-danger bg-danger/15 text-danger' : 'border-edge-strong bg-panel text-muted hover:bg-hover hover:text-content'
      }`}
      style={on ? ({ ['--tone' as string]: 'var(--c-danger)' } as CSSProperties) : undefined}
    >
      <TermGlyph id={id} size={20} />
      {label}
    </button>
  )
}
