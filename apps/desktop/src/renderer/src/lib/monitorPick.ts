import type { MetricSampleDto, WatcherStatusDto } from '@infra/shared'

/**
 * Logic của hộp chọn host để theo dõi (MonitorModal) — tách khỏi component cho dễ đọc. Renderer
 * không import được `@infra/core`, nên mấy hàm nhỏ này ở lại đây.
 */

/**
 * Trạng thái một host theo những gì app ĐANG biết, không đoán:
 * - đang được monitoring → theo mẫu đo mới nhất (chưa có mẫu = đang kết nối);
 * - không thì theo "Theo dõi uptime" nếu đang bật và đã có kết quả;
 * - còn lại là `unknown` — KHÔNG ghi Online cho host chưa ai kiểm.
 */
export type HostLive = 'monitoring' | 'connecting' | 'error' | 'online' | 'offline' | 'unknown'

export function hostLive(
  hostId: string,
  monitor: Readonly<Record<string, { sample: MetricSampleDto | null }>>,
  watcherOn: boolean,
  statuses: Readonly<Record<string, WatcherStatusDto>>
): HostLive {
  const m = monitor[hostId]
  if (m) return m.sample === null ? 'connecting' : m.sample.ok ? 'monitoring' : 'error'
  const w = watcherOn ? statuses[hostId] : undefined
  if (w) return w.ok ? 'online' : 'offline'
  return 'unknown'
}

export type StatusFilter = 'all' | 'online' | 'offline' | 'monitoring'

/** Online = trả lời được (uptime xanh, hoặc đang đo được); Offline = không trả lời / đo lỗi. */
export function matchesStatus(live: HostLive, filter: StatusFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'online':
      return live === 'online' || live === 'monitoring'
    case 'offline':
      return live === 'offline' || live === 'error'
    case 'monitoring':
      return live === 'monitoring' || live === 'connecting' || live === 'error'
  }
}

export type PickFilter = 'all' | 'selected' | 'unselected'

/**
 * Nút ▲/▼ của ô ngưỡng. Trống (= tắt) mà bấm tăng → nhảy tới mức gợi ý thay vì từ 0; giảm tới 0
 * hay thấp hơn → về trống, vì ngưỡng 0 nghĩa là báo liên tục chứ không ai muốn thế.
 */
export function stepThreshold(value: number | null, dir: 1 | -1, step: number, suggest: number, max: number): number | null {
  if (value === null) return dir === 1 ? suggest : null
  const next = value + dir * step
  if (next <= 0) return null
  return Math.min(max, next)
}
