import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent
} from 'react'
import { useDataStore } from '../../stores/data'
import { useTabsStore, type AppTab, type Pane } from '../../stores/tabs'
import { useToastsStore } from '../../stores/toasts'
import { useUiStore } from '../../stores/ui'
import { useSettingsStore, PANE_LAYOUTS, type PaneLayout } from '../../stores/settings'
import { hostColor, paneHostId } from '../../lib/groupColor'
import { useT } from '../../i18n'
import { LayoutGlyph } from '../../components/LayoutGlyph'
import { TerminalPane } from './TerminalPane'
import { ConnectingScreen } from './ConnectingScreen'
import { TermGlyph } from './TermGlyph'

/** Màu của nút đang BẬT (Broadcast vàng, ghi log/ghi hình đỏ) — Neon dùng làm viền + quầng. */
function onTone(color: string): CSSProperties {
  return { ['--tone' as string]: color } as CSSProperties
}

function statusDot(status: string): string {
  if (status === 'connected') return 'bg-success'
  if (status === 'exited') return 'bg-danger'
  return 'bg-warning animate-pulse'
}

/** Vị trí (grid-column/grid-row) của 1 pane, undefined = để grid tự xếp. */
type PanePlace = { gridColumn?: string; gridRow?: string } | undefined

interface GridSpec {
  cols: number
  rows: number
  /** Đặt pane thứ i vào ô cụ thể (dùng cho layout main-*); undefined = auto-flow. */
  place: (i: number) => PanePlace
  /** Có kéo chỉnh được theo trục ngang/dọc không (main-* chỉ cho chỉnh tỷ lệ chính/phụ). */
  resizeCols: boolean
  resizeRows: boolean
  /** Tỷ lệ fr mặc định cho mỗi cột/hàng (reset khi đổi layout/số pane, double-click). */
  defCol: number[]
  defRow: number[]
}

/** Ô chính (main-*) rộng gấp ~1.8 lần phần phụ. */
const MAIN_FR = 1.8

/**
 * Tính bố cục lưới cho `count` pane theo `layout`.
 * `auto` giữ nguyên hành vi cũ (lưới vuông); các layout khác đặt ô tường minh.
 */
function gridSpec(layout: PaneLayout, count: number): GridSpec {
  const single: GridSpec = {
    cols: 1,
    rows: 1,
    place: () => undefined,
    resizeCols: false,
    resizeRows: false,
    defCol: [1],
    defRow: [1]
  }
  if (count <= 1) return single

  if (layout === 'columns') {
    return {
      cols: count,
      rows: 1,
      place: () => undefined,
      resizeCols: true,
      resizeRows: false,
      defCol: Array(count).fill(1),
      defRow: [1]
    }
  }
  if (layout === 'rows') {
    return {
      cols: 1,
      rows: count,
      place: () => undefined,
      resizeCols: false,
      resizeRows: true,
      defCol: [1],
      defRow: Array(count).fill(1)
    }
  }
  if (layout === 'main-left') {
    const side = count - 1
    return {
      cols: 2,
      rows: side,
      place: (i) =>
        i === 0 ? { gridColumn: '1', gridRow: '1 / -1' } : { gridColumn: '2', gridRow: String(i) },
      resizeCols: true, // kéo ranh giới chính/phụ
      resizeRows: false, // các pane phụ chia đều
      defCol: [MAIN_FR, 1],
      defRow: Array(side).fill(1)
    }
  }
  if (layout === 'main-top') {
    const side = count - 1
    return {
      cols: side,
      rows: 2,
      place: (i) =>
        i === 0 ? { gridColumn: '1 / -1', gridRow: '1' } : { gridColumn: String(i), gridRow: '2' },
      resizeCols: false,
      resizeRows: true,
      defCol: Array(side).fill(1),
      defRow: [MAIN_FR, 1]
    }
  }
  // 'auto' — lưới vuông tự động như cũ
  const cols = Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / cols)
  return {
    cols,
    rows,
    place: () => undefined,
    resizeCols: true,
    resizeRows: true,
    defCol: Array(cols).fill(1),
    defRow: Array(rows).fill(1)
  }
}

