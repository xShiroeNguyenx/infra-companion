import { useRef, useState } from 'react'
import { useT } from '../i18n'
import { useSettingsStore, type BgFit, type BgPosition } from '../stores/settings'
import { useToastsStore } from '../stores/toasts'
import { MonGlyph } from './MonitorGlyphs'
import { RangeRow, SettingsCard, choiceCls } from './SettingsParts'
import { TextInput } from './ui'

/** Cạnh tối đa khi nén ảnh nền — đủ nét cho màn 4K, đủ nhỏ để vừa localStorage. */
const MAX_DIM = 2560
const JPEG_QUALITY = 0.82
/** Bản xem trước rộng cỡ 1/3 cửa sổ thật → độ mờ thu nhỏ theo cùng tỉ lệ cho giống. */
const PREVIEW_BLUR_SCALE = 0.35

/** Downscale 1 ảnh (cho qua src data/blob URL) về data URL JPEG gọn nhẹ. */
function downscaleSrc(src: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onerror = () => reject(new Error('decode failed'))
    img.onload = () => {
      const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height))
      const w = Math.max(1, Math.round(img.width * scale))
      const h = Math.max(1, Math.round(img.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('no 2d context'))
        return
      }
      ctx.drawImage(img, 0, 0, w, h)
      resolve(canvas.toDataURL('image/jpeg', JPEG_QUALITY))
    }
    img.src = src
  })
}

/** Đọc + downscale ảnh từ file local về data URL JPEG (giữ localStorage gọn, ~<1.5MB). */
function downscaleToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read failed'))
    reader.onload = () => downscaleSrc(reader.result as string).then(resolve, reject)
    reader.readAsDataURL(file)
  })
}

/** Ô của lưới vị trí 3×3: chỉ 5 ô có vị trí thật, 4 góc để trống. */
const POS_GRID: Array<BgPosition | null> = [null, 'top', null, 'left', 'center', 'right', null, 'bottom', null]

