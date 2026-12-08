import { useCallback, useEffect, useState } from 'react'
import { archiveFormatOf, type FileEntryDto } from '@infra/shared'
import { formatSize, formatTime, joinPath, parentPath } from '../../lib/paths'
import { errorMessage, useToastsStore } from '../../stores/toasts'
import { ConfirmModal } from '../../components/ui'
import { useT } from '../../i18n'

/** Adapter trừu tượng hoá local FS vs SFTP để FilePane dùng chung. */
export interface PaneAdapter {
  initialPath(): Promise<string>
  list(path: string): Promise<FileEntryDto[]>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  delete(path: string, isDir: boolean): Promise<void>
  chmod?(path: string, mode: string): Promise<void>
  /** Mở file bằng editor local, auto-upload khi đổi (chỉ SFTP). */
  edit?(path: string): Promise<void>
  /** Nén một mục trong `dir` thành .tar.gz ngay trên server; trả tên file vừa tạo (chỉ SFTP). */
  compress?(dir: string, name: string): Promise<string>
  /** Giải một file nén trong `dir` vào thư mục mới; trả tên thư mục vừa tạo (chỉ SFTP). */
  extract?(dir: string, name: string): Promise<string>
}

export interface PaneState {
  path: string
  entries: FileEntryDto[]
  selected: FileEntryDto | null
  navigate: (to: string) => Promise<void>
  refresh: () => Promise<void>
  setSelected: (entry: FileEntryDto | null) => void
}

type PromptMode = { kind: 'mkdir' } | { kind: 'rename'; entry: FileEntryDto } | { kind: 'chmod'; entry: FileEntryDto }

export function usePane(adapter: PaneAdapter): PaneState {
  const [path, setPath] = useState('')
  const [entries, setEntries] = useState<FileEntryDto[]>([])
  const [selected, setSelected] = useState<FileEntryDto | null>(null)

  const navigate = useCallback(
    async (to: string) => {
      try {
        const list = await adapter.list(to)
        list.sort((a, b) => {
          if ((a.kind === 'dir') !== (b.kind === 'dir')) return a.kind === 'dir' ? -1 : 1
          return a.name.localeCompare(b.name)
        })
        setPath(to)
        setEntries(list)
        setSelected(null)
      } catch (error) {
        useToastsStore.getState().push(errorMessage(error))
      }
    },
    [adapter]
  )

  const refresh = useCallback(() => navigate(path), [navigate, path])

  useEffect(() => {
    void adapter.initialPath().then(navigate)
    // chỉ chạy 1 lần khi mount
  }, [adapter, navigate])

  return { path, entries, selected, navigate, refresh, setSelected }
}

