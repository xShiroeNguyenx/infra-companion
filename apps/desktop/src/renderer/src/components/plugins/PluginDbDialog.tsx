import { useEffect, useState } from 'react'
import type { PluginV2DbConnectionDto, PluginV2DbConnectionInput, PluginV2PickDbQuestion } from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { useDataStore } from '../../stores/data'
import { usePluginsV2Store } from '../../stores/pluginsV2'
import { errorMessage, useToastsStore } from '../../stores/toasts'
import { Button, Field, Modal, Select, TextInput } from '../ui'

/**
 * Plugin hỏi kết nối MySQL (`db.pick`): chọn một kết nối đã khai cho plugin đó, hoặc khai mới ngay tại đây.
 * Nguồn giống màn hình replication (host SSH hoặc tunnel đã lưu). Mật khẩu chỉ đi từ form vào vault: plugin
 * không thấy, và mở lại form cũng chỉ biết "đã có mật khẩu".
 */
export function PluginDbPickPrompt() {
  const t = useT()
  const current = usePluginsV2Store((s) => s.dbQueue[0])
  useEffect(() => {
    if (!current) return
    const timer = setTimeout(
      () => {
        usePluginsV2Store.getState().answerDb(current.question.requestId, null)
        useToastsStore.getState().push(t('pv2.db.expired'), 'info')
      },
      Math.max(0, current.expiresAt - Date.now())
    )
    return () => clearTimeout(timer)
  }, [current, t])
  return current ? <DbDialog key={current.question.requestId} question={current.question} /> : null
}

interface Draft {
  id?: string
  label: string
  source: string
  port: string
  user: string
  /** undefined = chưa động vào → giữ mật khẩu cũ. */
  password: string | undefined
  hasSaved: boolean
}
const EMPTY: Draft = { label: '', source: '', port: '3306', user: '', password: undefined, hasSaved: false }

const toDraft = (c: PluginV2DbConnectionDto): Draft => ({
  id: c.id,
  label: c.label,
  source: `${c.sourceKind}:${c.sourceId}`,
  port: String(c.port),
  user: c.user,
  password: undefined,
  hasSaved: c.hasPassword
})

