import type { ReactNode } from 'react'

/** Nét chung: cùng độ dày, theo currentColor — đổi màu theo trạng thái nút (bật/tắt) được, emoji thì không. */
const LINE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export type TermGlyphId = 'split' | 'broadcast' | 'log' | 'record' | 'prompt' | 'gear' | 'cancel'

/**
 * Viền bánh răng 8 răng quanh tâm (12,12) — tính một lần lúc nạp module. Bản nan hoa (8 vạch quanh
 * một vòng tròn) ở cỡ 13px trông như mặt trời, không ai đọc ra là "cài đặt".
 */
const COG_PATH = (() => {
  const teeth = 8
  const step = (Math.PI * 2) / teeth
  const at = (r: number, a: number): string => `${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`
  const pts: string[] = []
  for (let i = 0; i < teeth; i++) {
    const a = i * step
    pts.push(at(7.2, a - step * 0.32), at(9.8, a - step * 0.17), at(9.8, a + step * 0.17), at(7.2, a + step * 0.32))
  }
  return `M${pts.join('L')}Z`
})()

/**
 * Icon nét của thanh công cụ terminal và màn "đang kết nối". Thay emoji trong nhãn cũ
 * (⊞ 📡 ⏺ ⏯): emoji mỗi cái một màu, đứng thành hàng nút thì loạn, và không đổi màu theo
 * trạng thái bật/tắt được.
 */
export function TermGlyph({ id, size = 14 }: { id: TermGlyphId; size?: number }) {
  const body: Record<TermGlyphId, ReactNode> = {
    split: (
      <>
        <rect x="3.5" y="4" width="17" height="16" rx="2" />
        <path d="M12 4v16M3.5 12h8.5" />
      </>
    ),
    broadcast: (
      <>
        <circle cx="12" cy="12" r="1.8" />
        <path d="M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
      </>
    ),
    log: (
      <>
        <rect x="5" y="3.5" width="14" height="17" rx="2" />
        <path d="M8.5 8h7M8.5 12h7M8.5 16h4.5" />
      </>
    ),
    record: (
      <>
        <rect x="3" y="6.5" width="12.5" height="11" rx="2" />
        <path d="m15.5 10.5 5-3v9l-5-3z" />
      </>
    ),
    prompt: (
      <>
        <path d="m5 8 4 4-4 4" />
        <path d="M12 16.5h7" />
      </>
    ),
    gear: (
      <>
        <path d={COG_PATH} />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    cancel: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="m9 9 6 6M15 9l-6 6" />
      </>
    )
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" {...LINE}>
      {body[id]}
    </svg>
  )
}
