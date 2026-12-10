import { useEffect, type ReactNode } from 'react'
import { SETTINGS_FOOTER_H, SETTINGS_HEADER_H, SETTINGS_STAGE_BAR_H, type SettingsFrameBox } from '@infra/shared'
import { HeaderWave } from './HeaderWave'

/**
 * Khung CÀI ĐẶT lớn — hai cột thẻ, nhân vật đứng ở khe giữa trên một bệ sáng.
 *
 * ⚠️ PHẢI là **ANH EM** của thẻ nhân vật trong cây DOM, không được là con của nó.
 *
 * Bản đầu đặt khung bên trong thẻ nhân vật cho tiện. Thẻ đó có `transform: scale()` (co nhân vật
 * cho vừa khe) và `opacity` (làm mờ dưới chữ) — mà con `position: fixed` của một cha có
 * `transform` thì tính toạ độ theo **cha** và co theo cha. Hệ quả user chụp được ba lần liền:
 * bảng văng khỏi tâm màn hình, kéo thanh cỡ thì bảng to nhỏ theo, bảng mờ 55% như nhân vật.
 * Không dòng lỗi nào được báo. Đặt làm anh em (cùng cha `App`, thẻ đó `relative isolate` ở 0,0
 * và không có transform) thì `fixed` là màn hình thật, và không thuộc tính nào của thẻ nhân vật
 * lan sang được.
 *
 * HAI LỚP tách rời, cùng một hộp `box`:
 *  - lớp NỀN `z-30` — **dưới** nhân vật (`z-40`): tấm nền, viền, vòng sáng và bệ dưới chân.
 *  - lớp NỘI DUNG `z-50` — **trên** nhân vật: tiêu đề, hai cột thẻ, hàng nút dưới chân, thanh
 *    chân. User yêu cầu nhân vật to quá thì chữ đè lên người chứ đừng đẩy người ra ngoài. Một thẻ
 *    duy nhất không làm được việc này: `fixed` luôn tạo stacking context riêng, nên `z-50` bên
 *    trong nó chỉ so với nhau, không so được với nhân vật bên ngoài.
 *  Khe giữa của lớp nội dung **không nhận chuột** (trừ hàng nút) → kéo / xoay nhân vật vẫn chạy.
 *
 * `box` do **nơi gọi** tính (`settingsFrameBox`) và cũng là thứ nó dùng để đặt nhân vật — một
 * nguồn, không tính lại ở đây: tính hai nơi thì lệch nhau vài px là nhân vật chệch khe. Ba chiều
 * cao cố định (tiêu đề, thanh chân, hàng nút) cũng lấy từ shared vì cùng lý do: `box.floorY` —
 * chỗ chân nhân vật chạm — được tính từ chúng.
 *
 * File riêng, chỉ phụ thuộc `react` + `@infra/shared` (+ `HeaderWave` thuần SVG): để harness
 * bundle được **đúng component này** bằng esbuild và chụp ảnh kiểm — `VrmRadialMenu.tsx` kéo theo
 * store/i18n nên không bundle rời được.
 */
