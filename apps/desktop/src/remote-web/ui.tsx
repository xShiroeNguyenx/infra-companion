import { useEffect, useState, type ReactNode } from 'react'
import { t } from './lib/i18n'

export function Button({
  children,
  onClick,
  kind = 'default',
  disabled,
  type = 'button',
  className = ''
}: {
  children: ReactNode
  onClick?: () => void
  kind?: 'primary' | 'default' | 'danger' | 'ghost'
  disabled?: boolean
  type?: 'button' | 'submit'
  className?: string
}) {
  const look = {
    primary: 'bg-cyan-400 text-slate-950 active:bg-cyan-300',
    default: 'border border-white/15 bg-white/5 text-slate-100 active:bg-white/10',
    danger: 'bg-rose-500 text-white active:bg-rose-400',
    ghost: 'text-slate-300 active:bg-white/10'
  }[kind]
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 rounded-lg px-4 text-[15px] font-medium transition disabled:opacity-40 ${look} ${className}`}
    >
      {children}
    </button>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 text-slate-300">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-cyan-400/30 border-t-cyan-400" />
      {label && <p className="text-sm">{label}</p>}
    </div>
  )
}

/** Khung giữa màn hình cho các bước trước khi vào được (ghép, PIN, mất kết nối…). */
export function Screen({ title, children, tone = 'default' }: { title?: string; children: ReactNode; tone?: 'default' | 'danger' }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2 text-sm tracking-wide text-cyan-300/80">
          <span className="inline-block h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
          Infra Companion
        </div>
        {title && <h1 className={`mb-4 text-xl font-semibold ${tone === 'danger' ? 'text-rose-300' : 'text-slate-50'}`}>{title}</h1>}
        {children}
      </div>
    </div>
  )
}

/** Hộp hỏi trượt từ đáy — ngón cái với tới được. */
export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={onClose}>
      <div
        className="w-full rounded-t-2xl border-t border-white/10 bg-[#11111f] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

export function ConfirmSheet({
  open,
  text,
  okLabel,
  danger,
  onOk,
  onCancel
}: {
  open: boolean
  text: string
  okLabel: string
  danger?: boolean
  onOk: () => void
  onCancel: () => void
}) {
  return (
    <Sheet open={open} onClose={onCancel}>
      <p className="mb-5 text-[15px] leading-relaxed text-slate-200">{text}</p>
      <div className="flex gap-3">
        <Button className="flex-1" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button className="flex-1" kind={danger ? 'danger' : 'primary'} onClick={onOk}>
          {okLabel}
        </Button>
      </div>
    </Sheet>
  )
}

export interface ToastItem {
  id: number
  text: string
  kind: 'info' | 'error'
}

export function Toasts({ items }: { items: ToastItem[] }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex flex-col items-center gap-2 px-4">
      {items.map((item) => (
        <div
          key={item.id}
          className={`max-w-md rounded-lg px-4 py-2.5 text-sm shadow-lg ${
            item.kind === 'error' ? 'bg-rose-950/95 text-rose-100 ring-1 ring-rose-500/50' : 'bg-slate-900/95 text-slate-100 ring-1 ring-white/10'
          }`}
        >
          {item.text}
        </div>
      ))}
    </div>
  )
}

/** Đồng hồ đếm ngược tính bằng giây tới một mốc. */
export function useSecondsLeft(until: number | null): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (until === null) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [until])
  return until === null ? null : Math.max(0, Math.ceil((until - now) / 1000))
}
