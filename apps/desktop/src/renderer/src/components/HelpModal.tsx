import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { UpdateCheckResultDto } from '@infra/shared'
// Logo thật của app (cùng `master` với icon.ico/icns — xem scripts/generate-icons.mjs).
// `?inline` ép thành data URI: bản đóng gói nạp renderer qua `file://`, mà CSP là
// `img-src 'self' data:` — asset thành URL file:// thì `'self'` không chắc khớp và ảnh sẽ
// im lặng không hiện, lỗi chỉ lộ ở bản đã cài chứ không thấy khi `pnpm dev`.
import iconUrl from '../../../../build/icon-128.png?inline'
import { ShortcutRow } from '../features/dashboard/DashboardView'
import { MiniMarkdown } from '../lib/miniMarkdown'
import { APP_SHORTCUTS, terminalShortcuts, type ShortcutEntry } from '../lib/shortcutList'
import { useSettingsStore } from '../stores/settings'
import { useT } from '../i18n'
import { Button, ModalOrPanel } from './ui'
import { OpenInTabButton } from './OpenInTabButton'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'

/**
 * Trung tâm Trợ giúp — About + tra cứu + đường ra khi có sự cố.
 *
 * Bốn thẻ vì bốn câu hỏi khác nhau: *đang chạy bản nào* (Giới thiệu), *phím gì* (Phím tắt),
 * *bản này có gì mới* (Có gì mới), *hỏng thì lấy gì gửi đi* (Gỡ rối).
 *
 * Mở được cả dạng popup lẫn tab (`embedded`) như các công cụ khác.
 */

const REPO_URL = 'https://github.com/xShiroeNguyenx/infra-companion'
const SITE_URL = 'https://xshiroenguyenx.github.io/infra-companion/'
const GUIDE_URL = `${REPO_URL}/blob/main/docs/USER-GUIDE.md`
const CHANGELOG_URL = `${REPO_URL}/blob/main/CHANGELOG.md`
const ISSUES_URL = `${REPO_URL}/issues`
const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const

export type HelpTab = 'about' | 'shortcuts' | 'whatsNew' | 'trouble'
const TABS: readonly { id: HelpTab; icon: MonGlyphId }[] = [
  { id: 'about', icon: 'info' },
  { id: 'shortcuts', icon: 'type' },
  { id: 'whatsNew', icon: 'spark' },
  { id: 'trouble', icon: 'gear' }
]

/**
 * Thông tin môi trường để dán vào issue.
 *
 * ⚠️ CHỈ thông tin về phần mềm. Không host, không IP, không user, không tên máy, không đường dẫn
 * — repo là public và text này sinh ra để đăng công khai.
 */
function systemInfo(): string {
  const v = window.infra.versions
  const commit = __GIT_COMMIT__ ? ` (${__GIT_COMMIT__})` : ''
  return [
    `Infra Companion ${__APP_VERSION__}${commit}`,
    `Build: ${__BUILD_DATE__}`,
    `Electron ${v.electron} · Node ${v.node} · Chromium ${v.chrome}`,
    `OS: ${v.platform} ${v.osRelease} (${v.arch})`
  ].join('\n')
}

/** Mark GitHub (một đường path) — MonGlyph không có, mà ô "Mã nguồn trên GitHub" cần nhận ra ngay. */
function GithubMark({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden>
      <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-.87-.01-1.71-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.06 1.53 1.06.89 1.57 2.34 1.12 2.91.85.09-.66.35-1.12.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.36 9.36 0 0 1 12 6.84c.85 0 1.71.12 2.51.34 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.8-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.59.69.49A10.1 10.1 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z" />
    </svg>
  )
}