export function VrmSettingsFrame({
  box,
  children,
  right,
  stageBar,
  footerStart,
  footer,
  onClose
}: {
  readonly box: SettingsFrameBox
  /** Cột TRÁI. */
  readonly children: ReactNode
  /** Cột PHẢI — hai thuộc tính riêng, không tách một `children` gộp: tách gộp thì nơi gọi phải
   *  nhớ đúng thứ tự phần tử, mà quên thứ tự thì lỗi im lặng (một cột trống). */
  readonly right: ReactNode
  /** Hàng nút ngay dưới chân nhân vật, giữa khe (cao `SETTINGS_STAGE_BAR_H`). */
  readonly stageBar?: ReactNode
  /** Thanh chân, mép TRÁI (Khôi phục mặc định). */
  readonly footerStart?: ReactNode
  /**
   * Thanh chân, mép PHẢI, sau nút Đóng — các nút phải luôn nhìn thấy dù cột có cuộn.
   *
   * Trước đây "Chọn model khác" và "Tắt trợ lý ảo" nằm cuối cột phải, mà cột đó dài ra theo số
   * clip user nạp nên hai nút bị đẩy xuống dưới vùng cuộn. Nút hành động không được trốn sau một
   * thanh cuộn.
   */
  readonly footer?: ReactNode
  readonly onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const { left, top, width, height, gap } = box
  const place = { left, top, width, height }

  /**
   * Vòng sáng sau lưng + bệ dưới chân — toạ độ TRONG lớp nền (gốc ở góc trên-trái khung).
   * Bệ đặt theo `floorY` (chỗ chân chạm, cùng số `characterSlotInSettings` dùng), vòng nằm giữa
   * khoảng từ tiêu đề tới sàn. Chỉ là gradient CSS tĩnh, không blur: blur đè canvas WebGL vẽ liên
   * tục là mỗi khung hình phải tính lại.
   */
  const floor = box.floorY - top
  const bodyTop = box.bodyTop - top
  const ring = Math.max(0, Math.min(gap - 24, (floor - bodyTop) * 0.82))
  const ringTop = bodyTop + (floor - bodyTop - ring) / 2 - 6
  const plateW = Math.max(0, Math.min(gap - 40, 280))

  return (
    <>
      {/* Lớp NỀN — dưới nhân vật, ĐỤC hẳn (`bg-app`): chữ trong hộp đọc được bất kể phía sau là gì.
          `pointer-events-auto` để bấm vào tấm nền không lọt xuống Dashboard.
          ⚠️ App KHÔNG có màu tên `base` — `bg-base` không sinh ra CSS nào và không báo lỗi; bản đầu
          dùng nó nên hộp trong suốt hẳn, Dashboard lộ qua đọc không được (user chụp được). */}
      <div
        data-vrm-overlay
        data-vrm-settings-bg
        aria-hidden
        style={place}
        className="bg-app border-accent/35 pointer-events-auto fixed z-30 overflow-hidden rounded-2xl border shadow-2xl"
      >
        <div
          className="absolute rounded-full"
          style={{
            left: width / 2 - ring / 2,
            top: ringTop,
            width: ring,
            height: ring,
            background:
              'radial-gradient(circle, color-mix(in srgb, var(--c-accent) 16%, transparent) 0%, transparent 68%)',
            boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--c-accent) 32%, transparent)'
          }}
        />
        <div
          className="absolute rounded-[50%]"
          style={{
            left: width / 2 - plateW / 2,
            top: floor - 22,
            width: plateW,
            height: 28,
            background:
              'radial-gradient(ellipse, color-mix(in srgb, var(--c-accent) 30%, transparent) 0%, transparent 70%)',
            boxShadow:
              '0 0 0 1.5px color-mix(in srgb, var(--c-accent) 70%, transparent), 0 0 18px color-mix(in srgb, var(--c-accent) 45%, transparent)'
          }}
        />
      </div>

      {/* Lớp NỘI DUNG — trên nhân vật. Cả lớp không nhận chuột; tiêu đề, hai cột, hàng nút và chân bật lại */}
      <div
        data-vrm-overlay
        data-vrm-settings-content
        role="dialog"
        aria-label="Cài đặt trợ lý ảo"
        style={place}
        className="pointer-events-none fixed z-50 flex flex-col"
      >
        {/* Cao cố định `SETTINGS_HEADER_H`: `floorY` trừ đúng con số này, hai bên lệch nhau là
            nhân vật đè lên tiêu đề hoặc thò ra ngoài */}
        <div
          className="border-edge pointer-events-auto relative isolate flex shrink-0 items-center gap-3 overflow-hidden rounded-t-2xl border-b px-5"
          style={{ height: SETTINGS_HEADER_H }}
        >
          {/* Sóng chỉ chạy ở nửa phải: chạy cả bề ngang thì cắt ngang dòng mô tả dưới tiêu đề */}
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 left-[45%] -z-10">
            <HeaderWave />
          </div>
          <span className="text-accent shrink-0">
            <SetIcon id="gear" size={30} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-content truncate text-base font-semibold">Cài đặt trợ lý ảo</div>
            <div className="text-subtle truncate text-xs">Tuỳ chỉnh nhân vật, hiển thị và cách trợ lý ảo phản ứng</div>
          </div>
          <span aria-hidden className="text-accent/70 pointer-events-none shrink-0 text-sm select-none">
            ✦ <span className="text-[10px]">✦</span>
          </span>
          <button
            className="text-subtle hover:bg-hover hover:text-content shrink-0 rounded-md p-1.5"
            aria-label="Đóng"
            title="Đóng (Esc)"
            onClick={onClose}
          >
            <SetIcon id="close" size={18} />
          </button>
        </div>

        {/**
         * HAI KHE THẬT, không phải `columns` của CSS: `column-count: 2` chỉ chia khi nội dung đủ cao
         * để tràn — bảng cài đặt ngắn nên nó dồn hết vào cột trái và chừa cột phải trống (user chụp
         * được). Ở đây chia tay, khe giữa đúng bề ngang nhân vật.
         *
         * `gridTemplateRows: minmax(0, 1fr)` để mỗi CỘT tự cuộn trong chiều cao khung — cuộn ở
         * cột (nhận chuột) thì thanh cuộn kéo được; cuộn ở lưới (không nhận chuột) thì không.
         *
         * `py-3` (12px) PHẢI khớp lề `SETTINGS_BODY_PAD` của shared: đáy ô giữa = `floorY` +
         * `SETTINGS_STAGE_BAR_H`, nên hàng nút đứng đúng dưới chân nhân vật.
         */}
        <div
          className="grid min-h-0 flex-1 px-4 py-3"
          style={{ gridTemplateColumns: `1fr ${gap}px 1fr`, gridTemplateRows: 'minmax(0, 1fr)' }}
        >
          <div className={COL_CLASS}>{children}</div>
          {/* Khe giữa trống — nhân vật đứng ở đây, chuột xuyên qua tới nhân vật. Chỉ hàng nút nhận chuột */}
          <div aria-hidden={!stageBar} data-vrm-settings-gap className="flex flex-col justify-end">
            {stageBar && (
              <div
                className="pointer-events-auto flex items-end justify-center gap-2"
                style={{ height: SETTINGS_STAGE_BAR_H }}
              >
                {stageBar}
              </div>
            )}
          </div>
          <div className={COL_CLASS}>{right}</div>
        </div>

        <div
          className="border-edge pointer-events-auto flex shrink-0 items-center gap-2 border-t px-5"
          style={{ height: SETTINGS_FOOTER_H }}
        >
          {footerStart}
          <div className="flex-1" />
          <button
            className="border-edge text-muted hover:bg-hover hover:text-content flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs"
            onClick={onClose}
          >
            <SetIcon id="close" size={14} />
            Đóng
          </button>
          {footer}
        </div>
      </div>
    </>
  )
}

