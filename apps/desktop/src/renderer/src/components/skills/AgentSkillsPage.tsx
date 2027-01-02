import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  SKILL_BODY_MAX,
  SKILL_CATEGORIES,
  SKILL_DESC_MAX,
  filterSkills,
  normalizeSkillName,
  skillHasErrors,
  type AgentSkillDetailDto,
  type AgentSkillDto,
  type AgentSkillProposalDto,
  type AgentSkillVersionDto,
  type SkillCategory,
  type SkillDraft,
  type SkillFinding
} from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { MiniMarkdown } from '../../lib/miniMarkdown'
import { diffLines } from '../../lib/lineDiff'
import { skillErrorText, useAgentSkillsStore } from '../../stores/agentSkills'
import { useSettingsStore } from '../../stores/settings'
import { useToastsStore } from '../../stores/toasts'
import { Button, ConfirmModal, Select, TextArea, TextInput } from '../ui'

/**
 * Kỹ năng AI — quy trình trợ lý rút ra từ những lần điều tra trước (docs/ai-skills.md).
 *
 * Trang có hai việc: DUYỆT đề xuất của AI (xem khác biệt, sửa lại, chấp nhận hoặc bỏ) và QUẢN LÝ
 * skill đã có (đọc, sửa tay, ghim, khoá, lưu trữ, xem lịch sử phiên bản, khôi phục). AI không bao
 * giờ ghi thẳng vào kho; mọi thứ nó viết dừng ở hàng chờ cho tới khi user bấm chấp nhận.
 */

const CATEGORY_KEY: Record<SkillCategory, I18nKey> = {
  web: 'skills.cat.web',
  database: 'skills.cat.database',
  system: 'skills.cat.system',
  network: 'skills.cat.network',
  container: 'skills.cat.container',
  security: 'skills.cat.security',
  other: 'skills.cat.other'
}

const FINDING_KEY: Record<SkillFinding['code'], I18nKey> = {
  name: 'skills.finding.name',
  description: 'skills.finding.description',
  body: 'skills.finding.body',
  category: 'skills.finding.category',
  'hidden-chars': 'skills.finding.hiddenChars',
  secret: 'skills.finding.secret',
  injection: 'skills.finding.injection',
  address: 'skills.finding.address',
  'fix-command': 'skills.finding.fixCommand',
  'needs-approval': 'skills.finding.needsApproval'
}

const EMPTY_DRAFT: SkillDraft = { name: '', description: '', category: 'other', body: '' }

function useFormatDate(): (ts: number) => string {
  const lang = useSettingsStore((s) => s.language)
  return (ts) => new Date(ts).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })
}

