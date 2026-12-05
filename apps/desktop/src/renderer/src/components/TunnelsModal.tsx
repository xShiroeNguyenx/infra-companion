import { useMemo, useState } from 'react'
import { groupRows, type TunnelRuleDto, type TunnelStatus, type TunnelType } from '@infra/shared'
import { useDataStore } from '../stores/data'
import { pinnedFirst, useTunnelFavoritesStore } from '../stores/favorites'
import { Button, ConfirmModal, Field, ModalOrPanel, Select, TextInput } from './ui'
import { BoltIcon } from './icons'
import { OpenInTabButton } from './OpenInTabButton'
import { TunnelsTopology } from './TunnelsTopology'
import { ServerIcon } from './diagram'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

const TYPE_KEY: Record<TunnelType, I18nKey> = {
  L: 'tunnel.typeL',
  R: 'tunnel.typeR',
  D: 'tunnel.typeD'
}

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.3"
    >
      <path d="M8 1.7l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.9 4.2 13.5l.7-4.3-3.1-3 4.3-.6z" strokeLinejoin="round" />
    </svg>
  )
}

const STATUS_DOT: Record<TunnelStatus, string> = {
  active: 'bg-success',
  starting: 'animate-pulse bg-warning',
  error: 'bg-danger',
  stopped: 'bg-edge-strong'
}

/** Mô tả route (port đi đâu) — dùng làm nhãn mặc định khi user không đặt tên riêng. */
const routeOf = (r: Pick<TunnelRuleDto, 'type' | 'bindPort' | 'destHost' | 'destPort'>): string =>
  r.type === 'D' ? `SOCKS5 :${r.bindPort}` : `:${r.bindPort} → ${r.destHost}:${r.destPort}`

/**
 * Tunnel Dashboard: danh sách rule + trạng thái runtime + form thêm rule.
 *
 * `compact` — dành cho vùng nhúng RỘNG NHƯNG THẤP (panel đáy Workbench, mặc định cao chừng 250px):
 * sơ đồ cần 58px cho mỗi tunnel nên ở đó phải cuộn liên tục. Bản gọn xếp mỗi host thành một khối,
 * các khối dàn ngang theo bề rộng, mỗi tunnel một dòng — vẫn thấy tunnel nào đi qua host nào.
 */