/**
 * Cột chứa các thẻ — bản thân không có nền: mỗi nhóm là một thẻ riêng.
 *
 * `overflow-x-hidden`: chỉ đặt `overflow-y-auto` thì trình duyệt tự đổi trục ngang thành `auto`
 * luôn, và một phần tử con hơi rộng (thanh trượt, URL giấy phép) là hiện thanh cuộn NGANG giữa
 * bảng cài đặt. Bảng này không bao giờ cần cuộn ngang.
 */
const COL_CLASS =
  'pointer-events-auto flex min-h-0 min-w-0 flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-contain'

/**
 * Một THẺ trong cột: icon + tiêu đề (+ nút phụ bên phải), rồi tới nội dung.
 *
 * Nền đục 70%, KHÔNG `backdrop-filter`: thẻ có thể chờm lên nhân vật (nhân vật to thì chữ đè lên
 * người), mà blur đè lên canvas WebGL vẽ liên tục là mỗi khung hình phải tính lại blur — đã có
 * model lag vì GPU.
 *
 * Màu theo `--c-accent` của app: bảng này sống trong theme user đã chọn, một màu cứng sẽ chọi với
 * mọi theme khác.
 */
export function SettingsGroup({
  title,
  icon,
  action,
  children,
  grow
}: {
  readonly title: string
  readonly icon?: SetIconId
  /** Nút phụ ở mép phải tiêu đề. */
  readonly action?: ReactNode
  readonly children: ReactNode
  /** Giãn kín phần còn lại của cột — thẻ cuối mỗi cột, để hai cột cùng chạm đáy. */
  readonly grow?: boolean
}) {
  return (
    <section
      className={`bg-elevated/70 border-edge/70 flex shrink-0 flex-col gap-2.5 rounded-xl border p-3 ${
        grow ? 'flex-1' : ''
      }`}
    >
      <h3 className="flex items-center gap-2">
        {icon && (
          <span className="text-accent shrink-0">
            <SetIcon id={icon} size={18} />
          </span>
        )}
        <span className="text-content min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
        {action}
      </h3>
      {children}
    </section>
  )
}

/**
 * Hàng công tắc: icon, nhãn + một dòng mô tả, ô tick bên phải; cả hàng có khung.
 *
 * Mô tả nằm NGAY TRÊN hàng thay vì trong `title`: tooltip chỉ hiện khi rê chuột và chờ, nên gần
 * như không ai đọc. Cả hàng là `<label>` nên bấm vào chữ cũng tick.
 */