export function SettingsBackground() {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const {
    backgroundImage,
    backgroundOpacity,
    backgroundBlur,
    backgroundPosition,
    backgroundFit,
    setBackgroundImage,
    setBackgroundOpacity,
    setBackgroundBlur,
    setBackgroundPosition,
    setBackgroundFit
  } = useSettingsStore()
  const fileRef = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<'file' | 'url'>('file')
  const [bgUrl, setBgUrl] = useState('')
  const [fetchingUrl, setFetchingUrl] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const posLabel: Record<BgPosition, string> = {
    center: t('settings.bgPosCenter'),
    left: t('settings.bgPosLeft'),
    right: t('settings.bgPosRight'),
    top: t('settings.bgPosTop'),
    bottom: t('settings.bgPosBottom')
  }
  const fitOptions: Array<{ value: BgFit; label: string; desc: string }> = [
    { value: 'cover', label: t('settings.bgFitCover'), desc: t('settings.bgFitCoverDesc') },
    { value: 'contain', label: t('settings.bgFitContain'), desc: t('settings.bgFitContainDesc') }
  ]

  const onPickFile = async (file: File | undefined): Promise<void> => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      push(t('settings.bgError'))
      return
    }
    try {
      const dataUrl = await downscaleToDataUrl(file)
      if (!setBackgroundImage(dataUrl)) push(t('settings.bgTooLarge'))
    } catch {
      push(t('settings.bgError'))
    }
  }

  const onAddUrl = async (): Promise<void> => {
    const url = bgUrl.trim()
    if (!url || fetchingUrl) return
    setFetchingUrl(true)
    try {
      const raw = await window.infra.net.fetchImage(url) // tải ở main → tránh CORS
      const dataUrl = await downscaleSrc(raw) // nén lại như ảnh local
      if (setBackgroundImage(dataUrl)) setBgUrl('')
      else push(t('settings.bgTooLarge'))
    } catch {
      push(t('settings.bgUrlError'))
    } finally {
      setFetchingUrl(false)
    }
  }

  const disabled = !backgroundImage

  return (
    <div className="@container">
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void onPickFile(e.target.files?.[0])
          e.target.value = '' // cho chọn lại cùng file
        }}
      />
      <div className="grid gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="min-w-0 space-y-4">
          <SettingsCard glyph="image" title={t('settings.bgSource')} sub={t('settings.bgHint')}>
            <div className="border-edge bg-app/40 mb-3 grid grid-cols-2 gap-1 rounded-lg border p-1" role="tablist">
              {(['file', 'url'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={source === s}
                  onClick={() => setSource(s)}
                  className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium ${
                    source === s ? 'bg-accent-soft/60 text-content' : 'text-muted hover:text-content'
                  }`}
                >
                  <MonGlyph id={s === 'file' ? 'folder' : 'link'} size={14} />
                  {s === 'file' ? t('settings.bgSourceFile') : t('settings.bgSourceUrl')}
                </button>
              ))}
            </div>

            {source === 'file' ? (
              // Thả ảnh thẳng vào ô cũng được — cùng đường nén như khi chọn bằng hộp thoại
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOver(false)
                  void onPickFile(e.dataTransfer.files[0])
                }}
                className={`flex w-full flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
                  dragOver ? 'border-accent bg-accent-soft/40' : 'border-edge-strong hover:border-accent/60 hover:bg-hover'
                }`}
              >
                <MonGlyph id="download" size={22} className="text-accent" />
                <span className="text-content text-sm font-medium">{backgroundImage ? t('settings.bgChange') : t('settings.bgChoose')}</span>
                <span className="text-subtle text-[11px]">{t('settings.bgDropHint')}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <TextInput
                  type="url"
                  value={bgUrl}
                  placeholder={t('settings.bgUrlPlaceholder')}
                  disabled={fetchingUrl}
                  onChange={(e) => setBgUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void onAddUrl()
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => void onAddUrl()}
                  disabled={fetchingUrl || !bgUrl.trim()}
                  className="ui-tbtn border-edge text-muted hover:bg-hover shrink-0 rounded border px-3 py-2 text-sm disabled:opacity-50"
                >
                  {fetchingUrl ? t('settings.bgUrlLoading') : t('settings.bgUrlAdd')}
                </button>
              </div>
            )}

            <div className="border-edge bg-app/40 mt-3 flex items-center gap-3 rounded-lg border p-2">
              {backgroundImage ? (
                <span
                  className="border-edge-strong h-12 w-20 shrink-0 rounded-md border bg-cover bg-center"
                  style={{ backgroundImage: `url(${backgroundImage})` }}
                />
              ) : (
                <span className="border-edge-strong text-subtle grid h-12 w-20 shrink-0 place-items-center rounded-md border border-dashed">
                  <MonGlyph id="image" size={18} />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="text-content block text-sm font-medium">
                  {backgroundImage ? t('settings.bgCurrent') : t('settings.bgNone')}
                </span>
                <span className="text-subtle block text-[11px]">
                  {backgroundImage ? t('settings.bgCurrentSub') : t('settings.bgNoneSub')}
                </span>
              </span>
              {backgroundImage && (
                <button
                  type="button"
                  onClick={() => setBackgroundImage(null)}
                  title={t('settings.bgRemove')}
                  className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-danger flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs"
                >
                  <MonGlyph id="trash" size={13} />
                  {t('settings.bgRemove')}
                </button>
              )}
            </div>
          </SettingsCard>

          {/* Các chỉnh sửa chỉ có nghĩa khi đã có ảnh — vẫn hiện (mờ đi) để user biết có những gì */}
          <SettingsCard glyph="layers" title={t('settings.bgDisplay')} sub={disabled ? t('settings.bgDisplayNeedImage') : undefined}>
            <fieldset disabled={disabled} className={`space-y-4 ${disabled ? 'opacity-50' : ''}`}>
              <div>
                <span className="text-muted mb-1.5 block text-xs font-medium">{t('settings.bgFit')}</span>
                <div className="grid grid-cols-2 gap-2">
                  {fitOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setBackgroundFit(opt.value)}
                      aria-pressed={backgroundFit === opt.value}
                      className={`flex items-center gap-2.5 rounded-lg border p-2 text-left ${choiceCls(backgroundFit === opt.value)}`}
                    >
                      <span aria-hidden className="border-edge-strong bg-app grid h-8 w-11 shrink-0 place-items-center overflow-hidden rounded border">
                        <span
                          className={`from-accent/70 to-accent-soft rounded-sm bg-linear-to-br ${
                            opt.value === 'cover' ? 'h-full w-full' : 'h-4 w-7'
                          }`}
                        />
                      </span>
                      <span className="min-w-0">
                        <span className="text-content block text-xs font-medium">{opt.label}</span>
                        <span className="text-subtle block truncate text-[10px]">{opt.desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-start gap-4">
                <div>
                  <span className="text-muted mb-1.5 block text-xs font-medium">{t('settings.bgPosition')}</span>
                  <div className="border-edge bg-app/40 grid w-fit grid-cols-3 gap-1 rounded-lg border p-1">
                    {POS_GRID.map((pos, i) =>
                      pos ? (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => setBackgroundPosition(pos)}
                          aria-pressed={backgroundPosition === pos}
                          title={posLabel[pos]}
                          aria-label={posLabel[pos]}
                          className={`grid size-8 place-items-center rounded-md border ${choiceCls(backgroundPosition === pos)}`}
                        >
                          <span className={`size-2 rounded-full ${backgroundPosition === pos ? 'bg-accent' : 'bg-edge-strong'}`} />
                        </button>
                      ) : (
                        <span key={`e${i}`} className="size-8" />
                      )
                    )}
                  </div>
                  <span className="text-content mt-1 block text-center text-[11px]">{posLabel[backgroundPosition]}</span>
                </div>
                <div className="min-w-0 flex-1 space-y-4">
                  <RangeRow
                    label={t('settings.bgOpacity')}
                    display={`${Math.round(backgroundOpacity * 100)}%`}
                    value={Math.round(backgroundOpacity * 100)}
                    min={5}
                    max={100}
                    step={5}
                    onChange={(v) => setBackgroundOpacity(v / 100)}
                  />
                  <RangeRow
                    label={t('settings.bgBlur')}
                    display={`${backgroundBlur}px`}
                    value={backgroundBlur}
                    min={0}
                    max={24}
                    step={1}
                    onChange={setBackgroundBlur}
                  />
                </div>
              </div>
            </fieldset>
          </SettingsCard>
        </div>

        <SettingsCard glyph="expand" title={t('settings.bgPreview')} sub={t('settings.bgPreviewSub')} className="@4xl:self-start">
          {/* Cửa sổ app thu nhỏ: ảnh nền bên dưới, khung app mờ bên trên — cùng thông số như App.tsx */}
          <div className="border-edge-strong bg-app relative isolate aspect-[16/10] overflow-hidden rounded-lg border">
            {backgroundImage ? (
              <div
                aria-hidden
                className="pointer-events-none absolute -inset-3"
                style={{
                  zIndex: -1,
                  backgroundImage: `url(${backgroundImage})`,
                  backgroundSize: backgroundFit,
                  backgroundPosition,
                  backgroundRepeat: 'no-repeat',
                  opacity: backgroundOpacity,
                  filter: backgroundBlur > 0 ? `blur(${backgroundBlur * PREVIEW_BLUR_SCALE}px)` : undefined
                }}
              />
            ) : (
              <div className="text-subtle absolute inset-0 grid place-items-center text-xs">{t('settings.bgNone')}</div>
            )}
            <div aria-hidden className="flex h-full">
              <div className="border-edge/60 bg-panel/50 flex w-1/5 flex-col gap-1.5 border-r p-2">
                <span className="bg-accent h-1.5 w-2/3 rounded-full" />
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} className="bg-content/15 h-1.5 rounded-full" style={{ width: `${90 - i * 12}%` }} />
                ))}
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="border-edge/60 bg-panel/40 flex h-6 items-center gap-1.5 border-b px-2">
                  <span className="bg-success size-1.5 rounded-full" />
                  <span className="text-muted font-mono text-[9px]">deploy@app-01</span>
                </div>
                <div className="text-content/80 flex-1 space-y-0.5 p-2 font-mono text-[9px] leading-tight">
                  <div>
                    <span className="text-success">deploy@app-01</span>:~$ uptime
                  </div>
                  <div className="text-muted">up 42 days, load average: 0.12, 0.08, 0.05</div>
                  <div>
                    <span className="text-success">deploy@app-01</span>:~$ <span className="bg-content/70 inline-block h-2.5 w-1.5 align-middle" />
                  </div>
                </div>
              </div>
            </div>
          </div>
          {backgroundImage && (
          <dl className="text-subtle mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] @lg:grid-cols-4">
            <div>
              <dt>{t('settings.bgFit')}</dt>
              <dd className="text-content">{backgroundFit === 'cover' ? t('settings.bgFitCover') : t('settings.bgFitContain')}</dd>
            </div>
            <div>
              <dt>{t('settings.bgPosition')}</dt>
              <dd className="text-content">{posLabel[backgroundPosition]}</dd>
            </div>
            <div>
              <dt>{t('settings.bgOpacity')}</dt>
              <dd className="text-content tabular-nums">{Math.round(backgroundOpacity * 100)}%</dd>
            </div>
            <div>
              <dt>{t('settings.bgBlur')}</dt>
              <dd className="text-content tabular-nums">{backgroundBlur}px</dd>
            </div>
          </dl>
          )}
        </SettingsCard>
      </div>
    </div>
  )
}
