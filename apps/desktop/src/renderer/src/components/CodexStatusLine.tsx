import { useEffect, useState } from 'react'
import type { CodexReadinessDto } from '@infra/shared'
import { useT } from '../i18n'
import { useUiStore } from '../stores/ui'
import { Button } from './ui'

/**
 * Codex CLI có dùng được không, kèm nút mở panel Codex khi cần cài hoặc đăng nhập. Gắn ở chỗ user chọn
 * Codex làm AI (Cài đặt AI, Báo cáo hằng ngày).
 *
 * Phải mở CLI mới biết (~2 giây, không gọi model) nên chỉ hỏi khi dòng này đang hiện, và hỏi lại khi vừa
 * đăng nhập xong ở panel Codex.
 */
export function CodexStatusLine({ onOpen }: { onOpen?: () => void }) {
  const t = useT()
  const setModal = useUiStore((s) => s.setModal)
  // undefined = đang hỏi, null = hỏi không được
  const [status, setStatus] = useState<CodexReadinessDto | null | undefined>(undefined)

  useEffect(() => {
    let alive = true
    const check = (): void => {
      setStatus(undefined)
      window.infra.codex
        .status()
        .then((s) => alive && setStatus(s))
        .catch(() => alive && setStatus(null))
    }
    check()
    const off = window.infra.codex.onLoginEvent(check)
    return () => {
      alive = false
      off()
    }
  }, [])

  if (status === undefined) return <span className="text-muted text-xs">{t('ai.codexChecking')}</span>
  if (status?.account) {
    const plan = status.account.planType
    return <span className="text-success text-xs">{plan ? t('ai.codexReadyPlan', { plan }) : t('ai.codexReady')}</span>
  }
  const problem =
    status?.kind === 'needs-login' ? t('ai.codexNeedsLogin') : status?.kind === 'not-installed' ? t('ai.codexMissing') : t('ai.codexBroken')
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      <span className="text-warning min-w-0 leading-snug">{problem}</span>
      <Button
        type="button"
        className="shrink-0 !px-2 !py-1 !text-xs"
        onClick={() => {
          onOpen?.()
          setModal('codex-dock')
        }}
      >
        {t('ai.codexOpen')}
      </Button>
    </span>
  )
}
