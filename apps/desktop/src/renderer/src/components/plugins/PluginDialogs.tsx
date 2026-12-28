import { useCallback, useEffect, useMemo } from 'react'
import { PROMPT_ANSWER_TIMEOUT_MS, type HostDto, type PluginV2Permission, type PluginV2ThemeBase } from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { useDataStore } from '../../stores/data'
import { usePluginsV2Store } from '../../stores/pluginsV2'
import { useToastsStore } from '../../stores/toasts'
import { HostPickerDialog } from '../HostPickerPopover'
import { Button, Modal } from '../ui'
import { PluginIcon } from './PluginIcon'

export const PERMISSION_META: Record<PluginV2Permission, { icon: string; label: I18nKey; desc: I18nKey }> = {
  'hosts.exec': { icon: '🖥️', label: 'pv2.perm.hostsExec', desc: 'pv2.permDesc.hostsExec' },
  'hosts.propose': { icon: '📋', label: 'pv2.perm.hostsPropose', desc: 'pv2.permDesc.hostsPropose' },
  'db.query': { icon: '🗄️', label: 'pv2.perm.dbQuery', desc: 'pv2.permDesc.dbQuery' },
  ai: { icon: '✨', label: 'pv2.perm.ai', desc: 'pv2.permDesc.ai' },
  'terminal.read': { icon: '👁️', label: 'pv2.perm.terminalRead', desc: 'pv2.permDesc.terminalRead' },
  'terminal.insert': { icon: '⌨️', label: 'pv2.perm.terminalInsert', desc: 'pv2.permDesc.terminalInsert' },
  theme: { icon: '🎨', label: 'pv2.perm.theme', desc: 'pv2.permDesc.theme' }
}

const THEME_BASE_KEY: Record<PluginV2ThemeBase, I18nKey> = {
  dark: 'settings.themeDark',
  light: 'settings.themeLight',
  neon: 'settings.themeNeon'
}

/**
 * Hộp "Cho phép plugin…": quyền + NỘI DUNG từng script và TOÀN BỘ CSS của từng theme, đọc được trước
 * khi bấm. Bấm "Cho phép" gửi
 * kèm dấu (`token`) của đúng thứ đang hiện; gói trên đĩa đổi trong lúc hộp mở thì main từ chối và
 * hộp hiện lại bản mới.
 */
