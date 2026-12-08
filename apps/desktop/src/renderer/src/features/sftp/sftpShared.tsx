import { useEffect, useRef, useState } from 'react'
import type {
  TransferEnqueueResult,
  TransferJobDto,
  TransferJobStatus,
  TransferQueueSessionDto,
  TransferQueueSnapshotDto
} from '@infra/shared'
import { formatSize } from '../../lib/paths'
import { errorMessage, useToastsStore } from '../../stores/toasts'
import type { PaneAdapter } from './FilePane'
import { useT } from '../../i18n'

/**
 * Mảnh dùng chung giữa hai lối vào SFTP:
 *  · **tab theo host** (`SftpView`, mở từ nút SFTP trên một hàng host — có từ đầu);
 *  · **trang SFTP** (`SftpHome`, mục riêng: mở trước, chọn host sau — v0.2.18).
 *
 * Tách ra để hai nơi không giữ hai bản adapter / hàng đợi transfer song song rồi lệch nhau.
 */

/** Adapter hệ file LOCAL — không phụ thuộc phiên nào nên là hằng module. */
export const LOCAL_ADAPTER: PaneAdapter = {
  initialPath: () => window.infra.fs.home(),
  list: (path) => window.infra.fs.list(path),
  mkdir: (path) => window.infra.fs.mkdir(path),
  rename: (from, to) => window.infra.fs.rename(from, to),
  delete: (path) => window.infra.fs.delete(path)
}

/** Adapter REMOTE cho một phiên SFTP đã mở (`sid`), bắt đầu ở thư mục home của server. */
export function remoteAdapter(sid: string, home: string): PaneAdapter {
  return {
    initialPath: () => Promise.resolve(home || '/'),
    list: (path) => window.infra.sftp.list(sid, path),
    mkdir: (path) => window.infra.sftp.mkdir(sid, path),
    rename: (from, to) => window.infra.sftp.rename(sid, from, to),
    delete: (path, isDir) => window.infra.sftp.delete(sid, path, isDir),
    chmod: (path, mode) => window.infra.sftp.chmod(sid, path, mode),
    edit: (path) => window.infra.sftp.edit(sid, path),
    compress: (dir, name) => window.infra.sftp.compress(sid, dir, name),
    extract: (dir, name) => window.infra.sftp.extract(sid, dir, name)
  }
}

/**
 * Hàng đợi truyền của MỘT phiên. Main giữ hàng đợi và đẩy ảnh chụp mỗi khi có thay đổi; ở đây
 * chỉ lọc ra phiên của mình, báo `onDone(kind)` khi có file vừa xong (để refresh đúng pane đích)
 * và toast khi có mục dừng hẳn ở lỗi. `onDone` đọc qua ref nên không phải đăng ký lại mỗi lần
 * pane đổi.
 */
export function useTransferQueue(
  sessionId: string | null,
  onDone: (kind: 'download' | 'upload') => void
): TransferQueueSessionDto | null {
  const [state, setState] = useState<TransferQueueSessionDto | null>(null)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  useEffect(() => {
    setState(null)
    if (!sessionId) return
    let alive = true
    let completed = { downloads: 0, uploads: 0 }
    const toasted = new Set<string>()
    // Ảnh chụp ĐẦU TIÊN chỉ để lấy mốc: quay lại màn hình thì lỗi cũ không được toast lần nữa
    let primed = false

    const apply = (snapshot: TransferQueueSnapshotDto): void => {
      if (!alive) return
      const mine = snapshot.sessions[sessionId] ?? null
      setState(mine)
      if (!mine) return
      const { completedDownloads, completedUploads } = mine.summary
      if (completedDownloads > completed.downloads) onDoneRef.current('download')
      if (completedUploads > completed.uploads) onDoneRef.current('upload')
      completed = { downloads: completedDownloads, uploads: completedUploads }
      for (const job of mine.jobs) {
        if (job.status !== 'error') {
          // thử lại rồi lỗi tiếp thì phải báo lại
          toasted.delete(job.id)
          continue
        }
        if (toasted.has(job.id)) continue
        toasted.add(job.id)
        if (primed && job.error) useToastsStore.getState().push(`${job.label}: ${job.error}`)
      }
      primed = true
    }

    const off = window.infra.sftp.onQueue(apply)
    void window.infra.sftp
      .queueGet()
      .then(apply)
      .catch(() => {
        // không lấy được ảnh chụp đầu — sự kiện kế tiếp sẽ tự bù
      })
    return () => {
      alive = false
      off()
    }
  }, [sessionId])

  return state
}