/** Thẻ có tiêu đề kèm icon — khung chung của mọi khối trong hộp Trợ giúp. */
function Card({ icon, title, children, className = '' }: { icon: ReactNode; title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`ui-card flex min-w-0 flex-col rounded-xl ${className}`}>
      <h3 className="ui-card-head text-content flex items-center gap-2.5 px-4 py-2.5 text-sm font-semibold">
        <span className="text-accent shrink-0">{icon}</span>
        {title}
      </h3>
      <div className="min-w-0 flex-1 px-4 py-2">{children}</div>
    </section>
  )
}

function InfoRow({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="border-edge/60 flex items-center gap-3 border-b py-2 last:border-b-0">
      <span className="text-subtle w-5 shrink-0">{icon}</span>
      <span className="text-muted w-32 shrink-0 text-xs">{label}</span>
      <span className="text-content min-w-0 font-mono text-xs break-all">{value}</span>
    </div>
  )
}

/**
 * Ô link ra ngoài. target="_blank" là BẮT BUỘC — main chỉ mở browser cho window-open, còn điều
 * hướng thẳng thì bị `will-navigate` chặn và link sẽ không làm gì cả.
 */
function LinkTile({ href, icon, label }: { href: string; icon: ReactNode; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={href}
      className="border-edge-strong hover:border-accent hover:bg-hover text-content group flex min-h-14 items-center gap-3 rounded-xl border px-3 py-2.5 text-xs leading-snug transition-colors"
    >
      <span className="text-accent shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">{label}</span>
      <MonGlyph id="external" size={13} className="text-subtle group-hover:text-accent shrink-0" />
    </a>
  )
}

/** Dòng chữ link nhỏ (changelog, trang Issues) — cùng quy tắc target="_blank" như LinkTile. */
function ExtLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-accent inline-flex items-center gap-1 hover:underline">
      {children}
      <MonGlyph id="external" size={11} />
    </a>
  )
}

function ShortcutTable({ items, t }: { items: ShortcutEntry[]; t: ReturnType<typeof useT> }) {
  return (
    <div className="divide-edge divide-y">
      {items.map((sc) => (
        <ShortcutRow key={sc.key} label={t(sc.key)} keys={sc.combo} />
      ))}
    </div>
  )
}

/** Banner kết quả kiểm tra cập nhật: màu theo ý nghĩa, không phải một dòng chữ xám dễ bỏ sót. */
function UpdateBanner({ tone, icon, text }: { tone: string; icon: MonGlyphId; text: string }) {
  const style = {
    '--tone': tone,
    borderColor: 'color-mix(in srgb, var(--tone) 50%, transparent)',
    background: 'color-mix(in srgb, var(--tone) 12%, transparent)'
  } as CSSProperties
  return (
    <div role="status" style={style} className="mt-3 flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm">
      <span style={{ color: 'var(--tone)' }} className="shrink-0">
        <MonGlyph id={icon} size={20} />
      </span>
      <span className="text-content min-w-0">{text}</span>
    </div>
  )
}

