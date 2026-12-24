import { useState } from 'react'
import { Button } from '../ui'
import { MonGlyph } from '../MonitorGlyphs'
import { useT } from '../../i18n'

/** Nút chép (dạng icon hoặc có chữ), báo "Đã chép" 1,5 giây. */
export function CopyButton({ text, label, icon }: { text: string; label: string; icon?: boolean }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const onClick = (): void => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  if (icon) {
    return (
      <button
        type="button"
        title={copied ? t('lapi.copied') : label}
        aria-label={label}
        onClick={onClick}
        className="border-edge bg-elevated text-subtle hover:bg-hover hover:text-content grid size-7 shrink-0 place-items-center rounded-md border"
      >
        <MonGlyph id={copied ? 'check' : 'copy'} size={13} />
      </button>
    )
  }
  return (
    <Button type="button" className="shrink-0 px-2 py-1 text-xs" onClick={onClick}>
      <span className="inline-flex items-center gap-1.5">
        <MonGlyph id={copied ? 'check' : 'copy'} size={12} />
        {copied ? t('lapi.copied') : label}
      </span>
    </Button>
  )
}