export function AgentSkillsPage() {
  const t = useT()
  const skills = useAgentSkillsStore((s) => s.skills)
  const proposals = useAgentSkillsStore((s) => s.proposals)
  const loaded = useAgentSkillsStore((s) => s.loaded)
  const loadError = useAgentSkillsStore((s) => s.loadError)
  const selection = useAgentSkillsStore((s) => s.selection)
  const select = useAgentSkillsStore((s) => s.select)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<SkillCategory | ''>('')
  const [showArchived, setShowArchived] = useState(false)

  useEffect(() => useAgentSkillsStore.getState().ensureLoaded(), [])

  const visible = useMemo(() => {
    const byStatus = skills.filter((s) => showArchived || s.status === 'active')
    const byCat = category ? byStatus.filter((s) => s.category === category) : byStatus
    return filterSkills(byCat, query).sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || Number(a.status === 'archived') - Number(b.status === 'archived') || a.name.localeCompare(b.name)
    )
  }, [skills, query, category, showArchived])
  const archivedCount = skills.filter((s) => s.status === 'archived').length

  // Mục đang chọn không còn (đã chấp nhận / xoá ở cửa sổ khác) → bỏ chọn
  const selectedProposal = selection?.kind === 'proposal' ? proposals.find((p) => p.id === selection.id) : undefined
  const selectedSkill = selection?.kind === 'skill' ? skills.find((s) => s.id === selection.id) : undefined
  useEffect(() => {
    if (!loaded) return
    if ((selection?.kind === 'proposal' && !selectedProposal) || (selection?.kind === 'skill' && !selectedSkill)) select(null)
  }, [loaded, selection, selectedProposal, selectedSkill, select])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-edge bg-panel flex shrink-0 items-center gap-3 border-b px-4 py-2.5">
        <span className="text-xl leading-none">🧠</span>
        <div className="min-w-0 flex-1">
          <div className="text-content text-sm font-semibold">{t('skills.title')}</div>
          <div className="text-subtle truncate text-[11px]">{t('skills.subtitle')}</div>
        </div>
        <Button variant="primary" onClick={() => select({ kind: 'new' })}>
          ＋ {t('skills.new')}
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="border-edge flex w-72 shrink-0 flex-col border-r">
          <div className="border-edge flex flex-col gap-2 border-b p-3">
            <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('skills.search')} />
            <div className="flex items-center gap-2">
              <Select value={category} onChange={(e) => setCategory(e.target.value as SkillCategory | '')} className="flex-1">
                <option value="">{t('skills.allCategories')}</option>
                {SKILL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(CATEGORY_KEY[c])}
                  </option>
                ))}
              </Select>
            </div>
            {archivedCount > 0 && (
              <label className="text-muted flex items-center gap-1.5 text-[11px]">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                {t('skills.showArchived', { count: archivedCount })}
              </label>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {proposals.length > 0 && (
              <>
                <ListTitle>{t('skills.pendingTitle', { count: proposals.length })}</ListTitle>
                {proposals.map((p) => (
                  <ListRow key={p.id} active={selection?.kind === 'proposal' && selection.id === p.id} onClick={() => select({ kind: 'proposal', id: p.id })}>
                    <span className="bg-warning/15 text-warning shrink-0 rounded px-1 text-[10px] font-medium">
                      {p.kind === 'update' ? t('skills.kindUpdate') : t('skills.kindCreate')}
                    </span>
                    <span className="text-content truncate font-mono text-xs">{p.draft.name}</span>
                    {p.findings.some((f) => f.level === 'warning') && <span className="text-warning ml-auto shrink-0 text-[10px]">⚠</span>}
                  </ListRow>
                ))}
                <div className="h-2" />
              </>
            )}
            <ListTitle>{t('skills.listTitle', { count: visible.length })}</ListTitle>
            {loadError && <div className="text-danger px-2 py-1 text-xs">{loadError}</div>}
            {loaded && skills.length === 0 && <div className="text-subtle px-2 py-1 text-xs">{t('skills.listEmpty')}</div>}
            {loaded && skills.length > 0 && visible.length === 0 && <div className="text-subtle px-2 py-1 text-xs">{t('skills.noMatch')}</div>}
            {visible.map((s) => (
              <ListRow key={s.id} active={selection?.kind === 'skill' && selection.id === s.id} onClick={() => select({ kind: 'skill', id: s.id })}>
                <div className="min-w-0 flex-1">
                  <div className={`truncate font-mono text-xs ${s.status === 'archived' ? 'text-subtle line-through' : 'text-content'}`}>{s.name}</div>
                  <div className="text-subtle truncate text-[10.5px]">{s.description}</div>
                </div>
                <span className="text-subtle flex shrink-0 items-center gap-0.5 text-[10px]">
                  {s.pinned && <span title={t('skills.pinned')}>📌</span>}
                  {s.locked && <span title={t('skills.locked')}>🔒</span>}
                  {s.useCount > 0 && <span title={t('skills.useCountTitle')}>×{s.useCount}</span>}
                </span>
              </ListRow>
            ))}
          </div>
        </aside>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {selection?.kind === 'new' ? (
            <SkillEditor key="new" initial={EMPTY_DRAFT} onDone={(saved) => select(saved ? { kind: 'skill', id: saved.id } : null)} />
          ) : selectedProposal ? (
            <ProposalView key={selectedProposal.id} proposal={selectedProposal} />
          ) : selectedSkill ? (
            <SkillView key={selectedSkill.id} skill={selectedSkill} />
          ) : (
            <Intro hasPending={proposals.length > 0} />
          )}
        </main>
      </div>
    </div>
  )
}

