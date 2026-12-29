import {
  DAILY_WORK_MAX_ITEMS,
  dailyCutoff,
  dailyWindow,
  localDateKey,
  mergeDailyWorks,
  shiftDateKey,
  type DailyWorkEntry,
  type DailyWorkItem
} from '@infra/shared'

/**
 * Trợ lý AI ghi một đầu việc lúc `now` thì nó thuộc báo cáo nào.
 *
 * Sau giờ chốt, việc mới thuộc báo cáo hôm sau như mọi hoạt động khác. Riêng việc ĐÃ nằm trong báo cáo
 * vừa chốt hôm nay (vd người dùng báo "xong rồi" lúc 18:30) thì sửa báo cáo ấy, kẻo cùng một việc hiện
 * lại ở báo cáo hôm sau.
 */
export function placeDailyWork(input: { now: number; time: string; key: string; todayWorks: readonly DailyWorkItem[] | null }): {
  /** Sửa thẳng báo cáo đã chốt của hôm nay. */
  closedReport: boolean
  /** Thời điểm ghi vào nhật ký — luôn nằm trong khung của báo cáo nhận việc này. */
  ts: number
  window: { start: number; end: number }
} {
  const today = localDateKey(input.now)
  const cutoff = dailyCutoff(today, input.time)
  if (input.now <= cutoff) return { closedReport: false, ts: input.now, window: dailyWindow(today, input.time) }
  if (input.todayWorks?.some((w) => w.key === input.key)) return { closedReport: true, ts: cutoff, window: dailyWindow(today, input.time) }
  return { closedReport: false, ts: input.now, window: dailyWindow(shiftDateKey(today, 1), input.time) }
}

/** Thử áp lần ghi lên những gì đã có trong khung: ra đầu việc sau khi ghép, hoặc lý do không ghi. */
export function planDailyWork(
  past: readonly DailyWorkEntry[],
  entry: DailyWorkEntry
): { ok: true; updated: boolean; item: DailyWorkItem } | { ok: false; reason: 'full' | 'removed' } {
  const before = mergeDailyWorks(past)
  const updated = before.some((w) => w.key === entry.key)
  if (!updated && before.length >= DAILY_WORK_MAX_ITEMS) return { ok: false, reason: 'full' }
  const item = mergeDailyWorks([...past, entry]).find((w) => w.key === entry.key)
  return item ? { ok: true, updated, item } : { ok: false, reason: 'removed' }
}