function DbDialog({ question }: { question: PluginV2PickDbQuestion }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts).filter((h) => h.protocol === 'ssh')
  const tunnels = useDataStore((s) => s.tunnels).filter((x) => x.type === 'L' && x.destHost && x.destPort)
  const [list, setList] = useState<PluginV2DbConnectionDto[] | null>(null)
  const [selected, setSelected] = useState<string | null>(question.suggestedId)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<'test' | 'save' | null>(null)
  /** Dòng đang hỏi lại trước khi xoá. Không dùng `window.confirm()`: trên Windows nó làm cửa sổ mất focus. */
  const [asking, setAsking] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    window.infra.pluginsV2
      .dbList(question.pluginId)
      .then((rows) => {
        setList(rows)
        if (rows.length === 0) setDraft(EMPTY)
        else setSelected((id) => (rows.some((r) => r.id === id) ? id : rows[0]!.id))
      })
      .catch((e: unknown) => {
        setList([])
        setNote({ ok: false, text: errorMessage(e) })
      })
  }, [question.pluginId])

  const answer = (id: string | null): void => usePluginsV2Store.getState().answerDb(question.requestId, id)
  const patch = (change: Partial<Draft>): void => {
    setDraft((d) => (d ? { ...d, ...change } : d))
    setNote(null)
  }
  const sourceName = (kind: 'host' | 'tunnel', id: string): string => {
    if (kind === 'host') return hosts.find((h) => h.id === id)?.label ?? t('pv2.db.missing')
    const rule = tunnels.find((x) => x.id === id)
    return rule ? rule.label || `${rule.destHost}:${rule.destPort}` : t('pv2.db.missing')
  }

  const kind = draft?.source.startsWith('tunnel:') ? 'tunnel' : 'host'
  const sourceId = draft ? draft.source.slice(draft.source.indexOf(':') + 1) : ''
  const input = (d: Draft): PluginV2DbConnectionInput => ({
    ...(d.id ? { id: d.id } : {}),
    label: d.label.trim() || sourceName(kind, sourceId),
    sourceKind: kind,
    sourceId,
    port: Number(d.port) || 0,
    user: d.user.trim(),
    ...(d.password === undefined ? {} : { password: d.password })
  })
  const ready = draft !== null && draft.source !== '' && draft.user.trim() !== '' && (kind === 'tunnel' || Number(draft.port) > 0)

  const test = async (): Promise<void> => {
    if (!draft) return
    setBusy('test')
    setNote(null)
    try {
      const res = await window.infra.pluginsV2.dbTest(question.pluginId, input(draft))
      setNote(res.ok ? { ok: true, text: t('pv2.db.testOk', { version: res.version }) } : { ok: false, text: res.message })
    } catch (e) {
      setNote({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }
  const save = async (): Promise<void> => {
    if (!draft) return
    setBusy('save')
    try {
      const res = await window.infra.pluginsV2.dbSave(question.pluginId, input(draft))
      if (res.ok) {
        setList(res.connections)
        setSelected(res.id)
        setDraft(null)
        setNote(null)
      } else setNote({ ok: false, text: t(`pv2.db.bad.${res.field}` as I18nKey) })
    } catch (e) {
      setNote({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }
  const remove = async (c: PluginV2DbConnectionDto): Promise<void> => {
    setAsking(null)
    try {
      const rows = await window.infra.pluginsV2.dbDelete(question.pluginId, c.id)
      setList(rows)
      if (selected === c.id) setSelected(rows[0]?.id ?? null)
      if (rows.length === 0) setDraft(EMPTY)
    } catch (e) {
      setNote({ ok: false, text: errorMessage(e) })
    }
  }

  return (
    <Modal
      title={t('pv2.db.title', { name: question.pluginName })}
      onClose={() => answer(null)}
      closeOnBackdrop={false}
      width="w-[560px] max-w-full"
      footer={
        <div className="flex items-center justify-end gap-2">
          {draft ? (
            <>
              <Button disabled={!ready || busy !== null} onClick={() => void test()}>
                {busy === 'test' ? t('pv2.db.testing') : t('pv2.db.test')}
              </Button>
              <span className="flex-1" />
              <Button disabled={busy !== null} onClick={() => (list && list.length > 0 ? (setDraft(null), setNote(null)) : answer(null))}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" disabled={!ready || busy !== null} onClick={() => void save()}>
                {t('common.save')}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => answer(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" disabled={!selected} onClick={() => answer(selected)}>
                {t('pv2.db.use')}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="text-content space-y-3 text-sm">
        {question.title && (
          <div className="border-edge bg-panel rounded-lg border px-3 py-2 text-xs leading-relaxed">
            <span className="text-subtle">{t('pv2.pick.asks', { name: question.pluginName })} </span>
            <span className="break-words whitespace-pre-wrap">{question.title}</span>
          </div>
        )}
        {draft ? (
          <div>
            <Field label={t('pv2.db.source')}>
              <Select value={draft.source} onChange={(e) => patch({ source: e.target.value })}>
                <option value="">{t('repl.field.choose')}</option>
                {tunnels.length > 0 && (
                  <optgroup label={t('pv2.db.tunnels')}>
                    {tunnels.map((x) => (
                      <option key={x.id} value={`tunnel:${x.id}`}>
                        {`${x.label || `:${x.bindPort}`} → ${x.destHost}:${x.destPort}`}
                      </option>
                    ))}
                  </optgroup>
                )}
                {hosts.length > 0 && (
                  <optgroup label={t('pv2.db.hosts')}>
                    {hosts.map((h) => (
                      <option key={h.id} value={`host:${h.id}`}>
                        {h.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            </Field>
            <p className="text-subtle -mt-1 mb-3 text-[11px] leading-relaxed">{t(kind === 'tunnel' ? 'pv2.db.tunnelHint' : 'pv2.db.hostHint')}</p>
            <div className="grid grid-cols-[1fr_auto] gap-x-3">
              <Field label={t('pv2.db.label')}>
                <TextInput value={draft.label} placeholder={sourceId ? sourceName(kind, sourceId) : ''} onChange={(e) => patch({ label: e.target.value })} />
              </Field>
              {kind === 'host' && (
                <Field label={t('pv2.db.port')}>
                  <TextInput className="!w-24" value={draft.port} inputMode="numeric" onChange={(e) => patch({ port: e.target.value })} />
                </Field>
              )}
            </div>
            <div className="grid grid-cols-2 gap-x-3">
              <Field label={t('pv2.db.user')}>
                <TextInput value={draft.user} autoComplete="off" onChange={(e) => patch({ user: e.target.value })} />
              </Field>
              <Field label={t('pv2.db.password')}>
                <TextInput
                  type="password"
                  autoComplete="new-password"
                  value={draft.password ?? ''}
                  placeholder={draft.hasSaved ? t('repl.field.passwordKeep') : ''}
                  onChange={(e) => patch({ password: e.target.value })}
                />
              </Field>
            </div>
          </div>
        ) : (
          <div>
            <ul className="border-edge max-h-[40vh] divide-y divide-[var(--c-edge)] overflow-y-auto rounded-md border">
              {(list ?? []).map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input type="radio" name="plugin-db" checked={selected === c.id} onChange={() => setSelected(c.id)} />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium">{c.label}</span>
                      <span className="text-subtle block truncate text-[11px]">
                        {t(c.sourceKind === 'tunnel' ? 'pv2.db.viaTunnel' : 'pv2.db.viaHost', { name: sourceName(c.sourceKind, c.sourceId) })} · {c.user}
                      </span>
                    </span>
                  </label>
                  <Button
                    className="!px-2 !py-0.5 !text-xs"
                    onClick={() => {
                      setDraft(toDraft(c))
                      setNote(null)
                    }}
                  >
                    {t('pv2.db.edit')}
                  </Button>
                  <Button className="!px-2 !py-0.5 !text-xs" onClick={() => setAsking(c.id)}>
                    {t('common.delete')}
                  </Button>
                  {asking === c.id && (
                    <div className="flex w-full flex-wrap items-center gap-2 text-xs">
                      <span className="text-danger min-w-0 flex-1">{t('pv2.db.confirmDelete', { name: c.label })}</span>
                      <Button className="!px-2 !py-0.5 !text-xs" onClick={() => setAsking(null)}>
                        {t('common.cancel')}
                      </Button>
                      <Button variant="danger" className="!px-2 !py-0.5 !text-xs" onClick={() => void remove(c)}>
                        {t('common.delete')}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Button className="mt-2 !px-2 !py-0.5 !text-xs" onClick={() => setDraft(EMPTY)}>
              + {t('pv2.db.add')}
            </Button>
          </div>
        )}
        {note && <p className={`text-xs break-words ${note.ok ? 'text-success' : 'text-danger'}`}>{note.text}</p>}
        <p className="text-subtle text-[11px] leading-relaxed">{t('pv2.db.footnote', { name: question.pluginName })}</p>
      </div>
    </Modal>
  )
}
