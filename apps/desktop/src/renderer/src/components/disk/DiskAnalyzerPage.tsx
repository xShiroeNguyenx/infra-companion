import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import {
  diskVerdict,
  findFilesystem,
  isRealFilesystem,
  mountsAtOrBelow,
  mountsBelow,
  type DiskFilesResultDto,
  type DiskUsageDto,
  type DiskUsageResultDto,
  type FilesystemDto,
  type HostDto
} from '@infra/shared'
// `?inline` ép thành data URI: bản đóng gói nạp renderer qua `file://` mà CSP là `img-src 'self' data:`.
// Ảnh do user vẽ sẵn. Cảnh trang trí là 3 mảnh rời nền trong suốt đặt ở góc, KHÔNG phủ kín trang:
// nền trang vẫn là nền của app (kể cả ảnh nền user tự đặt trong Cài đặt).
import sceneTopUrl from '../../assets/disk/disk-scene-top.webp?inline'
import sceneLeftUrl from '../../assets/disk/disk-scene-left.webp?inline'
import sceneRightUrl from '../../assets/disk/disk-scene-right.webp?inline'
import mascotLyingUrl from '../../assets/disk/disk-mascot-lying.webp?inline'
import mascotSittingUrl from '../../assets/disk/disk-mascot-sitting.webp?inline'
import { HostPickerPopover } from '../HostPickerPopover'
import { useDataStore } from '../../stores/data'
import { useToastsStore } from '../../stores/toasts'
import { useT, type I18nKey } from '../../i18n'
import { DiskTreemap } from './DiskTreemap'
import { ago, budgetLabel, formatKb, parentOf } from './format'
import {
  BulbIcon,
  ChevronIcon,
  CopyIcon,
  DiskStackIcon,
  FileIcon,
  FolderIcon,
  GearIcon,
  GridIcon,
  PieIcon,
  PlayIcon,
  RefreshIcon,
  ServerIcon,
  SparkleIcon,
  TerminalIcon,
  UpIcon
} from './diskIcons'

type T = (key: I18nKey, params?: Record<string, string | number>) => string

/** Cùng bộ mức với `DISK_BUDGETS_SEC` ở core (renderer không import được core — §5). */
const BUDGETS = [90, 300, 900] as const
const BUDGET_KEY = 'infra.disk.budgetSec'

function loadBudget(): number {
  const n = Number(localStorage.getItem(BUDGET_KEY))
  return (BUDGETS as readonly number[]).includes(n) ? n : BUDGETS[0]
}

/** Câu gợi ý ứng với mỗi kết luận. Bảng tra tường minh, không ghép chuỗi khoá i18n. */
const ADVICE_KEY = {
  drillDown: 'disk.adviceDrillDown',
  filesHere: 'disk.adviceFilesHere',
  spread: 'disk.adviceSpread',
  wrongBranch: 'disk.adviceWrongBranch',
  leaf: 'disk.adviceLeaf',
  otherMount: 'disk.adviceOtherMount',
  hiddenUsage: 'disk.adviceHiddenUsage',
  inodesFull: 'disk.adviceInodesFull'
} as const satisfies Record<string, I18nKey>

/**
 * F36 — Disk Analyzer: "thư mục nào đang ăn dung lượng", kiểu ncdu, mở thẳng dạng TAB.
 *
 * Đi từng cấp một (`du -d 1`) chứ không quét cả cây: trên máy production cây `/` có thể mất
 * nhiều phút và phần lớn kết quả không ai đọc. `du` có hạn giờ ở server (xem `diskScanCommand`):
 * quá hạn thì hiện phần đã đo kèm nút đo lại lâu hơn, thay vì báo timeout trắng như bản cũ.
 */
