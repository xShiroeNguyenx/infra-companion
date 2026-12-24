import { useState } from 'react'
import { LOCAL_API_LIMITS, LOCAL_API_SCOPES, type LocalApiScope, type LocalApiTokenDto } from '@infra/shared'
import { Button, Field, Modal, TextInput } from '../ui'
import { useT } from '../../i18n'
import { SCOPE_DESC, SCOPE_LABEL } from './localApiView'

/**
 * Tạo token (tên + quyền) hoặc sửa quyền của token có sẵn. Chỉ là chỗ CHỌN: main kiểm lại tên,
 * quyền và giới hạn số token.
 */
export function TokenDialog({
  token,
  busy,
  onCancel,
  onSubmit
}: {
  /** Có = sửa quyền token này; không = tạo mới. */
  token?: LocalApiTokenDto
  busy: boolean
  onCancel: () => void
  onSubmit: (input: { name: string; scopes: LocalApiScope[] }) => void
}) {
  const t = useT()
  const [name, setName] = useState(token?.name ?? '')
  // Token mới: chỉ tick sẵn quyền đọc host — quyền rộng hơn phải tự chọn
  const [scopes, setScopes] = useState<ReadonlySet<LocalApiScope>>(() => new Set(token?.scopes ?? ['hosts.read']))
  const editing = token !== undefined
  const valid = (editing || name.trim().length > 0) && scopes.size > 0

  const toggle = (scope: LocalApiScope): void =>
    setScopes((prev) => {
      const next = new Set(prev)
      if (next.has(scope)) next.delete(scope)
      else next.add(scope)
      return next
    })

  const submit = (): void => {
    if (!valid || busy) return
    onSubmit({ name: name.trim(), scopes: LOCAL_API_SCOPES.filter((s) => scopes.has(s)) })
  }

  return (
    <Modal title={editing ? t('lapi.tokenEditTitle', { name: token.name }) : t('lapi.tokenNew')} onClose={onCancel} closeOnBackdrop={false} width="w-[520px]">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {!editing && (
          <Field label={t('lapi.tokenName')}>
            <TextInput autoFocus value={name} maxLength={LOCAL_API_LIMITS.tokenNameMax} placeholder={t('lapi.tokenNamePh')} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <div className="text-muted mb-1 text-[11px] font-medium tracking-wide uppercase">{t('lapi.tokenScopes')}</div>
        <div className="flex flex-col gap-1.5">
          {LOCAL_API_SCOPES.map((scope) => (
            <label
              key={scope}
              className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 ${scopes.has(scope) ? 'border-accent/60 bg-accent-soft/20' : 'border-edge hover:bg-hover'}`}
            >
              <input type="checkbox" className="accent-accent mt-0.5" checked={scopes.has(scope)} onChange={() => toggle(scope)} />
              <span className="min-w-0 flex-1 leading-snug">
                <span className="text-content flex flex-wrap items-center gap-2 text-sm font-medium">
                  {t(SCOPE_LABEL[scope])}
                  <code className="text-subtle font-mono text-[10px]">{scope}</code>
                </span>
                <span className="text-muted block text-[11px]">{t(SCOPE_DESC[scope])}</span>
              </span>
            </label>
          ))}
        </div>
        {scopes.size === 0 && <p className="text-warning mt-2 text-[11px]">{t('lapi.tokenNeedScope')}</p>}
        <p className="text-subtle mt-3 text-[11px] leading-relaxed">{t('lapi.tokenNoDanger')}</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button type="button" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={!valid || busy}>
            {editing ? t('lapi.tokenSave') : t('lapi.tokenCreate')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
