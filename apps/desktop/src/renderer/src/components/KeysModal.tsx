import { useState } from 'react'
import { useDataStore } from '../stores/data'
import { useToastsStore } from '../stores/toasts'
import { Button, ConfirmModal, Field, ModalOrPanel, TextArea, TextInput } from './ui'
import { RevealSecretModal } from './RevealSecretModal'
import { KeysTopology } from './KeysTopology'
import { useT } from '../i18n'
import type { SshKeyDto } from '@infra/shared'

/** Quản lý SSH key — popup, hoặc `embedded` để nhúng vào vùng chính (theme Navigator → mục Keys). */
export function KeysModal({ onClose, embedded }: { onClose?: () => void; embedded?: boolean }) {
  const t = useT()
  const { keys, hosts, generateKey, importKey, deleteKey } = useDataStore()
  const push = useToastsStore((s) => s.push)
  const [mode, setMode] = useState<'list' | 'generate' | 'import'>('list')
  const [label, setLabel] = useState('')
  const [privateKey, setPrivateKey] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; label: string } | null>(null)
  /** Key đang mở hộp thoại xem lại passphrase (hộp thoại tự bắt nhập lại master password). */
  const [revealing, setRevealing] = useState<{ id: string; label: string } | null>(null)

  const reset = (): void => {
    setMode('list')
    setLabel('')
    setPrivateKey('')
    setPassphrase('')
  }

  const copyPublic = (publicKey: string): void => {
    void navigator.clipboard.writeText(publicKey).then(() => push('Đã copy public key', 'info'))
  }

  const usedBy = (keyId: string): number => hosts.filter((host) => host.keyId === keyId).length
  /** Host SSH không gắn key nào lưu trong app (mật khẩu, agent, secret…) — để sơ đồ không bị đọc nhầm. */
  const otherAuth = hosts.filter((host) => host.protocol === 'ssh' && !host.keyId).length

  /** Nút của một key — dùng chung cho danh sách lẫn sơ đồ. */
  const renderActions = (key: SshKeyDto): React.ReactNode => (
    <>
      <Button type="button" className="!px-2 !py-1 !text-xs" onClick={() => copyPublic(key.publicKey)}>
        Copy pub
      </Button>
      {/* Chỉ có ý nghĩa khi key thật sự có passphrase — bấm vào phải nhập lại master password */}
      {key.hasPassphrase && (
        <Button type="button" className="!px-2 !py-1 !text-xs" onClick={() => setRevealing({ id: key.id, label: key.label })}>
          👁 Xem pass
        </Button>
      )}
      <Button type="button" variant="danger" className="!px-2 !py-1 !text-xs" onClick={() => setConfirmDelete({ id: key.id, label: key.label })}>
        Xoá
      </Button>
    </>
  )

  return (
    <ModalOrPanel embedded={embedded} title="SSH Keys" onClose={onClose}>
      {mode === 'list' && (
        <>
          {/* Nhúng vào trang thì vùng cha đã cuộn — không giới hạn chiều cao thêm một lớp nữa —
              và xếp 2 cột khi vùng nhúng đủ rộng (container query, cha là `@container`). */}
          {/* Vùng nhúng đủ rộng → SƠ ĐỒ key → host; popup và panel hẹp giữ danh sách (kèm số host dùng). */}
          {embedded && keys.length > 0 && (
            <div className="mb-3 hidden @4xl:block">
              <KeysTopology keys={keys} hosts={hosts} renderActions={renderActions} />
              {otherAuth > 0 && <p className="text-subtle mt-1.5 text-[10px] leading-relaxed">{t('keys.otherAuth', { n: otherAuth })}</p>}
            </div>
          )}
          <div className={`mb-3 grid content-start gap-1.5 ${embedded ? (keys.length > 0 ? '@3xl:grid-cols-2 @4xl:hidden' : '') : 'max-h-72 overflow-y-auto'}`}>
            {keys.length === 0 && (
              <p className="col-span-full py-4 text-center text-xs text-subtle">Chưa có key nào</p>
            )}
            {keys.map((key) => (
              <div
                key={key.id}
                className="ui-well flex min-w-0 items-center gap-2 rounded border border-edge bg-input px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-content">{key.label}</div>
                  <div className="truncate font-mono text-[10px] text-subtle">
                    {key.keyType} · {key.source === 'generated' ? 'đã sinh' : 'đã import'}
                    {key.hasPassphrase ? ' · có passphrase' : ''} ·{' '}
                    <span className={usedBy(key.id) === 0 ? 'text-warning' : ''}>{usedBy(key.id) === 0 ? t('keys.unused') : t('keys.usedBy', { n: usedBy(key.id) })}</span>
                  </div>
                </div>
                {renderActions(key)}
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setMode('import')}>Import key</Button>
            <Button variant="primary" onClick={() => setMode('generate')}>
              Sinh key mới
            </Button>
          </div>
          {confirmDelete && (
            <ConfirmModal
              title="Xoá SSH key"
              message={
                <>
                  Xoá vĩnh viễn key <b>{confirmDelete.label}</b>? Private key không khôi phục được — host đang dùng
                  key này sẽ không kết nối được nữa.
                  {usedBy(confirmDelete.id) > 0 && <span className="text-danger mt-1 block">{t('keys.deleteUsed', { n: usedBy(confirmDelete.id) })}</span>}
                </>
              }
              onConfirm={() => {
                void deleteKey(confirmDelete.id)
                setConfirmDelete(null)
              }}
              onCancel={() => setConfirmDelete(null)}
            />
          )}
        </>
      )}

      {mode === 'generate' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!label.trim()) return
            setBusy(true)
            void generateKey(label.trim()).then((ok) => {
              setBusy(false)
              if (ok) reset()
            })
          }}
        >
          <p className="mb-3 text-xs text-muted">
            Sinh cặp khoá <b>ed25519</b> mới. Private key được mã hoá và lưu trong vault.
          </p>
          <Field label="Tên key">
            <TextInput autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="VD: work-laptop" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={reset}>
              Quay lại
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !label.trim()}>
              {busy ? 'Đang sinh…' : 'Sinh key'}
            </Button>
          </div>
        </form>
      )}

      {mode === 'import' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!label.trim() || !privateKey.trim()) return
            setBusy(true)
            void importKey({
              label: label.trim(),
              privateKey,
              passphrase: passphrase || undefined
            }).then((ok) => {
              setBusy(false)
              if (ok) reset()
            })
          }}
        >
          <Field label="Tên key">
            <TextInput autoFocus value={label} onChange={(e) => setLabel(e.target.value)} />
          </Field>
          <Field label="Private key (OpenSSH / PEM / PuTTY .ppk)">
            <TextArea
              rows={6}
              value={privateKey}
              onChange={(e) => setPrivateKey(e.target.value)}
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
            />
          </Field>
          <Field label="Passphrase (nếu key được mã hoá)">
            <TextInput type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={reset}>
              Quay lại
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !label.trim() || !privateKey.trim()}>
              {busy ? 'Đang import…' : 'Import'}
            </Button>
          </div>
        </form>
      )}

      {revealing && (
        <RevealSecretModal
          kind="key-passphrase"
          id={revealing.id}
          title={revealing.label}
          onClose={() => setRevealing(null)}
        />
      )}
    </ModalOrPanel>
  )
}
