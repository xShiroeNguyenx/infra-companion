import { useRef, useState } from 'react'
import {
  CURSOR_ROLES,
  CURSOR_THEME_PREFIX,
  CURSOR_THEMES,
  cursorThemeCss,
  cursorThemeImage,
  type CursorRole,
  type CursorRoleId,
  type CursorTheme,
  type CursorThemeId
} from '@infra/shared'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import {
  CURSOR_ACCEPT,
  CURSOR_CUSTOM_MAX,
  CURSOR_MAX_PX,
  currentAccent,
  cursorNameFromFile,
  customCursorCss,
  importCursorFile,
  newCursorId
} from '../lib/cursors'
import { useSettingsStore } from '../stores/settings'
import { useToastsStore } from '../stores/toasts'
import { Button, TextInput } from './ui'
import { MonGlyph } from './MonitorGlyphs'

/** Năm vai tiêu biểu hiện ở hàng icon dưới mỗi thẻ bộ con trỏ. */
const CARD_ROLES: CursorRoleId[] = ['default', 'text', 'move', 'hand', 'progress']

const roleOf = (id: CursorRoleId): CursorRole => CURSOR_ROLES.find((r) => r.id === id)!

/** Ảnh một vai, phóng to `scale` lần để nhìn rõ trong thẻ (ảnh gốc 32px là cỡ con trỏ thật). */
function RoleImage({ theme, role, accent, size }: { theme: CursorTheme; role: CursorRole; accent: string; size: number }) {
  return <img src={cursorThemeImage(theme, role, accent)} alt="" width={size} height={size} className="shrink-0" draggable={false} />
}

/**
 * Một thẻ bộ con trỏ. Rê chuột lên thẻ là con trỏ THẬT đổi sang bản thường của bộ đó (style
 * inline) — xem được ngay mà chưa cần áp dụng.
 */
function ThemeCard({
  theme,
  accent,
  selected,
  inUse,
  onPick
}: {
  theme: CursorTheme
  accent: string
  selected: boolean
  inUse: boolean
  onPick: () => void
}) {
  const t = useT()
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      style={{ cursor: cursorThemeCss(theme, roleOf('default'), accent) }}
      className={`ui-card relative flex min-w-0 flex-col items-stretch gap-2 overflow-hidden rounded-xl border p-2.5 text-left transition-colors ${
        selected ? 'border-accent bg-accent-soft/30 ring-accent/40 ring-2' : 'border-edge bg-elevated hover:border-edge-strong'
      }`}
    >
      {inUse && (
        <span className="bg-accent absolute top-2 right-2 grid size-5 place-items-center rounded-full text-white" title={t('settings.cursorInUse')}>
          <MonGlyph id="check" size={12} />
        </span>
      )}
      <span className="bg-app/60 flex h-12 items-center justify-center rounded-lg">
        <RoleImage theme={theme} role={roleOf('default')} accent={accent} size={44} />
      </span>
      <span className="min-w-0">
        <span className="text-content block truncate text-sm font-semibold">{t(`settings.cursorTheme.${theme.id}` as I18nKey)}</span>
        <span className="text-subtle block truncate text-[11px]">{t(`settings.cursorThemeDesc.${theme.id}` as I18nKey)}</span>
      </span>
      <span className="flex items-center justify-between px-1">
        {CARD_ROLES.map((id) => (
          <RoleImage key={id} theme={theme} role={roleOf(id)} accent={accent} size={20} />
        ))}
      </span>
    </button>
  )
}

/**
 * Chọn con trỏ chuột cho toàn app: các BỘ con trỏ app tự vẽ (mỗi bộ phủ mọi vai — thường, bàn
 * tay, chữ I, kéo giãn…), con trỏ của hệ điều hành, hoặc con trỏ tự thêm từ file ảnh.
 * Bấm thẻ = xem trước; nút Áp dụng mới đổi thật. Hình và giới hạn của Chromium: xem
 * `@infra/shared` cursorThemes và `lib/cursors.ts`.
 */