export function SettingsToggle({
  label,
  description,
  icon,
  checked,
  disabled,
  title,
  onChange
}: {
  readonly label: string
  readonly description?: string
  readonly icon?: SetIconId
  readonly checked: boolean
  readonly disabled?: boolean
  readonly title?: string
  readonly onChange: (v: boolean) => void
}) {
  return (
    <label
      className={`bg-app/50 border-edge/50 flex items-center gap-2.5 rounded-lg border px-2.5 py-2 ${
        disabled ? 'opacity-50' : 'hover:border-accent/40 cursor-pointer'
      }`}
      title={title}
    >
      {icon && (
        <span className="text-accent/90 shrink-0">
          <SetIcon id={icon} size={18} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="text-content block text-xs font-medium">{label}</span>
        {description && <span className="text-subtle block text-[11px] leading-snug">{description}</span>}
      </span>
      <input
        type="checkbox"
        className="accent-accent h-4 w-4 shrink-0"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )
}

/** Một trường có nhãn nhỏ phía trên — dùng cho dropdown, thanh trượt, ô nhập. */
export function SettingsField({
  label,
  children
}: {
  readonly label: string
  readonly children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-subtle text-[11px]">{label}</span>
      {children}
    </div>
  )
}

/** Nút tròn-vuông trong hàng nút dưới chân nhân vật. */
export function StageButton({
  icon,
  label,
  disabled,
  active,
  onClick
}: {
  readonly icon: SetIconId
  readonly label: string
  readonly disabled?: boolean
  readonly active?: boolean
  readonly onClick: () => void
}) {
  return (
    <button
      className={`bg-elevated/80 flex h-10 w-10 items-center justify-center rounded-xl border transition-colors disabled:opacity-40 ${
        active ? 'border-accent text-accent' : 'border-edge-strong text-muted hover:border-accent/60 hover:text-content'
      }`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <SetIcon id={icon} size={18} />
    </button>
  )
}

export type SetIconId =
  | 'gear'
  | 'close'
  | 'user'
  | 'mouse'
  | 'monitor'
  | 'bell'
  | 'upload'
  | 'reset'
  | 'play'
  | 'stop'
  | 'power'
  | 'bubble'
  | 'eye'
  | 'ring'
  | 'download'
  | 'trash'

/** Bộ icon nét của bảng cài đặt — vẽ tại chỗ để file này vẫn bundle rời được cho harness. */
export function SetIcon({ id, size = 16 }: { readonly id: SetIconId; readonly size?: number }) {
  const p = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true
  }
  switch (id) {
    case 'gear':
      return (
        <svg {...p}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
      )
    case 'close':
      return (
        <svg {...p}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      )
    case 'user':
      return (
        <svg {...p}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      )
    case 'mouse':
      return (
        <svg {...p}>
          <rect x="6" y="3" width="12" height="18" rx="6" />
          <path d="M12 7v4" />
        </svg>
      )
    case 'monitor':
      return (
        <svg {...p}>
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </svg>
      )
    case 'bell':
      return (
        <svg {...p}>
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
        </svg>
      )
    case 'upload':
      return (
        <svg {...p}>
          <path d="M12 15V4M7 9l5-5 5 5" />
          <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>
      )
    case 'download':
      return (
        <svg {...p}>
          <path d="M12 4v11M7 10l5 5 5-5" />
          <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>
      )
    case 'reset':
      return (
        <svg {...p}>
          <path d="M3 12a9 9 0 1 0 3-6.7" />
          <path d="M3 4v5h5" />
        </svg>
      )
    case 'play':
      return (
        <svg {...p}>
          <path d="M7 4.5v15l12-7.5z" />
        </svg>
      )
    case 'stop':
      return (
        <svg {...p}>
          <rect x="6" y="6" width="12" height="12" rx="1.5" />
        </svg>
      )
    case 'power':
      return (
        <svg {...p}>
          <path d="M12 3v9" />
          <path d="M6.3 7.2a8 8 0 1 0 11.4 0" />
        </svg>
      )
    case 'bubble':
      return (
        <svg {...p}>
          <path d="M4 5h16v11H9l-5 4z" />
          <path d="M9 10.5h.01M12 10.5h.01M15 10.5h.01" />
        </svg>
      )
    case 'eye':
      return (
        <svg {...p}>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )
    case 'ring':
      return (
        <svg {...p}>
          <ellipse cx="12" cy="16" rx="9" ry="3.6" />
          <ellipse cx="12" cy="16" rx="5" ry="1.8" />
          <path d="M12 3v7M9.5 6.5 12 3l2.5 3.5" />
        </svg>
      )
    case 'trash':
      return (
        <svg {...p}>
          <path d="M4 7h16M10 11v6M14 11v6" />
          <path d="M6 7l1 13h10l1-13M9 7V4h6v3" />
        </svg>
      )
  }
}
