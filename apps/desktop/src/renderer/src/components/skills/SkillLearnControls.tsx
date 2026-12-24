import { useMemo, useState } from 'react'
import { skillHintRequest, skillLearnHint, type SkillLearnHint } from '@infra/shared'
import { useT } from '../../i18n'
import { useAiChatStore } from '../../stores/aiChat'
import { skillErrorText, useAgentSkillsStore } from '../../stores/agentSkills'
import { useSettingsStore } from '../../stores/settings'
import { useTabsStore } from '../../stores/tabs'

/**
 * "Lưu thành skill" trong khung chat AI (docs/ai-skills.md): AI đọc cuộc trò chuyện đang mở và
 * soạn đề xuất skill. Không lưu gì — đề xuất vào hàng chờ, user duyệt ở tab Kỹ năng AI.
 */

function useCanLearn(): { can: boolean; start: () => void; learning: boolean } {
  const chatId = useAiChatStore((s) => s.chatId)
  const messages = useAiChatStore((s) => s.messages)
  const running = useAiChatStore((s) => s.running)
  const language = useSettingsStore((s) => s.language)
  const learning = useAgentSkillsStore((s) => s.learn?.running ?? false)
  const hasAnswer = messages.some((m) => m.role === 'assistant' && m.steps.length > 0)
  return {
    can: hasAnswer && !running && !learning,
    learning,
    start: () => void useAgentSkillsStore.getState().startLearn(chatId, messages, language)
  }
}

/** Nút trên thanh công cụ của khung chat. `wide` = có chữ (header của tab), không thì chỉ icon (dock). */
export function SaveSkillButton({ wide }: { readonly wide?: boolean }) {
  const t = useT()
  const { can, start, learning } = useCanLearn()
  const title = learning ? t('skills.learning') : can ? t('skills.saveHint') : t('skills.saveNeedAnswer')
  if (wide) {
    return (
      <button
        className="ui-tbtn border-edge-strong text-muted hover:bg-hover hover:text-content rounded-md border px-2 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-50"
        title={title}
        disabled={!can}
        onClick={start}
      >
        🧠 {t('skills.saveAsSkill')}
      </button>
    )
  }
  return (
    <button
      className="text-subtle hover:bg-hover hover:text-content shrink-0 rounded px-1 py-0.5 text-sm leading-none disabled:cursor-not-allowed disabled:opacity-40"
      title={title}
      aria-label={title}
      disabled={!can}
      onClick={start}
    >
      🧠
    </button>
  )
}

/**
 * Dải gợi ý dưới câu trả lời vừa xong: trợ lý gọi `suggest_skill`, hoặc app tự nhận ra (điều tra
 * nhiều bước chưa có skill / lệnh hỏng sau khi làm theo skill). Không chạy gì cho tới khi user bấm;
 * bấm xong vẫn chỉ ra đề xuất chờ duyệt. Mỗi cuộc trò chuyện gợi ý tối đa một lần.
 */
function SkillHintBanner() {
  const chatId = useAiChatStore((s) => s.chatId)
  const messages = useAiChatStore((s) => s.messages)
  const running = useAiChatStore((s) => s.running)
  const language = useSettingsStore((s) => s.language)
  const done = useAgentSkillsStore((s) => s.hintDone.includes(chatId))
  const learning = useAgentSkillsStore((s) => s.learn?.running ?? false)
  const hint = useMemo(() => (running || done ? null : skillLearnHint(messages)), [messages, running, done])
  if (!hint) return null
  return (
    <SkillHintView
      hint={hint}
      learning={learning}
      onStart={() => void useAgentSkillsStore.getState().startLearn(chatId, messages, language, skillHintRequest(hint))}
      onDismiss={() => useAgentSkillsStore.getState().dismissHint(chatId)}
    />
  )
}