export function MouseCursorSection() {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  const fileRef = useRef<HTMLInputElement>(null)
  const hoverFileRef = useRef<HTMLInputElement>(null)
  /** Con trỏ nào đang chờ nạp ảnh hover (dùng chung 1 input file cho mọi dòng). */
  const hoverTargetRef = useRef<string | null>(null)
  // Không dùng selector: subscribe cả store để đổi theme/accent cũng render lại,
  // nhờ vậy `currentAccent()` đọc được CSS var mới cho ảnh xem trước.
  const {
    mouseCursor,
    customCursors,
    setMouseCursor,
    addCustomCursor,
    updateCustomCursor,
    setCustomCursorHover,
    removeCustomCursor
  } = useSettingsStore()
  const accent = currentAccent()
  const full = customCursors.length >= CURSOR_CUSTOM_MAX
  const activeThemeId = mouseCursor.startsWith(CURSOR_THEME_PREFIX) ? (mouseCursor.slice(CURSOR_THEME_PREFIX.length) as CursorThemeId) : null
  /** Bộ đang xem trước — mặc định là bộ đang dùng, chưa dùng bộ nào thì Aurora. */
  const [previewId, setPreviewId] = useState<CursorThemeId>(activeThemeId ?? 'aurora')
  const preview = CURSOR_THEMES.find((x) => x.id === previewId) ?? CURSOR_THEMES[0]!
  const previewName = t(`settings.cursorTheme.${preview.id}` as I18nKey)
  const previewInUse = activeThemeId === preview.id

  /** Báo kết quả chung cho cả 2 luồng nạp ảnh. */
  const reportImport = (resized: boolean): void => {
    if (resized) push(t('settings.cursorResized', { max: CURSOR_MAX_PX }), 'info')
  }

  const onPick = async (file: File | undefined): Promise<void> => {
    if (!file) return
    try {
      const img = await importCursorFile(file)
      const result = addCustomCursor({
        id: newCursorId(),
        name: cursorNameFromFile(file.name),
        dataUrl: img.dataUrl,
        // Điểm nhấn mặc định là góc trên-trái: đúng cho mũi tên, user tự chỉnh nếu là vòng/chấm
        hotX: 0,
        hotY: 0,
        width: img.width,
        height: img.height
      })
      if (result === 'full') push(t('settings.cursorFull', { n: CURSOR_CUSTOM_MAX }))
      else if (result === 'quota') push(t('settings.cursorQuota'))
      else reportImport(img.resized)
    } catch (e) {
      push(t((e as Error).message === 'Animated' ? 'settings.cursorErrAnimated' : 'settings.cursorErrDecode'))
    }
  }

  const onPickHover = async (file: File | undefined): Promise<void> => {
    const id = hoverTargetRef.current
    hoverTargetRef.current = null
    if (!file || !id) return
    try {
      const img = await importCursorFile(file)
      const ok = setCustomCursorHover(id, { dataUrl: img.dataUrl, width: img.width, height: img.height })
      if (!ok) push(t('settings.cursorQuota'))
      else reportImport(img.resized)
    } catch (e) {
      push(t((e as Error).message === 'Animated' ? 'settings.cursorErrAnimated' : 'settings.cursorErrDecode'))
    }
  }

  return (
    <>
      {/* ── Bộ con trỏ ── */}
      <div className="mb-4">
        <div className="mb-3 flex items-center gap-3">
          <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 grid size-9 shrink-0 place-items-center rounded-xl border">
            <RoleImage theme={CURSOR_THEMES[0]!} role={roleOf('default')} accent={accent} size={24} />
          </span>
          <div className="min-w-0">
            <div className="text-content text-base font-semibold">{t('settings.cursorThemesTitle')}</div>
            <div className="text-muted text-xs">{t('settings.cursorThemesSub')}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-3 2xl:grid-cols-4">
          {CURSOR_THEMES.map((theme) => (
            <ThemeCard
              key={theme.id}
              theme={theme}
              accent={accent}
              selected={previewId === theme.id}
              inUse={activeThemeId === theme.id}
              onPick={() => setPreviewId(theme.id)}
            />
          ))}
        </div>

        {/* Con trỏ của hệ điều hành — một dòng riêng, không phải thẻ: không có hình nào để vẽ */}
        <button
          type="button"
          onClick={() => setMouseCursor('system')}
          aria-pressed={mouseCursor === 'system'}
          style={{ cursor: 'auto' }}
          className={`mt-3 flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left ${
            mouseCursor === 'system' ? 'border-accent bg-accent-soft/30' : 'border-edge bg-elevated hover:bg-hover'
          }`}
        >
          {/* Mũi tên viền vẽ bằng SVG — ký tự "↖" bị Windows vẽ thành emoji ô xanh */}
          <span className="border-edge-strong text-muted grid size-8 shrink-0 place-items-center rounded-lg border">
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
              <path d="M5 3 L5 19.5 L9.4 15.4 L12.3 21.6 L15.1 20.4 L12.3 14.3 L18.2 14.3 Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="text-content block text-sm font-medium">{t('settings.cursorSystem')}</span>
            <span className="text-subtle block text-[11px]">{t('settings.cursorSystemDesc')}</span>
          </span>
          {mouseCursor === 'system' && <span className="text-accent text-[11px] font-medium">{t('settings.cursorInUse')}</span>}
        </button>


        <div className="ui-card border-edge bg-elevated mt-3 overflow-hidden rounded-xl border">
          <div className="border-edge flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
            <RoleImage theme={preview} role={roleOf('default')} accent={accent} size={22} />
            <span className="text-content text-sm font-semibold">{t('settings.cursorPreview', { name: previewName })}</span>
            <span className="text-subtle text-[11px]">{t('settings.cursorPreviewHint')}</span>
            <div className="flex-1" />
            <Button variant="primary" disabled={previewInUse} onClick={() => setMouseCursor(CURSOR_THEME_PREFIX + preview.id)}>
              <span className="inline-flex items-center gap-1.5">
                <MonGlyph id="check" size={13} />
                {previewInUse ? t('settings.cursorInUse') : t('settings.cursorApply')}
              </span>
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-2 p-3 lg:grid-cols-6 2xl:grid-cols-8">
            {CURSOR_ROLES.map((role) => (
              <div
                key={role.id}
                style={{ cursor: cursorThemeCss(preview, role, accent) }}
                className="border-edge bg-app/40 hover:border-accent/60 flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5"
              >
                <RoleImage theme={preview} role={role} accent={accent} size={32} />
                <span className="text-content w-full truncate text-center text-[11px]">{t(`settings.cursorRole.${role.id}` as I18nKey)}</span>
                <span className="text-subtle w-full truncate text-center font-mono text-[10px]">{role.css}</span>
              </div>
            ))}
          </div>
          <p className="text-subtle border-edge border-t px-4 py-2 text-[11px]">{t('settings.cursorStaticNote')}</p>
        </div>
      </div>

      {/* Cố ý KHÔNG bọc <Field>: Field là <label>, mà khối này có nhiều ô nhập nên bấm
          vào nhãn sẽ nhảy focus lung tung. */}
      <div className="mb-2.5">
        <span className="text-muted mb-1 block text-[11px] font-medium tracking-wide uppercase">
          {t('settings.cursorCustom')}
        </span>

        {customCursors.length > 0 && (
          <div className="mb-1.5 flex flex-col gap-1.5">
            {customCursors.map((c) => {
              const selection = `custom:${c.id}`
              const css = customCursorCss(c)
              return (
                <div
                  key={c.id}
                  className={`flex items-center gap-1.5 rounded border p-1.5 ${
                    mouseCursor === selection ? 'border-accent bg-accent-soft/30' : 'border-edge'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setMouseCursor(selection)}
                    title={t('settings.cursorUse')}
                    style={css ? { cursor: css } : undefined}
                    className="border-edge bg-app flex size-9 shrink-0 items-center justify-center rounded border"
                  >
                    <img src={c.dataUrl} alt="" className="max-h-7 max-w-7" />
                  </button>
                  {/* Ô ảnh hover: có ảnh thì hiện, chưa có thì dấu + để nạp */}
                  <button
                    type="button"
                    onClick={() => {
                      hoverTargetRef.current = c.id
                      hoverFileRef.current?.click()
                    }}
                    title={t('settings.cursorHoverSlot')}
                    className="ui-tbtn border-edge text-subtle bg-app hover:bg-hover flex size-9 shrink-0 items-center justify-center rounded border border-dashed"
                  >
                    {c.hoverDataUrl ? (
                      <img src={c.hoverDataUrl} alt="" className="max-h-7 max-w-7" />
                    ) : (
                      <span className="text-xs">＋</span>
                    )}
                  </button>
                  {c.hoverDataUrl && (
                    <button
                      type="button"
                      onClick={() => setCustomCursorHover(c.id, null)}
                      title={t('settings.cursorHoverClear')}
                      className="text-subtle hover:text-danger shrink-0 text-[10px]"
                    >
                      ↺
                    </button>
                  )}
                  <TextInput
                    value={c.name}
                    onChange={(e) => updateCustomCursor(c.id, { name: e.target.value })}
                    className="!py-1 !text-xs"
                  />
                  {/* Điểm nhấn: pixel nào trong ảnh là "đầu mũi tên"; 0,0 = góc trên-trái */}
                  <span className="text-subtle flex shrink-0 items-center gap-1 text-[10px]">
                    <span>X</span>
                    <input
                      type="number"
                      min={0}
                      max={c.width - 1}
                      value={c.hotX}
                      onChange={(e) => updateCustomCursor(c.id, { hotX: Number(e.target.value) })}
                      className="ui-field border-edge-strong bg-input text-content w-12 rounded border px-1 py-1 text-xs outline-none"
                    />
                  </span>
                  <span className="text-subtle flex shrink-0 items-center gap-1 text-[10px]">
                    <span>Y</span>
                    <input
                      type="number"
                      min={0}
                      max={c.height - 1}
                      value={c.hotY}
                      onChange={(e) => updateCustomCursor(c.id, { hotY: Number(e.target.value) })}
                      className="ui-field border-edge-strong bg-input text-content w-12 rounded border px-1 py-1 text-xs outline-none"
                    />
                  </span>
                  <button
                    type="button"
                    onClick={() => removeCustomCursor(c.id)}
                    title={t('common.delete')}
                    className="text-subtle hover:text-danger shrink-0 px-1 text-sm"
                  >
                    ✕
                  </button>
                </div>
              )
            })}
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept={CURSOR_ACCEPT}
          className="hidden"
          onChange={(e) => {
            void onPick(e.target.files?.[0])
            e.target.value = '' // cho phép chọn LẠI đúng file vừa chọn
          }}
        />
        <input
          ref={hoverFileRef}
          type="file"
          accept={CURSOR_ACCEPT}
          className="hidden"
          onChange={(e) => {
            void onPickHover(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <Button onClick={() => fileRef.current?.click()} disabled={full}>
          {t('settings.cursorAdd')}
        </Button>
        <p className="text-subtle mt-1 text-[10px] leading-relaxed">
          {t('settings.cursorAddHint', { max: CURSOR_MAX_PX, n: CURSOR_CUSTOM_MAX })}
        </p>
      </div>
    </>
  )
}