export function TunnelsModal({ onClose, embedded, compact }: { onClose?: () => void; embedded?: boolean; compact?: boolean }) {
  const t = useT()
  const { hosts, tunnels, tunnelStates, saveTunnel, deleteTunnel, startTunnel, stopTunnel } = useDataStore()
  const favIds = useTunnelFavoritesStore((s) => s.ids)
  const toggleFav = useTunnelFavoritesStore((s) => s.toggle)
  // Tunnel được ghim nổi lên đầu; trong từng nửa vẫn giữ thứ tự A→Z của store
  const ordered = useMemo(() => pinnedFirst(tunnels, favIds), [tunnels, favIds])
  const [mode, setMode] = useState<'list' | 'add'>('list')
  const [hostId, setHostId] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState<TunnelType>('L')
  const [bindPort, setBindPort] = useState('')
  const [destHost, setDestHost] = useState('127.0.0.1')
  const [destPort, setDestPort] = useState('')
  /** F15 — bật ngay khi mở app (sau khi vault mở). Cờ đã có trong vault từ lâu, nay mới có ô tick. */
  const [autoStart, setAutoStart] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<TunnelRuleDto | null>(null)
  /** null = form đang TẠO MỚI; có giá trị = đang SỬA rule này (saveTunnel nhận id → UPDATE). */
  const [editingId, setEditingId] = useState<string | null>(null)

  const activeCount = tunnels.filter((rule) => tunnelStates[rule.id]?.status === 'active').length
  const hostLabel = (id: string): string => hosts.find((h) => h.id === id)?.label ?? t('tunnel.hostDeleted')

  const openAdd = (): void => {
    setEditingId(null)
    setHostId('')
    setName('')
    setType('L')
    setBindPort('')
    setDestHost('127.0.0.1')
    setDestPort('')
    setAutoStart(false)
    setError(null)
    setMode('add')
  }

  const openEdit = (rule: TunnelRuleDto): void => {
    setEditingId(rule.id)
    setHostId(rule.hostId)
    // Nhãn tự-sinh (== route) coi như CHƯA đặt tên → để trống ô tên (tunnel cũ mở ra sạch)
    setName(rule.label && rule.label !== routeOf(rule) ? rule.label : '')
    setType(rule.type)
    setBindPort(String(rule.bindPort))
    setDestHost(rule.destHost ?? '127.0.0.1')
    setDestPort(rule.destPort != null ? String(rule.destPort) : '')
    setAutoStart(rule.autoStart)
    setError(null)
    setMode('add')
  }

  const submit = async (): Promise<void> => {
    setError(null)
    if (!hostId) return setError(t('tunnel.errHost'))
    const bind = Number(bindPort)
    if (!Number.isInteger(bind) || bind < 1 || bind > 65_535) return setError(t('tunnel.errBind'))
    let dest: number | null = null
    if (type !== 'D') {
      dest = Number(destPort)
      if (!destHost.trim()) return setError(t('tunnel.errDestHost'))
      if (!Number.isInteger(dest) || dest < 1 || dest > 65_535) return setError(t('tunnel.errDestPort'))
    }
    const ok = await saveTunnel({
      id: editingId ?? undefined,
      hostId,
      type,
      bindPort: bind,
      destHost: type === 'D' ? null : destHost.trim(),
      destPort: type === 'D' ? null : dest,
      autoStart,
      // Tên do user đặt; trống → nhãn tự-sinh theo route (khớp routeOf để openEdit nhận là "chưa đặt tên")
      label: name.trim() || (type === 'D' ? `SOCKS5 :${bind}` : `:${bind} → ${destHost.trim()}:${dest}`)
    })
    if (ok) {
      // Sửa tunnel đang chạy → dừng để lần Chạy sau áp cấu hình mới (rule đang chạy giữ cấu hình cũ)
      const st = editingId ? tunnelStates[editingId]?.status : undefined
      if (editingId && (st === 'active' || st === 'starting')) void stopTunnel(editingId)
      setMode('list')
      setEditingId(null)
      setBindPort('')
      setDestPort('')
    }
  }

  /** Nút của một tunnel (ghim · tự bật · chạy/dừng · sửa · xoá) — dùng chung cho danh sách lẫn sơ đồ. */
  const renderActions = (rule: TunnelRuleDto): React.ReactNode => {
    const state = tunnelStates[rule.id]?.status ?? 'stopped'
    const running = state === 'active' || state === 'starting'
    const pinned = favIds.includes(rule.id)
    return (
      <>
      <button
        type="button"
        className={`shrink-0 rounded p-1 ${
          pinned ? 'text-warning hover:bg-hover' : 'text-subtle hover:bg-hover hover:text-warning'
        }`}
        title={pinned ? t('sidebar.unfavorite') : t('sidebar.favorite')}
        onClick={() => toggleFav(rule.id)}
      >
        <StarIcon filled={pinned} />
      </button>
      {/* ⚡ tự bật khi mở app — bật/tắt ngay trên hàng (cùng ngôn ngữ với ★: sáng = đang bật).
          Ô tick trong form vẫn còn; đây là lối tắt vì người dùng tìm nó ở đây trước. */}
      <button
        type="button"
        aria-pressed={rule.autoStart}
        className={`shrink-0 rounded p-1 ${
          rule.autoStart ? 'text-warning hover:bg-hover' : 'text-subtle hover:bg-hover hover:text-warning'
        }`}
        title={rule.autoStart ? t('tunnel.autoStartOff') : t('tunnel.autoStartOn')}
        onClick={() =>
          void saveTunnel({
            id: rule.id,
            hostId: rule.hostId,
            type: rule.type,
            label: rule.label,
            bindHost: rule.bindHost,
            bindPort: rule.bindPort,
            destHost: rule.destHost,
            destPort: rule.destPort,
            autoStart: !rule.autoStart
          })
        }
      >
        <BoltIcon filled={rule.autoStart} />
      </button>
      <Button
        type="button"
        variant={running ? 'default' : 'primary'}
        className="!px-2 !py-1 !text-xs"
        onClick={() => void (running ? stopTunnel(rule.id) : startTunnel(rule.id))}
      >
        {running ? t('tunnel.stop') : t('tunnel.start')}
      </Button>
      <Button
        type="button"
        className="!px-2 !py-1 !text-xs"
        onClick={() => openEdit(rule)}
      >
        {t('tunnel.edit')}
      </Button>
      <Button
        type="button"
        variant="danger"
        className="!px-2 !py-1 !text-xs"
        onClick={() => setConfirmDelete(rule)}
      >
        {t('common.delete')}
      </Button>
      </>
    )
  }

  return (
    <ModalOrPanel
      embedded={embedded}
      title={t('tunnel.title')}
      onClose={onClose}
      headerExtra={
        embedded ? undefined : (
          <>
            <OpenInTabButton kind="tunnels" onDone={onClose} />
            <button
              type="button"
              className="border-edge-strong text-muted hover:bg-hover hover:text-content shrink-0 rounded border px-2 py-0.5 text-[11px] font-normal"
              title={t('tunnel.detachHint')}
              onClick={() => void window.infra.tunnels.openDetached()}
            >
              ⧉ {t('tunnel.detach')}
            </button>
          </>
        )
      }
    >
      {mode === 'list' && (
        <>
          {/* width cố định: w-fit của Modal sẽ giãn theo label dài nhất (truncate vô hiệu).
              Trong tab/trang thì bỏ trần chiều cao — đã có sẵn cả màn hình — và xếp 2 cột khi
              vùng nhúng đủ rộng (container query, cha là `@container` trong ModalOrPanel). */}
          {/* Vùng nhúng đủ rộng (tab, trang Navigator) → SƠ ĐỒ máy này → host → tunnel. Popup không đủ
              bề ngang cho ba cột nút nên giữ danh sách; panel đáy Workbench thì THẤP nên dùng bản
              gọn (`compact`) ở trên. */}
          {compact && tunnels.length > 0 && (
            <div className="mb-2">
              <div className="mb-2 flex items-center gap-2">
                <span className={`text-[11px] ${activeCount > 0 ? 'text-success' : 'text-muted'}`}>{t('tunnel.activeCount', { n: activeCount, total: tunnels.length })}</span>
                <div className="flex-1" />
                <Button variant="primary" className="!px-2 !py-1 !text-xs" onClick={openAdd}>
                  {t('tunnel.new')}
                </Button>
              </div>
              <div className="grid items-start gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(400px, 1fr))' }}>
                {groupRows(ordered, (rule) => rule.hostId).map((group) => {
                  const statuses = group.items.map((rule) => tunnelStates[rule.id]?.status ?? 'stopped')
                  const live = statuses.includes('active')
                  return (
                    <div key={group.key} className={`bg-input min-w-0 rounded border ${live ? 'border-success/60' : 'border-edge'}`}>
                      <div className="border-edge flex items-center gap-2 border-b px-2 py-1">
                        <ServerIcon live={live} />
                        <span className="text-content min-w-0 flex-1 truncate text-xs font-medium" title={hostLabel(group.key)}>
                          {hostLabel(group.key)}
                        </span>
                        <span className="text-subtle shrink-0 text-[10px]">{t('tunnel.ruleCount', { n: group.items.length })}</span>
                      </div>
                      {group.items.map((rule) => {
                        const status = tunnelStates[rule.id]?.status ?? 'stopped'
                        const detail = tunnelStates[rule.id]?.detail
                        const route = routeOf(rule)
                        return (
                          <div key={rule.id} className="hover:bg-hover flex min-w-0 items-center gap-1.5 px-2 py-0.5">
                            <span className={`size-2 shrink-0 rounded-full ${STATUS_DOT[status]}`} />
                            <span className="border-edge-strong text-muted shrink-0 rounded border px-1 font-mono text-[10px] leading-4" title={t(TYPE_KEY[rule.type])}>
                              {rule.type}
                            </span>
                            {/* Một dòng: tên, lỗi (nếu có) thay chỗ route. Route đầy đủ nằm ở tooltip. */}
                            <span className={`min-w-0 flex-1 truncate text-xs ${detail ? 'text-danger' : 'text-content'}`} title={detail ? `${route} — ${detail}` : route}>
                              {rule.label || route}
                              {detail ? ` — ${detail}` : ''}
                            </span>
                            {renderActions(rule)}
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          {embedded && !compact && tunnels.length > 0 && (
            <div className="mb-3 hidden @4xl:block">
              <TunnelsTopology rules={ordered} states={tunnelStates} hostLabel={hostLabel} routeOf={routeOf} renderActions={renderActions} />
            </div>
          )}
          {!(compact && tunnels.length > 0) && (
          <>
          <div
            className={`mb-3 grid max-w-full content-start gap-1.5 ${
              embedded ? (tunnels.length > 0 ? 'w-full @4xl:hidden' : 'w-full') : 'max-h-80 w-[520px] overflow-y-auto'
            }`}
          >
            {tunnels.length === 0 && (
              <p className="col-span-full py-4 text-center text-xs text-subtle">{t('tunnel.empty')}</p>
            )}
            {ordered.map((rule) => {
              const state = tunnelStates[rule.id]?.status ?? 'stopped'
              const detail = tunnelStates[rule.id]?.detail
              const route = routeOf(rule)
              // Có tên riêng (khác route tự-sinh) → hiện route kèm ở dòng phụ để vẫn biết đi đâu
              const named = Boolean(rule.label) && rule.label !== route
              const pinned = favIds.includes(rule.id)
              return (
                <div
                  key={rule.id}
                  // min-w-0: ô grid mặc định không co dưới nội dung → truncate vô hiệu ở 2 cột
                  className="flex min-w-0 items-center gap-2 rounded border border-edge bg-input px-3 py-2"
                  // Vạch vàng trái đánh dấu tunnel được ghim — cùng ngôn ngữ với khối Yêu thích ở sidebar
                  style={pinned ? { boxShadow: 'inset 2px 0 0 var(--c-warning)' } : undefined}
                >
                  <span
                    className={`size-2 shrink-0 rounded-full ${
                      state === 'active'
                        ? 'bg-success'
                        : state === 'starting'
                          ? 'animate-pulse bg-warning'
                          : state === 'error'
                            ? 'bg-danger'
                            : 'bg-edge-strong'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs text-content">
                      [{rule.type}] {rule.label || route}
                    </div>
                    <div
                      className={`truncate text-[10px] ${detail ? 'text-danger' : 'text-subtle'}`}
                      title={detail ?? `${hostLabel(rule.hostId)} · ${route}`}
                    >
                      {hostLabel(rule.hostId)}
                      {named ? ` · ${route}` : ''}
                      {detail ? ` — ${detail}` : ''}
                    </div>
                  </div>
                  {renderActions(rule)}
                </div>
              )
            })}
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={openAdd}>
              {t('tunnel.new')}
            </Button>
          </div>
          </>
          )}
          {confirmDelete && (
            <ConfirmModal
              title={t('tunnel.deleteTitle')}
              message={t('tunnel.deleteMsg', { label: confirmDelete.label || `:${confirmDelete.bindPort}` })}
              onConfirm={() => {
                void deleteTunnel(confirmDelete.id)
                setConfirmDelete(null)
              }}
              onCancel={() => setConfirmDelete(null)}
            />
          )}
        </>
      )}

      {mode === 'add' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="text-content mb-2 text-xs font-semibold">
            {editingId ? t('tunnel.editTitle') : t('tunnel.new')}
          </div>
          <Field label={t('tunnel.name')}>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder={t('tunnel.namePh')} />
          </Field>
          <Field label={t('tunnel.viaHost')}>
            <Select value={hostId} onChange={(e) => setHostId(e.target.value)} autoFocus>
              <option value="">{t('tunnel.chooseHost')}</option>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('tunnel.kind')}>
            <Select value={type} onChange={(e) => setType(e.target.value as TunnelType)}>
              {(Object.keys(TYPE_KEY) as TunnelType[]).map((ty) => (
                <option key={ty} value={ty}>
                  {t(TYPE_KEY[ty])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={type === 'R' ? t('tunnel.bindServer') : t('tunnel.bindLocal')}>
            <TextInput value={bindPort} onChange={(e) => setBindPort(e.target.value)} placeholder={t('tunnel.bindPh')} />
          </Field>
          {type !== 'D' && (
            <div className="flex gap-2">
              <div className="flex-1">
                <Field label={t('tunnel.destHost')}>
                  <TextInput value={destHost} onChange={(e) => setDestHost(e.target.value)} />
                </Field>
              </div>
              <div className="w-28">
                <Field label={t('tunnel.destPort')}>
                  <TextInput value={destPort} onChange={(e) => setDestPort(e.target.value)} placeholder="3306" />
                </Field>
              </div>
            </div>
          )}
          {/* label bọc checkbox: bấm cả dòng là tick */}
          <label className="mb-3 flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="accent-accent mt-0.5"
            />
            <span className="min-w-0">
              <span className="text-content block text-xs">⚡ {t('tunnel.autoStart')}</span>
              <span className="text-subtle block text-[10px] leading-relaxed">{t('tunnel.autoStartHint')}</span>
            </span>
          </label>
          {error && <p className="mb-3 text-xs text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              onClick={() => {
                setMode('list')
                setEditingId(null)
              }}
            >
              {t('tunnel.back')}
            </Button>
            <Button type="submit" variant="primary">
              {t('tunnel.save')}
            </Button>
          </div>
        </form>
      )}
    </ModalOrPanel>
  )
}