export function FilePane({
  title,
  adapter,
  pane
}: {
  title: string
  adapter: PaneAdapter
  pane: PaneState
}) {
  const t = useT()
  const [pathInput, setPathInput] = useState(pane.path)
  const [prompt, setPrompt] = useState<PromptMode | null>(null)
  const [promptValue, setPromptValue] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<FileEntryDto | null>(null)

  /** Câu "Đang nén…/Đang giải nén…" khi một lệnh đang chạy trên server; null = rảnh. */
  const [archiveBusy, setArchiveBusy] = useState<string | null>(null)

  /**
   * Nén / giải nén chạy trên server nên có thể lâu: khoá hai nút trong lúc chờ và hiện đang làm
   * gì, xong thì refresh + báo tên vừa tạo (tên có thể mang đuôi -2 nếu trùng, nên phải nói ra).
   */
  const runArchive = (kind: 'compress' | 'extract', entry: FileEntryDto): void => {
    const action = kind === 'compress' ? adapter.compress : adapter.extract
    if (!action || archiveBusy) return
    setArchiveBusy(t(kind === 'compress' ? 'sftp.compressing' : 'sftp.extracting', { name: entry.name }))
    void action(pane.path, entry.name)
      .then((created) => {
        useToastsStore.getState().push(t('sftp.archiveCreated', { name: created }))
        return pane.refresh()
      })
      .catch((error) => {
        useToastsStore.getState().push(errorMessage(error))
        // giải nén hỏng giữa chừng vẫn để lại thư mục dở — refresh để user thấy và tự dọn
        return pane.refresh()
      })
      .finally(() => setArchiveBusy(null))
  }

  const doDelete = (entry: FileEntryDto): void => {
    void adapter
      .delete(joinPath(pane.path, entry.name), entry.kind === 'dir')
      .then(() => pane.refresh())
      .catch((error) => useToastsStore.getState().push(errorMessage(error)))
  }

  useEffect(() => setPathInput(pane.path), [pane.path])

  const submitPrompt = async (): Promise<void> => {
    if (!prompt || !promptValue.trim()) return setPrompt(null)
    const value = promptValue.trim()
    try {
      if (prompt.kind === 'mkdir') {
        await adapter.mkdir(joinPath(pane.path, value))
      } else if (prompt.kind === 'rename') {
        await adapter.rename(joinPath(pane.path, prompt.entry.name), joinPath(pane.path, value))
      } else if (prompt.kind === 'chmod' && adapter.chmod) {
        await adapter.chmod(joinPath(pane.path, prompt.entry.name), value)
      }
      setPrompt(null)
      setPromptValue('')
      await pane.refresh()
    } catch (error) {
      useToastsStore.getState().push(errorMessage(error))
    }
  }

  const iconFor = (entry: FileEntryDto): string => (entry.kind === 'dir' ? '📁' : entry.kind === 'symlink' ? '🔗' : '📄')

  return (
    <div className="flex min-w-0 flex-1 flex-col border border-edge bg-panel">
      <div className="flex items-center gap-1 border-b border-edge px-2 py-1.5">
        <span className="mr-1 text-[10px] font-semibold tracking-wider text-subtle uppercase">{title}</span>
        <input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void pane.navigate(pathInput.trim())
          }}
          className="ui-field min-w-0 flex-1 rounded border border-edge bg-input px-2 py-0.5 font-mono text-[11px] text-content outline-none focus:border-accent"
        />
        <PaneButton title={t('sftp.up')} onClick={() => void pane.navigate(parentPath(pane.path))}>
          ↑
        </PaneButton>
        <PaneButton title={t('sftp.refresh')} onClick={() => void pane.refresh()}>
          ⟳
        </PaneButton>
        <PaneButton title={t('sftp.mkdir')} onClick={() => { setPrompt({ kind: 'mkdir' }); setPromptValue('') }}>
          +📁
        </PaneButton>
      </div>

      {prompt && (
        <div className="flex items-center gap-1.5 border-b border-edge bg-elevated/60 px-2 py-1.5">
          <span className="text-[11px] text-muted">
            {prompt.kind === 'mkdir' ? t('sftp.mkdirLabel') : prompt.kind === 'rename' ? t('sftp.renameLabel') : t('sftp.chmodLabel')}
          </span>
          <input
            autoFocus
            value={promptValue}
            onChange={(e) => setPromptValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitPrompt()
              if (e.key === 'Escape') setPrompt(null)
            }}
            className="ui-field min-w-0 flex-1 rounded border border-edge-strong bg-input px-2 py-0.5 text-[11px] text-content outline-none focus:border-accent"
          />
          <PaneButton title={t('sftp.ok')} onClick={() => void submitPrompt()}>✓</PaneButton>
          <PaneButton title={t('common.cancel')} onClick={() => setPrompt(null)}>✕</PaneButton>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        <table className="w-full text-left text-[11px]">
          <thead className="sticky top-0 bg-panel text-subtle">
            <tr>
              <th className="px-2 py-1 font-medium">{t('sftp.colName')}</th>
              <th className="w-20 px-2 py-1 text-right font-medium">{t('sftp.colSize')}</th>
              <th className="w-28 px-2 py-1 font-medium">{t('sftp.colMtime')}</th>
            </tr>
          </thead>
          <tbody>
            {pane.entries.map((entry) => {
              const isSelected = pane.selected?.name === entry.name
              return (
                <tr
                  key={entry.name}
                  className={`cursor-pointer select-none ${isSelected ? 'bg-accent-soft/40 text-content' : 'text-content hover:bg-hover/50'}`}
                  onClick={() => pane.setSelected(entry)}
                  onDoubleClick={() => {
                    if (entry.kind === 'dir') void pane.navigate(joinPath(pane.path, entry.name))
                  }}
                >
                  <td className="truncate px-2 py-1">
                    {iconFor(entry)} {entry.name}
                  </td>
                  <td className="px-2 py-1 text-right text-subtle">
                    {entry.kind === 'file' ? formatSize(entry.size) : ''}
                  </td>
                  <td className="px-2 py-1 text-subtle">{formatTime(entry.mtimeMs)}</td>
                </tr>
              )
            })}
            {pane.entries.length === 0 && (
              <tr>
                <td colSpan={3} className="px-2 py-6 text-center text-subtle">
                  {t('sftp.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-1 border-t border-edge px-2 py-1">
        <PaneButton
          title={t('sftp.rename')}
          disabled={!pane.selected}
          onClick={() => {
            if (pane.selected) {
              setPrompt({ kind: 'rename', entry: pane.selected })
              setPromptValue(pane.selected.name)
            }
          }}
        >
          {t('sftp.rename')}
        </PaneButton>
        <PaneButton
          title={t('common.delete')}
          disabled={!pane.selected}
          onClick={() => {
            // PHẢI confirm: phía Local là rm đệ quy không qua Recycle Bin — một misclick = mất cả thư mục
            if (pane.selected) setConfirmDelete(pane.selected)
          }}
        >
          {t('common.delete')}
        </PaneButton>
        {confirmDelete && (
          <ConfirmModal
            title={confirmDelete.kind === 'dir' ? t('sftp.deleteDir') : t('sftp.deleteFile')}
            message={
              confirmDelete.kind === 'dir'
                ? t('sftp.deleteMsgDir', { name: confirmDelete.name })
                : t('sftp.deleteMsgFile', { name: confirmDelete.name })
            }
            onConfirm={() => {
              doDelete(confirmDelete)
              setConfirmDelete(null)
            }}
            onCancel={() => setConfirmDelete(null)}
          />
        )}
        {adapter.chmod && (
          <PaneButton
            title={t('sftp.chmodTip')}
            disabled={!pane.selected}
            onClick={() => {
              if (pane.selected) {
                setPrompt({ kind: 'chmod', entry: pane.selected })
                setPromptValue(pane.selected.mode ?? '644')
              }
            }}
          >
            chmod
          </PaneButton>
        )}
        {adapter.edit && (
          <PaneButton
            title={t('sftp.editTip')}
            disabled={!pane.selected || pane.selected.kind !== 'file'}
            onClick={() => {
              if (pane.selected) {
                void adapter
                  .edit!(joinPath(pane.path, pane.selected.name))
                  .catch((error) => useToastsStore.getState().push(errorMessage(error)))
              }
            }}
          >
            {t('sftp.edit')}
          </PaneButton>
        )}
        {adapter.compress && (
          <PaneButton
            title={t('sftp.compressTip')}
            disabled={!pane.selected || archiveBusy !== null}
            onClick={() => {
              if (pane.selected) runArchive('compress', pane.selected)
            }}
          >
            {t('sftp.compress')}
          </PaneButton>
        )}
        {adapter.extract && (
          <PaneButton
            title={t('sftp.extractTip')}
            disabled={
              !pane.selected ||
              pane.selected.kind === 'dir' ||
              archiveFormatOf(pane.selected.name) === null ||
              archiveBusy !== null
            }
            onClick={() => {
              if (pane.selected) runArchive('extract', pane.selected)
            }}
          >
            {t('sftp.extract')}
          </PaneButton>
        )}
        {archiveBusy && <span className="text-warning ml-1 min-w-0 truncate text-[11px]">{archiveBusy}</span>}
      </div>
    </div>
  )
}

function PaneButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`ui-tbtn rounded border border-edge px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-content disabled:cursor-not-allowed disabled:opacity-40 ${props.className ?? ''}`}
    />
  )
}