/** Render các pane của 1 tab terminal dạng lưới + thanh công cụ pane (split, broadcast, log). */
export function TerminalTabView({ tab, active }: { tab: AppTab; active: boolean }) {
  const t = useT()
  const {
    tabs,
    setActivePane,
    closePane,
    toggleBroadcast,
    mergeTabs,
    mergeTabsSelected,
    unmergeTab,
    movePane,
    setMainPane,
    swapPanes
  } = useTabsStore()
  // Màu group (production đỏ…) — sọc màu trên header pane theo host của pane
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  // Có ảnh nền: nền pane/grid trong suốt để lộ ảnh phía sau terminal
  const hasBackground = useSettingsStore((s) => s.backgroundImage !== null)
  const paneLayout = useSettingsStore((s) => s.paneLayout)
  const setPaneLayout = useSettingsStore((s) => s.setPaneLayout)
  const paneFrame = useSettingsStore((s) => s.paneFrame)
  const togglePalette = useUiStore((s) => s.togglePalette)
  const setModal = useUiStore((s) => s.setModal)
  const [logging, setLogging] = useState<Set<string>>(new Set())
  const [recording, setRecording] = useState<Set<string>>(new Set())
  // Dropdown chọn bố cục (chỉ mở được khi Split ON) — gắn cạnh nút Split, không chiếm chỗ toolbar
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false)
  // Menu Split (khi 1 pane): gộp tất cả / chọn tab để gộp
  const [splitMenuOpen, setSplitMenuOpen] = useState(false)
  const [mergeSel, setMergeSel] = useState<Set<string>>(new Set())
  // Menu ⋮ trên header pane (đổi vị trí / đặt làm chính) — fixed theo toạ độ nút để không bị
  // frame mac (overflow-hidden) cắt mất; lưu id pane + vị trí neo menu
  const [paneMenu, setPaneMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  // Kéo-thả đổi chỗ pane: id pane đang kéo + id pane sẽ nhận
  const [dragPaneId, setDragPaneId] = useState<string | null>(null)
  const [dropPaneId, setDropPaneId] = useState<string | null>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const count = tab.panes.length
  const spec = gridSpec(paneLayout, count)
  const multi = count > 1
  // Còn tab terminal khác để gộp vào tab này không (Split = gộp tab thành pane)
  const canMerge = tabs.filter((t) => t.kind === 'terminal').length > 1
  const activePane = tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0]
  // Các tab terminal có thể gộp (cho picker Split) — nhãn theo host pane đầu, kèm +n nếu đã có nhiều pane
  const termTabs = tabs.filter((tt) => tt.kind === 'terminal')
  const tabLabel = (tt: AppTab): string => {
    const base = tt.panes[0]?.title ?? 'terminal'
    return tt.panes.length > 1 ? `${base} +${tt.panes.length - 1}` : base
  }
  const openPaneMenu = (e: ReactMouseEvent, paneId: string): void => {
    e.stopPropagation()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setPaneMenu((cur) => (cur?.id === paneId ? null : { id: paneId, x: r.right, y: r.bottom }))
  }
  const endPaneDrag = (): void => {
    setDragPaneId(null)
    setDropPaneId(null)
  }
  const dropPane = (targetId: string): void => {
    if (dragPaneId && dragPaneId !== targetId) swapPanes(tab.id, dragPaneId, targetId)
    endPaneDrag()
  }
  const activeLogging = activePane ? logging.has(activePane.sessionId) : false
  const activeRecording = activePane ? recording.has(activePane.sessionId) : false

  // Nhận pane cụ thể: nút trên thanh công cụ dùng pane đang chọn, nút trên màn "đang kết nối"
  // dùng đúng pane của màn đó (split nhiều pane thì hai cái có thể khác nhau)
  const toggleLog = async (target: Pane | undefined = activePane): Promise<void> => {
    if (!target) return
    const state = await window.infra.terminal.toggleLog(target.sessionId, target.title)
    setLogging((prev) => {
      const next = new Set(prev)
      if (state.active) next.add(target.sessionId)
      else next.delete(target.sessionId)
      return next
    })
    useToastsStore.getState().push(state.active ? `Đang ghi log: ${state.filePath}` : 'Đã dừng ghi log', 'info')
  }

  const toggleRecord = async (target: Pane | undefined = activePane): Promise<void> => {
    if (!target) return
    const state = await window.infra.terminal.toggleRecord(target.sessionId, target.title)
    setRecording((prev) => {
      const next = new Set(prev)
      if (state.active) next.add(target.sessionId)
      else next.delete(target.sessionId)
      return next
    })
    useToastsStore.getState().push(
      state.active ? `Đang ghi hình (replay): ${state.filePath}` : 'Đã dừng ghi hình',
      'info'
    )
  }

  // ── Kéo chỉnh kích thước pane: tỷ lệ fr per cột/hàng, gutter đè lên ranh giới grid.
  // Kéo = đổi cặp track hai bên ranh giới; double-click = chia đều lại; xterm tự fit
  // nhờ ResizeObserver sẵn có. Reset khi số cột/hàng đổi (thêm/đóng pane).
  const gridRef = useRef<HTMLDivElement>(null)
  const [colFr, setColFr] = useState<number[]>(spec.defCol)
  const [rowFr, setRowFr] = useState<number[]>(spec.defRow)
  const [dragAxis, setDragAxis] = useState<'col' | 'row' | null>(null)
  // Reset tỷ lệ khi đổi layout hoặc số pane (thêm/đóng pane) — về mặc định của layout đó
  useEffect(() => {
    const s = gridSpec(paneLayout, count)
    setColFr(s.defCol)
    setRowFr(s.defRow)
  }, [paneLayout, count])

  // Đóng dropdown layout/Split khi bấm ra ngoài hoặc nhấn Esc (cùng anchor splitRef)
  useEffect(() => {
    if (!layoutMenuOpen && !splitMenuOpen) return
    const close = (): void => {
      setLayoutMenuOpen(false)
      setSplitMenuOpen(false)
    }
    const onDown = (e: MouseEvent): void => {
      if (splitRef.current && !splitRef.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [layoutMenuOpen, splitMenuOpen])

  const startDrag = (e: ReactMouseEvent, index: number, axis: 'col' | 'row'): void => {
    e.preventDefault()
    const rect = gridRef.current?.getBoundingClientRect()
    if (!rect) return
    const startPos = axis === 'col' ? e.clientX : e.clientY
    const sizePx = axis === 'col' ? rect.width : rect.height
    const startFr = axis === 'col' ? [...colFr] : [...rowFr]
    const total = startFr.reduce((a, b) => a + b, 0)
    const min = total * 0.12 // không cho pane bé hơn ~12% — vẫn đọc được nội dung
    const setFr = axis === 'col' ? setColFr : setRowFr
    setDragAxis(axis)
    const onMove = (ev: MouseEvent): void => {
      const raw = (((axis === 'col' ? ev.clientX : ev.clientY) - startPos) / sizePx) * total
      const delta = Math.max(-(startFr[index - 1]! - min), Math.min(startFr[index]! - min, raw))
      const next = [...startFr]
      next[index - 1] = startFr[index - 1]! + delta
      next[index] = startFr[index]! - delta
      setFr(next)
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setDragAxis(null)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const frTemplate = (fr: number[]): string => fr.map((f) => `minmax(0, ${f}fr)`).join(' ')
  /** Vị trí ranh giới thứ i (0-100%) theo tổng fr phía trước. */
  const cutPct = (fr: number[], i: number): number =>
    (fr.slice(0, i).reduce((a, b) => a + b, 0) / fr.reduce((a, b) => a + b, 0)) * 100

  return (
    <div className={`absolute inset-0 flex flex-col ${active ? '' : 'hidden'}`}>
      {/* Thanh công cụ chỉ hiện khi có nhiều pane hoặc để bật split/broadcast */}
      {/* `ui-termbar` / `ui-termbtn` / `ui-termframe`: Dark/Light giữ thanh 28px phẳng như cũ,
          Neon nới thanh, bo nút + quầng theo trạng thái và đóng khung vùng terminal (main.css). */}
      <div className="ui-termbar border-edge bg-panel flex h-7 shrink-0 items-center gap-2 border-b px-2 text-[11px]">
        {multi ? (
          // Split ON: nút gộp/tách + phần ▼ chọn bố cục, gộp thành 1 segmented control liền mạch
          <div ref={splitRef} className="relative flex items-center">
            <div className="ui-termseg border-accent bg-accent/15 text-accent flex items-stretch overflow-hidden rounded border">
              <button
                className="hover:bg-accent/25 flex items-center gap-1 px-1.5 py-0.5"
                title={t('tabs.splitTip')}
                onClick={() => unmergeTab(tab.id)}
              >
                <TermGlyph id="split" size={13} />
                {t('tabs.splitOn')}
              </button>
              <span className="bg-accent/40 w-px self-stretch" aria-hidden="true" />
              <button
                className="hover:bg-accent/25 flex items-center gap-0.5 px-1.5"
                title={t('settings.termLayout')}
                aria-expanded={layoutMenuOpen}
                onClick={() => setLayoutMenuOpen((v) => !v)}
              >
                <LayoutGlyph kind={paneLayout} className="size-3" />
                <span className="text-[7px] leading-none">▼</span>
              </button>
            </div>
            {layoutMenuOpen && (
              <div className="border-edge-strong bg-elevated absolute top-full left-0 z-30 mt-1 w-44 rounded border py-1 shadow-lg">
                {PANE_LAYOUTS.map((l) => (
                  <button
                    key={l}
                    onClick={() => {
                      setPaneLayout(l)
                      setLayoutMenuOpen(false)
                    }}
                    className={`flex w-full items-center gap-2 px-2 py-1.5 text-left ${
                      paneLayout === l ? 'text-accent bg-accent/10' : 'text-content hover:bg-hover'
                    }`}
                  >
                    <LayoutGlyph kind={l} className="size-4 shrink-0" />
                    <span className="flex-1">{t(`tabs.layout.${l}`)}</span>
                    {paneLayout === l && <span className="text-accent">✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          // Split (1 pane): mở menu chọn gộp tất cả HAY chọn lọc tab để gộp
          <div ref={splitRef} className="relative flex items-center">
            <button
              className="ui-termbtn border-edge-strong text-muted hover:bg-hover hover:text-content flex items-center gap-1 rounded border px-1.5 py-0.5 disabled:opacity-40"
              title={t('tabs.splitTip')}
              disabled={!canMerge}
              aria-expanded={splitMenuOpen}
              onClick={() => {
                setMergeSel(new Set())
                setSplitMenuOpen((v) => !v)
              }}
            >
              <TermGlyph id="split" size={13} />
              {t('tabs.split')}
              <span className="text-[7px] leading-none">▼</span>
            </button>
            {splitMenuOpen && (
              <div className="border-edge-strong bg-elevated absolute top-full left-0 z-30 mt-1 w-60 rounded border py-1 shadow-lg">
                <button
                  className="text-content hover:bg-hover w-full px-2 py-1.5 text-left"
                  onClick={() => {
                    mergeTabs(tab.id)
                    setSplitMenuOpen(false)
                  }}
                >
                  {t('tabs.mergeAll', { n: termTabs.length })}
                </button>
                <div className="border-edge my-1 border-t" />
                <div className="text-subtle px-2 pb-1 text-[10px]">{t('tabs.mergePick')}</div>
                <div className="max-h-52 overflow-y-auto">
                  {termTabs.map((tt) => {
                    const isSelf = tt.id === tab.id
                    return (
                      <label
                        key={tt.id}
                        className={`flex items-center gap-2 px-2 py-1 ${
                          isSelf ? 'text-subtle' : 'text-content hover:bg-hover cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelf || mergeSel.has(tt.id)}
                          disabled={isSelf}
                          onChange={(e) =>
                            setMergeSel((prev) => {
                              const next = new Set(prev)
                              if (e.target.checked) next.add(tt.id)
                              else next.delete(tt.id)
                              return next
                            })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {tabLabel(tt)}
                          {isSelf ? ` ${t('tabs.mergeThis')}` : ''}
                        </span>
                      </label>
                    )
                  })}
                </div>
                <div className="border-edge mt-1 border-t px-2 pt-1.5">
                  <button
                    className="bg-accent hover:bg-accent-hover w-full rounded px-2 py-1 text-white disabled:opacity-40"
                    disabled={mergeSel.size === 0}
                    onClick={() => {
                      mergeTabsSelected(tab.id, [...mergeSel])
                      setSplitMenuOpen(false)
                    }}
                  >
                    {t('tabs.mergeSelected', { n: mergeSel.size + 1 })}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <button
          className={`ui-termbtn flex items-center gap-1 rounded border px-1.5 py-0.5 ${
            tab.broadcast
              ? 'border-warning bg-warning/15 text-warning'
              : 'border-edge-strong text-muted hover:bg-hover hover:text-content'
          }`}
          aria-pressed={tab.broadcast}
          style={tab.broadcast ? onTone('var(--c-warning)') : undefined}
          title={t('tabs.broadcastTip')}
          onClick={() => toggleBroadcast(tab.id)}
        >
          <TermGlyph id="broadcast" size={13} />
          {tab.broadcast ? t('tabs.broadcastOn') : t('tabs.broadcastOff')}
        </button>
        <button
          className={`ui-termbtn flex items-center gap-1 rounded border px-1.5 py-0.5 ${
            activeLogging
              ? 'border-danger bg-danger/15 text-danger'
              : 'border-edge-strong text-muted hover:bg-hover hover:text-content'
          }`}
          aria-pressed={activeLogging}
          style={activeLogging ? onTone('var(--c-danger)') : undefined}
          title={t('tabs.logTip')}
          onClick={() => void toggleLog()}
        >
          <TermGlyph id="log" size={13} />
          {activeLogging ? t('tabs.logging') : t('tabs.log')}
        </button>
        <button
          className={`ui-termbtn flex items-center gap-1 rounded border px-1.5 py-0.5 ${
            activeRecording
              ? 'border-danger bg-danger/15 text-danger'
              : 'border-edge-strong text-muted hover:bg-hover hover:text-content'
          }`}
          aria-pressed={activeRecording}
          style={activeRecording ? onTone('var(--c-danger)') : undefined}
          title={t('tabs.recordTip')}
          onClick={() => void toggleRecord()}
        >
          <TermGlyph id="record" size={13} />
          {activeRecording ? t('tabs.recording') : t('tabs.record')}
        </button>
        {multi && <span className="text-subtle">{t('tabs.panes', { n: count })}</span>}
        {tab.broadcast && multi && (
          <span className="text-warning">{t('tabs.broadcastHint', { n: count })}</span>
        )}
        {/* Nút mở Command Palette — nhiều người không biết tổ hợp Ctrl+Shift+P */}
        <button
          className="ui-termbtn border-edge-strong text-muted hover:bg-hover hover:text-content ml-auto flex items-center gap-1 rounded border px-1.5 py-0.5"
          title={t('tabs.commandPalette')}
          onClick={() => togglePalette()}
        >
          <TermGlyph id="prompt" size={13} />
          {t('tabs.commandPaletteLabel')}
        </button>
        <button
          className="ui-termbtn border-edge-strong text-muted hover:bg-hover hover:text-content flex items-center rounded border px-1.5 py-0.5"
          title={t('settings.title')}
          aria-label={t('settings.title')}
          onClick={() => setModal('settings')}
        >
          <TermGlyph id="gear" size={13} />
        </button>
      </div>

      <div
        ref={gridRef}
        className={`ui-termframe relative grid min-h-0 flex-1 ${paneFrame === 'mac' ? 'gap-1' : 'gap-px'} ${hasBackground ? '' : 'bg-edge'}`}
        style={{
          gridTemplateColumns: frTemplate(colFr),
          gridTemplateRows: frTemplate(rowFr)
        }}
      >
        {tab.panes.map((pane, i) => {
          const isActive = pane.id === tab.activePaneId
          // Màu group (production đỏ…) — sọc trái trên header pane khi split nhiều host
          const color = hostColor(paneHostId(pane), hosts, groups)
          const isDropTarget = dropPaneId === pane.id && dragPaneId !== null && dragPaneId !== pane.id
          /**
           * Chỉ HEADER kéo được, không phải cả pane: thân pane là xterm, cho `draggable` ở đó là
           * mất luôn khả năng bôi đen chọn chữ trong terminal.
           */
          const dragHandle = {
            draggable: true,
            title: t('tabs.paneDragTip'),
            onDragStart: (e: ReactDragEvent) => {
              setDragPaneId(pane.id)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', pane.id)
            },
            // Thả ra ngoài lưới / bấm Esc giữa chừng thì `drop` không chạy — thiếu dọn ở đây là
            // viền đích kẹt lại trên màn hình
            onDragEnd: endPaneDrag
          }
          return (
            <div
              key={pane.id}
              style={spec.place(i)}
              className={`relative flex min-h-0 min-w-0 flex-col ${hasBackground ? '' : 'bg-app'} ${
                multi && paneFrame === 'mac' ? 'overflow-hidden rounded-lg' : ''
              } ${
                isDropTarget
                  ? 'ring-accent ring-2 ring-inset'
                  : multi && isActive
                    ? 'ring-accent/70 ring-1 ring-inset'
                    : ''
              }`}
              onMouseDownCapture={() => setActivePane(tab.id, pane.id)}
              // Thả được vào BẤT KỲ chỗ nào của pane đích (kể cả thân terminal) — đích to thì
              // không phải ngắm vào dải header cao 20px
              onDragOver={(e) => {
                if (!dragPaneId || dragPaneId === pane.id) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setDropPaneId((prev) => (prev === pane.id ? prev : pane.id))
              }}
              onDrop={(e) => {
                e.preventDefault()
                dropPane(pane.id)
              }}
            >
              {multi && paneFrame === 'bar' && (
                <div
                  {...dragHandle}
                  className={`flex h-5 shrink-0 cursor-grab items-center gap-1.5 px-2 text-[10px] active:cursor-grabbing ${
                    isActive ? 'bg-hover text-content' : 'bg-panel text-subtle'
                  } ${dragPaneId === pane.id ? 'opacity-50' : ''}`}
                  style={color ? { boxShadow: `inset 3px 0 0 ${color}` } : undefined}
                >
                  <span className={`size-1.5 shrink-0 rounded-full ${statusDot(pane.status)}`} />
                  <span className="min-w-0 flex-1 truncate" title={pane.subtitle ?? pane.title}>
                    {pane.title}
                  </span>
                  <button
                    className="text-subtle hover:bg-edge-strong hover:text-content rounded px-1 leading-none"
                    title={t('tabs.paneMenu')}
                    onClick={(e) => openPaneMenu(e, pane.id)}
                  >
                    ⋮
                  </button>
                  <button
                    className="text-subtle hover:bg-edge-strong hover:text-content rounded px-1 leading-none"
                    title={t('tabs.closePane')}
                    onClick={(e) => {
                      e.stopPropagation()
                      closePane(tab.id, pane.id)
                    }}
                  >
                    ✕
                  </button>
                </div>
              )}
              {multi && paneFrame === 'mac' && (
                <div
                  {...dragHandle}
                  className={`flex h-5 shrink-0 cursor-grab items-center gap-2 px-2 text-[10px] active:cursor-grabbing ${
                    isActive ? 'bg-hover text-content' : 'bg-panel text-subtle'
                  } ${dragPaneId === pane.id ? 'opacity-50' : ''}`}
                  style={color ? { boxShadow: `inset 0 2px 0 ${color}` } : undefined}
                >
                  {/* Nút đóng kiểu macOS: chấm tròn đỏ, hover hiện ✕ */}
                  <button
                    className="group/close bg-danger grid size-3 shrink-0 place-items-center rounded-full text-[7px] leading-none text-white/85"
                    title={t('tabs.closePane')}
                    onClick={(e) => {
                      e.stopPropagation()
                      closePane(tab.id, pane.id)
                    }}
                  >
                    <span className="opacity-0 group-hover/close:opacity-100">✕</span>
                  </button>
                  <span className="min-w-0 flex-1 truncate text-center" title={pane.subtitle ?? pane.title}>
                    {pane.title}
                  </span>
                  <button
                    className="text-subtle hover:bg-edge-strong hover:text-content rounded px-1 leading-none"
                    title={t('tabs.paneMenu')}
                    onClick={(e) => openPaneMenu(e, pane.id)}
                  >
                    ⋮
                  </button>
                  {/* Chấm trạng thái nhỏ bên phải để vẫn biết đang kết nối/rớt */}
                  <span className={`size-1.5 shrink-0 rounded-full ${statusDot(pane.status)}`} />
                </div>
              )}
              <div className="relative min-h-0 flex-1">
                <TerminalPane tabId={tab.id} pane={pane} paneActive={isActive} tabVisible={active} slot={i} />
                {pane.status === 'connecting' && (
                  <ConnectingScreen
                    pane={pane}
                    logging={logging.has(pane.sessionId)}
                    recording={recording.has(pane.sessionId)}
                    onToggleLog={() => void toggleLog(pane)}
                    onToggleRecord={() => void toggleRecord(pane)}
                    onCancel={() => closePane(tab.id, pane.id)}
                  />
                )}
              </div>
            </div>
          )
        })}

        {/* Gutter kéo chỉnh kích thước — con absolute của grid nên KHÔNG chiếm ô grid.
            Layout main-* chỉ cho kéo tỷ lệ chính/phụ nên gate theo resizeCols/resizeRows. */}
        {spec.resizeCols &&
          colFr.slice(1).map((_, idx) => (
            <div
              key={`gutter-col-${idx + 1}`}
              className="hover:bg-accent/50 absolute top-0 bottom-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize"
              style={{ left: `${cutPct(colFr, idx + 1)}%` }}
              title={t('tabs.dragResize')}
              onMouseDown={(e) => startDrag(e, idx + 1, 'col')}
              onDoubleClick={() => setColFr(spec.defCol)}
            />
          ))}
        {spec.resizeRows &&
          rowFr.slice(1).map((_, idx) => (
            <div
              key={`gutter-row-${idx + 1}`}
              className="hover:bg-accent/50 absolute right-0 left-0 z-10 h-1.5 -translate-y-1/2 cursor-row-resize"
              style={{ top: `${cutPct(rowFr, idx + 1)}%` }}
              title={t('tabs.dragResize')}
              onMouseDown={(e) => startDrag(e, idx + 1, 'row')}
              onDoubleClick={() => setRowFr(spec.defRow)}
            />
          ))}
        {/* Đang kéo: phủ toàn grid để xterm không nuốt mousemove/không bôi đen text */}
        {dragAxis && (
          <div
            className={`absolute inset-0 z-20 ${dragAxis === 'col' ? 'cursor-col-resize' : 'cursor-row-resize'}`}
          />
        )}
      </div>

      {/* Menu ⋮ của pane: đổi vị trí / đặt làm cửa sổ chính. fixed theo toạ độ nút + backdrop đóng */}
      {paneMenu &&
        (() => {
          const idx = tab.panes.findIndex((p) => p.id === paneMenu.id)
          if (idx < 0) return null
          const close = (): void => setPaneMenu(null)
          return (
            <>
              <div className="fixed inset-0 z-40" onMouseDown={close} />
              <div
                className="border-edge-strong bg-elevated fixed z-50 w-48 -translate-x-full rounded border py-1 text-[11px] shadow-lg"
                style={{ left: paneMenu.x, top: paneMenu.y + 2 }}
              >
                <button
                  className="text-content hover:bg-hover flex w-full items-center gap-2 px-2 py-1.5 text-left disabled:opacity-40"
                  disabled={idx === 0}
                  onClick={() => {
                    setMainPane(tab.id, paneMenu.id)
                    close()
                  }}
                >
                  ★ {t('tabs.makeMain')}
                </button>
                <button
                  className="text-content hover:bg-hover flex w-full items-center gap-2 px-2 py-1.5 text-left disabled:opacity-40"
                  disabled={idx === 0}
                  onClick={() => {
                    movePane(tab.id, paneMenu.id, -1)
                    close()
                  }}
                >
                  ◀ {t('tabs.moveLeft')}
                </button>
                <button
                  className="text-content hover:bg-hover flex w-full items-center gap-2 px-2 py-1.5 text-left disabled:opacity-40"
                  disabled={idx === count - 1}
                  onClick={() => {
                    movePane(tab.id, paneMenu.id, 1)
                    close()
                  }}
                >
                  ▶ {t('tabs.moveRight')}
                </button>
              </div>
            </>
          )
        })()}
    </div>
  )
}