function ListTitle({ children }: { readonly children: ReactNode }) {
  return <div className="text-muted px-2 pt-1 pb-1 text-[10.5px] font-semibold tracking-wide uppercase">{children}</div>
}

function ListRow({ active, onClick, children }: { readonly active: boolean; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      className={`mb-0.5 flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left ${active ? 'bg-accent-soft/50' : 'hover:bg-hover'}`}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function Intro({ hasPending }: { readonly hasPending: boolean }) {
  const t = useT()
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3 p-8 text-sm">
      <div className="text-content text-base font-semibold">{t('skills.introTitle')}</div>
      <p className="text-muted">{t('skills.introBody')}</p>
      <ol className="text-muted list-decimal space-y-1.5 pl-5">
        <li>{t('skills.introStep1')}</li>
        <li>{t('skills.introStep2')}</li>
        <li>{t('skills.introStep3')}</li>
      </ol>
      <p className="text-subtle text-xs">{t('skills.introSafety')}</p>
      {hasPending && <p className="text-warning text-xs">{t('skills.introPending')}</p>}
    </div>
  )
}

// ── Kết quả quét ──────────────────────────────────────────────────────────────

const LEVEL_LOOK: Record<SkillFinding['level'], { icon: string; cls: string }> = {
  error: { icon: '⛔', cls: 'text-danger' },
  warning: { icon: '⚠', cls: 'text-warning' },
  info: { icon: 'ℹ', cls: 'text-muted' }
}

function Findings({ findings }: { readonly findings: readonly SkillFinding[] }) {
  const t = useT()
  if (findings.length === 0) return null
  const order = { error: 0, warning: 1, info: 2 }
  const sorted = [...findings].sort((a, b) => order[a.level] - order[b.level] || (a.line ?? 0) - (b.line ?? 0))
  return (
    <ul className="border-edge bg-panel/60 flex flex-col gap-1 rounded-lg border p-2.5 text-xs">
      {sorted.map((f, i) => (
        <li key={i} className="flex min-w-0 items-start gap-2">
          <span className={`${LEVEL_LOOK[f.level].cls} w-4 shrink-0 text-center`}>{LEVEL_LOOK[f.level].icon}</span>
          <span className="text-content min-w-0 flex-1">
            {t(FINDING_KEY[f.code], { max: SKILL_DESC_MAX, bodyMax: SKILL_BODY_MAX })}
            {f.line !== null && <span className="text-subtle"> · {t('skills.line', { line: f.line })}</span>}
            {f.excerpt && <code className="bg-hover text-muted ml-1.5 rounded px-1 font-mono text-[11px] break-all">{f.excerpt}</code>}
          </span>
        </li>
      ))}
    </ul>
  )
}

// ── Khác biệt ─────────────────────────────────────────────────────────────────

/** Khác biệt dạng một cột (- / +), gộp đoạn giống nhau dài thành một dòng "… N dòng giống nhau". */
function BodyDiff({ before, after }: { readonly before: string; readonly after: string }) {
  const t = useT()
  const diff = useMemo(() => diffLines(before, after), [before, after])
  type Line = { sign: ' ' | '-' | '+'; text: string } | { fold: number }
  const lines: Line[] = []
  const CONTEXT = 3
  const rows = diff.rows
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!
    if (r.type === 'same') {
      // Đoạn giống nhau: giữ CONTEXT dòng sát chỗ đổi, phần giữa gộp lại
      let j = i
      while (j < rows.length && rows[j]!.type === 'same') j++
      const run = rows.slice(i, j)
      const keepHead = i === 0 ? 0 : CONTEXT
      const keepTail = j === rows.length ? 0 : CONTEXT
      if (run.length > keepHead + keepTail + 1) {
        for (const x of run.slice(0, keepHead)) lines.push({ sign: ' ', text: x.left ?? '' })
        lines.push({ fold: run.length - keepHead - keepTail })
        for (const x of run.slice(run.length - keepTail)) lines.push({ sign: ' ', text: x.left ?? '' })
      } else {
        for (const x of run) lines.push({ sign: ' ', text: x.left ?? '' })
      }
      i = j - 1
      continue
    }
    if (r.left !== undefined) lines.push({ sign: '-', text: r.left })
    if (r.right !== undefined) lines.push({ sign: '+', text: r.right })
  }
  return (
    <div className="border-edge overflow-hidden rounded-lg border">
      <div className="border-edge bg-panel text-muted flex gap-3 border-b px-2.5 py-1 text-[11px]">
        <span className="text-success">+{diff.added + diff.changed}</span>
        <span className="text-danger">−{diff.removed + diff.changed}</span>
      </div>
      <pre className="max-h-[28rem] overflow-auto font-mono text-[11px] leading-snug">
        {lines.map((l, i) =>
          'fold' in l ? (
            <div key={i} className="bg-hover/60 text-subtle px-2.5 py-0.5 italic">
              {t('skills.diffFold', { count: l.fold })}
            </div>
          ) : (
            <div
              key={i}
              className={`px-2.5 break-all whitespace-pre-wrap ${l.sign === '+' ? 'bg-success/10 text-success' : l.sign === '-' ? 'bg-danger/10 text-danger' : 'text-content'}`}
            >
              {l.sign} {l.text}
            </div>
          )
        )}
      </pre>
    </div>
  )
}

