import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { HostDto } from '@infra/shared'
import { joinPath } from '../../lib/paths'
import { useSftpHomeStore, type SftpHomeSession } from '../../stores/sftpHome'
import { useDataStore } from '../../stores/data'
import { useFavoritesStore } from '../../stores/favorites'
import { Button } from '../../components/ui'
import { HeaderWave } from '../../components/HeaderWave'
import { TOOLS, openTool } from '../../lib/toolCatalog'
import { FilePane, usePane, type PaneState } from './FilePane'
import { SftpHostPicker } from './SftpHostPicker'
import { SftpGlyph, type SftpGlyphId } from './SftpGlyph'
import { LOCAL_ADAPTER, TransferList, remoteAdapter, requestTransfers, useTransferQueue } from './sftpShared'
import { useT } from '../../i18n'
import artConnect from '../../assets/sftp/sftp-connect.webp?inline'

/**
 * Trang **SFTP** — mục riêng (Navigator → SFTP; theme Infra: menu `⋯` / lưới / palette mở tab).
 *
 * Khác tab SFTP theo host ở THỨ TỰ: mở trang trước, chọn host sau. Bên trái luôn là máy local;
 * bên phải là thẻ "Kết nối tới host" cho tới khi chọn xong, rồi thành pane remote ngay tại chỗ.
 * Đổi host / ngắt kết nối ở đầu trang. Phiên nằm trong `useSftpHomeStore` nên đổi mục rồi quay
 * lại vẫn đang nối.
 *
 * Nút SFTP trên từng hàng host vẫn mở tab riêng (`SftpView`) — hai lối vào, một bộ pane
 * (`FilePane` + `sftpShared`), không có bản UI thứ hai phải bảo trì.
 */

/** Pane remote báo lên chỗ nó đang đứng — nút "Tải lên" của pane Local cần biết đích. */
interface RemoteHandle {
  path: string
  refresh: () => Promise<void>
}

/** Số host tối đa trong menu ▾ cạnh nút Chọn host. */
const QUICK_HOSTS = 6