export function DiskAnalyzerPage() {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const push = useToastsStore((s) => s.push)
  // Rỗng = CHƯA chọn máy. Cố ý không lấy host đầu tiên: mở trang mà tự chạy `du` trên một máy
  // mình không chọn vừa tốn kết nối SSH vừa có thể là máy production.
  const [hostId, setHostId] = useState('')
  const [path, setPath] = useState('/')
  const [pathDraft, setPathDraft] = useState('/')
  const [result, setResult] = useState<DiskUsageResultDto | null>(null)
  const [busy, setBusy] = useState(false)
  const [scanningPath, setScanningPath] = useState('/')
  const [error, setError] = useState<string | null>(null)
  const [budget, setBudget] = useState(loadBudget)
  const [scanBudget, setScanBudget] = useState(budget)
  const [startedAt, setStartedAt] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  /** File lớn nhất của thư mục đang xem. Chỉ quét khi user bấm — `find` cả cây có thể lâu. */
  const [files, setFiles] = useState<(DiskFilesResultDto & { path: string; budgetSec: number }) | null>(null)
  const [filesBusy, setFilesBusy] = useState(false)
  const [tab, setTab] = useState<'dirs' | 'files'>('dirs')
  const [picker, setPicker] = useState<'toolbar' | 'cta' | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [showPseudo, setShowPseudo] = useState(false)
  const hostBtnRef = useRef<HTMLButtonElement | null>(null)
  const ctaRef = useRef<HTMLButtonElement | null>(null)
  /** Lượt quét mới nhất — kết quả của lượt cũ (đổi máy giữa chừng) về muộn thì bỏ. */
  const seqRef = useRef(0)

  const host = hosts.find((h) => h.id === hostId) ?? null
  // Chỉ SSH đo được bằng `du`; máy VNC/RDP/telnet vẫn hiện nhưng khoá, nói rõ vì sao
  // Phụ thuộc vào CHUỖI đã dịch chứ không vào `t` (đổi identity mỗi render — xem `scan`)
  const sshOnly = t('disk.sshOnly')
  const marks = useMemo(() => {
    const m = new Map<string, string>()
    for (const h of hosts) if (h.protocol !== 'ssh') m.set(h.id, sshOnly)
    return m
  }, [hosts, sshOnly])

  /**
   * ⚠️ KHÔNG đưa `t` vào dependency: `useT()` trả hàm MỚI mỗi render, nên `scan` sẽ đổi
   * identity liên tục. Lỗi lưu dạng THÔ ('' = không có mô tả), dịch lúc render.
   */
  const scan = useCallback(
    async (targetPath: string, budgetSec: number = budget, onHost: string = hostId): Promise<void> => {
      if (!onHost) return
      const seq = ++seqRef.current
      setError(null)
      setBusy(true)
      setScanningPath(targetPath)
      setScanBudget(budgetSec)
      setStartedAt(Date.now())
      setElapsed(0)
      try {
        const res = await window.infra.diag.disk(onHost, targetPath, budgetSec)
        if (seq !== seqRef.current) return
        if (res.ok) {
          setResult(res)
          const p = res.usage?.path ?? targetPath
          setPath(p)
          setPathDraft(p)
          // Danh sách file thuộc thư mục cũ — giữ lại là hiện file của chỗ khác dưới tiêu đề chỗ này
          setFiles(null)
        } else {
          setError(res.error ?? '')
        }
      } catch (err) {
        if (seq !== seqRef.current) return
        // invoke có thể reject (huỷ nhập mật khẩu login-script, host không nối được…)
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (seq === seqRef.current) setBusy(false)
      }
    },
    [hostId, budget]
  )

  const findFiles = async (target: string): Promise<void> => {
    if (!hostId) return
    setTab('files')
    setFilesBusy(true)
    try {
      setFiles({ ...(await window.infra.diag.diskFiles(hostId, target, budget)), path: target, budgetSec: budget })
    } catch (err) {
      setFiles({
        ok: false,
        files: [],
        minKb: 0,
        path: target,
        budgetSec: budget,
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setFilesBusy(false)
    }
  }

  // Đồng hồ "đã N giây" trong lúc quét — `du` lâu mà màn hình đứng yên thì trông như treo
  useEffect(() => {
    if (!busy) return
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(id)
  }, [busy, startedAt])

  const pickHost = (h: HostDto): void => {
    setPicker(null)
    setHostId(h.id)
    setResult(null)
    setFiles(null)
    setPath('/')
    setPathDraft('/')
    setShowPseudo(false)
    // Truyền thẳng id mới: `scan` trong closure này vẫn giữ hostId cũ cho tới render sau
    void scan('/', budget, h.id)
  }

  const changeBudget = (sec: number): void => {
    setBudget(sec)
    localStorage.setItem(BUDGET_KEY, String(sec))
  }

  const submitPath = (): void => {
    const p = pathDraft.trim()
    if (!p.startsWith('/')) {
      setPathDraft(path)
      return
    }
    void scan(p)
  }

  const usage = result?.usage ?? null
  const filesystems = result?.filesystems ?? []
  const parent = parentOf(path)
  const partial = result?.partial === true

  return (
    <div className="dk-page relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <img aria-hidden src={sceneTopUrl} alt="" className="dk-scene dk-scene-top" draggable={false} />
      <img aria-hidden src={sceneLeftUrl} alt="" className="dk-scene dk-scene-left" draggable={false} />
      <img aria-hidden src={sceneRightUrl} alt="" className="dk-scene dk-scene-right" draggable={false} />
      {/* Nhân vật ngồi cũng là hình nền: ngồi trên mảnh pha lê ở góc, nằm DƯỚI nội dung, không
          chiếm cột nào. Trạng thái trống/đang quét đã có nhân vật nằm ở giữa nên không hiện. */}
      {hostId && usage && (
        <img aria-hidden src={mascotSittingUrl} alt="" className="dk-scene dk-mascot-bg" draggable={false} />
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-4 pb-5">
        {/* Đầu trang — chừa chỗ bên phải cho cảnh cổng torii để chữ không đè lên hình */}
        <header className="dk-head mb-4 flex items-center gap-3">
          <DiskStackIcon className="h-11 w-11 shrink-0" />
          <h1 className="dk-title text-content text-2xl font-bold tracking-tight whitespace-nowrap">{t('disk.heading')}</h1>
          <span className="bg-edge-strong h-6 w-px shrink-0" />
          <p className="text-muted min-w-0 truncate text-sm">{t('disk.subtitle')}</p>
        </header>

        {/* Thanh công cụ */}
        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <button
            ref={hostBtnRef}
            type="button"
            className="dk-field dk-host flex h-10 w-64 max-w-full items-center gap-2.5 px-3 text-left"
            onClick={() => setPicker(picker === 'toolbar' ? null : 'toolbar')}
            title={host ? t('disk.changeHost') : t('disk.pickHost')}
          >
            <ServerIcon className="text-accent h-5 w-5 shrink-0" />
            <span className={`min-w-0 flex-1 truncate text-sm font-semibold ${host ? 'text-content' : 'text-muted'}`}>
              {host?.label ?? `— ${t('disk.pickHost')} —`}
            </span>
            <ChevronIcon className="text-muted h-4 w-4 shrink-0" />
          </button>
          <form
            className="dk-field flex h-10 min-w-[220px] flex-1 items-center gap-2 px-3"
            onSubmit={(e) => {
              e.preventDefault()
              submitPath()
            }}
          >
            <FolderIcon className="text-muted h-5 w-5 shrink-0" />
            <input
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              onBlur={() => !busy && setPathDraft(path)}
              disabled={!hostId || busy}
              spellCheck={false}
              placeholder={t('disk.pathPlaceholder')}
              aria-label={t('disk.pathPlaceholder')}
              className="text-content min-w-0 flex-1 bg-transparent font-mono text-sm outline-none disabled:opacity-70"
            />
          </form>
          <button
            type="button"
            className="dk-field dk-icon-btn"
            disabled={!hostId || busy || !parent}
            onClick={() => void scan(parent ?? '/')}
            title={t('disk.up')}
            aria-label={t('disk.up')}
          >
            <UpIcon className="h-5 w-5" />
          </button>
          <button
            type="button"
            className="dk-field dk-icon-btn"
            disabled={!hostId || busy}
            onClick={() => void scan(path)}
            title={t('disk.refresh')}
            aria-label={t('disk.refresh')}
          >
            <RefreshIcon className={`h-5 w-5 ${busy ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            className="dk-primary flex h-10 items-center gap-2 px-4 text-sm font-semibold"
            disabled={!hostId || busy}
            onClick={() => void scan(path)}
          >
            <PlayIcon className="h-4 w-4" />
            {t('disk.rescan')}
          </button>
          <div className="relative">
            <button
              type="button"
              className="dk-field flex h-10 items-center gap-2 px-3.5 text-sm font-medium"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((v) => !v)}
            >
              <GearIcon className="h-4.5 w-4.5" />
              {t('disk.settings')}
            </button>
            {settingsOpen && (
              <SettingsPopover budget={budget} onBudget={changeBudget} onClose={() => setSettingsOpen(false)} t={t} />
            )}
          </div>
        </div>

        {picker && (
          <HostPickerPopover
            anchorRef={picker === 'cta' ? ctaRef : hostBtnRef}
            title={t('disk.pickerTitle')}
            subtitle={t('disk.pickerSubtitle')}
            marks={marks}
            confirmLabel={t('disk.pickerConfirm')}
            onPick={(h) => pickHost(h)}
            onClose={() => setPicker(null)}
          />
        )}

        {/* '' = lỗi không kèm mô tả → dịch lúc render (xem ghi chú ở `scan`) */}
        {error !== null && (
          <div className="dk-card border-danger/50 mb-3 px-4 py-3 text-sm">
            <span className="text-danger">{error || t('disk.failed')}</span>
          </div>
        )}

        {!hostId ? (
          <EmptyState t={t} ctaRef={ctaRef} onPick={() => setPicker(picker === 'cta' ? null : 'cta')} />
        ) : busy && !usage ? (
          <Scanning t={t} path={scanningPath} elapsed={elapsed} budget={scanBudget} />
        ) : usage ? (
          <div className={`flex flex-col gap-4 transition-opacity ${busy ? 'opacity-60' : ''}`}>
            {busy && <ScanStrip t={t} path={scanningPath} elapsed={elapsed} budget={scanBudget} />}
            <div className="dk-row-top grid gap-4">
              <SummaryCard usage={usage} filesystems={filesystems} t={t} />
              <FilesystemsCard
                filesystems={filesystems}
                current={findFilesystem(usage.path, filesystems)}
                busy={busy}
                showPseudo={showPseudo}
                onTogglePseudo={() => setShowPseudo((v) => !v)}
                onScan={(p) => void scan(p)}
                t={t}
              />
            </div>

            {partial ? (
              <PartialCard
                t={t}
                count={usage.entries.length}
                budget={result?.budgetSec ?? scanBudget}
                busy={busy}
                onRetry={(sec) => void scan(usage.path, sec)}
              />
            ) : (
              <QuickAnalysis
                usage={usage}
                filesystems={filesystems}
                t={t}
                busy={busy || filesBusy}
                onGo={(p) => void scan(p)}
                onUp={() => void scan(parent ?? '/')}
                onFiles={() => void findFiles(usage.path)}
                onCopied={() => push(t('disk.copied'), 'info')}
              />
            )}

            <div className="dk-row-main grid items-start gap-4">
              <section className="dk-card p-4">
                <div className="mb-3 flex items-center gap-2.5">
                  <GridIcon className="text-accent h-5 w-5" />
                  <h2 className="text-content text-base font-semibold">{t('disk.mapTitle')}</h2>
                  <span className="text-subtle min-w-0 truncate text-xs">{t('disk.mapHint')}</span>
                </div>
                <DiskTreemap
                  entries={usage.entries}
                  // Đo dở thì không biết phần file rời — vẽ ô đó là vẽ một con số bịa
                  looseKb={partial ? 0 : diskVerdict(usage, filesystems).looseKb}
                  busy={busy || filesBusy}
                  onPick={(p) => void scan(p)}
                  onFiles={() => void findFiles(usage.path)}
                />
              </section>

              <DetailsCard
                usage={usage}
                filesystems={filesystems}
                tab={tab}
                onTab={setTab}
                busy={busy}
                files={files?.path === usage.path ? files : null}
                filesBusy={filesBusy}
                onScan={(p) => void scan(p)}
                onFindFiles={() => void findFiles(usage.path)}
                onCopyPath={(p) => void navigator.clipboard.writeText(p).then(() => push(t('disk.copied'), 'info'))}
                t={t}
              />
            </div>

            <p className="text-subtle text-[11px] leading-relaxed">{t('disk.note')}</p>
          </div>
        ) : null}
      </div>
    </div>
  )
}

/* ───────────────────────── Các khối con ───────────────────────── */

function EmptyState({
  t,
  ctaRef,
  onPick
}: {
  readonly t: T
  readonly ctaRef: RefObject<HTMLButtonElement | null>
  readonly onPick: () => void
}) {
  const features: Array<{ icon: ReactNode; title: I18nKey; desc: I18nKey }> = [
    { icon: <PieIcon className="h-9 w-9" />, title: 'disk.f1Title', desc: 'disk.f1Desc' },
    { icon: <FolderIcon className="h-9 w-9" />, title: 'disk.f2Title', desc: 'disk.f2Desc' },
    { icon: <BulbIcon className="h-9 w-9" />, title: 'disk.f3Title', desc: 'disk.f3Desc' }
  ]
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
      <img src={mascotLyingUrl} alt="" className="dk-mascot-lie" draggable={false} />
      <h2 className="dk-title text-content mt-1 flex items-center gap-3 text-3xl font-bold">
        <span className="dk-spark" aria-hidden>✦</span>
        {t('disk.heading')}
        <span className="dk-spark" aria-hidden>✦</span>
      </h2>
      <p className="text-muted mt-2 text-sm">{t('disk.emptyText')}</p>
      <div className="mt-6 grid w-full max-w-4xl gap-3 sm:grid-cols-3">
        {features.map((f) => (
          <div key={f.title} className="dk-card flex items-start gap-3 px-4 py-3.5 text-left">
            <span className="text-accent shrink-0">{f.icon}</span>
            <span className="min-w-0">
              <span className="text-content block text-sm font-semibold">{t(f.title)}</span>
              <span className="text-muted mt-1 block text-xs leading-relaxed">{t(f.desc)}</span>
            </span>
          </div>
        ))}
      </div>
      <button ref={ctaRef} type="button" className="dk-primary dk-cta mt-7 flex items-center gap-3 px-8 py-3 text-base font-semibold" onClick={onPick}>
        <ServerIcon className="h-5 w-5" />
        {t('disk.pickHost')}
        <span aria-hidden>›</span>
      </button>
    </div>
  )
}

function Scanning({ t, path, elapsed, budget }: { readonly t: T; readonly path: string; readonly elapsed: number; readonly budget: number }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
      <img src={mascotLyingUrl} alt="" className="dk-mascot-lie dk-breathe" draggable={false} />
      <div className="text-content flex items-center gap-2 text-base font-semibold">
        <RefreshIcon className="text-accent h-5 w-5 animate-spin" />
        {t('disk.scanningPath', { path })}
      </div>
      <Progress elapsed={elapsed} budget={budget} />
      <div className="text-subtle text-xs">{t('disk.elapsed', { n: elapsed, max: budgetLabel(budget, t) })}</div>
    </div>
  )
}

/** Thanh mảnh ở đầu nội dung khi quét lại mà vẫn giữ kết quả cũ trên màn hình. */
function ScanStrip({ t, path, elapsed, budget }: { readonly t: T; readonly path: string; readonly elapsed: number; readonly budget: number }) {
  return (
    <div className="dk-card flex items-center gap-3 px-4 py-2 text-xs">
      <RefreshIcon className="text-accent h-4 w-4 shrink-0 animate-spin" />
      <span className="text-content min-w-0 truncate font-medium">{t('disk.scanningPath', { path })}</span>
      <div className="min-w-24 flex-1">
        <Progress elapsed={elapsed} budget={budget} />
      </div>
      <span className="text-subtle shrink-0">{t('disk.elapsed', { n: elapsed, max: budgetLabel(budget, t) })}</span>
    </div>
  )
}

function Progress({ elapsed, budget }: { readonly elapsed: number; readonly budget: number }) {
  return (
    <div className="dk-track h-1.5 w-full max-w-sm overflow-hidden rounded-full">
      <div className="dk-bar h-full rounded-full transition-[width] duration-1000" style={{ width: `${Math.min(100, (elapsed / budget) * 100)}%` }} />
    </div>
  )
}

function SettingsPopover({
  budget,
  onBudget,
  onClose,
  t
}: {
  readonly budget: number
  readonly onBudget: (sec: number) => void
  readonly onClose: () => void
  readonly t: T
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      // Nút mở popover nằm ngay trước khung này; bấm lại nút thì để nút tự đóng
      const host = ref.current?.parentElement
      if (host && !host.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return (
    <div ref={ref} className="dk-pop absolute top-full right-0 z-30 mt-2 w-72 p-3">
      <div className="text-content mb-2 text-sm font-semibold">{t('disk.budget')}</div>
      <div className="flex gap-1.5">
        {BUDGETS.map((sec) => (
          <button
            key={sec}
            type="button"
            aria-pressed={budget === sec}
            onClick={() => onBudget(sec)}
            className="ui-chip flex-1 justify-center py-1"
          >
            {budgetLabel(sec, t)}
          </button>
        ))}
      </div>
      <p className="text-subtle mt-2 text-[11px] leading-relaxed">{t('disk.budgetHint')}</p>
    </div>
  )
}

/** Vòng % + Tổng / Đã dùng / Còn trống của PHÂN VÙNG chứa thư mục đang xem (số của `df`). */
function SummaryCard({ usage, filesystems, t }: { readonly usage: DiskUsageDto; readonly filesystems: readonly FilesystemDto[]; readonly t: T }) {
  const fs = findFilesystem(usage.path, filesystems)
  if (!fs) {
    return (
      <section className="dk-card flex items-center px-5 py-4">
        <span className="text-content text-sm">{t('disk.verdictNoFs', { size: formatKb(usage.totalKb) })}</span>
      </section>
    )
  }
  const level = fs.usePercent >= 90 ? 'critical' : fs.usePercent >= 75 ? 'warn' : 'ok'
  const stats: Array<{ label: I18nKey; value: number; icon: ReactNode }> = [
    { label: 'disk.totalSize', value: fs.sizeKb, icon: <DiskStackIcon className="h-7 w-7" /> },
    { label: 'disk.used', value: fs.usedKb, icon: <PieIcon className="text-accent h-7 w-7" /> },
    { label: 'disk.freeSize', value: fs.availKb, icon: <ServerIcon className="dk-ico-free h-7 w-7" /> }
  ]
  return (
    <section className="dk-card flex items-center gap-5 px-5 py-4">
      <Ring percent={fs.usePercent} level={level} label={t('disk.used')} />
      <div className="min-w-0 flex-1">
        <div className="text-subtle mb-2 truncate font-mono text-xs">{t('disk.ofMount', { mount: fs.mountedOn })}</div>
        <div className="grid grid-cols-3 gap-3">
          {stats.map((s) => (
            <div key={s.label} className="flex min-w-0 items-center gap-2.5">
              <span className="shrink-0">{s.icon}</span>
              <span className="min-w-0">
                <span className="text-muted block truncate text-xs">{t(s.label)}</span>
                <span className="text-content block truncate text-xl font-bold tabular-nums">{formatKb(s.value)}</span>
              </span>
            </div>
          ))}
        </div>
        {fs.inodeUsePercent != null && fs.inodeUsePercent >= 75 && (
          <div className={`mt-2 text-xs font-medium ${fs.inodeUsePercent >= 90 ? 'text-danger' : 'text-warning'}`}>
            {t('disk.inodeShort', { percent: fs.inodeUsePercent })}
          </div>
        )}
      </div>
    </section>
  )
}

function Ring({ percent, level, label }: { readonly percent: number; readonly level: 'critical' | 'warn' | 'ok'; readonly label: string }) {
  const r = 52
  const c = 2 * Math.PI * r
  const dash = (Math.min(100, Math.max(0, percent)) / 100) * c
  return (
    <div className="relative h-32 w-32 shrink-0">
      <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
        <defs>
          <linearGradient id="dk-ring-ok" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f472b6" />
            <stop offset="0.55" stopColor="#a78bfa" />
            <stop offset="1" stopColor="#60a5fa" />
          </linearGradient>
        </defs>
        <circle cx="64" cy="64" r={r} fill="none" strokeWidth="11" className="dk-ring-track" />
        <circle
          cx="64"
          cy="64"
          r={r}
          fill="none"
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          stroke={level === 'critical' ? 'var(--c-danger)' : level === 'warn' ? 'var(--c-warning)' : 'url(#dk-ring-ok)'}
          className="dk-ring-arc"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-content text-3xl font-bold tabular-nums">{percent}%</span>
        <span className="text-muted text-xs">{label}</span>
      </div>
    </div>
  )
}

function FilesystemsCard({
  filesystems,
  current,
  busy,
  showPseudo,
  onTogglePseudo,
  onScan,
  t
}: {
  readonly filesystems: readonly FilesystemDto[]
  readonly current: FilesystemDto | null
  readonly busy: boolean
  readonly showPseudo: boolean
  readonly onTogglePseudo: () => void
  readonly onScan: (path: string) => void
  readonly t: T
}) {
  const real = filesystems.filter(isRealFilesystem)
  const pseudo = filesystems.filter((fs) => !isRealFilesystem(fs))
  // Đầy trước: chỗ cần nhìn nằm ở đầu, không phải theo thứ tự `df` in ra
  const sorted = [...real].sort((a, b) => b.usePercent - a.usePercent)
  const shown = showPseudo ? [...sorted, ...pseudo] : sorted
  return (
    <section className="dk-card px-4 py-3.5">
      <div className="mb-2.5 flex items-center gap-2.5">
        <DiskStackIcon className="h-5 w-5" />
        <h2 className="text-content text-base font-semibold">{t('disk.filesystems')}</h2>
        {pseudo.length > 0 && (
          <button type="button" className="text-subtle hover:text-content ml-auto text-xs" onClick={onTogglePseudo}>
            {showPseudo ? t('disk.hidePseudo') : t('disk.showPseudo', { n: pseudo.length })}
          </button>
        )}
      </div>
      {filesystems.length === 0 ? (
        <p className="text-subtle text-xs">—</p>
      ) : (
        <div className="grid max-h-44 grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2 overflow-y-auto pr-1">
          {shown.map((fs) => {
            const isCurrent = current !== null && fs.mountedOn === current.mountedOn
            const clickable = isRealFilesystem(fs)
            const tone = fs.usePercent >= 90 ? 'text-danger' : fs.usePercent >= 75 ? 'text-warning' : 'text-muted'
            const body = (
              <>
                <span className="flex items-baseline gap-2">
                  <span className="text-content min-w-0 flex-1 truncate font-mono text-[13px] font-semibold">{fs.mountedOn}</span>
                  {isCurrent && <span className="text-accent shrink-0 text-[10px] font-semibold uppercase">{t('disk.current')}</span>}
                </span>
                <span className="dk-track mt-1.5 block h-1 overflow-hidden rounded-full">
                  <span
                    className={`block h-full rounded-full ${fs.usePercent >= 90 ? 'bg-danger' : fs.usePercent >= 75 ? 'bg-warning' : 'dk-bar'}`}
                    style={{ width: `${fs.usePercent}%` }}
                  />
                </span>
                <span className="mt-1 flex items-center gap-2 text-[11px]">
                  <span className={`font-semibold tabular-nums ${tone}`}>{fs.usePercent}%</span>
                  {fs.inodeUsePercent != null && fs.inodeUsePercent >= 75 && (
                    <span className={fs.inodeUsePercent >= 90 ? 'text-danger' : 'text-warning'}>
                      {t('disk.inodeShort', { percent: fs.inodeUsePercent })}
                    </span>
                  )}
                  <span className="text-subtle ml-auto truncate">{t('disk.free', { size: formatKb(fs.availKb) })}</span>
                </span>
              </>
            )
            const cls = `dk-fs block rounded-lg px-3 py-2 text-left ${isCurrent ? 'dk-fs-current' : ''}`
            // Phân vùng thật bấm được để quét thẳng — tmpfs/overlay thì quét cũng vô nghĩa
            return clickable ? (
              <button key={fs.mountedOn} type="button" disabled={busy} className={cls} onClick={() => onScan(fs.mountedOn)} title={fs.filesystem}>
                {body}
              </button>
            ) : (
              <div key={fs.mountedOn} className={`${cls} opacity-70`} title={fs.filesystem}>
                {body}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

/**
 * Câu kết luận + việc nên làm + lệnh gợi ý. Danh sách `du` một mình chỉ trả lời "cái gì chiếm
 * chỗ"; câu người ta thật sự cần là "giờ làm gì".
 */
function QuickAnalysis({
  usage,
  filesystems,
  t,
  busy,
  onGo,
  onUp,
  onFiles,
  onCopied
}: {
  readonly usage: DiskUsageDto
  readonly filesystems: readonly FilesystemDto[]
  readonly t: T
  readonly busy: boolean
  readonly onGo: (path: string) => void
  readonly onUp: () => void
  readonly onFiles: () => void
  readonly onCopied: () => void
}) {
  const v = diskVerdict(usage, filesystems)
  const tint = v.level === 'critical' ? 'dk-card-critical' : v.level === 'warn' ? 'dk-card-warn' : ''
  const head = v.filesystem
    ? t('disk.verdictFs', { mount: v.filesystem.mountedOn, percent: v.filesystem.usePercent, free: formatKb(v.filesystem.availKb) })
    : t('disk.verdictNoFs', { size: formatKb(usage.totalKb) })
  const share = v.shareOfUsedPercent !== null ? ` · ${t('disk.verdictShare', { size: formatKb(usage.totalKb), percent: v.shareOfUsedPercent })}` : ''
  const advice = t(ADVICE_KEY[v.advice], {
    name: v.top?.name ?? '',
    percent: v.top?.percent ?? 0,
    size: formatKb(v.looseKb),
    loose: v.loosePercent,
    mount: v.fullMountBelow?.mountedOn ?? '',
    mountPercent: v.fullMountBelow?.usePercent ?? 0,
    free: formatKb(v.fullMountBelow?.availKb ?? 0),
    hidden: formatKb(v.hiddenKb),
    inodePercent: v.filesystem?.inodeUsePercent ?? 0
  })
  const action =
    v.advice === 'filesHere' ? (
      <ActionBtn busy={busy} onClick={onFiles} label={t('disk.findFiles')} />
    ) : v.advice === 'drillDown' && v.top ? (
      <ActionBtn busy={busy} onClick={() => onGo(v.top!.path)} label={t('disk.goInto', { name: v.top.name })} />
    ) : v.advice === 'otherMount' && v.fullMountBelow ? (
      <ActionBtn busy={busy} onClick={() => onGo(v.fullMountBelow!.mountedOn)} label={t('disk.goInto', { name: v.fullMountBelow.mountedOn })} />
    ) : v.advice === 'wrongBranch' ? (
      <ActionBtn busy={busy} onClick={onUp} label={t('disk.goUp')} />
    ) : null
  return (
    <section className={`dk-card ${tint}`}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-3.5">
        <span className="flex w-44 shrink-0 items-center gap-2.5 whitespace-nowrap">
          <SparkleIcon className="text-accent h-6 w-6" />
          <span className="text-content text-sm font-semibold">{t('disk.quick')}</span>
        </span>
        <div className="min-w-0 flex-1 text-sm leading-relaxed">
          <div className="text-content font-medium">
            {head}
            <span className="text-muted font-normal">{share}</span>
          </div>
          <div className="text-muted mt-0.5">→ {advice}</div>
        </div>
        {action}
      </div>
      {v.command && (
        <div className="dk-divider flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
          <span className="flex w-44 shrink-0 items-center gap-2.5 whitespace-nowrap">
            <TerminalIcon className="text-accent h-6 w-6" />
            <span className="text-content text-sm font-semibold">{t('disk.cmdHint')}</span>
          </span>
          {/* App không tự chạy: cần sudo, và là quyết định của người đang trực */}
          <code className="dk-code text-content min-w-0 flex-1 overflow-x-auto rounded-lg px-3 py-2 font-mono text-[13px] whitespace-nowrap">
            {v.command}
          </code>
          <button
            type="button"
            className="dk-field flex h-9 items-center gap-2 px-3 text-sm"
            onClick={() => void navigator.clipboard.writeText(v.command!).then(onCopied)}
          >
            <CopyIcon className="h-4 w-4" />
            {t('disk.copyCmd')}
          </button>
        </div>
      )}
    </section>
  )
}

function ActionBtn({ busy, onClick, label }: { readonly busy: boolean; readonly onClick: () => void; readonly label: string }) {
  return (
    <button type="button" disabled={busy} onClick={onClick} className="dk-field h-9 shrink-0 px-3.5 text-sm font-medium">
      {label}
    </button>
  )
}

/** `du` bị dừng vì hết giờ: nói rõ thiếu gì, và cho đo lại với mức lâu hơn. */
function PartialCard({
  t,
  count,
  budget,
  busy,
  onRetry
}: {
  readonly t: T
  readonly count: number
  readonly budget: number
  readonly busy: boolean
  readonly onRetry: (sec: number) => void
}) {
  const longer = BUDGETS.filter((b) => b > budget)
  const max = budgetLabel(budget, t)
  return (
    <section className="dk-card dk-card-warn flex flex-wrap items-center gap-3 px-5 py-3.5">
      <SparkleIcon className="text-warning h-6 w-6 shrink-0" />
      <p className="text-content min-w-0 flex-1 text-sm leading-relaxed">
        {count > 0 ? t('disk.partial', { max, n: count }) : t('disk.partialNone', { max })}
      </p>
      {longer.map((sec) => (
        <ActionBtn key={sec} busy={busy} onClick={() => onRetry(sec)} label={t('disk.retryWith', { max: budgetLabel(sec, t) })} />
      ))}
    </section>
  )
}

function DetailsCard({
  usage,
  filesystems,
  tab,
  onTab,
  busy,
  files,
  filesBusy,
  onScan,
  onFindFiles,
  onCopyPath,
  t
}: {
  readonly usage: DiskUsageDto
  readonly filesystems: readonly FilesystemDto[]
  readonly tab: 'dirs' | 'files'
  readonly onTab: (tab: 'dirs' | 'files') => void
  readonly busy: boolean
  readonly files: (DiskFilesResultDto & { budgetSec: number }) | null
  readonly filesBusy: boolean
  readonly onScan: (path: string) => void
  readonly onFindFiles: () => void
  readonly onCopyPath: (path: string) => void
  readonly t: T
}) {
  // `du -x` không sang phân vùng khác → lấy từ `df` những ổ gắn bên dưới để không bị "mất tích"
  const below = mountsBelow(usage.path, filesystems)
  const maxPercent = Math.max(1, ...usage.entries.map((e) => e.percent))
  return (
    <section className="dk-card flex min-w-0 flex-col p-4">
      <div className="mb-3 flex items-center gap-2.5">
        <FolderIcon className="text-accent h-5 w-5" />
        <h2 className="text-content text-base font-semibold">{t('disk.detail')}</h2>
        <span className="text-muted ml-auto text-xs">
          {t('disk.totalShort', { size: formatKb(usage.totalKb) })}
        </span>
      </div>
      <div className="mb-2 flex gap-1.5" role="tablist">
        <button type="button" role="tab" aria-pressed={tab === 'dirs'} aria-selected={tab === 'dirs'} className="ui-chip" onClick={() => onTab('dirs')}>
          {t('disk.tabDirs')} <b>{usage.entries.length}</b>
        </button>
        <button type="button" role="tab" aria-pressed={tab === 'files'} aria-selected={tab === 'files'} className="ui-chip" onClick={() => onTab('files')}>
          {t('disk.tabFiles')}
          {files?.ok && <b>{files.files.length}</b>}
        </button>
      </div>

      {tab === 'dirs' ? (
        <div className="max-h-[440px] overflow-y-auto pr-1">
          {usage.entries.length === 0 ? (
            <p className="text-subtle py-6 text-center text-xs">{t('disk.empty')}</p>
          ) : (
            usage.entries.map((entry) => {
              // Dòng `/mnt` 4 KB mà bên dưới là ổ 495 GB: nói ra ngay trên dòng, đừng để nó trông như rỗng
              const inside = mountsAtOrBelow(entry.path, below)
              const insideKb = inside.reduce((n, fs) => n + fs.usedKb, 0)
              const insideFull = inside.some((fs) => fs.usePercent >= 90)
              return (
                <button
                  key={entry.path}
                  type="button"
                  disabled={busy}
                  onClick={() => onScan(entry.path)}
                  className="dk-rowbtn flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left"
                  title={entry.path}
                >
                  <FolderIcon className="text-accent h-5 w-5 shrink-0" />
                  <span className="w-28 min-w-0 shrink-0">
                    <span className="text-content block truncate text-sm font-medium">{entry.name}</span>
                    {inside.length > 0 && (
                      <span
                        className={`block truncate text-[10px] ${insideFull ? 'text-danger' : 'text-subtle'}`}
                        title={inside.map((fs) => `${fs.mountedOn} ${fs.usePercent}%`).join('\n')}
                      >
                        {t('disk.entryMounts', { count: inside.length, size: formatKb(insideKb) })}
                      </span>
                    )}
                  </span>
                  <span className="dk-track h-2 min-w-10 flex-1 overflow-hidden rounded-full">
                    {/* Thanh theo dòng lớn nhất: dòng đầu luôn đầy, các dòng sau so được bằng mắt */}
                    <span className="dk-bar block h-full rounded-full" style={{ width: `${Math.max(1.5, (entry.percent / maxPercent) * 100)}%` }} />
                  </span>
                  <span className="text-content w-32 shrink-0 text-right text-sm tabular-nums">
                    {formatKb(entry.sizeKb)} <span className="text-muted">({entry.percent}%)</span>
                  </span>
                </button>
              )
            })
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-col">
          <div className="mb-2 flex items-center gap-2">
            <span className="text-subtle min-w-0 flex-1 text-xs">{t('disk.bigFiles')}</span>
            <button type="button" className="dk-field h-8 px-3 text-xs font-medium" disabled={filesBusy || busy} onClick={onFindFiles}>
              {filesBusy ? t('disk.findingFiles') : files ? t('disk.refindFiles') : t('disk.findFiles')}
            </button>
          </div>
          {files && !files.ok && <p className="text-danger text-xs">{files.error || t('disk.failed')}</p>}
          {files?.ok && files.partial && (
            <p className="text-warning mb-1 text-[11px]">{t('disk.filesPartial', { max: budgetLabel(files.budgetSec, t) })}</p>
          )}
          {files?.ok && files.files.length === 0 && (
            <p className="text-subtle text-[11px] leading-relaxed">{t('disk.noBigFiles', { size: formatKb(files.minKb) })}</p>
          )}
          {files?.ok && files.files.length > 0 && (
            <div className="max-h-[400px] overflow-y-auto pr-1">
              {files.files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  title={t('disk.copyPathHint')}
                  onClick={() => onCopyPath(f.path)}
                  className="dk-rowbtn flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left"
                >
                  <FileIcon className="text-muted h-4.5 w-4.5 shrink-0" />
                  <span className="text-content min-w-0 flex-1 truncate font-mono text-xs">{f.name}</span>
                  <span className="text-subtle shrink-0 text-[11px]">{ago(f.mtimeMs, t)}</span>
                  <span className="text-content w-20 shrink-0 text-right text-sm tabular-nums">{formatKb(f.sizeKb)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
