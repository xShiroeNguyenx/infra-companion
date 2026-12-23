import type { I18nKey } from '../../i18n'

/** KB → chuỗi đọc được. Bản nhỏ viết lại ở renderer vì không import được `@infra/core` (§5). */
export function formatKb(sizeKb: number): string {
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = sizeKb
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

/** Thư mục cha, null khi đã ở gốc. */
export function parentOf(path: string): string | null {
  const clean = path.replace(/\/+$/, '')
  if (clean === '' || clean === '/') return null
  const idx = clean.lastIndexOf('/')
  return idx < 0 ? null : idx === 0 ? '/' : clean.slice(0, idx)
}

type T = (key: I18nKey, params?: Record<string, string | number>) => string

/** Thời điểm sửa file → "5 phút trước". File vừa sửa = còn đang lớn lên, đáng để ý trước. */
export function ago(ms: number, t: T): string {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60_000))
  if (min < 60) return t('disk.agoMin', { n: min })
  const h = Math.round(min / 60)
  return h < 48 ? t('disk.agoHour', { n: h }) : t('disk.agoDay', { n: Math.round(h / 24) })
}

/** 90 → "90 giây", 300 → "5 phút". */
export function budgetLabel(sec: number, t: T): string {
  return sec < 120 ? t('disk.sec', { n: sec }) : t('disk.min', { n: Math.round(sec / 60) })
}