/** Phần vẽ của dải gợi ý, chỉ nhận props (tách ra để harness vẽ nhiều dải cạnh nhau). */
export function SkillHintView({
  hint,
  learning,
  onStart,
  onDismiss,
  defaultExpanded = false
}: {
  hint: SkillLearnHint
  learning: boolean
  onStart: () => void
  onDismiss: () => void
  defaultExpanded?: boolean
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const text =
    hint.source === 'ai'
      ? hint.kind === 'update' && hint.skill
        ? t('skills.hint.aiUpdate', { skill: hint.skill, reason: hint.reason })
        : t('skills.hint.aiCreate', { reason: hint.reason })
      : hint.kind === 'update'
        ? t('skills.hint.appUpdate', { skill: hint.skill, failed: hint.failed })
        : t('skills.hint.appCreate', { steps: hint.steps })

  // Lý do do model viết (tối đa 300 ký tự) có thể dài: gói còn 3 dòng (2 dòng thì ở cột 320px cắt
  // mất cả lý do ngắn), rê chuột xem đủ, bấm để mở ra.
  // Chữ của app thì ngắn và tự biết độ dài, không gói (gói ở cột dock hẹp sẽ cắt mất ý chính).
  const clamp = hint.source === 'ai' && !expanded
  return (
    // flex-wrap + basis: khung đủ rộng thì chữ và nút cùng hàng; dưới ~430px (16rem chữ + nút) thì
    // nút xuống dòng dưới chữ thay vì ép chữ thành cột mảnh.
    <div className="border-accent/40 bg-accent-soft/20 mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2.5 py-1.5 text-xs">
      <span
        className={`text-content min-w-0 grow basis-64 ${clamp ? 'line-clamp-3' : ''} ${hint.source === 'ai' ? 'cursor-pointer' : ''}`}
        title={hint.source === 'ai' ? text : undefined}
        onClick={hint.source === 'ai' ? () => setExpanded((v) => !v) : undefined}
      >
        {text}
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button
          className="bg-accent hover:bg-accent-hover rounded px-2 py-0.5 text-[11px] font-medium text-white disabled:opacity-50"
          disabled={learning}
          onClick={onStart}
        >
          🧠 {hint.kind === 'update' ? t('skills.hint.proposeFix') : t('skills.saveAsSkill')}
        </button>
        <button className="text-subtle hover:text-content px-1 text-[11px]" onClick={onDismiss}>
          {t('skills.hint.dismiss')}
        </button>
      </div>
    </div>
  )
}

/** Dải kết quả phía trên ô nhập: đang đọc → bao nhiêu đề xuất + nút mở tab duyệt, hoặc vì sao không có gì. */
export function SkillLearnBanner() {
  const t = useT()
  const chatId = useAiChatStore((s) => s.chatId)
  const learn = useAgentSkillsStore((s) => s.learn)
  if (!learn || learn.chatId !== chatId) return <SkillHintBanner key={chatId} />

  const dismiss = (): void => useAgentSkillsStore.getState().dismissLearn()
  const openReview = (): void => {
    const first = learn.result?.proposals[0]
    useAgentSkillsStore.getState().select(first ? { kind: 'proposal', id: first.id } : null)
    useTabsStore.getState().openToolTab('skills')
    dismiss()
  }

  let body
  if (learn.running) {
    body = <span className="text-muted">⏳ {t('skills.learning')}</span>
  } else if (learn.error) {
    body = <span className="text-danger">{skillErrorText(t, learn.error)}</span>
  } else if (learn.result && learn.result.proposals.length > 0) {
    const names = learn.result.proposals.map((p) => p.draft.name).join(', ')
    body = (
      <>
        <span className="text-content min-w-0 flex-1">
          🧠 {t('skills.learnedCount', { count: learn.result.proposals.length })} <span className="text-muted font-mono">{names}</span>
        </span>
        <button className="bg-accent hover:bg-accent-hover shrink-0 rounded px-2 py-0.5 text-[11px] font-medium text-white" onClick={openReview}>
          {t('skills.review')}
        </button>
      </>
    )
  } else {
    const why = learn.result?.error ?? learn.result?.text ?? ''
    body = (
      <span className="text-muted min-w-0 flex-1">
        {t('skills.learnedNone')}
        {why && <span className="text-subtle"> — {why.length > 300 ? `${why.slice(0, 299)}…` : why}</span>}
      </span>
    )
  }

  return (
    <div className="border-edge bg-panel/80 mb-2 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
      {body}
      {!learn.running && (
        <button className="text-subtle hover:text-content shrink-0 px-1" title={t('common.close')} aria-label={t('common.close')} onClick={dismiss}>
          ×
        </button>
      )}
    </div>
  )
}