function FieldChange({ label, before, after }: { readonly label: string; readonly before: string; readonly after: string }) {
  if (before === after) return null
  return (
    <div className="text-xs">
      <span className="text-muted">{label}: </span>
      <span className="text-danger line-through">{before}</span>
      <span className="text-subtle"> → </span>
      <span className="text-success">{after}</span>
    </div>
  )
}

// ── Đề xuất ───────────────────────────────────────────────────────────────────

function ProposalView({ proposal }: { readonly proposal: AgentSkillProposalDto }) {
  const t = useT()
  const fmt = useFormatDate()
  const push = useToastsStore((s) => s.push)
  const select = useAgentSkillsStore((s) => s.select)
  const [current, setCurrent] = useState<AgentSkillDetailDto | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (proposal.skillId) void window.infra.aiSkills.get(proposal.skillId).then(setCurrent)
  }, [proposal.skillId])

  const stale = proposal.kind === 'update' && current !== null && proposal.baseVersion !== null && current.version !== proposal.baseVersion

  const accept = async (draft?: SkillDraft): Promise<void> => {
    setBusy(true)
    try {
      const saved = await window.infra.aiSkills.accept(proposal.id, draft)
      push(t('skills.accepted', { name: saved.name }), 'info')
      select({ kind: 'skill', id: saved.id })
    } catch (error) {
      push(skillErrorText(t, error))
    } finally {
      setBusy(false)
    }
  }

  const reject = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.infra.aiSkills.reject(proposal.id)
      select(null)
    } catch (error) {
      push(skillErrorText(t, error))
    } finally {
      setBusy(false)
    }
  }

  if (editing) {
    return (
      <SkillEditor
        initial={proposal.draft}
        title={t('skills.editBeforeAccept')}
        saveLabel={t('skills.acceptEdited')}
        notice={
          stale && current ? (
            <div className="flex flex-col gap-1.5">
              <div className="bg-warning/10 text-warning rounded-lg px-3 py-2 text-xs">{t('skills.mergeHint', { version: current.version })}</div>
              <BodyDiff before={current.body} after={proposal.draft.body} />
            </div>
          ) : undefined
        }
        onSubmit={(draft) => window.infra.aiSkills.accept(proposal.id, draft)}
        onDone={(saved) => (saved ? select({ kind: 'skill', id: saved.id }) : setEditing(false))}
      />
    )
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="bg-warning/15 text-warning rounded px-1.5 py-0.5 text-[11px] font-medium">
          {proposal.kind === 'update' ? t('skills.kindUpdate') : t('skills.kindCreate')}
        </span>
        <span className="text-content font-mono text-sm font-semibold">{proposal.draft.name}</span>
        <span className="text-subtle text-xs">· {t('skills.proposedAt', { time: fmt(proposal.createdAt) })}</span>
        {proposal.source && <span className="text-subtle text-xs">· {t('skills.proposedVia', { client: proposal.source })}</span>}
      </div>
      {proposal.reason && (
        <div className="border-accent/40 bg-accent-soft/20 text-content rounded-lg border-l-2 px-3 py-2 text-sm">
          <span className="text-muted text-xs">{t('skills.aiReason')}</span>
          <div>{proposal.reason}</div>
        </div>
      )}
      {stale && <div className="bg-warning/10 text-warning rounded-lg px-3 py-2 text-xs">{t('skills.staleProposal', { version: current!.version })}</div>}
      <Findings findings={proposal.findings} />

      {proposal.kind === 'update' && current ? (
        <>
          <FieldChange label={t('skills.fieldDescription')} before={current.description} after={proposal.draft.description} />
          <FieldChange label={t('skills.fieldCategory')} before={t(CATEGORY_KEY[current.category])} after={t(CATEGORY_KEY[proposal.draft.category])} />
          <BodyDiff before={current.body} after={proposal.draft.body} />
        </>
      ) : (
        <>
          <div className="text-xs">
            <span className="text-muted">{t('skills.fieldDescription')}: </span>
            <span className="text-content">{proposal.draft.description}</span>
            <span className="text-subtle"> · {t(CATEGORY_KEY[proposal.draft.category])}</span>
          </div>
          <div className="border-edge rounded-lg border p-4 text-sm">
            <MiniMarkdown source={proposal.draft.body} />
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button variant="primary" disabled={busy || stale} onClick={() => void accept()}>
          ✓ {t('skills.accept')}
        </Button>
        <Button disabled={busy} onClick={() => setEditing(true)}>
          ✎ {t('skills.editThenAccept')}
        </Button>
        <span className="flex-1" />
        <Button disabled={busy} onClick={() => void reject()}>
          {t('skills.reject')}
        </Button>
      </div>
    </div>
  )
}

// ── Skill đã lưu ──────────────────────────────────────────────────────────────

function SkillView({ skill }: { readonly skill: AgentSkillDto }) {
  const t = useT()
  const fmt = useFormatDate()
  const push = useToastsStore((s) => s.push)
  const select = useAgentSkillsStore((s) => s.select)
  const [detail, setDetail] = useState<AgentSkillDetailDto | null>(null)
  const [view, setView] = useState<'body' | 'history'>('body')
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  // Tải lại thân khi phiên bản đổi (vừa sửa / khôi phục / chấp nhận đề xuất ở cửa sổ khác)
  useEffect(() => {
    void window.infra.aiSkills.get(skill.id).then(setDetail)
  }, [skill.id, skill.version])

  const flags = async (f: { pinned?: boolean; locked?: boolean; status?: 'active' | 'archived' }): Promise<void> => {
    try {
      await window.infra.aiSkills.setFlags(skill.id, f)
    } catch (error) {
      push(skillErrorText(t, error))
    }
  }

  if (editing && detail) {
    return (
      <SkillEditor
        initial={detail}
        title={t('skills.editTitle', { name: detail.name })}
        onSubmit={(draft) => window.infra.aiSkills.save({ id: detail.id, draft, expectedVersion: detail.version })}
        onDone={() => setEditing(false)}
      />
    )
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3 p-5">
      {confirmDelete && (
        <ConfirmModal
          title={t('skills.deleteTitle')}
          message={t('skills.deleteMessage', { name: skill.name })}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false)
            void window.infra.aiSkills
              .delete(skill.id)
              .then(() => select(null))
              .catch((error: unknown) => push(skillErrorText(t, error)))
          }}
        />
      )}
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-content font-mono text-base font-semibold">{skill.name}</span>
            <span className="bg-hover text-muted rounded px-1.5 py-0.5 text-[10.5px]">{t(CATEGORY_KEY[skill.category])}</span>
            {skill.status === 'archived' && <span className="bg-hover text-subtle rounded px-1.5 py-0.5 text-[10.5px]">{t('skills.archived')}</span>}
            {skill.pinned && <span className="text-[11px]">📌</span>}
            {skill.locked && <span className="text-[11px]">🔒</span>}
          </div>
          <div className="text-muted mt-0.5 text-sm">{skill.description}</div>
          <div className="text-subtle mt-1 text-[11px]">
            {t('skills.meta', {
              version: skill.version,
              origin: skill.origin === 'agent' ? t('skills.originAgent') : t('skills.originUser'),
              time: fmt(skill.updatedAt),
              uses: skill.useCount
            })}
            {skill.lastUsedAt !== null && ` · ${t('skills.lastUsed', { time: fmt(skill.lastUsedAt) })}`}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button disabled={!detail} onClick={() => setEditing(true)}>
            ✎ {t('skills.edit')}
          </Button>
          <Button onClick={() => void flags({ pinned: !skill.pinned })} title={t('skills.pinHint')}>
            📌 {skill.pinned ? t('skills.unpin') : t('skills.pin')}
          </Button>
          <Button onClick={() => void flags({ locked: !skill.locked })} title={t('skills.lockHint')}>
            🔒 {skill.locked ? t('skills.unlock') : t('skills.lock')}
          </Button>
          <Button onClick={() => void flags({ status: skill.status === 'archived' ? 'active' : 'archived' })} title={t('skills.archiveHint')}>
            {skill.status === 'archived' ? t('skills.unarchive') : t('skills.archive')}
          </Button>
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>
            {t('common.delete')}
          </Button>
        </div>
      </div>

      <div className="border-edge flex gap-1 border-b">
        {(['body', 'history'] as const).map((v) => (
          <button
            key={v}
            className={`-mb-px border-b-2 px-3 py-1.5 text-xs ${view === v ? 'border-accent text-content' : 'text-muted hover:text-content border-transparent'}`}
            onClick={() => setView(v)}
          >
            {v === 'body' ? t('skills.tabBody') : t('skills.tabHistory')}
          </button>
        ))}
      </div>

      {view === 'body' ? (
        detail ? (
          <div className="text-sm">
            <MiniMarkdown source={detail.body} />
          </div>
        ) : (
          <div className="text-subtle text-xs">…</div>
        )
      ) : detail ? (
        <VersionHistory skill={detail} />
      ) : null}
    </div>
  )
}

