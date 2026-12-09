import { useT } from '../i18n'
import { PANE_FRAMES, PANE_LAYOUTS, useSettingsStore, type PaneFrame, type TermCursor } from '../stores/settings'
import { LayoutGlyph } from './LayoutGlyph'
import { MonGlyph } from './MonitorGlyphs'
import { RadioDot, RangeRow, SettingsCard, Switch, choiceCls } from './SettingsParts'
import { TermFontSection } from './TermFontSection'

/** Ảnh xem trước nhỏ cho từng kiểu khung pane trong picker. */
function FramePreview({ frame }: { readonly frame: PaneFrame }) {
  const mac = frame === 'mac'
  return (
    <div className={`border-edge-strong bg-app w-full overflow-hidden border ${mac ? 'rounded-lg' : 'rounded'}`}>
      <div className="bg-panel flex h-4 items-center gap-1 px-1.5">
        {mac ? (
          <>
            {/* Kiểu Mac: nút đóng tròn đỏ bên trái, khung bo góc */}
            <span className="bg-danger size-1.5 rounded-full" />
            <span className="text-subtle flex-1 text-center text-[7px] leading-none">web-01</span>
            <span className="bg-success size-1 rounded-full" />
          </>
        ) : (
          <>
            <span className="bg-success size-1.5 rounded-full" />
            <span className="text-subtle flex-1 truncate text-[7px] leading-none">web-01</span>
            <span className="text-subtle text-[7px] leading-none">✕</span>
          </>
        )}
      </div>
      <div className="h-4" />
    </div>
  )
}

/** Con trỏ terminal vẽ theo kiểu đang chọn (khối / gạch đứng / gạch dưới). */
function CursorMark({ kind }: { readonly kind: TermCursor }) {
  if (kind === 'bar') return <span className="bg-content inline-block h-[1.1em] w-[2px] align-text-bottom" />
  if (kind === 'underline') return <span className="border-content inline-block h-[1.1em] w-[1ch] border-b-2 align-text-bottom" />
  return <span className="bg-content/80 inline-block h-[1.1em] w-[1ch] align-text-bottom" />
}

/**
 * Terminal thu nhỏ dùng đúng font / cỡ chữ / giãn dòng / con trỏ / kiểu khung đang chọn, để đổi
 * thông số là thấy ngay. Nội dung là mẫu cố định (host mẫu), không đọc từ phiên thật nào.
 */
function TerminalPreview() {
  const { termFontFamily, termFontSize, termLineHeight, termCursor, paneFrame } = useSettingsStore()
  const mac = paneFrame === 'mac'
  const prompt = (
    <>
      <span className="text-success">deploy@app-01</span>
      <span className="text-muted">:</span>
      <span className="text-accent">~</span>
      <span className="text-muted">$ </span>
    </>
  )
  return (
    <div className={`border-edge-strong bg-app overflow-hidden border ${mac ? 'rounded-xl' : 'rounded-md'}`}>
      <div className="border-edge bg-panel flex h-8 items-center gap-2 border-b px-3 text-xs">
        {mac ? (
          <>
            <span className="flex gap-1.5">
              <span className="bg-danger size-2.5 rounded-full" />
              <span className="bg-warning size-2.5 rounded-full" />
              <span className="bg-success size-2.5 rounded-full" />
            </span>
            <span className="text-muted flex-1 text-center font-medium">app-01</span>
            <span className="w-10" />
          </>
        ) : (
          <>
            <span className="bg-success size-2 rounded-full" />
            <span className="text-muted flex-1 truncate font-medium">app-01</span>
            <span className="text-subtle">✕</span>
          </>
        )}
      </div>
      <div
        className="text-content overflow-hidden p-3 whitespace-pre"
        style={{ fontFamily: termFontFamily, fontSize: termFontSize, lineHeight: termLineHeight, height: '10rem' }}
      >
        <div>
          {prompt}uptime
        </div>
        <div className="text-muted"> 10:24:31 up 42 days,  load average: 0.12, 0.08, 0.05</div>
        <div>
          {prompt}ls -l
        </div>
        <div className="text-muted">drwxr-xr-x  5 deploy deploy 4096 app</div>
        <div className="text-muted">drwxr-xr-x  2 deploy deploy 4096 logs</div>
        <div className="text-muted">-rw-r--r--  1 deploy deploy  220 README.md</div>
        <div>
          {prompt}
          <CursorMark kind={termCursor} />
        </div>
      </div>
    </div>
  )
}