/**
 * Gửi yêu cầu truyền và nói rõ khi KHÔNG có gì vào hàng đợi — nếu im lặng thì bấm → xong
 * không thấy gì xảy ra, không biết là thư mục rỗng hay nút hỏng.
 */
export async function requestTransfer(
  request: () => Promise<TransferEnqueueResult>,
  messages: { readonly duplicate: string; readonly empty: string },
  refreshTarget: () => void
): Promise<void> {
  try {
    const result = await request()
    if (result.queued > 0) return
    useToastsStore.getState().push(result.duplicates > 0 ? messages.duplicate : messages.empty)
    // thư mục rỗng vẫn được tạo ở đích trong lúc quét — refresh để thấy nó
    if (result.duplicates === 0) refreshTarget()
  } catch (error) {
    useToastsStore.getState().push(errorMessage(error))
  }
}

/** "3.2 MB/s" */
export function formatSpeed(bytesPerSec: number): string {
  return `${formatSize(bytesPerSec)}/s`
}

/** Thời gian còn lại dạng ngắn: 45s · 3m 20s · 1h 05m. */
export function formatEta(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000))
  if (totalSec < 60) return `${totalSec}s`
  const totalMin = Math.floor(totalSec / 60)
  if (totalMin < 60) return `${totalMin}m ${String(totalSec % 60).padStart(2, '0')}s`
  return `${Math.floor(totalMin / 60)}h ${String(totalMin % 60).padStart(2, '0')}m`
}

/** Cột hai mũi tên → (upload) / ← (download) đứng giữa hai pane. */
export function TransferArrows({
  canUpload,
  canDownload,
  onUpload,
  onDownload
}: {
  readonly canUpload: boolean
  readonly canDownload: boolean
  readonly onUpload: () => void
  readonly onDownload: () => void
}) {
  const t = useT()
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-1.5">
      <button
        className="ui-tbtn border-edge-strong text-content hover:bg-hover rounded border px-2 py-1 text-sm disabled:opacity-40"
        title={t('sftp.uploadTip')}
        disabled={!canUpload}
        onClick={onUpload}
      >
        →
      </button>
      <button
        className="ui-tbtn border-edge-strong text-content hover:bg-hover rounded border px-2 py-1 text-sm disabled:opacity-40"
        title={t('sftp.downloadTip')}
        disabled={!canDownload}
        onClick={onDownload}
      >
        ←
      </button>
    </div>
  )
}