function VersionHistory({ skill }: { readonly skill: AgentSkillDetailDto }) {
  const t = useT()
  const fmt = useFormatDate()
  const push = useToastsStore((s) => s.push)
  const [versions, setVersions] = useState<AgentSkillVersionDto[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    void window.infra.aiSkills.versions(skill.id).then(setVersions)
  }, [skill.id, skill.version])

  if (!versions) return <div className="text-subtle text-xs">…</div>
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-subtle text-[11px]">{t('skills.historyHint')}</div>
      {versions.map((v) => (
        <div key={v.version} className="border-edge rounded-lg border">
          <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs">
            <span className="text-content font-mono font-semibold">v{v.version}</span>
            <span className="text-muted">{v.origin === 'agent' ? t('skills.originAgent') : t('skills.originUser')}</span>
            <span className="text-subtle">{fmt(v.createdAt)}</span>
            {v.note && <span className="text-muted min-w-0 truncate italic">“{v.note}”</span>}
            <span className="flex-1" />
            {v.version === skill.version ? (
              <span className="text-success text-[11px]">{t('skills.current')}</span>
            ) : (
              <>
                <button className="text-accent hover:underline" onClick={() => setOpen(open === v.version ? null : v.version)}>
                  {open === v.version ? t('skills.hideDiff') : t('skills.showDiff')}
                </button>
                <button
                  className="text-accent hover:underline"
                  onClick={() =>
                    void window.infra.aiSkills
                      .restore(skill.id, v.version)
                      .then(() => push(t('skills.restored', { version: v.version }), 'info'))
                      .catch((error: unknown) => push(skillErrorText(t, error)))
                  }
                >
                  {t('skills.restore')}
                </button>
              </>
            )}
          </div>
          {open === v.version && (
            <div className="border-edge border-t p-2">
              <div className="text-subtle mb-1 text-[11px]">{t('skills.diffVsCurrent', { version: v.version, current: skill.version })}</div>
              <BodyDiff before={v.body} after={skill.body} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ── Form sửa ──────────────────────────────────────────────────────────────────

function SkillEditor({
  initial,
  title,
  saveLabel,
  notice,
  onSubmit,
  onDone
}: {
  readonly initial: SkillDraft
  readonly title?: string
  readonly saveLabel?: string
  readonly notice?: ReactNode
  /** Không có = tạo skill mới. */
  readonly onSubmit?: (draft: SkillDraft) => Promise<AgentSkillDetailDto>
  readonly onDone: (saved: AgentSkillDetailDto | null) => void
}) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const [draft, setDraft] = useState<SkillDraft>({
    name: initial.name,
    description: initial.description,
    category: initial.category,
    body: initial.body
  })
  const [findings, setFindings] = useState<SkillFinding[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Quét ở main (cùng cổng lúc lưu, gồm cả xếp loại lệnh) — chờ user ngừng gõ một nhịp
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      void window.infra.aiSkills.check(draft).then((f) => !cancelled && setFindings(f))
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [draft])

  const patch = (p: Partial<SkillDraft>): void => setDraft((d) => ({ ...d, ...p }))
  const hasErrors = skillHasErrors(findings)

  const save = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const saved = onSubmit ? await onSubmit(draft) : await window.infra.aiSkills.save({ draft })
      push(t('skills.saved', { name: saved.name }), 'info')
      onDone(saved)
    } catch (err) {
      setError(skillErrorText(t, err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3 p-5">
      <div className="text-content text-sm font-semibold">{title ?? t('skills.newTitle')}</div>
      {notice}
      <div className="grid grid-cols-[1fr_12rem] gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-muted text-[11px] font-medium">{t('skills.fieldName')}</span>
          <TextInput
            value={draft.name}
            onChange={(e) => patch({ name: e.target.value })}
            onBlur={() => patch({ name: normalizeSkillName(draft.name) })}
            placeholder="apache-slow-response"
            className="font-mono"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted text-[11px] font-medium">{t('skills.fieldCategory')}</span>
          <Select value={draft.category} onChange={(e) => patch({ category: e.target.value as SkillCategory })}>
            {SKILL_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(CATEGORY_KEY[c])}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-muted flex text-[11px] font-medium">
          {t('skills.fieldDescription')}
          <span className="flex-1" />
          <span className={draft.description.length > SKILL_DESC_MAX ? 'text-danger' : 'text-subtle'}>
            {draft.description.length}/{SKILL_DESC_MAX}
          </span>
        </span>
        <TextInput value={draft.description} onChange={(e) => patch({ description: e.target.value })} placeholder={t('skills.descPlaceholder')} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted flex text-[11px] font-medium">
          {t('skills.fieldBody')}
          <span className="flex-1" />
          <span className={draft.body.length > SKILL_BODY_MAX ? 'text-danger' : 'text-subtle'}>
            {draft.body.length}/{SKILL_BODY_MAX}
          </span>
        </span>
        <TextArea value={draft.body} onChange={(e) => patch({ body: e.target.value })} rows={22} placeholder={t('skills.bodyPlaceholder')} spellCheck={false} />
      </label>
      <Findings findings={findings} />
      {error && <div className="text-danger text-xs">{error}</div>}
      <div className="flex items-center gap-2">
        <Button variant="primary" disabled={busy || hasErrors || !draft.name || !draft.body.trim()} onClick={() => void save()}>
          {saveLabel ?? t('common.save')}
        </Button>
        <Button disabled={busy} onClick={() => onDone(null)}>
          {t('common.cancel')}
        </Button>
        {hasErrors && <span className="text-danger text-xs">{t('skills.fixErrorsFirst')}</span>}
      </div>
    </div>
  )
}
