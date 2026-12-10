import { useState } from 'react'
import type { SetupDiffLineDto, SetupFileChangeDto, SetupSecretDto, SetupSessionDto } from '@infra/shared'
import { useT } from '../../i18n'
import type { I18nKey } from '../../i18n/dict'
import { ipcErrorText } from '../../lib/mcpView'
import { useToastsStore } from '../../stores/toasts'
import { Button, TextInput } from '../ui'

/**
 * MCP Installer đợt 5: phần khác nhau của file agent muốn ghi, và bí mật giữ chỗ `{{secret:tên}}`.
 *
 * Giá trị bí mật đi MỘT CHIỀU renderer → main: ô nhập chỉ sống trong state của dòng đó, lưu xong là
 * xoá. Nút "Chép" nhờ main tự ghi clipboard, nên giá trị không bao giờ quay lại renderer.
 */

const DIFF_TONE: Record<SetupDiffLineDto['kind'], string> = {
  '@': 'text-accent bg-accent-soft/20',
  '+': 'text-success bg-success/10',
  '-': 'text-danger bg-danger/10',
  ' ': 'text-muted'
}

export function DiffView({ file, className = '' }: { file: SetupFileChangeDto; className?: string }) {
  const t = useT()
  return (
    <div className={`border-edge bg-app overflow-auto rounded-md border font-mono text-[11px] leading-relaxed ${className}`}>
      {file.diff.map((line, index) => (
        <div key={index} className={`flex px-2 whitespace-pre ${DIFF_TONE[line.kind]}`}>
          <span className="w-4 shrink-0 select-none">{line.kind === '@' ? '@@' : line.kind}</span>
          <span className="min-w-0">{line.kind === '@' ? ` ${line.text} @@` : line.text}</span>
        </div>
      ))}
      {file.diffTruncated && <div className="text-subtle px-2 py-1 font-sans text-[10px]">{t('setup.file.truncated')}</div>}
    </div>
  )
}

export function FileSummary({ file }: { file: SetupFileChangeDto }) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${file.newFile ? 'bg-success/15 text-success' : 'bg-accent-soft/40 text-accent'}`}>
        {file.newFile ? t('setup.file.new') : t('setup.file.modified')}
      </span>
      <span className="text-content font-mono break-all">{file.path}</span>
      <span className="text-muted tabular-nums">{t('setup.file.stats', { added: file.added, removed: file.removed })}</span>
      {file.mode && <span className="text-muted">· {t('setup.file.mode', { mode: file.mode })}</span>}
    </div>
  )
}

function secretError(error: string): I18nKey {
  return `setup.secrets.err.${error}` as I18nKey
}

/** Một bí mật: trạng thái + ô nhập (khi chưa có / đang đổi) + Sinh ngẫu nhiên + Chép. */
export function SecretRow({ secret, compact = false }: { secret: SetupSecretDto; compact?: boolean }) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const [editing, setEditing] = useState(!secret.set)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const open = (editing || !secret.set) && !secret.locked

  const save = async (generate: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.infra.setup.setSecret(secret.name, generate ? null : value)
      if (res.ok) {
        setValue('')
        setEditing(false)
      } else setError(t(secretError(res.error)))
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const copy = (): void => {
    window.infra.setup
      .copySecret(secret.name)
      .then((ok) => {
        if (ok) push(t('setup.secrets.copied', { name: secret.name }), 'info')
      })
      .catch((err: unknown) => push(ipcErrorText(err)))
  }

  return (
    <div className={compact ? 'py-1' : 'border-edge/60 border-b py-2 last:border-b-0'}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <code className="text-content bg-panel rounded px-1.5 py-0.5 font-mono text-[11px]">{`{{secret:${secret.name}}}`}</code>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            !secret.set ? 'bg-warning/15 text-warning' : secret.locked ? 'bg-panel text-muted' : 'bg-success/15 text-success'
          }`}
        >
          {!secret.set
            ? t('setup.secrets.missing')
            : secret.locked
              ? t('setup.secrets.locked')
              : secret.source === 'generated'
                ? t('setup.secrets.generated')
                : t('setup.secrets.typed')}
        </span>
        {secret.set && (
          <span className="ml-auto flex items-center gap-1">
            <Button type="button" className="!px-2 !py-0.5 !text-[11px]" onClick={copy}>
              {t('setup.secrets.copy')}
            </Button>
            {!secret.locked && !editing && (
              <Button type="button" className="!px-2 !py-0.5 !text-[11px]" onClick={() => setEditing(true)}>
                {t('setup.secrets.change')}
              </Button>
            )}
          </span>
        )}
      </div>
      {open && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <TextInput
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            className="!w-56 !py-1 !text-xs"
            placeholder={t('setup.secrets.placeholder')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && value) void save(false)
            }}
          />
          <Button type="button" variant="primary" className="!py-1 !text-xs" disabled={busy || value === ''} onClick={() => void save(false)}>
            {t('setup.secrets.save')}
          </Button>
          <Button type="button" className="!py-1 !text-xs" disabled={busy} onClick={() => void save(true)}>
            {t('setup.secrets.generate')}
          </Button>
          {secret.set && (
            <Button
              type="button"
              className="!py-1 !text-xs"
              disabled={busy}
              onClick={() => {
                setEditing(false)
                setValue('')
                setError(null)
              }}
            >
              ✕
            </Button>
          )}
        </div>
      )}
      {error && <div className="text-danger mt-1 text-[11px]">{error}</div>}
    </div>
  )
}

export function SecretsTab({ session }: { session: SetupSessionDto }) {
  const t = useT()
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
      <div className="text-subtle mb-2 text-[11px]">{t('setup.secrets.hint')}</div>
      {session.secrets.length === 0 ? (
        <div className="text-muted py-6 text-center text-xs">{t('setup.secrets.empty')}</div>
      ) : (
        session.secrets.map((secret) => <SecretRow key={secret.name} secret={secret} />)
      )}
    </div>
  )
}
