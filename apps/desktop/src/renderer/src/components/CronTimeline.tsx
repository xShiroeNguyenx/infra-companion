import type { ReactNode } from 'react'
import { cronRunMinutes, cronSlots } from '@infra/shared'
import { useT } from '../i18n'

/**
 * Dải thời gian 24 giờ của crontab: mỗi job một hàng, mỗi lần chạy HÔM NAY là một vạch. Trả lời
 * hai câu mà bảng năm cột số không trả lời được: giờ nào dồn nhiều job, và job nào chạy trùng
 * giờ nhau (vạch vàng = cùng ô 15 phút với một job khác).
 *
 * Trục giờ là giờ CỦA MÁY CHỦ — cron chạy theo múi giờ của máy đó, app không biết giờ hiện tại ở
 * đó nên cố ý không vẽ vạch "bây giờ". "Hôm nay" (để xét thứ / ngày trong tháng) lấy theo ngày
 * trên máy đang chạy app; lệch múi giờ quanh nửa đêm có thể sai một ngày, và dòng chú thích nói
 * rõ đang vẽ ngày nào.
 *
 * Lịch không đọc được thì nói thẳng là không vẽ được — một dải trống sẽ bị hiểu là "không chạy".
 */

/** 96 ô × 15 phút. */
const SLOTS = 96
const HOUR_MARKS = [0, 3, 6, 9, 12, 15, 18, 21]

export interface CronTimelineJob {
  schedule: string
  user?: string
  command: string
  /** Lịch dạng người đọc được (đã dịch), hoặc nguyên văn biểu thức. */
  label: ReactNode
}

export function CronTimeline({ jobs, locale }: { jobs: readonly CronTimelineJob[]; locale: string }) {
  const t = useT()
  const today = new Date()
  const rows = jobs.map((job) => {
    const minutes = cronRunMinutes(job.schedule, today.getFullYear(), today.getMonth() + 1, today.getDate())
    const slots = minutes ? cronSlots(minutes, SLOTS) : null
    // Job chạy gần như suốt ngày (mỗi phút, mỗi 5 phút…) KHÔNG tính là "trùng giờ": nó trùng với
    // mọi thứ, tính vào thì cả bảng vàng và vạch vàng hết nghĩa.
    const constant = (slots?.filter((count) => count > 0).length ?? 0) > SLOTS / 2
    return { job, minutes, slots, constant, hours: minutes ? cronSlots(minutes, 24) : null }
  })

  // Số JOB (không phải số lần chạy) có mặt ở mỗi ô / mỗi giờ: job chạy mỗi phút chỉ tính là một
  const jobsPerSlot = new Array<number>(SLOTS).fill(0)
  const jobsPerHour = new Array<number>(24).fill(0)
  for (const row of rows) {
    row.slots?.forEach((count, i) => {
      if (count > 0 && !row.constant) jobsPerSlot[i]! += 1
    })
    row.hours?.forEach((count, i) => {
      if (count > 0) jobsPerHour[i]! += 1
    })
  }
  const peak = Math.max(...jobsPerHour)
  const peakHour = jobsPerHour.indexOf(peak)

  const grid = 'grid grid-cols-[150px_minmax(0,1fr)_minmax(0,1.6fr)_44px] items-center gap-x-2'
  // Vạch mờ mỗi 3 giờ để mắt dóng được vạch chạy với trục giờ
  const stripBg = { backgroundImage: 'linear-gradient(to right, var(--c-edge) 1px, transparent 1px)', backgroundSize: '12.5% 100%' }

  return (
    <div className="ui-well border-edge bg-input mb-2 rounded border p-2">
      <div className="text-subtle mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
        <span className="min-w-0 flex-1">
          {t('cron.tlToday', { date: today.toLocaleDateString(locale, { weekday: 'long', day: '2-digit', month: '2-digit' }) })}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="bg-accent inline-block size-2 rounded-sm" />
          {t('cron.tlLegendRun')}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="bg-warning inline-block size-2 rounded-sm" />
          {t('cron.tlLegendClash')}
        </span>
      </div>

      {/* ── trục giờ + mật độ job theo giờ ── */}
      <div className={`${grid} mb-1`}>
        <span className="text-subtle col-span-2 truncate text-[10px]">
          {peak > 0 ? t('cron.tlPeak', { hour: String(peakHour).padStart(2, '0'), n: peak }) : t('cron.tlLoad')}
        </span>
        <div>
          <div className="flex h-7 items-end" title={t('cron.tlLoad')}>
            {jobsPerHour.map((count, hour) => (
              <div key={hour} className="flex h-full flex-1 items-end px-px" title={`${String(hour).padStart(2, '0')}:00 · ${count}`}>
                <div
                  className={`w-full rounded-t-sm ${count === 0 ? 'bg-edge' : count === peak && peak > 1 ? 'bg-warning' : 'bg-accent/70'}`}
                  style={{ height: count === 0 ? 2 : `${Math.max(15, (count / peak) * 100)}%` }}
                />
              </div>
            ))}
          </div>
          <div className="text-subtle relative mt-0.5 h-3 text-[9px]">
            {HOUR_MARKS.map((hour) => (
              <span key={hour} className="absolute" style={{ left: `${(hour / 24) * 100}%` }}>
                {String(hour).padStart(2, '0')}
              </span>
            ))}
          </div>
        </div>
        <span />
      </div>

      {/* ── mỗi job một hàng ── */}
      <div className="max-h-56 overflow-y-auto">
        {rows.map((row, index) => {
          const reboot = row.job.schedule.trim().toLowerCase() === '@reboot'
          const runs = row.minutes?.length ?? 0
          return (
            <div key={index} className={`${grid} py-0.5 text-[11px]`}>
              <span className="text-accent-fg truncate" title={row.job.schedule}>
                {row.job.label}
              </span>
              <span className="text-muted min-w-0 truncate font-mono" title={row.job.command}>
                {/* Cột user chỉ có ở định dạng 6 trường — "job này chạy dưới quyền ai" là nửa còn lại của câu trả lời */}
                {row.job.user && <span className="text-warning mr-1.5">{row.job.user}</span>}
                {row.job.command}
              </span>
              <div className="bg-app relative flex h-4 overflow-hidden rounded-sm" style={stripBg}>
                {row.slots && runs > 0 ? (
                  row.slots.map((count, slot) => (
                    <div key={slot} className={`flex-1 ${count === 0 ? '' : !row.constant && jobsPerSlot[slot]! > 1 ? 'bg-warning' : 'bg-accent'}`} />
                  ))
                ) : (
                  <span className={`absolute inset-0 truncate text-center text-[10px] leading-4 ${row.minutes === null ? 'text-warning' : 'text-subtle'}`}>
                    {row.minutes === null ? t('cron.tlUnknown') : reboot ? t('cron.tlReboot') : t('cron.tlNotToday')}
                  </span>
                )}
              </div>
              <span className="text-subtle text-right text-[10px] tabular-nums">{runs > 0 ? `${runs}×` : ''}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