export function SettingsTerminal({ onOpenCursor }: { readonly onOpenCursor: () => void }) {
  const t = useT()
  const {
    termFontSize,
    termLineHeight,
    termCursor,
    termWebgl,
    paneLayout,
    paneFrame,
    setTermFontSize,
    setTermLineHeight,
    setTermCursor,
    setTermWebgl,
    setPaneLayout,
    setPaneFrame
  } = useSettingsStore()

  const cursorOptions: Array<{ value: TermCursor; label: string }> = [
    { value: 'block', label: t('settings.termCursorBlock') },
    { value: 'bar', label: t('settings.termCursorBar') },
    { value: 'underline', label: t('settings.termCursorUnderline') }
  ]

  return (
    // Bố cục gốc (2 cột ở trên, chia màn hình rộng hết hàng, rồi khung + hiệu năng, cuối là font),
    // chỉ thu khoảng cách để cả trang vừa một màn hình
    <div className="@container space-y-3">
      <div className="grid gap-3 @4xl:grid-cols-2">
        <SettingsCard glyph="type" title={t('settings.termDisplay')} sub={t('settings.termDisplaySub')}>
          <div className="space-y-2">
            <RangeRow
              label={t('settings.termFontSize')}
              display={`${termFontSize}px`}
              value={termFontSize}
              min={8}
              max={28}
              step={1}
              onChange={setTermFontSize}
            />
            <RangeRow
              label={t('settings.termLineHeight')}
              display={termLineHeight.toFixed(2)}
              value={termLineHeight}
              min={1}
              max={2}
              step={0.05}
              onChange={setTermLineHeight}
            />
            <div>
              <span className="text-muted mb-1.5 block text-xs font-medium">{t('settings.termCursor')}</span>
              <div className="grid grid-cols-3 gap-2">
                {cursorOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTermCursor(opt.value)}
                    aria-pressed={termCursor === opt.value}
                    className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs ${choiceCls(termCursor === opt.value)}`}
                  >
                    <span className="border-edge-strong bg-app grid h-6 w-7 shrink-0 place-items-center rounded border font-mono text-sm">
                      <span>
                        <CursorMark kind={opt.value} />
                      </span>
                    </span>
                    <span className="min-w-0 truncate">{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </SettingsCard>

        <SettingsCard glyph="term" title={t('settings.termPreview')} sub={t('settings.termPreviewSub')}>
          <TerminalPreview />
        </SettingsCard>
      </div>

      <SettingsCard glyph="grid" title={t('settings.termLayout')} sub={t('settings.termLayoutHint')}>
        <div className="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-5">
          {PANE_LAYOUTS.map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setPaneLayout(l)}
              aria-pressed={paneLayout === l}
              className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] ${choiceCls(paneLayout === l)}`}
            >
              <LayoutGlyph kind={l} className="size-6" />
              <span className="text-center leading-tight">{t(`tabs.layout.${l}`)}</span>
            </button>
          ))}
        </div>
      </SettingsCard>

      <div className="grid gap-3 @3xl:grid-cols-2">
        <SettingsCard glyph="layers" title={t('settings.paneFrame')} sub={t('settings.paneFrameHint')}>
          <div className="grid grid-cols-2 gap-2">
            {PANE_FRAMES.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setPaneFrame(f)}
                aria-pressed={paneFrame === f}
                className={`flex flex-col gap-1.5 rounded-lg border p-2 text-xs ${choiceCls(paneFrame === f)}`}
              >
                <FramePreview frame={f} />
                <span className="flex items-center justify-between gap-1">
                  <span className="truncate">{t(`settings.paneFrame.${f}`)}</span>
                  <RadioDot on={paneFrame === f} />
                </span>
              </button>
            ))}
          </div>
        </SettingsCard>

        <div className="space-y-3">
          <SettingsCard
            glyph="bolt"
            title={t('settings.termWebgl')}
            sub={t('settings.termWebglHint')}
            extra={<Switch checked={termWebgl} onChange={setTermWebgl} label={t('settings.termWebgl')} />}
          />
          {/* Con trỏ chuột của cả app đã có mục riêng — ở đây chỉ chỉ đường sang, không lặp lại cài đặt */}
          <SettingsCard
            glyph="mouse"
            title={t('settings.cursorMouse')}
            sub={t('settings.termMouseSub')}
            extra={
              <button
                type="button"
                onClick={onOpenCursor}
                className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-xs"
              >
                {t('settings.termMouseOpen')}
                <MonGlyph id="chevron" size={12} />
              </button>
            }
          />
        </div>
      </div>

      <SettingsCard glyph="type" title={t('settings.termFont')}>
        <TermFontSection bare />
      </SettingsCard>
    </div>
  )
}