/** Hàng đợi transfer ở đáy — tự ẩn khi chưa có gì. */
export function TransferList({
  sessionId,
  queue
}: {
  readonly sessionId: string | null
  readonly queue: TransferQueueSessionDto | null
}) {
  const t = useT()
  // đồng hồ đếm ngược "thử lại sau Ns" cần vẽ lại mỗi giây dù main không gửi gì mới
  const [now, setNow] = useState(() => Date.now())
  const hasWaiting = !!queue && queue.summary.waiting > 0
  useEffect(() => {
    if (!hasWaiting) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hasWaiting])

  if (!queue || !sessionId || queue.jobs.length === 0) return null
  const { summary } = queue
  const pending = summary.queued + summary.running + summary.waiting
  const counts = [
    summary.running > 0 ? t('sftp.qRunning', { n: summary.running }) : '',
    summary.queued > 0 ? t('sftp.qQueued', { n: summary.queued }) : '',
    summary.waiting > 0 ? t('sftp.qWaiting', { n: summary.waiting }) : '',
    summary.done > 0 ? t('sftp.qDone', { n: summary.done }) : ''
  ].filter(Boolean)

  return (
    <div className="border-edge bg-panel max-h-44 shrink-0 overflow-y-auto border-t px-3 py-1.5">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]">
        <span className="text-subtle font-semibold tracking-wider uppercase">{t('sftp.transfers')}</span>
        <span className="text-subtle">{counts.join(' · ')}</span>
        {summary.failed > 0 && <span className="text-danger">{t('sftp.qFailed', { n: summary.failed })}</span>}
        {summary.running > 0 && summary.bytesPerSec > 0 && (
          <span className="text-muted">
            {formatSpeed(summary.bytesPerSec)}
            {summary.etaMs !== null ? ` · ${t('sftp.qEta', { eta: formatEta(summary.etaMs) })}` : ''}
          </span>
        )}
        {pending > 0 && summary.bytesTotal > 0 && (
          <span className="text-subtle">
            {formatSize(summary.bytesDone)}/{formatSize(summary.bytesTotal)}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          {summary.failed > 0 && (
            <QueueButton onClick={() => void window.infra.sftp.queueRetryFailed(sessionId)}>
              ↻ {t('sftp.qRetryFailed')}
            </QueueButton>
          )}
          {summary.done + summary.failed > 0 && (
            <QueueButton onClick={() => void window.infra.sftp.queueClearFinished(sessionId)}>
              {t('sftp.qClear')}
            </QueueButton>
          )}
        </span>
      </div>
      {queue.jobs.map((job) => (
        <TransferRow key={job.id} job={job} now={now} />
      ))}
      {queue.hidden > 0 && <div className="text-subtle py-0.5 text-[11px]">{t('sftp.qHidden', { n: queue.hidden })}</div>}
    </div>
  )
}

const STATUS_TONE: Record<TransferJobStatus, string> = {
  running: 'text-warning',
  waiting: 'text-warning',
  queued: 'text-subtle',
  done: 'text-success',
  error: 'text-danger'
}

function TransferRow({ job, now }: { readonly job: TransferJobDto; readonly now: number }) {
  const t = useT()
  const retryIn = job.retryAt ? Math.max(1, Math.ceil((job.retryAt - now) / 1000)) : 0
  let status: string
  if (job.status === 'done') status = t('sftp.done')
  else if (job.status === 'queued') status = t('sftp.qStatusQueued')
  else if (job.status === 'waiting') {
    status = t('sftp.qStatusWaiting', { s: retryIn, n: job.attempt + 1, max: job.maxAttempts })
  } else if (job.status === 'error') status = job.error ?? t('sftp.error')
  else status = `${formatSize(job.transferred)}/${formatSize(job.total)}`

  return (
    <div className="mb-1 flex items-center gap-2 text-[11px]">
      <span className={STATUS_TONE[job.status]}>{job.kind === 'download' ? '↓' : '↑'}</span>
      <span className="text-muted min-w-0 flex-1 truncate" title={job.label}>
        {job.label}
      </span>
      {job.status === 'running' && job.total > 0 && (
        <div className="bg-hover h-1 w-32 shrink-0 overflow-hidden rounded">
          <div
            className="bg-accent-hover h-full"
            style={{ width: `${Math.min(100, (job.transferred / job.total) * 100)}%` }}
          />
        </div>
      )}
      <span
        className={`max-w-[45%] shrink-0 truncate text-right ${job.status === 'error' ? 'text-danger' : 'text-subtle'}`}
        title={job.error ?? status}
      >
        {status}
      </span>
      {job.status === 'error' && (
        <QueueButton title={t('sftp.qRetry')} onClick={() => void window.infra.sftp.queueRetry(job.id)}>
          ↻
        </QueueButton>
      )}
      {/* mục đang truyền không có nút bỏ: ssh2 không huỷ được giữa chừng */}
      {job.status !== 'running' && (
        <QueueButton title={t('sftp.qRemove')} onClick={() => void window.infra.sftp.queueRemove(job.id)}>
          ✕
        </QueueButton>
      )}
    </div>
  )
}

function QueueButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content shrink-0 rounded border px-1.5 text-[10px] leading-4"
    />
  )
}