export function SftpHome({ active }: { active: boolean }) {
  const t = useT()
  const session = useSftpHomeStore((s) => s.session)
  const connecting = useSftpHomeStore((s) => s.connecting)
  const connect = useSftpHomeStore((s) => s.connect)
  const disconnect = useSftpHomeStore((s) => s.disconnect)
  const [picking, setPicking] = useState(false)

  const local = usePane(LOCAL_ADAPTER)
  const remoteRef = useRef<RemoteHandle | null>(null)
  const queue = useTransferQueue(session?.sessionId ?? null, (kind) => {
    if (kind === 'download') void local.refresh()
    else void remoteRef.current?.refresh()
  })
  const messages = { duplicate: t('sftp.qDuplicate'), empty: t('sftp.qNothing') }

  const upload = (): void => {
    const target = remoteRef.current
    if (!session || !target) return
    void requestTransfers(
      local.selectedEntries.map((e) => ({
        label: e.name,
        run: () => window.infra.sftp.upload(session.sessionId, joinPath(local.path, e.name), target.path)
      })),
      messages,
      () => void target.refresh()
    )
  }

  const pick = (hostId: string): void => {
    setPicking(false)
    void connect(hostId)
  }

  return (
    <div className={`absolute inset-0 flex flex-col ${active ? '' : 'hidden'}`}>
      <header className="ui-sftp-hero border-edge bg-panel relative isolate flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 overflow-hidden border-b px-5 py-4">
        <HeaderWave />
        <span className="ui-sftp-logo border-accent/40 bg-accent/10 text-accent flex size-12 shrink-0 items-center justify-center rounded-xl border">
          <SftpGlyph id="transfer" size={26} />
        </span>
        <div className="min-w-0">
          <h1 className="ui-mon-title text-content text-xl leading-tight font-semibold">{t('nav.sftp')}</h1>
          <p className="text-subtle truncate text-xs">{t('sftp.subtitle')}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <StatusPill session={session} connecting={connecting} />
          {session ? (
            <>
              <Button className="!py-1.5 !text-xs" disabled={connecting} onClick={() => setPicking(true)}>
                <span className="inline-flex items-center gap-1.5">
                  <SftpGlyph id="swap" size={14} />
                  {t('sftp.changeHost')}
                </span>
              </Button>
              <Button className="!py-1.5 !text-xs" onClick={disconnect}>
                <span className="inline-flex items-center gap-1.5">
                  <SftpGlyph id="unplug" size={14} />
                  {t('sftp.disconnect')}
                </span>
              </Button>
            </>
          ) : (
            <Button variant="primary" className="!py-1.5 !text-xs" disabled={connecting} onClick={() => setPicking(true)}>
              <span className="inline-flex items-center gap-1.5">
                <SftpGlyph id="remote" size={15} />
                {connecting ? t('sftp.connecting') : t('sftp.selectHost')}
              </span>
            </Button>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-3 p-3">
        <FilePane
          title="Local"
          icon="local"
          adapter={LOCAL_ADAPTER}
          pane={local}
          bookmarkPlace="local"
          // chưa nối: Local rộng hơn thẻ Kết nối (thẻ chỉ có hình + nút); đã nối: chia đều hai pane
          className={session ? 'flex-1' : 'flex-[1.4_1_0%]'}
          transfer={{
            kind: 'upload',
            disabled: !session || local.selectedEntries.length === 0,
            title: session ? t('sftp.uploadTip') : t('sftp.uploadNeedHost'),
            onRun: upload
          }}
        />
        {session ? (
          // key = sessionId: đổi host là dựng lại pane remote từ home của host mới
          <RemoteSide key={session.sessionId} session={session} local={local} handleRef={remoteRef} />
        ) : (
          <ConnectCard connecting={connecting} onPick={() => setPicking(true)} onQuickPick={pick} />
        )}
      </div>

      <TransferList sessionId={session?.sessionId ?? null} queue={queue} />

      {picking && <SftpHostPicker currentHostId={session?.hostId ?? null} onPick={pick} onClose={() => setPicking(false)} />}
    </div>
  )
}

function StatusPill({ session, connecting }: { session: SftpHomeSession | null; connecting: boolean }) {
  const t = useT()
  const state = connecting ? 'connecting' : session ? 'connected' : 'idle'
  const dot = state === 'connected' ? 'bg-success' : state === 'connecting' ? 'bg-warning animate-pulse' : 'bg-subtle'
  const label = state === 'connected' ? (session?.title ?? '') : state === 'connecting' ? t('sftp.connecting') : t('sftp.statusIdle')
  return (
    <span
      data-state={state}
      className="ui-sftp-status border-edge bg-input/60 text-muted flex max-w-64 items-center gap-2 rounded-full border px-3 py-1 text-xs"
      title={label}
    >
      <span className={`size-2 shrink-0 rounded-full ${dot}`} />
      <span className="truncate">{label}</span>
    </span>
  )
}

/** Nửa phải khi đã nối: pane remote của phiên hiện tại. */
function RemoteSide({
  session,
  local,
  handleRef
}: {
  readonly session: SftpHomeSession
  readonly local: PaneState
  readonly handleRef: MutableRefObject<RemoteHandle | null>
}) {
  const t = useT()
  const adapter = useMemo(() => remoteAdapter(session.sessionId, session.home), [session.sessionId, session.home])
  const remote = usePane(adapter)

  useEffect(() => {
    handleRef.current = { path: remote.path, refresh: remote.refresh }
    return () => {
      handleRef.current = null
    }
  }, [handleRef, remote.path, remote.refresh])

  const download = (): void =>
    void requestTransfers(
      remote.selectedEntries.map((e) => ({
        label: e.name,
        run: () => window.infra.sftp.download(session.sessionId, joinPath(remote.path, e.name), local.path)
      })),
      { duplicate: t('sftp.qDuplicate'), empty: t('sftp.qNothing') },
      () => void local.refresh()
    )

  return (
    <FilePane
      title="Remote"
      icon="remote"
      adapter={adapter}
      pane={remote}
      bookmarkPlace={`host:${session.hostId}`}
      transfer={{ kind: 'download', disabled: remote.selectedEntries.length === 0, title: t('sftp.downloadTip'), onRun: download }}
    />
  )
}

/**
 * Nửa phải khi CHƯA nối. Hình minh hoạ chỉ ở Neon (nền ảnh tối, đặt lên theme Sáng sẽ thành một
 * mảng đen); Tối/Sáng có ô icon phẳng. Bốn ô dưới cùng nói trang này làm được gì — chỉ ô Đồng bộ
 * bấm được, vì nó là một công cụ riêng (So lệch & tự đẩy thư mục), không nằm trong trang này.
 */
function ConnectCard({ connecting, onPick, onQuickPick }: { connecting: boolean; onPick: () => void; onQuickPick: (hostId: string) => void }) {
  const t = useT()
  const folderSync = TOOLS.find((tool) => tool.id === 'folder-sync')
  return (
    <div className="ui-panel ui-sftp-connect border-edge bg-panel @container relative flex min-w-0 flex-1 flex-col items-center justify-center overflow-x-hidden overflow-y-auto rounded-xl border px-6 py-6 text-center">
      <img src={artConnect} alt="" draggable={false} className="ui-neon-only ui-sftp-art pointer-events-none min-h-24 w-full max-w-md shrink object-contain select-none" />
      <span className="ui-classic-only border-accent/40 bg-accent/10 text-accent mb-1 flex size-16 items-center justify-center rounded-2xl border">
        <SftpGlyph id="transfer" size={30} />
      </span>
      <h2 className="ui-mon-title text-content mt-3 flex items-center gap-2 text-xl font-semibold">
        <span className="text-accent">
          <SftpGlyph id="remote" size={22} />
        </span>
        {t('sftp.connectTitle')}
      </h2>
      <p className="text-subtle mt-1.5 max-w-sm text-xs leading-relaxed">{t('sftp.connectHint')}</p>
      <SelectHostButton connecting={connecting} onPick={onPick} onQuickPick={onQuickPick} />
      <div className="mt-7 grid w-full max-w-2xl grid-cols-2 gap-2.5 @xl:grid-cols-4">
        <FeatureTile icon="transfer" tone="#38bdf8" title={t('sftp.featTransfer')} sub={t('sftp.featTransferSub')} />
        <FeatureTile
          icon="sync"
          tone="#22d3ee"
          title={t('sftp.featSync')}
          sub={t('sftp.featSyncSub')}
          onClick={folderSync ? () => openTool(folderSync) : undefined}
        />
        <FeatureTile icon="shield" tone="#34d399" title={t('sftp.featSecure')} sub={t('sftp.featSecureSub')} />
        <FeatureTile icon="sliders" tone="#c084fc" title={t('sftp.featManage')} sub={t('sftp.featManageSub')} />
      </div>
    </div>
  )
}

/** Nút "Chọn host" + ▾ mở nhanh host yêu thích / vừa dùng (chỉ host SSH — SFTP chạy trên SSH). */
function SelectHostButton({ connecting, onPick, onQuickPick }: { connecting: boolean; onPick: () => void; onQuickPick: (hostId: string) => void }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const history = useDataStore((s) => s.history)
  const favIds = useFavoritesStore((s) => s.ids)
  const [open, setOpen] = useState(false)

  const quick = useMemo(() => {
    const byId = new Map(hosts.filter((h) => h.protocol === 'ssh').map((h) => [h.id, h]))
    const out: HostDto[] = []
    const add = (id: string | null): void => {
      const host = id ? byId.get(id) : undefined
      if (host && !out.includes(host) && out.length < QUICK_HOSTS) out.push(host)
    }
    favIds.forEach(add)
    history.forEach((h) => add(h.hostId))
    return out
  }, [hosts, history, favIds])

  return (
    <div className="relative mt-5">
      <div className="ui-sftp-split flex overflow-hidden rounded-xl">
        <Button variant="primary" className="!rounded-none !px-6 !py-2 !text-sm" disabled={connecting} onClick={onPick}>
          <span className="inline-flex items-center gap-2">
            <SftpGlyph id="link" size={16} />
            {connecting ? t('sftp.connecting') : t('sftp.selectHost')}
          </span>
        </Button>
        {quick.length > 0 && (
          <Button
            variant="primary"
            className="!rounded-none border-l border-white/20 !px-2.5 !py-2"
            disabled={connecting}
            aria-expanded={open}
            title={t('sftp.quickHosts')}
            onClick={() => setOpen((o) => !o)}
          >
            <SftpGlyph id="chevron" size={16} />
          </Button>
        )}
      </div>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="ui-menu border-edge-strong bg-elevated absolute top-full left-1/2 z-30 mt-1.5 w-64 -translate-x-1/2 rounded-md border p-1 text-left shadow-xl">
            <div className="text-subtle px-2 pt-1 pb-1.5 text-[10px] font-semibold tracking-wider uppercase">{t('sftp.quickHosts')}</div>
            {quick.map((host) => (
              <button
                key={host.id}
                type="button"
                onClick={() => {
                  setOpen(false)
                  onQuickPick(host.id)
                }}
                className="hover:bg-hover flex w-full items-center gap-2 rounded px-2 py-1.5"
              >
                <span className="text-accent">
                  <SftpGlyph id="remote" size={15} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="text-content block truncate text-xs font-medium">
                    {favIds.includes(host.id) && <span className="text-warning">★ </span>}
                    {host.label}
                  </span>
                  <span className="text-subtle block truncate font-mono text-[10px]">
                    {host.username ? `${host.username}@` : ''}
                    {host.hostname}
                  </span>
                </span>
              </button>
            ))}
            <div className="border-edge mx-1 my-1 border-t" />
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onPick()
              }}
              className="text-muted hover:bg-hover hover:text-content flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs"
            >
              <SftpGlyph id="all" size={14} />
              {t('sftp.allHosts')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function FeatureTile({ icon, tone, title, sub, onClick }: { icon: SftpGlyphId; tone: string; title: string; sub: string; onClick?: () => void }) {
  const body = (
    <>
      <span style={{ color: tone }}>
        <SftpGlyph id={icon} size={26} />
      </span>
      <span className="text-content text-xs font-semibold">{title}</span>
      <span className="text-subtle text-[10px] leading-tight">{sub}</span>
    </>
  )
  const cls = 'ui-sftp-feat border-edge flex flex-col items-center gap-1 rounded-xl border px-2 py-3'
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:bg-hover hover:border-accent/50 cursor-pointer`} data-link>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}