export function HelpModal({
  onClose,
  embedded,
  initialTab = 'about'
}: {
  onClose?: () => void
  embedded?: boolean
  initialTab?: HelpTab
}) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const termShortcuts = useSettingsStore((s) => s.shortcuts)
  const [tab, setTab] = useState<HelpTab>(initialTab)
  const [checking, setChecking] = useState(false)
  const [checkResult, setCheckResult] = useState<UpdateCheckResultDto | null>(null)
  /**
   * Tiến trình tải bản cập nhật NGAY TRONG hộp thoại này: bấm "Tải về" xong mà nút cứ đứng im
   * (tiến trình chỉ hiện ở banner đầu cửa sổ) thì trông như không có gì xảy ra — và khi tải
   * xong, nút "Cài & khởi động lại" phải hiện đúng chỗ nút tải vừa đứng, khỏi đi tìm banner.
   */
  const [dl, setDl] = useState<{ phase: 'idle' | 'downloading' | 'ready'; percent: number }>({
    phase: 'idle',
    percent: 0
  })
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    // Nghe cả khi lệnh tải phát từ nơi khác (banner) — trạng thái ở đây vẫn phải khớp
    const offProgress = window.infra.update.onProgress((percent) =>
      setDl((s) => (s.phase === 'ready' ? s : { phase: 'downloading', percent }))
    )
    const offDownloaded = window.infra.update.onDownloaded(() => setDl({ phase: 'ready', percent: 100 }))
    return () => {
      offProgress()
      offDownloaded()
    }
  }, [])

  // Mở lại bằng Ctrl+/ trong khi cửa sổ đang mở ở thẻ khác → vẫn phải nhảy sang thẻ được yêu cầu
  useEffect(() => setTab(initialTab), [initialTab])

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    []
  )

  const v = window.infra.versions
  const buildDate = useMemo(() => {
    const d = new Date(__BUILD_DATE__)
    return Number.isNaN(d.getTime()) ? __BUILD_DATE__ : d.toLocaleString(locale)
  }, [locale])

  const copyInfo = (): void => {
    void navigator.clipboard.writeText(systemInfo())
    setCopied(true)
    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopied(false), 1500)
  }

  const check = async (): Promise<void> => {
    setChecking(true)
    setCheckResult(null)
    try {
      setCheckResult(await window.infra.update.check())
    } catch (err) {
      // invoke ném khi main chết/chưa đăng ký handler — vẫn phải nói ra, đừng để nút quay mãi
      setCheckResult({ status: 'error', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setChecking(false)
    }
  }

  const banner = (r: UpdateCheckResultDto): { tone: string; icon: MonGlyphId; text: string } => {
    if (r.status === 'dev') return { tone: 'var(--tone-amber)', icon: 'info', text: t('help.updDev') }
    if (r.status === 'available')
      return { tone: 'var(--c-accent)', icon: 'download', text: t('help.updAvailable', { version: r.version }) }
    if (r.status === 'latest') return { tone: 'var(--c-success)', icon: 'check', text: t('help.updLatest', { version: r.version }) }
    // Release vừa tạo, asset chưa lên xong: nói đúng chuyện "thử lại sau vài phút" —
    // nguyên văn lỗi là cả trang stack trace 404, không giúp gì người đang đứng trước nút.
    if (r.code === 'assetsPending') return { tone: 'var(--tone-amber)', icon: 'clock', text: t('help.updAssetsPending') }
    return { tone: 'var(--c-danger)', icon: 'warn', text: t('help.updError', { message: r.message }) }
  }

  const header = (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-full border text-2xl font-bold">
        ?
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('help.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('help.subtitle')}</div>
      </div>
      <HeaderWave className="!left-auto right-0 !w-1/2" />
    </div>
  )

  const updateButtons = (
    <>
      <Button variant="primary" disabled={checking} onClick={() => void check()} className="inline-flex items-center gap-2">
        <MonGlyph id="refresh" size={15} className={checking ? 'animate-spin' : ''} />
        {checking ? t('help.checking') : t('help.checkUpdate')}
      </Button>
      <Button onClick={copyInfo} className="inline-flex items-center gap-2">
        <MonGlyph id={copied ? 'check' : 'copy'} size={15} />
        {copied ? t('help.copied') : t('help.copyInfo')}
      </Button>
      {checkResult?.status === 'available' && dl.phase === 'idle' && (
        <Button
          onClick={() => {
            setDl({ phase: 'downloading', percent: 0 })
            void window.infra.update.download()
          }}
          className="inline-flex items-center gap-2"
        >
          <MonGlyph id="download" size={15} />
          {t('update.download')}
        </Button>
      )}
      {dl.phase === 'downloading' && (
        <Button disabled>
          {t('update.downloading', {
            version: checkResult?.status === 'available' ? checkResult.version : '…'
          })}{' '}
          {dl.percent}%
        </Button>
      )}
      {dl.phase === 'ready' && (
        <Button variant="primary" onClick={() => window.infra.update.install()}>
          {t('update.restart')}
        </Button>
      )}
    </>
  )

  // Dải nút đáy chỉ có ở thẻ Giới thiệu: hai nút đó thuộc về "đang chạy bản nào". Dạng tab cũng
  // dùng dải này (ModalOrPanel đặt nó dưới vùng cuộn), nên không vẽ lại trong nội dung.
  const footer =
    tab === 'about' ? (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {updateButtons}
        <p className="text-subtle ml-auto flex max-w-sm items-start gap-1.5 text-[11px] leading-snug">
          <MonGlyph id="info" size={13} className="mt-px shrink-0" />
          {t('help.copyInfoHint')}
        </p>
      </div>
    ) : undefined

  const banner0 = checkResult ? banner(checkResult) : null

  return (
    <ModalOrPanel
      embedded={embedded}
      title={t('help.title')}
      onClose={onClose}
      header={header}
      footer={footer}
      width="w-[min(980px,94vw)]"
      headerExtra={embedded ? undefined : <OpenInTabButton kind="help" onDone={onClose} />}
    >
      <div className="flex w-full flex-col gap-4 py-1">
        <div role="tablist" className="flex flex-wrap gap-2">
          {TABS.map((k) => (
            <button
              key={k.id}
              type="button"
              role="tab"
              aria-selected={tab === k.id}
              aria-pressed={tab === k.id}
              className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-sm transition-colors ${
                tab === k.id
                  ? 'border-accent bg-accent text-white shadow-[0_0_18px_-4px_var(--c-accent)]'
                  : 'border-edge-strong text-muted hover:bg-hover hover:text-content'
              }`}
              onClick={() => setTab(k.id)}
            >
              <MonGlyph id={k.icon} size={16} />
              {t(`help.tab.${k.id}` as const)}
            </button>
          ))}
        </div>

        {tab === 'about' && (
          <>
            <div className="relative isolate flex items-center gap-5 overflow-hidden px-1 py-2">
              {/* Không bo góc: logo là hình lục giác trên nền trong suốt, bo góc chỉ cắt vào chỗ trống */}
              <img src={iconUrl} alt="" className="h-20 w-20 shrink-0" />
              <div className="border-edge-strong min-w-0 border-l pl-5">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-content text-2xl font-bold">Infra Companion</p>
                  <span className="border-accent/60 bg-accent-soft/40 text-accent rounded-lg border px-2.5 py-0.5 font-mono text-sm font-semibold">
                    v{__APP_VERSION__}
                  </span>
                  {(v.arch === 'x64' || v.arch === 'arm64') && <span className="text-subtle text-xs">64-bit</span>}
                </div>
                <p className="text-muted mt-1 text-sm">{t('help.tagline')}</p>
              </div>
              <span aria-hidden className="ui-neon-only text-accent/70 pointer-events-none absolute top-2 right-6 text-lg">
                ✦ <span className="text-[10px]">✦</span>
              </span>
              <HeaderWave className="!top-auto !bottom-0 !left-auto right-0 !h-12 !w-2/3 opacity-70" />
            </div>

            <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
              <Card icon={<MonGlyph id="layers" size={18} />} title={t('help.buildInfo')}>
                <InfoRow
                  icon={<MonGlyph id="calendar" size={16} />}
                  label={t('help.builtAt')}
                  value={__GIT_COMMIT__ ? `${buildDate} · ${__GIT_COMMIT__}` : buildDate}
                />
                <InfoRow icon={<MonGlyph id="globe" size={16} />} label="Electron" value={`${v.electron} · Chromium ${v.chrome}`} />
                <InfoRow icon={<MonGlyph id="term" size={16} />} label="Node" value={v.node} />
                <InfoRow icon={<MonGlyph id="server" size={16} />} label={t('help.os')} value={`${v.platform} ${v.osRelease} (${v.arch})`} />
                <InfoRow icon={<MonGlyph id="user" size={16} />} label={t('help.publisher')} value={__PUBLISHER__} />
              </Card>

              <Card icon={<MonGlyph id="link" size={18} />} title={t('help.links')}>
                <div className="grid grid-cols-2 gap-2.5 py-1">
                  <LinkTile href={REPO_URL} icon={<GithubMark />} label={t('help.linkRepo')} />
                  <LinkTile href={SITE_URL} icon={<MonGlyph id="globe" size={22} />} label={t('help.linkSite')} />
                  <LinkTile href={GUIDE_URL} icon={<MonGlyph id="book" size={22} />} label={t('help.linkGuide')} />
                  <LinkTile href={LICENSE_URL} icon={<MonGlyph id="shield" size={22} />} label="MIT License · © 2026 NguyenKhanh" />
                </div>
              </Card>
            </div>

            {banner0 && <UpdateBanner {...banner0} />}

          </>
        )}

        {tab === 'shortcuts' && (
          <div className="grid gap-4 md:grid-cols-2">
            <Card icon={<MonGlyph id="grid" size={18} />} title={t('help.scApp')}>
              <ShortcutTable items={[...APP_SHORTCUTS]} t={t} />
              <p className="text-subtle py-2 text-[11px]">{t('dashboard.sc.mouseTip')}</p>
            </Card>
            <Card icon={<MonGlyph id="term" size={18} />} title={t('help.scTerminal')}>
              <ShortcutTable items={terminalShortcuts(termShortcuts)} t={t} />
              <p className="text-subtle py-2 text-[11px] leading-relaxed">{t('help.scTerminalHint')}</p>
            </Card>
          </div>
        )}

        {tab === 'whatsNew' && (
          <Card icon={<MonGlyph id="spark" size={18} />} title={t('help.whatsNewFor', { version: __APP_VERSION__ })}>
            {__RELEASE_NOTES__ ? (
              <div className="max-h-[52vh] overflow-y-auto py-1 pr-1">
                <MiniMarkdown source={__RELEASE_NOTES__} />
              </div>
            ) : (
              <p className="text-muted py-2 text-sm">{t('help.noReleaseNotes')}</p>
            )}
            <p className="border-edge/60 mt-2 border-t py-2 text-xs">
              <ExtLink href={CHANGELOG_URL}>{t('help.fullChangelog')}</ExtLink>
            </p>
          </Card>
        )}

        {tab === 'trouble' && (
          <div className="grid gap-4 md:grid-cols-2">
            <Card icon={<MonGlyph id="folder" size={18} />} title={t('help.folders')}>
              <div className="flex flex-col gap-2 py-1">
                <Button onClick={() => window.infra.help.openUserData()} className="text-left">
                  {t('help.openUserData')}
                </Button>
                <Button onClick={() => window.infra.terminal.openLogFolder()} className="text-left">
                  {t('menu.openLogs')}
                </Button>
                <Button onClick={() => window.infra.recordings.openFolder()} className="text-left">
                  {t('help.openRecordings')}
                </Button>
              </div>
              <p className="text-subtle py-2 text-[11px] leading-relaxed">{t('help.logWarning')}</p>
            </Card>

            <Card icon={<MonGlyph id="warn" size={18} />} title={t('help.reportBug')}>
              <p className="text-muted py-1 text-xs leading-relaxed">{t('help.reportHint')}</p>
              <div className="flex flex-wrap items-center gap-3 py-2 text-xs">
                <Button onClick={copyInfo} className="inline-flex items-center gap-2">
                  <MonGlyph id={copied ? 'check' : 'copy'} size={15} />
                  {copied ? t('help.copied') : t('help.copyInfo')}
                </Button>
                <ExtLink href={ISSUES_URL}>{t('help.openIssues')}</ExtLink>
              </div>
              <pre className="bg-input border-edge text-muted mt-1 mb-2 overflow-x-auto rounded-lg border px-3 py-2 font-mono text-[11px] leading-relaxed">
                {systemInfo()}
              </pre>
            </Card>
          </div>
        )}
      </div>
    </ModalOrPanel>
  )
}