export function PluginConsentDialog() {
  const t = useT()
  const request = usePluginsV2Store((s) => s.consent)
  const busy = usePluginsV2Store((s) => s.consentBusy)
  if (!request) return null
  const close = (): void => usePluginsV2Store.getState().closeConsent()
  // Lần đầu thì mọi thứ đều "mới" — nhãn Mới / Đã đổi chỉ có nghĩa khi duyệt lại một bản cập nhật
  const isUpdate =
    !request.firstTime &&
    (request.newPermissions.length > 0 || request.scripts.some((s) => s.added || s.changed) || request.themes.some((th) => th.added || th.changed))
  const fresh = new Set(request.newPermissions)

  return (
    <Modal
      title={t('pv2.consent.title', { name: request.name })}
      onClose={close}
      closeOnBackdrop={false}
      width="w-[640px] max-w-full"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={busy} onClick={() => void usePluginsV2Store.getState().grantConsent()}>
            {busy ? t('pv2.consent.granting') : t('pv2.consent.allow')}
          </Button>
        </div>
      }
    >
      <div className="text-content space-y-4 text-sm">
        <div className="text-muted text-xs">
          {request.name} · v{request.version}
          {request.author ? ` · ${request.author}` : ''}
        </div>
        {isUpdate && <div className="border-warning/40 bg-warning/10 text-warning rounded-md border px-3 py-2 text-xs">{t('pv2.consent.updateNotice')}</div>}

        <section>
          <h3 className="text-muted mb-1.5 text-xs font-semibold tracking-wide uppercase">{t('pv2.consent.permissions')}</h3>
          {request.permissions.length === 0 ? (
            <p className="text-subtle text-xs">{t('pv2.consent.noPermissions')}</p>
          ) : (
            <ul className="space-y-1.5">
              {request.permissions.map((perm) => {
                const meta = PERMISSION_META[perm]
                return (
                  <li key={perm} className="border-edge bg-panel flex gap-2 rounded-md border px-3 py-2">
                    <span aria-hidden>{meta.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs font-medium">
                        {t(meta.label)}
                        {isUpdate && fresh.has(perm) && <span className="bg-warning/20 text-warning rounded px-1.5 text-[10px]">{t('pv2.consent.new')}</span>}
                      </div>
                      <div className="text-subtle mt-0.5 text-[11px]">{t(meta.desc)}</div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {request.scripts.length > 0 && (
          <section>
            <h3 className="text-muted mb-1 text-xs font-semibold tracking-wide uppercase">{t('pv2.consent.scripts', { n: request.scripts.length })}</h3>
            <p className="text-subtle mb-2 text-[11px]">{t('pv2.consent.scriptsHint')}</p>
            <div className="space-y-2">
              {request.scripts.map((script) => (
                <div key={script.id} className="border-edge rounded-md border">
                  <div className="border-edge bg-panel flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs">
                    <span className="font-mono font-medium">{script.file}</span>
                    <span className="text-subtle">{script.interpreter}</span>
                    {isUpdate && script.added && <span className="bg-warning/20 text-warning rounded px-1.5 text-[10px]">{t('pv2.consent.new')}</span>}
                    {isUpdate && script.changed && <span className="bg-warning/20 text-warning rounded px-1.5 text-[10px]">{t('pv2.consent.changed')}</span>}
                    <span className="text-subtle w-full text-[11px]">{script.description}</span>
                  </div>
                  <pre className="bg-input text-content max-h-56 overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre">{script.source}</pre>
                </div>
              ))}
            </div>
          </section>
        )}

        {request.themes.length > 0 && (
          <section>
            <h3 className="text-muted mb-1 text-xs font-semibold tracking-wide uppercase">{t('pv2.consent.themes', { n: request.themes.length })}</h3>
            {/* CSS tự do: theme đổi được mọi thứ người dùng nhìn thấy, kể cả hộp duyệt lệnh. Nói thẳng trước khi cho phép. */}
            <div data-consent-theme-warning className="border-danger/50 bg-danger/10 text-danger mb-2 rounded-md border px-3 py-2 text-xs">
              <div className="font-semibold">{t('pv2.consent.themeWarningTitle')}</div>
              <div className="mt-0.5">{t('pv2.consent.themeWarning')}</div>
            </div>
            <div className="space-y-2">
              {request.themes.map((theme) => (
                <div key={theme.id} className="border-edge rounded-md border">
                  <div className="border-edge bg-panel flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs">
                    <span className="font-medium">{theme.name}</span>
                    <span className="text-subtle">{t('pv2.consent.themeBase', { base: t(THEME_BASE_KEY[theme.base]) })}</span>
                    {isUpdate && theme.added && <span className="bg-warning/20 text-warning rounded px-1.5 text-[10px]">{t('pv2.consent.new')}</span>}
                    {isUpdate && theme.changed && <span className="bg-warning/20 text-warning rounded px-1.5 text-[10px]">{t('pv2.consent.changed')}</span>}
                  </div>
                  {theme.css.map((file) => (
                    <div key={file.path} className="border-edge border-b last:border-b-0">
                      <div className="text-subtle px-3 pt-1.5 font-mono text-[11px]">{file.path}</div>
                      <pre className="bg-input text-content max-h-56 overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre">{file.source}</pre>
                    </div>
                  ))}
                  {theme.assets.length > 0 && (
                    <div className="text-subtle px-3 py-1.5 text-[11px]">
                      {t('pv2.consent.themeAssets', { n: theme.assets.length })} <span className="font-mono">{theme.assets.join(', ')}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        <p className="text-subtle text-[11px]">{t('pv2.consent.footnote')}</p>
      </div>
    </Modal>
  )
}

/** Plugin chỉ nhắm được host SSH (lệnh của nó chạy qua SSH). Khai ở module: hộp chọn cần hàm ổn định. */
const isSshHost = (h: HostDto): boolean => h.protocol === 'ssh'
const NO_MARKS: ReadonlyMap<string, string> = new Map()

/**
 * Plugin hỏi chọn host (`hosts.pick`). Chọn tức là cho plugin dùng host đó; lệnh vẫn đi qua chính
 * sách duyệt của main. Plugin chỉ nhận cái main đưa (id / nhãn / nhãn môi trường), không bao giờ
 * địa chỉ hay tài khoản — còn hộp này là giao diện của app nên hiện đủ user@địa chỉ như hộp chọn
 * server ở mọi chỗ khác.
 *
 * Dùng chung hộp "Chọn server" của app (tab Tất cả / Gần đây / Yêu thích, cột nhóm, ô tìm), đặt
 * giữa cửa sổ vì câu hỏi không đến từ nút nào. Mỗi câu hỏi dựng lại hộp (`key`): câu sau trong hàng
 * đợi bắt đầu sạch, chọn sẵn host plugin gợi ý.
 */
export function PluginHostPickPrompt() {
  const t = useT()
  const queue = usePluginsV2Store((s) => s.pickQueue)
  const plugins = usePluginsV2Store((s) => s.overview?.plugins)
  const hosts = useDataStore((s) => s.hosts)
  const current = queue[0]

  // Main tự trả "không chọn" khi hết giờ: gỡ hộp trước lúc đó và nói cho user biết
  useEffect(() => {
    if (queue.length === 0) return
    const next = Math.min(...queue.map((p) => p.expiresAt))
    const timer = setTimeout(
      () => {
        if (usePluginsV2Store.getState().expirePicks(Date.now()) > 0) {
          useToastsStore.getState().push(t('prompts.expired', { s: Math.round(PROMPT_ANSWER_TIMEOUT_MS / 1000) }), 'info')
        }
      },
      Math.max(0, next - Date.now()) + 20
    )
    return () => clearTimeout(timer)
  }, [queue, t])

  const requestId = current?.question.requestId ?? null
  const pluginId = current?.question.pluginId ?? null
  const plugin = useMemo(() => (pluginId ? (plugins?.find((p) => p.id === pluginId) ?? null) : null), [plugins, pluginId])
  // Host gợi ý chỉ được tô sẵn khi nó còn và đúng là host plugin chọn được
  const suggestedId = current?.question.suggestedHostId ?? null
  const suggested = suggestedId && hosts.some((h) => h.id === suggestedId && isSshHost(h)) ? suggestedId : null
  const suggestedLabel = t('pv2.pick.suggested')
  const badges = useMemo<ReadonlyMap<string, string>>(() => (suggested ? new Map([[suggested, suggestedLabel]]) : NO_MARKS), [suggested, suggestedLabel])
  const answer = useCallback((hostId: string | null): void => {
    if (requestId) usePluginsV2Store.getState().answerPick(requestId, hostId)
  }, [requestId])
  const decline = useCallback(() => answer(null), [answer])

  if (!current) return null
  const { question } = current

  return (
    <HostPickerDialog
      key={question.requestId}
      title={t('pv2.pick.title', { name: question.pluginName })}
      subtitle={t('pv2.pick.subtitle')}
      headIcon={plugin ? <PluginIcon plugin={plugin} size={30} /> : undefined}
      notice={
        // Chữ do plugin soạn: hiện như văn bản thường, có nhãn nguồn
        question.title ? (
          <div className="border-edge bg-panel text-content rounded-lg border px-3 py-2 text-xs leading-relaxed">
            <span className="text-subtle">{t('pv2.pick.asks', { name: question.pluginName })} </span>
            <span className="break-words whitespace-pre-wrap">{question.title}</span>
          </div>
        ) : undefined
      }
      allow={isSshHost}
      initialId={suggested}
      badges={badges}
      marks={NO_MARKS}
      emptyText={t('pv2.pick.noSsh')}
      footnote={t('pv2.pick.footnote', { name: question.pluginName })}
      confirmLabel={t('pv2.pick.confirm')}
      onPick={(host) => answer(host.id)}
      onClose={decline}
    />
  )
}
