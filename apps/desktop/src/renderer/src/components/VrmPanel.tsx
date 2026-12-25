import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  expressionForEvent,
  HINT_FIRST_MS,
  HINT_RETRY_MS,
  hintDelayMs,
  characterSlotInSettings,
  motionIdleDelayMs,
  motionPackBytes,
  nextMotionForRole,
  ACTIVITY_EXPRESSION,
  DEFAULT_VRM_SETTINGS,
  activityForTool,
  CLICK_THROUGH_OFF_LINE,
  CLICK_THROUGH_ON_LINE,
  clickThroughActive,
  CURSOR_POLL_MS,
  ctrlMenuWanted,
  pointInBoxNdc,
  SEE_THROUGH_LEAVE_MS,
  seeThroughFaded,
  activityLine,
  openedLine,
  settingsFrameBox,
  pickHint,
  sampleErrorMessage,
  statusForEvent,
  vrmBodyRect,
  clampVrmLeft,
  vrmLeftBesideDock,
  vrmSideMargin,
  VRM_ZOOM_DEFAULT,
  VRM_SIZE_PRESETS,
  VRM_ZOOM_MAX_IN_SETTINGS,
  vrmSizePresetOf,
  zoomStep,
  type AppEventSeverity,
  bubbleText,
  BUBBLE_ACTION_MS,
  BUBBLE_MS,
  eventActions,
  pickTipKind,
  pickToolIntro,
  snapshotFileName,
  TOOL_INTRO_IDS,
  toolIntroLeft,
  toolIntroLine,
  inMiniCircle,
  miniAlertOf,
  miniFracOf,
  miniSizeStep,
  VRM_MINI_DOT,
  VRM_MINI_SIZE_DEFAULT,
  type MiniAlert,
  type MiniPoint,
  type VrmBubbleAction,
  type VrmModelDto,
  type VrmSampleModel,
  type VrmSampleProgress,
  type VrmSettingsDto
} from '@infra/shared'
import { createVrmStage, type VrmStage } from '../lib/vrmStage'
import { VrmGroundRing } from './VrmGroundRing'
import { VrmPeekFx, VrmPeekPortal } from './VrmPeekPortal'
import { useDraggablePanel } from '../lib/useDraggablePanel'
import { useVrmMotion, type VrmMotionApi } from '../lib/useVrmMotion'
import { useVrmIntro, vrmIntroWanted } from '../lib/useVrmIntro'
import { useVrmStroll } from '../lib/useVrmStroll'
import { useVrmPeek } from '../lib/useVrmPeek'
import {
  VrmChatBubble,
  VrmRadialMenu,
  VrmSidePanel,
  VrmSpeechBubble,
  type RadialAction,
  type VrmBubbleButton
} from './VrmRadialMenu'
import {
  SetIcon,
  SettingsGroup,
  SettingsToggle,
  StageButton,
  VrmSettingsFrame
} from './VrmSettingsFrame'
import { VrmHeartBurst } from './VrmHeartBurst'
import { VrmConfettiBurst, VrmZzz } from './VrmCompanionFx'
import { VrmMiniFrame } from './VrmMiniFrame'
import { useVrmRest } from '../lib/useVrmRest'
import { useVrmAway } from '../lib/useVrmAway'
import { useVrmMini } from '../lib/useVrmMini'
import { useEventsStore } from '../stores/events'
import { useUiStore } from '../stores/ui'
import { useToastsStore } from '../stores/toasts'
import { useToolUsageStore } from '../stores/toolUsage'
import { useTabsStore } from '../stores/tabs'
import { useVrmChatStore } from '../stores/vrmChat'
import { useVrmHintsStore } from '../stores/vrmHints'
import { openTool, splitMenuLabel, TOOLS, toolKey } from '../lib/toolCatalog'
import { useT } from '../i18n'

/**
 * F70 — panel nhân vật VRM, **mức 1**: model nằm trong máy user, user tự chọn file.
 *
 * App không tải model từ mạng và không kèm model nào trong bản cài (một model là 40–60 MB).
 * Panel không dùng `Modal` và cũng không dùng `FloatingPanel`: nhân vật là thứ *ở cạnh* trong
 * lúc làm việc, có backdrop là biến nó thành thứ phải đóng trước khi gõ được vào terminal —
 * mà ngay cả khung panel cũng làm nhân vật trông như bị nhốt trong hộp, nên khi đã dựng xong
 * thì bỏ hẳn khung (xem `VrmStageShell`).
 */

/**
 * Khoảng chừa từ mép phải cửa sổ tới mép phải **THÂN NGƯỜI** khi nhân vật ở vị trí mặc định (px).
 *
 * ⚠️ Đo từ **thân người**, không phải mép thẻ — nơi dùng phải trừ `vrmSideMargin`. Bản trước đo
 * từ mép thẻ nên với model rộng, lề thật phình lên gấp mấy lần: đo trên model user (thẻ 433px,
 * lề trong suốt 118px mỗi bên) ra **210px** thay vì 92px — user chụp được và nói "hở ra quá
 * nhiều luôn rồi".
 *
 * Con số 86 là **vừa đủ**, tính từ thứ thật sự cần chỗ:
 * - Cột chọn chuyển động bên phải rộng 96px, chờm lên người 18px (`OVERLAP_MIN`), chừa 8px
 *   khỏi mép cửa sổ → 96 − 18 + 8 = **86px**.
 * - Khung chat nhỏ (320px) nổi trên đầu, căn giữa theo thân: cần (320 − thân) ÷ 2 ≈ 62px cho
 *   model này — nhỏ hơn 86 nên đã được bao trọn.
 *
 * Giữ đúng ý ban đầu: nhân vật sát mép phải, chỉ hở vừa đủ để hai cột và khung chat không bị kẹp.
 */
const CHROMELESS_RIGHT_GAP = 86
/** Chiều cao thanh trạng thái của app (`StatusBar`, `h-6`) — vòng sáng dưới chân phải nằm trên nó. */
const STATUSBAR_H = 24

/**
 * Mở panel nhân vật lúc khởi động nếu user đã bật "Hiện lúc mở app".
 *
 * Đọc cấu hình ở đây (một hook nhỏ trong App) chứ không trong `VrmPanel`: panel chưa mở thì
 * chưa mount, mà cờ này quyết định chính việc có mount hay không.
 */
export function useVrmAutoShow(): void {
  useEffect(() => {
    void (async () => {
      const s = await window.infra.vrm.getSettings()
      // Chỉ mở khi có model để hiện — bật autoShow rồi xoá model thì đừng bắt user thấy
      // màn hình "chọn file" mỗi lần mở app
      if (!s.autoShow || !s.activeId) return
      const list = await window.infra.vrm.list()
      if (list.some((m) => m.id === s.activeId && !m.missing)) {
        useUiStore.getState().setVrmPanelOpen(true)
      }
    })()
  }, [])
}

/** Một nút trên bong bóng: mở công cụ `tool`; `tryIt` = nút "Mở thử" của lời giới thiệu công cụ. */
type BubbleAction = VrmBubbleAction & { tryIt?: boolean }

/** Bong bóng thoại trên đầu nhân vật. `tone: 'success'` = "đã ổn lại" (xanh, có ✅). */
interface Bubble {
  id: number
  text: string
  severity: AppEventSeverity
  tone?: 'success'
  actions?: BubbleAction[]
}

/** Các trường cài đặt của dạng bong bóng — shell chỉ được ghi đúng nhóm này. */
type MiniPatch = Partial<Pick<VrmSettingsDto, 'mini' | 'miniCollapsed' | 'miniSize' | 'miniPosX' | 'miniPosY'>>

type LoadState =
  | { kind: 'idle' }
  | { kind: 'loading'; ratio: number }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

export function VrmPanel({ onClose }: { readonly onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<VrmStage | null>(null)
  /** Bản state của `stageRef` — xem chú thích ở chỗ gán. */
  const [stageReady, setStageReady] = useState<VrmStage | null>(null)
  const [models, setModels] = useState<VrmModelDto[]>([])
  const [settings, setSettings] = useState<VrmSettingsDto | null>(null)
  /**
   * Thư viện chuyển động `.vrma` (CC0, tải theo yêu cầu).
   *
   * Gắn ở component CHA vì bốn chỗ kích hoạt nằm rải rác: chạm vào người và mở chat ở shell bên
   * dưới, còn cảnh báo thì đến từ store sự kiện ở đây. Khai SAU `settings` — nó đọc `reactToEvents`.
   */
  /*
   * Bảng gán vai trò cho từng clip đã bỏ ở 0.9.5 (cùng ô "Chuyển động" trong cài đặt): vai trò
   * nào chạy clip nào nay chỉ theo danh mục `VRM_MOTIONS`. Khoá `builtinRoles` cũ trong file vẫn
   * còn nhưng không được đọc nữa — nếu không, người từng gán sẽ kẹt với lựa chọn cũ mà không còn
   * chỗ nào sửa được.
   */
  const motion = useVrmMotion(stageReady, settings?.reactToEvents !== false)
  /**
   * Đọc `motion` từ ref trong effect nghe sự kiện.
   *
   * Effect đó cố ý chỉ phụ thuộc `reactToEvents` — thêm `motion` vào deps là nó gỡ rồi đăng ký
   * lại listener mỗi lần state của hook đổi (đang tải, clip đang chạy), và mỗi lần gỡ là mất một
   * nhịp sự kiện.
   */
  const motionRef = useRef(motion)
  motionRef.current = motion
  const [load, setLoad] = useState<LoadState>({ kind: 'idle' })
  /** Tỉ lệ ngang/dọc thật của model, để khung ôm sát thân người thay vì đoán bề rộng. */
  const [stageAspect, setStageAspect] = useState<number | null>(null)
  /**
   * Bong bóng thoại đang hiện trên đầu nhân vật; `null` = không có.
   *
   * Dùng chung cho cả cảnh báo hệ thống và câu nhân vật tự nói (vừa mở tính năng hộ user) — hai
   * nguồn nhưng **một chỗ hiện**, nếu không thì hai bong bóng chồng lên nhau trên cùng cái đầu.
   * `id` chỉ để `useEffect` hẹn giờ nhận ra "đây là câu MỚI" và gia hạn lại từ đầu.
   */
  const [bubble, setBubble] = useState<Bubble | null>(null)
  const speak = useCallback((text: string, actions?: BubbleAction[]) => {
    setBubble({ id: Date.now(), text, severity: 'info', actions })
  }, [])
  /** Chuột đang trên bong bóng có nút — hoãn tự tắt, không thì bong bóng biến mất lúc user sắp bấm. */
  const [bubbleHover, setBubbleHover] = useState(false)
  /**
   * Khoá lượt pháo giấy (id sự kiện "đã ổn lại"); tự về `null` sau 3 giây — lâu hơn mảnh giấy bay
   * lâu nhất. Phải tự xoá: để treo thì bật lại hiệu ứng (tắt chế độ tập trung, nạp lại stage) là
   * bắn lại một lần ăn mừng đã cũ.
   */
  const [celebrate, setCelebrate] = useState<number | null>(null)
  useEffect(() => {
    if (celebrate === null) return
    const h = setTimeout(() => setCelebrate(null), 3000)
    return () => clearTimeout(h)
  }, [celebrate])
  /**
   * Góc xoay hiện tại, giữ ngoài React state.
   *
   * Kéo xoay phải mượt theo từng sự kiện chuột, mà mỗi lần `setState` là một vòng render —
   * `ref` cho phép đẩy thẳng vào sân khấu rồi chỉ ghi vào settings lúc thả tay.
   */
  const rotationRef = useRef(0)
  /**
   * App ở khay đủ lâu (main đếm giờ) → gỡ sân khấu 3D, trả ~190 MB GPU; mở lại thì dựng lại.
   *
   * Chỉ gỡ SÂN KHẤU, không đóng panel: khung chat, vị trí, góc xoay đều nằm ngoài nó nên còn nguyên.
   * Nghe thêm `visibilitychange` làm chốt chặn: lỡ mất tín hiệu từ main là nhân vật không bao giờ trở
   * lại, mà không có gì báo. (`?.`: chạy `pnpm dev` mà preload còn bản cũ thì chưa có hàm này.)
   */
  const [parked, setParked] = useState(false)
  useEffect(() => {
    const off = window.infra.vrm.onPark?.(setParked)
    const onVisible = (): void => {
      if (!document.hidden) setParked(false)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      off?.()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  /** Model của lần dựng gần nhất — dựng lại đúng model đó thì số đo cũ vẫn dùng được. */
  const builtFor = useRef<string | null>(null)
  /** Biểu cảm model khai — đọc từ stage sau khi dựng, mỗi model một khác. */
  const [expressions, setExpressions] = useState<string[]>([])

  useEffect(() => {
    void (async () => {
      const [list, s] = await Promise.all([window.infra.vrm.list(), window.infra.vrm.getSettings()])
      setModels(list)
      setSettings(s)
    })()
  }, [])

  const active = settings?.activeId ? (models.find((m) => m.id === settings.activeId) ?? null) : null
  /** Chế độ tập trung — đọc qua ref trong listener sự kiện (effect đó cố ý chỉ phụ thuộc `reactToEvents`). */
  const focus = settings?.focus === true
  const focusRef = useRef(focus)
  focusRef.current = focus
  // Gỡ panel thì bỏ luôn yêu cầu "mở chat khi dựng xong" còn treo (Ctrl+Shift+I lúc đang nạp rồi tắt)
  useEffect(() => () => useVrmChatStore.getState().setOpenWhenReady(false), [])

  /**
   * Xin mở cài đặt (`vrmSettingsRequested`) mà panel đang ở màn hình CÓ KHUNG — chưa có model, mất
   * file, nạp lỗi — thì bỏ cờ: ở đó các nút chỉnh đã hiện sẵn trong khung. Để cờ treo thì lúc user
   * chọn model xong, bảng cài đặt tự bật lên giữa chừng mà không ai bấm.
   * `settings !== null` mới xét: `models` và `settings` nạp cùng một lượt, trước đó `active` luôn
   * `null` và sẽ xoá nhầm cờ của lần mở đầu.
   */
  const settingsRequested = useUiStore((s) => s.vrmSettingsRequested)
  useEffect(() => {
    if (!settingsRequested || settings === null) return
    if (!active || active.missing || load.kind === 'error') useUiStore.getState().setVrmSettingsRequested(false)
  }, [settingsRequested, settings, active, load.kind])

  /**
   * Nạp model đang chọn vào canvas.
   *
   * `AbortController` là bắt buộc, không phải cho gọn: nạp 44 MB mất vài giây và user đổi
   * model hai lần liên tiếp là chuyện thường. Không huỷ lượt cũ thì hai scene cùng dựng xong
   * và cái nạp xong sau đè lên cái trước, còn cái trước ở lại trong VRAM không ai dọn.
   */
  useEffect(() => {
    if (parked || !active || active.missing || !settings) return
    const container = boxRef.current
    if (!container) return

    const ac = new AbortController()
    setLoad({ kind: 'loading', ratio: 0 })
    // Quên mấy dòng này thì đổi model xong khung vẫn giữ tỉ lệ và biểu cảm của model CŨ. Dựng lại
    // đúng model đó (từ khay về) thì giữ, để khung không co giãn một nhịp trước khi người hiện.
    if (builtFor.current !== active.id) {
      setStageAspect(null)
      setExpressions([])
    }
    builtFor.current = active.id

    void (async () => {
      try {
        const res = await window.infra.vrm.read(active.id)
        if (ac.signal.aborted) return
        if (!res.ok) {
          setLoad({
            kind: 'error',
            message:
              res.reason === 'missing'
                ? 'Không tìm thấy file — có thể đã bị xoá hoặc đổi chỗ.'
                : res.reason === 'tooLarge'
                  ? 'File quá lớn.'
                  : `Không đọc được file${res.detail ? `: ${res.detail}` : ''}`
          })
          return
        }
        const stage = await createVrmStage(
          {
            container,
            bytes: res.bytes,
            fpsCap: settings.fpsCap,
            // Tóc/váy đu đưa và nhìn theo chuột luôn bật (0.9.5 bỏ hai công tắc)
            springBones: true,
            lookAtCursor: true,
            rotationY: settings.rotationY,
            onProgress: (ratio) => setLoad({ kind: 'loading', ratio })
          },
          ac.signal
        )
        if (ac.signal.aborted) {
          stage.dispose()
          return
        }
        /**
         * Ẩn NGAY, trong cùng lượt chạy với lúc nạp xong: vòng render đã khởi động bên trong
         * `createVrmStage`, nhưng khung đầu chỉ vẽ ở rAF kế tiếp — đặt ở đây thì chưa kịp lộ khung
         * nào. Đợi React render rồi mới ẩn là người hiện trọn một nhịp rồi mới "chui xuống" để trồi
         * lên. `useVrmIntro` (trong shell) là nơi luôn trả canvas về hiện.
         */
        if (vrmIntroWanted()) stage.canvas.style.opacity = '0'
        stageRef.current = stage
        // State song song với ref: hook chuyển động cần BIẾT LÚC NÀO stage sẵn sàng, mà gán ref
        // không kích hoạt render nên nó sẽ mãi thấy `null`
        setStageReady(stage)
        setStageAspect(stage.aspect)
        setExpressions(stage.listExpressions())
        setLoad({ kind: 'ready' })
      } catch (e) {
        if (ac.signal.aborted) return
        setLoad({ kind: 'error', message: (e as Error).message })
      }
    })()

    return () => {
      ac.abort()
      stageRef.current?.dispose()
      stageRef.current = null
      setStageReady(null)
    }
    // Cố ý chỉ phụ thuộc id model: đổi FPS thì đẩy vào sân khấu đang chạy (setter dưới đây),
    // KHÔNG nạp lại 44 MB.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, active?.missing, parked])

  useEffect(() => {
    if (settings) stageRef.current?.setFpsCap(settings.fpsCap)
  }, [settings?.fpsCap, settings])

  // Không cần effect cho `zoom`: nó đổi KÍCH THƯỚC KHUNG, mà khung đổi thì `ResizeObserver`
  // dưới đây đã gọi `resize()` → camera tự căn lại.

  useEffect(() => {
    if (!settings) return
    rotationRef.current = settings.rotationY
    stageRef.current?.setRotationY(settings.rotationY)
  }, [settings?.rotationY, settings])

  /**
   * Theo chuột trên TOÀN CỬA SỔ, không chỉ trong khung nhân vật.
   *
   * Bản đầu chỉ nghe `onPointerMove` của khung — tức nhân vật chỉ dõi theo khi con trỏ đã nằm
   * trên người nó. User rê chuột khắp app và **không thấy gì**, đúng như phản hồi.
   *
   * Chia theo **nửa bề rộng CỬA SỔ**, không theo bề rộng khung: khung ôm sát người nên chỉ
   * ~150px, chia theo nó thì rê chuột ra xa 75px đã chạm biên ±1 và nhân vật nhìn cứng một
   * hướng suốt phần còn lại của màn hình — vẫn ra cảm giác "không nhìn theo".
   */
  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const box = boxRef.current
      const stage = stageRef.current
      if (!box || !stage) return
      // Lúc ló ra ở khung khác (`useVrmPeek`) canvas bị dời khỏi khung — đo theo chỗ người đang đứng
      const r = (stage.canvas.getAnimations().length > 0 ? stage.canvas : box).getBoundingClientRect()
      if (r.width === 0) return
      // Canvas đang lật gương (ló nghiêng sang phải): mắt trên hình cũng bị lật → đảo trục ngang
      const mx = stage.canvas.dataset['peekMirror'] === '1' ? -1 : 1
      stage.setCursor(
        mx * Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2))),
        Math.max(-1, Math.min(1, -(e.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2)))
      )
    }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [])

  /**
   * Chế độ gỡ lỗi hoạt ảnh (§12): gõ `avatarDebug(true)` trong DevTools console.
   *
   * Đặt ở console chứ không thêm mục vào menu chuột phải: menu đó là của user và đã có 6 mục,
   * nhét thêm một mục chỉ dev mới dùng là làm rối chỗ user nhìn mỗi ngày.
   */
  useEffect(() => {
    const w = window as unknown as {
      avatarDebug?: (on?: boolean) => string
      avatarArmMode?: (mode?: 'zero' | 'rest' | 'natural') => string
      avatarSpin?: () => string
      avatarArmDebug?: (flags?: Record<string, boolean>) => string
    }
    w.avatarDebug = (on = true) => {
      stageRef.current?.setDebug(on)
      return on ? 'avatar debug: BẬT (log mỗi giây ra console)' : 'avatar debug: tắt'
    }
    /**
     * `avatarArmMode('rest')` = tắt toàn bộ animation tay (chỉ hạ tay A-pose) — để tách "model gốc
     * cong tay" khỏi "animation làm cong". `'zero'` = rig gốc, mọi xương tay về 0. `'natural'` =
     * trở lại bình thường.
     */
    w.avatarArmMode = (mode = 'natural') => {
      stageRef.current?.setArmMode(mode)
      return `arm mode: ${mode}`
    }
    // Xem thử ngay thay vì chờ 2–3 phút / 25–55 giây
    w.avatarSpin = () => {
      stageRef.current?.triggerSpin()
      return 'spin: xoay một vòng'
    }
    /**
     * `avatarArmDebug({ fingers: false })` tắt riêng một lớp (arms/hands/fingers/weightShift/micro/
     * interaction); `{ showTargets: true }` hiện cầu xanh = đích bàn tay, cầu cam = khuỷu IK (§19).
     */
    w.avatarArmDebug = (flags = {}) => {
      stageRef.current?.setArmDebug(flags as never)
      return `arm debug: ${JSON.stringify(flags)}`
    }
    return () => {
      delete w.avatarDebug
      delete w.avatarArmMode
      delete w.avatarSpin
      delete w.avatarArmDebug
    }
  }, [])

  /**
   * Nhân vật phản ứng với cảnh báo của app.
   *
   * Nghe qua store zustand chứ **không** đăng ký thêm listener IPC: `App.tsx` đã đăng ký một
   * lần cho cả app, thêm cái thứ hai là cùng một sự kiện được xử lý hai nơi.
   */
  useEffect(() => {
    if (!settings?.reactToEvents) return
    return useEventsStore.subscribe((s, prev) => {
      const ev = s.events[0]
      if (!ev || ev.id === prev.events[0]?.id) return
      // `marker` là user tự đánh dấu (deploy…), không phải chuyện bất thường → không phản ứng
      if (ev.kind === 'marker') return
      // Biểu cảm = phản ứng tức thời; trạng thái = dáng người giữ suốt lúc hệ thống có vấn đề
      stageRef.current?.playExpression(expressionForEvent(ev.kind, ev.severity))
      stageRef.current?.setStatus(statusForEvent(ev.kind, ev.severity))
      /**
       * Clip toàn thân — kênh thứ tư, mạnh nhất, nên chỉ dùng cho hai đầu của thang: có chuyện
       * (cúi xin lỗi) và hết chuyện (ăn mừng). Mức `info` không gọi clip: một thông báo bình
       * thường mà nhân vật diễn cả đoạn 7 giây là làm phiền, không phải báo tin.
       */
      if (ev.kind === 'recover') {
        motionRef.current?.play('recover')
        // Pháo giấy là HIỆU ỨNG nên chế độ tập trung tắt nó; bong bóng ✅ thì vẫn hiện
        if (!focusRef.current) setCelebrate(ev.id)
      } else if (ev.severity !== 'info') motionRef.current?.play('alert')

      /**
       * Bong bóng thoại — kênh thứ ba, và là kênh duy nhất nói được **chuyện gì** vừa xảy ra.
       *
       * Luật chống bão: luôn hiện cái MỚI NHẤT (ghi đè cái đang hiện) và tự tắt sau 6 giây.
       * Một đợt cảnh báo hàng loạt mà xếp hàng mười bong bóng thì tệ hơn là không có — user
       * phải ngồi chờ hết hàng đợi mới thấy được tình hình hiện tại.
       */
      setBubble({
        id: ev.id,
        text: bubbleText(ev.kind, ev.title),
        severity: ev.severity,
        tone: ev.kind === 'recover' ? 'success' : undefined,
        // Nút CHỈ mở công cụ liên quan (Monitoring, URL…), không làm gì khác
        actions: eventActions(ev)
      })
    })
  }, [settings?.reactToEvents])

  /**
   * Bật/tắt click xuyên qua → nhân vật nói một câu.
   *
   * Bật mà im thì user mất luôn đường vào menu: chuột phải trần giờ rơi xuống app phía sau, và
   * cách duy nhất còn lại (Ctrl + chuột phải) là thao tác vô hình. Lần đọc cấu hình ĐẦU (mở panel,
   * mở app) không phải là "vừa đổi" nên không nói gì.
   */
  const prevClickThrough = useRef<boolean | null>(null)
  useEffect(() => {
    if (!settings) return
    const prev = prevClickThrough.current
    prevClickThrough.current = settings.clickThrough
    if (prev === null || prev === settings.clickThrough) return
    speak(settings.clickThrough ? CLICK_THROUGH_ON_LINE : CLICK_THROUGH_OFF_LINE)
  }, [settings, speak])

  // Tự tắt sau 6 giây. Hẹn giờ đặt theo `bubble.id` nên thông báo mới luôn gia hạn lại từ đầu
  // thay vì bị cái cũ tắt sớm.
  /**
   * Có nút thì sống lâu hơn (`BUBBLE_ACTION_MS`) và KHÔNG tắt trong lúc chuột đang trên bong bóng:
   * đọc xong rồi với chuột tới nút mà nó biến mất ngay trước cú bấm là kiểu lỗi làm người ta bỏ dùng.
   */
  useEffect(() => {
    if (!bubble || bubbleHover) return
    const h = setTimeout(() => setBubble(null), bubble.actions?.length ? BUBBLE_ACTION_MS : BUBBLE_MS)
    return () => clearTimeout(h)
  }, [bubble, bubbleHover])
  // Bong bóng mới thay cái cũ ngay dưới con trỏ thì không có `pointerleave` nào báo — xoá cờ theo id
  useEffect(() => setBubbleHover(false), [bubble?.id])
  const closeBubble = useCallback(() => setBubble(null), [])

  /**
   * Theo kích thước khung bằng `ResizeObserver`, không bằng sự kiện `resize` của window:
   * panel này đổi cỡ do user kéo grip `◢` hoặc bấm `⛶` — window không hề đổi.
   */
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      stageRef.current?.resize(width, height)
    })
    ro.observe(box)
    return () => ro.disconnect()
  }, [])

  const patch = useCallback(async (p: Partial<VrmSettingsDto>) => {
    setSettings(await window.infra.vrm.setSettings(p))
  }, [])

  /**
   * Chụp nhân vật ra PNG nền trong suốt. Cười trước nửa giây cho ảnh đẹp, rồi main mở hộp Lưu.
   *
   * Báo kết quả rõ ràng ở cả hai đầu: `snapshotPng` trả `null` khi khung hình trống (model chưa
   * vẽ ra gì) — lưu một file trong suốt hoàn toàn mà báo "đã lưu" là đúng kiểu xanh-mà-hỏng.
   */
  const activeLabel = active?.label ?? null
  const snapshot = useCallback(async () => {
    const stage = stageRef.current
    if (!stage) return
    stage.playExpression(['happy', 'relaxed'])
    speak('Cười lên nè~ 📸')
    await new Promise((r) => setTimeout(r, 500))
    let bytes: Uint8Array | null = null
    try {
      bytes = await stage.snapshotPng()
    } catch {
      bytes = null
    }
    if (!bytes) {
      useToastsStore.getState().push('Không chụp được ảnh trợ lý ảo: khung hình đang trống.', 'error')
      return
    }
    const res = await window.infra.vrm.savePng(bytes, snapshotFileName(activeLabel, new Date()))
    if (res.ok) {
      speak('Lưu ảnh em rồi đó Onii~ ✨')
      useToastsStore.getState().push(`Đã lưu ảnh trợ lý ảo: ${res.path}`, 'info')
    } else if (res.reason === 'io') {
      useToastsStore.getState().push(`Không lưu được ảnh: ${res.message}`, 'error')
    } else if (res.reason === 'invalid') {
      useToastsStore.getState().push('Không lưu được ảnh: dữ liệu ảnh không hợp lệ.', 'error')
    }
    // 'canceled' = user đóng hộp Lưu — không có gì để báo
  }, [speak, activeLabel])

  /** Vừa thêm một model (chọn file hoặc tải mẫu) → nạp lại danh sách + cấu hình để stage dựng nó. */
  const refreshAfterAdd = useCallback(async () => {
    setModels(await window.infra.vrm.list())
    setSettings(await window.infra.vrm.getSettings())
    setLoad({ kind: 'idle' })
  }, [])

  const pick = useCallback(async () => {
    const res = await window.infra.vrm.pick()
    if (res.ok) {
      await refreshAfterAdd()
      return
    }
    if (res.reason === 'canceled') return
    setLoad({ kind: 'error', message: pickError(res.reason, res.detail) })
  }, [])

  /** Kéo-thả file vào bảng cài đặt — main kiểm đủ như nút chọn, lỗi báo cùng một kiểu. */
  const addFromFile = useCallback(async (file: File) => {
    const res = await window.infra.vrm.addFromFile(file)
    if (res.ok) {
      await refreshAfterAdd()
      return
    }
    if (res.reason === 'canceled') return
    setLoad({ kind: 'error', message: pickError(res.reason, res.detail) })
  }, [])

  /**
   * Bỏ một model khỏi danh sách.
   *
   * **Không xoá file `.vrm` gốc** — app chỉ lưu đường dẫn, file là của user. Hỏi lại một lần vì
   * thêm lại phải đi tìm file trong máy.
   *
   * Xoá model ĐANG hiện thì `activeId` do main tự đặt về `null`; đọc lại settings rồi tự chọn
   * model còn lại đầu danh sách — để `null` thì nhân vật biến mất và user tưởng app hỏng.
   */
  /**
   * Model đang chờ user xác nhận bỏ; `null` = không hỏi gì.
   *
   * ⚠️ KHÔNG dùng `window.confirm()`. Trên Windows, hộp thoại gốc của Electron làm cửa sổ mất focus
   * ở tầng hệ điều hành: đóng hộp xong thì `<select>` không xổ ra nữa và ô nhập không gõ được, cho
   * tới khi user chuyển sang cửa sổ khác rồi quay lại. User gặp đúng vậy: bỏ một model xong, ô chọn
   * nhân vật trong bảng cài đặt chết hẳn. Hộp hỏi vẽ bằng React thì không đụng tới focus của cửa sổ.
   */
  const [removeAsk, setRemoveAsk] = useState<VrmModelDto | null>(null)

  const removeModel = useCallback(
    (id: string) => {
      const target = models.find((m) => m.id === id)
      if (target) setRemoveAsk(target)
    },
    [models]
  )

  const confirmRemove = useCallback(async (id: string) => {
    setRemoveAsk(null)
    await window.infra.vrm.remove(id)
    const list = await window.infra.vrm.list()
    setModels(list)
    const s = await window.infra.vrm.getSettings()
    // Vừa xoá đúng model đang hiện → nhảy sang model còn lại, đừng để trống
    if (!s.activeId && list.length > 0) setSettings(await window.infra.vrm.setSettings({ activeId: list[0]!.id }))
    else setSettings(s)
  }, [])

  return (
    <VrmStageShell
      dialog={
        removeAsk && (
          <RemoveModelConfirm
            model={removeAsk}
            onConfirm={() => void confirmRemove(removeAsk.id)}
            onCancel={() => setRemoveAsk(null)}
          />
        )
      }
      boxRef={boxRef}
      stageAspect={stageAspect}
      stage={stageRef.current}
      motion={motion}
      // Đi dạo lúc rảnh luôn bật (0.9.5 bỏ công tắc) — vẫn cần bộ chuyển động đã tải, xem useVrmStroll
      stroll={load.kind === 'ready' && !focus}
      clickThrough={settings?.clickThrough === true}
      groundRing={settings?.groundRing !== false}
      peek={settings?.peek !== false && !focus}
      focus={focus}
      onToggleFocus={() => void patch({ focus: !focus })}
      onSnapshot={() => void snapshot()}
      mini={settings?.mini === true}
      miniCollapsed={settings?.miniCollapsed === true}
      miniSize={settings?.miniSize ?? VRM_MINI_SIZE_DEFAULT}
      miniPos={
        settings && settings.miniPosX != null && settings.miniPosY != null
          ? { x: settings.miniPosX, y: settings.miniPosY }
          : null
      }
      onMini={(p) => void patch(p)}
      celebrate={celebrate}
      restRotationRef={rotationRef}
      bubble={bubble}
      onBubbleHover={setBubbleHover}
      onBubbleClose={closeBubble}
      onSpeak={speak}
      // `undefined` = chưa đọc xong cấu hình, khác với `null` = chưa kéo lần nào (xem chỗ dùng)
      savedPos={
        !settings ? undefined : settings.posX != null && settings.posY != null ? { x: settings.posX, y: settings.posY } : null
      }
      onSavePos={(x, y) => void patch({ posX: x, posY: y })}
      zoom={settings?.zoom ?? VRM_ZOOM_DEFAULT}
      expressions={expressions}
      models={models}
      activeModelId={settings?.activeId ?? null}
      onPickModel={(id) => void patch({ activeId: id })}
      onRemoveModel={removeModel}
      // Quên luôn vị trí đã kéo: "về mặc định" mà nhân vật vẫn đứng chỗ cũ thì nút này chỉ làm
      // một nửa việc user mong đợi (cần tải lại panel mới thấy, xem `key` ở dưới)
      onResetView={() =>
        void patch({
          zoom: VRM_ZOOM_DEFAULT,
          rotationY: 0,
          posX: null,
          posY: null,
          miniSize: VRM_MINI_SIZE_DEFAULT,
          miniPosX: null,
          miniPosY: null
        })
      }
      onCloseCharacter={onClose}
      onZoom={(deltaY) => void patch({ zoom: zoomStep(settings?.zoom ?? VRM_ZOOM_DEFAULT, deltaY) })}
      /**
       * Xoay: đẩy THẲNG vào sân khấu, `commit` mới ghi file.
       *
       * Kéo chuột sinh hàng chục sự kiện mỗi giây; gọi `patch` ở mỗi sự kiện là ngần ấy lần
       * ghi JSON xuống đĩa + ngần ấy vòng render React cho một thao tác liên tục.
       */
      onRotateBy={(rad, commit) => {
        rotationRef.current += rad
        if (commit) void patch({ rotationY: rotationRef.current })
        else stageRef.current?.setRotationY(rotationRef.current)
      }}
      /**
       * Bỏ khung CHỈ khi nhân vật đã thật sự hiện. Các trạng thái còn lại là CHỮ (chọn file,
       * đang nạp, lỗi, mất file) — chữ trên nền trong suốt đè lên Dashboard thì không đọc nổi.
       */
      /**
       * ⚠️ `loading` cũng tính là chromeless — cả lần nạp ĐẦU lẫn lúc đổi model.
       *
       * Đổi model: `chromeless` false một nhịp là effect dọn lớp nổi **đóng luôn bảng cài đặt**
       * (user chụp được: chọn model khác thì bảng biến mất).
       *
       * Lần nạp đầu: bản trước rơi về khung có nền `w-80` với chữ "Đang nạp model…" + thanh tiến độ,
       * mà khung đó còn xếp nối đuôi cả bảng công tắc bên dưới — user thấy một **khung dài từ trên
       * xuống** hiện ra rồi mới tới nhân vật, và xin bỏ hẳn. Nay chỉ còn vòng xoay đứng đúng chỗ
       * nhân vật sắp hiện.
       */
      chromeless={!!active && !active.missing && (load.kind === 'ready' || load.kind === 'loading')}
      hideFrame={!active}
      overlay={
        !active ? (
          <StartScreen
            onDownloaded={() => void refreshAfterAdd()}
            onDownloadMotions={motion.download}
            onClose={onClose}
            error={load.kind === 'error' ? load.message : null}
          />
        ) : load.kind === 'loading' ? (
          /**
           * Đang nạp (lần đầu hoặc đổi model): CHỈ một vòng xoay tại chỗ, không chữ, không nền, không
           * thanh tiến độ — panel đang ở chế độ không khung, chữ trên nền trong suốt đè lên Dashboard
           * thì không đọc nổi. Tiến độ % vẫn có ở tooltip cho ai cần.
           */
          <div className="flex items-center justify-center">
            <span
              className="border-accent/70 size-8 animate-spin rounded-full border-2 border-t-transparent"
              title={`Đang nạp trợ lý ảo… ${Math.round(load.ratio * 100)}%`}
            />
          </div>
        ) : load.kind === 'error' ? (
          <div className="text-danger p-3 text-center text-xs">{load.message}</div>
        ) : active.missing ? (
          <div className="text-warning flex flex-col items-center justify-center gap-2 p-3 text-center text-xs">
            <span>Không còn thấy file ở chỗ cũ.</span>
            <span className="text-subtle break-all">{active.path}</span>
            <button className="border-edge hover:bg-elevated rounded border px-2 py-1" onClick={() => void pick()}>
              Chọn lại file
            </button>
          </div>
        ) : null
      }
      /**
       * HÀM dựng cột, không phải phần tử dựng sẵn: khung cài đặt hai cột gọi nó **hai lần**
       * (`'left'` · `'right'`) để đặt vào hai khe hai bên nhân vật, và một lần nữa cho `'footer'`
       * (thanh chân). Chế độ có khung gọi một lần với `undefined` và nhận tất cả, xếp chồng.
       *
       * ⚠️ **`'footer'` KHÔNG được bọc thêm thẻ nào.** Thanh chân là một hàng ngang
       * (`flex ... justify-end` ở `VrmSettingsFrame`), nên bọc một `div flex-col` quanh nó là hai
       * nút xếp CHỒNG lên nhau và chiếm hết bề ngang khung — user chụp được. Cùng lý do,
       * `ModelInfo` chỉ thuộc cột trái: lọt vào thanh chân thì URL giấy phép trải ngang cả màn hình.
       */
      /**
       * ⚠️ Điều kiện có **`active`**, không chỉ `settings`.
       *
       * Chưa có model nào thì `settings` vẫn có (file cấu hình luôn tồn tại) nên bảng công tắc
       * vẫn được đổ ra — nối thẳng vào dưới `StartScreen` ở nhánh có khung (`!chromeless &&
       * controls?.()`). User mở app lần đầu chụp được đúng cảnh đó: một popup dài lê thê gồm
       * HIỂN THỊ / THÔNG BÁO / THAO TÁC / CHUYỂN ĐỘNG, mà khung `w-80` không cuộn nên đuôi bị
       * cắt cụt — nút `✕ Tắt trợ lý ảo` nằm đúng ở phần bị cắt, thành ra **không thoát ra được**.
       *
       * Chưa có model thì mọi công tắc đó đều vô nghĩa (Tóc/váy đu đưa, Nhìn theo chuột, Cỡ… đều
       * cần một nhân vật để áp lên). Màn hình mời chọn chỉ nên có đúng việc của nó: tải mẫu hoặc
       * chọn file. Lối thoát nay là nút ✕ ở khung, không phụ thuộc nội dung dài ngắn.
       */
      controls={
        settings && active
          ? (only) => (
              <Wrap plain={only === 'footer' || only === 'reset'}>
                <VrmControls
                  models={models}
                  active={active}
                  settings={settings}
                  only={only}
                  onPatch={(p) => void patch(p)}
                  onPick={() => void pick()}
                  onDropFile={(f) => void addFromFile(f)}
                  onDownloaded={() => void refreshAfterAdd()}
                  onRemoveModel={removeModel}
                  onCloseCharacter={onClose}
                  motion={motion}
                />
              </Wrap>
            )
          : null
      }
    />
  )
}

/**
 * Hỏi lại trước khi bỏ một model khỏi danh sách — thay cho `window.confirm()`, xem `removeAsk`.
 *
 * Portal ra `document.body` + `z-[200]` + `data-vrm-overlay` như `StartScreen`: khung cài đặt là
 * `fixed z-50` nên hộp vẽ trong lớp modal chung của app có thể nằm DƯỚI nó, và thiếu
 * `data-vrm-overlay` thì cú bấm "Bỏ" nổi bọt lên khung nhân vật thành một lần chạm vào người.
 */
function RemoveModelConfirm({
  model,
  onConfirm,
  onCancel
}: {
  readonly model: VrmModelDto
  readonly onConfirm: () => void
  readonly onCancel: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return createPortal(
    <div
      data-vrm-overlay
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="bg-elevated border-edge-strong flex w-full max-w-sm flex-col gap-3 rounded-xl border p-5 shadow-2xl">
        <h3 className="text-content text-sm font-semibold">Bỏ &ldquo;{model.label}&rdquo; khỏi danh sách?</h3>
        <p className="text-subtle text-xs leading-relaxed">
          File .vrm gốc trong máy <b className="text-content">không</b> bị xoá. Muốn dùng lại thì thêm file đó vào
          danh sách lần nữa.
        </p>
        <div className="flex justify-end gap-2">
          <button autoFocus className="border-edge hover:bg-input rounded border px-3 py-1.5 text-xs" onClick={onCancel}>
            Huỷ
          </button>
          <button
            className="border-danger text-danger hover:bg-danger/10 rounded border px-3 py-1.5 text-xs"
            onClick={onConfirm}
          >
            Bỏ khỏi danh sách
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

/**
 * Bọc nội dung thành cột dọc — TRỪ thanh chân, vốn là một hàng ngang.
 *
 * `plain` trả thẳng `children` không thêm thẻ nào: thanh chân đã có `flex justify-end` của
 * `VrmSettingsFrame`, bọc thêm một `flex-col` vào là hai nút xếp chồng và chiếm hết bề ngang
 * khung (user chụp được). Một component nhỏ thay vì `only === 'footer' ? ... : ...` hai lần —
 * nhánh ba-ngôi quanh một khối JSX 30 dòng là chỗ rất dễ sửa nhầm một bên.
 */
function Wrap({ plain, children }: { readonly plain: boolean; readonly children: React.ReactNode }) {
  /**
   * `min-h-0 flex-1`: thẻ này đứng giữa cột của khung cài đặt và các nhóm. Thiếu hai lớp đó thì
   * nó cao theo nội dung, nhóm `grow` (danh sách clip) không còn gì để giãn/co theo — cả cột cuộn
   * thay vì chỉ danh sách cuộn, nhóm Nhân vật trôi mất lên trên (user chụp được).
   */
  return plain ? <>{children}</> : <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">{children}</div>
}

/**
 * Khung chứa sân khấu VRM — **một cây DOM duy nhất cho mọi trạng thái**.
 *
 * Vì sao không rẽ nhánh `return` giữa "có khung" và "không khung": `createVrmStage` gắn context
 * WebGL vào đúng phần tử `<canvas>` nó nhận lúc dựng. Rẽ nhánh khiến React unmount canvas cũ và
 * mount canvas mới khi trạng thái đổi sang `ready`, stage vẫn vẽ vào canvas đã rời khỏi DOM →
 * **nhân vật biến mất mà không một lỗi nào được ném ra**. Giữ canvas ở nguyên một chỗ trong cây,
 * chỉ đổi class của khung bao quanh.
 *
 * `pointer-events-none` ở lớp ngoài khi không khung là **bắt buộc, không phải tinh chỉnh**: bỏ
 * nền đi thì ô này vô hình nhưng vẫn nuốt mọi cú click xuống Dashboard bên dưới — đúng loại
 * "xanh mà không hoạt động" ở mục 8 CLAUDE.md.
 *
 * Hệ quả phải nói thẳng với user: vùng nhận chuột là HÌNH CHỮ NHẬT bao quanh nhân vật, không
 * phải đúng đường viền cơ thể — muốn chính xác từng pixel thì phải raycast mỗi lần di chuột.
 */
function VrmStageShell({
  boxRef,
  chromeless,
  overlay,
  hideFrame,
  controls,
  stageAspect,
  stage,
  motion,
  stroll,
  clickThrough,
  groundRing,
  peek: peekSetting,
  focus,
  onToggleFocus,
  onSnapshot,
  mini,
  miniCollapsed,
  miniSize,
  miniPos,
  onMini,
  celebrate,
  restRotationRef,
  bubble,
  onBubbleHover,
  onBubbleClose,
  onSpeak,
  savedPos,
  onSavePos,
  zoom,
  onZoom,
  onRotateBy,
  expressions,
  models,
  activeModelId,
  onPickModel,
  onRemoveModel,
  onResetView,
  onCloseCharacter,
  dialog
}: {
  readonly boxRef: React.RefObject<HTMLDivElement | null>
  readonly chromeless: boolean
  readonly overlay: React.ReactNode
  /**
   * Giấu hộp có khung (vẫn giữ trong DOM). Dùng khi `overlay` tự vẽ ra giữa màn hình qua portal
   * (`StartScreen`): không giấu thì một hộp rỗng 380px nằm trơ ở góc phía sau popup.
   */
  readonly hideFrame?: boolean
  /** Dựng nội dung cài đặt — gọi hai lần cho hai cột, hoặc một lần không tham số cho bản xếp chồng. */
  readonly controls: ((only?: 'left' | 'right' | 'footer' | 'reset') => React.ReactNode) | null
  /** Tỉ lệ ngang/dọc thật của model, `null` khi chưa dựng xong. */
  readonly stageAspect: number | null
  readonly stage: VrmStage | null
  /** Thư viện chuyển động — shell dùng cho "chạm vào người", "mở chat" và đi dạo. */
  readonly motion: VrmMotionApi
  /** Model đã nạp xong (đi dạo lúc rảnh luôn bật) — xem `useVrmStroll`. */
  readonly stroll: boolean
  /** Setting "click xuyên qua" user đã bật — còn áp hay không thì xem `clickThroughActive`. */
  readonly clickThrough: boolean
  /** Setting "vòng sáng dưới chân" — chỉ vẽ khi đứng tự do, không vẽ trong bảng cài đặt (đã có bệ sáng). */
  readonly groundRing: boolean
  /** Setting "thỉnh thoảng ló ra chào" — xem `useVrmPeek`. */
  readonly peek: boolean
  /** Chế độ tập trung (`VrmSettingsDto.focus`) — đi dạo/ló ra đã tắt từ cha; ở đây tắt phần còn lại. */
  readonly focus: boolean
  readonly onToggleFocus: () => void
  /** Chụp ảnh nhân vật ra PNG (mục 📸 của menu tròn). */
  readonly onSnapshot: () => void
  /** Dạng bong bóng (`VrmSettingsDto.mini`) — đầu và vai trong khung tròn, xem `vrmMini.ts`. */
  readonly mini: boolean
  readonly miniCollapsed: boolean
  readonly miniSize: number
  readonly miniPos: MiniPoint | null
  readonly onMini: (p: MiniPatch) => void
  /** Khoá lượt pháo giấy — đổi là bắn; `null` = không bắn. */
  readonly celebrate: number | null
  /** Góc xoay user chọn — đi dạo xong thì quay mặt về đây. */
  readonly restRotationRef: React.MutableRefObject<number>
  /** Thông báo đang hiện trên đầu nhân vật; `null` = không có. */
  readonly bubble: Bubble | null
  readonly onBubbleHover: (over: boolean) => void
  /** Đóng bong bóng ngay — sau khi user bấm một nút trên đó. */
  readonly onBubbleClose: () => void
  readonly zoom: number
  readonly onZoom: (deltaY: number) => void
  /** `commit` = user đã thả tay → mới ghi vào settings. */
  readonly onRotateBy: (rad: number, commit: boolean) => void
  readonly expressions: string[]
  readonly models: VrmModelDto[]
  readonly activeModelId: string | null
  readonly onPickModel: (id: string) => void
  /** Bỏ model khỏi danh sách (không xoá file gốc). */
  readonly onRemoveModel: (id: string) => void
  readonly onResetView: () => void
  /** Cho nhân vật nói một câu trong bong bóng thoại, kèm nút mở công cụ nếu có. */
  readonly onSpeak: (text: string, actions?: BubbleAction[]) => void
  /** Vị trí đã lưu theo tỉ lệ cửa sổ (0..1); `null` = chưa kéo lần nào. */
  /** Vị trí đã lưu (tỉ lệ cửa sổ); `null` = chưa kéo lần nào, `undefined` = chưa đọc xong cấu hình. */
  readonly savedPos: { x: number; y: number } | null | undefined
  /** Ghi vị trí mới (tỉ lệ) — chỉ gọi lúc user thả tay. */
  readonly onSavePos: (x: number, y: number) => void
  /**
   * Tắt hẳn nhân vật — cho nút ✕ của khung.
   *
   * Cần ở ĐÂY chứ không chỉ trong `controls`: lối thoát phải tồn tại kể cả khi `controls` là
   * `null` (chưa có model), đúng trạng thái đã làm user kẹt.
   */
  readonly onCloseCharacter: () => void
  /** Hộp hỏi của panel cha (xác nhận bỏ model) — tự portal ra `body`, shell chỉ đặt nó vào cây. */
  readonly dialog?: React.ReactNode
}) {
  /**
   * Vị trí nhân vật, nhớ qua các lần mở app.
   *
   * Lưu theo **tỉ lệ** cửa sổ rồi đổi ra pixel lúc dựng: user đổi cỡ cửa sổ hay cắm màn hình
   * khác thì toạ độ pixel cũ trỏ ra ngoài màn hình và nhân vật biến mất không dấu vết.
   *
   * Áp MỘT lần, lúc cấu hình vừa đọc xong: áp lại mỗi render thì mỗi lần đổi cỡ cửa sổ lại giật
   * nhân vật về chỗ đã lưu, kể cả khi user vừa kéo nó đi. Không áp lúc mount được: shell mount trước
   * khi cấu hình về, đọc lúc đó luôn ra "chưa có" và vị trí đã lưu không bao giờ được dùng.
   */
  const { panelRef, pos, resetPos, moveTo, headerHandlers } = useDraggablePanel({
    onCommit: (p) => onSavePos(p.x / window.innerWidth, p.y / window.innerHeight),
    // Kéo trần nay là "níu nhân vật" (thả ra bật về chỗ cũ), nên DỜI khung phải giữ Ctrl
    requireCtrl: true,
    // Thẻ rộng gấp `VRM_WIDTH_MARGIN` lần người: kẹp theo tâm, không để lề vô hình "đụng tường"
    clampCenter: true
  })
  const posLoaded = savedPos !== undefined
  // Layout effect: đặt xong TRƯỚC lần vẽ đầu có cấu hình, nhân vật không loé lên ở góc mặc định rồi nhảy
  useLayoutEffect(() => {
    if (savedPos) moveTo({ x: savedPos.x * window.innerWidth, y: savedPos.y * window.innerHeight })
    // Chỉ theo `posLoaded`: `savedPos` đổi sau mỗi lần user thả tay, áp lại lúc đó là thừa
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posLoaded])

  /**
   * Cột dock AI bên phải đang mở → nhân vật **né sang trái đúng bề rộng dock**.
   *
   * Dock nằm trong flex row nên chiếm chỗ thật, còn panel này là `absolute` neo theo mép phải
   * CỬA SỔ — không né thì nhân vật đứng đè ngay lên khung chat của Trợ lý AI (⛶ từ bong bóng
   * chat mở ra đúng cột này). Hai cờ mirror đúng điều kiện `AiDockHost` render: thiếu cờ nào là
   * mở công cụ đó xong nhân vật vẫn đè lên.
   *
   * Né bằng `right`/`left` chứ không `transform`: không đổi kích thước nên `ResizeObserver`
   * không gọi `resize()`, camera giữ nguyên; và `getBoundingClientRect()` trả đúng vị trí mới
   * nên bong bóng thoại/menu vẫn bám theo người.
   */
  const dockOpen = useUiStore((s) => s.aiPanelOpen || s.codexPanelOpen)
  const dockWidth = useUiStore((s) => s.aiDockWidth)
  // Tính ngoài selector: selector đóng gói `dockOpen` cũ có thể trả về số cũ một lượt render,
  // và đó đúng là lượt dock vừa đóng — model sẽ đứng lệch thêm một nhịp
  const dockW = dockOpen ? dockWidth : 0

  /**
   * Nút "về mặc định" xoá vị trí đã lưu → trả panel về góc neo.
   *
   * Gọi `resetPos()` chứ **không** remount qua `key`: `boxRef` giữ thẻ canvas WebGL, mà effect
   * nạp model nằm ở component CHA nên nó không chạy lại — remount là canvas biến mất vĩnh viễn
   * và phải nạp lại model 40 MB (cùng họ với bẫy `forceContextLoss` đã dính trước đây).
   */
  useEffect(() => {
    if (savedPos === null) resetPos()
    // `resetPos` ổn định theo vòng đời hook, không cần vào deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedPos === null])
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  /** Vòng con công cụ (mục 🧰) — mở tại cùng tâm với vòng chính. */
  const [toolRing, setToolRing] = useState<{ x: number; y: number } | null>(null)
  /** Bong bóng chat AI trên đầu nhân vật. */
  const [chatOpen, setChatOpen] = useState(false)
  /**
   * Clip "đang nói" khi mở khung chat.
   *
   * Một effect theo `chatOpen` thay vì gọi ở cả **ba** chỗ mở chat (nhấn giữ, menu tròn, thu về
   * từ dock AI): ba lời gọi rải rác là ba chỗ để quên khi thêm lối vào thứ tư.
   */
  const motionPlay = motion.play
  // Chỉ chạy khi cờ ĐỔI: để `motionPlay` trong deps là clip diễn lại mỗi lần hàm đổi tham chiếu
  // (theo `installed`/`folder`) dù khung chat vẫn đang mở như cũ.
  const playRef = useRef(motionPlay)
  playRef.current = motionPlay
  useEffect(() => {
    if (chatOpen) playRef.current('chat')
  }, [chatOpen])

  /**
   * **Mở công cụ nào thì nhân vật phản ứng theo LOẠI VIỆC đó** — clip + biểu cảm + một câu nói.
   *
   * Nghe cờ `modal` của store thay vì móc vào từng nút bấm: mỗi công cụ mở được từ sidebar, lưới
   * công cụ, bảng lệnh và vòng công cụ của chính nhân vật — móc từng chỗ là bốn chỗ để quên.
   *
   * Trước đây chỉ hai công cụ (so config, replication) có phản ứng; 43 cái còn lại mở ra thì nhân
   * vật đứng im. Bảng `TOOL_ACTIVITY` gộp 27 công cụ đáng phản ứng vào 6 loại việc — công cụ
   * không có trong bảng (Cài đặt, Trợ giúp…) thì cố ý im, diễn một màn cho mỗi cú bấm là nhiễu.
   */
  const openModal = useUiStore((s) => s.modal)
  /**
   * Đọc qua `ref` để effect chỉ chạy lại khi `openModal` đổi.
   *
   * `onSpeak` là hàm mới mỗi lần cha render, `stage` đổi khi nạp model — để chúng trong deps là
   * nhân vật diễn lại cả màn mỗi lần state panel nhúc nhích, dù user không mở công cụ nào.
   */
  const reactRef = useRef({ speak: onSpeak, stage, play: motionPlay })
  reactRef.current = { speak: onSpeak, stage, play: motionPlay }
  const focusRef = useRef(focus)
  focusRef.current = focus
  /**
   * Công cụ đã diễn rồi — chốt chặn để một lần mở chỉ có MỘT màn.
   *
   * `motionPlay` từng nằm trong deps và nó đổi tham chiếu theo `folder`/`installed`, nên effect
   * chạy lại giữa chừng và nhân vật nói lại câu cũ. `folderInput` đã được memo hoá nên vòng lặp
   * đã đứt, nhưng deps chỉ còn `openModal` + cờ này thì về sau có thêm phụ thuộc mới cũng không
   * tái hiện lỗi — thứ quyết định "đã diễn chưa" là CÔNG CỤ ĐANG MỞ, không phải danh tính hàm.
   */
  const reactedFor = useRef<string | null>(null)
  /** Bong bóng đang thu gọn — gán ở dưới, sau khi biết cài đặt/chat có đang mở không. */
  const collapsedRef = useRef(false)
  useEffect(() => {
    if (!openModal) {
      reactedFor.current = null // đóng công cụ → lần mở sau được diễn lại
      return
    }
    if (reactedFor.current === openModal) return
    // Chế độ tập trung: mở công cụ thì nhân vật không diễn — mỗi cú bấm một màn 7 giây là gây chú ý
    if (focusRef.current || collapsedRef.current) return
    const activity = activityForTool(openModal)
    if (!activity) return
    reactedFor.current = openModal
    reactRef.current.play(activity)
    // Biểu cảm: thử lần lượt, model có cái nào thì `playExpression` dùng cái đó
    reactRef.current.stage?.playExpression(ACTIVITY_EXPRESSION[activity])
    reactRef.current.speak(activityLine(activity))
  }, [openModal])
  /** Đọc `motion` trong hẹn giờ mà không phải đặt lại lịch mỗi lần state của hook đổi. */
  const motionRef2 = useRef(motion)
  motionRef2.current = motion

  /**
   * Clip "đứng thư giãn" chạy THƯA (90–180 giây một lần), không phải nền liên tục.
   *
   * Lý do không cho lặp mãi: clip chạy thì stage tắt toàn bộ lớp tự sinh — mất nhìn theo chuột,
   * kéo níu, tay đu theo quán tính. Để nó chiếm chỗ vĩnh viễn là đánh đổi cả phần tương tác lấy
   * một vòng lặp 8 giây. Thỉnh thoảng chen vào thì được cả hai.
   *
   * Đọc cờ bận qua `ref` (xem `hintBusyRef`) nên không phải đặt lại hẹn giờ mỗi lần một cờ đổi.
   */
  useEffect(() => {
    if (!chromeless) return
    let timer = 0
    const fire = (): void => {
      // Đang đi dạo thì nhường: `play` cũng tự nhường (lượt đi giữ vai idle), đây chỉ là chốt sớm
      if (!hintBusyRef.current && !strollingRef.current && !focusRef.current) motionRef2.current?.play('idle')
      timer = window.setTimeout(fire, motionIdleDelayMs(Math.random))
    }
    timer = window.setTimeout(fire, motionIdleDelayMs(Math.random))
    return () => clearTimeout(timer)
  }, [chromeless])
  /**
   * Nối với nút "thu về nhân vật" trên dock AI: báo cho dock biết có nhân vật để về, và nhận yêu
   * cầu mở bong bóng từ đó. So với bộ đếm ĐÃ THẤY chứ không so với 0: store sống qua các lần
   * mount, mount lại mà thấy đếm > 0 rồi tự bật chat là sai.
   */
  useEffect(() => {
    useVrmChatStore.getState().setAttached(stage !== null)
    return () => useVrmChatStore.getState().setAttached(false)
  }, [stage])
  const openReq = useVrmChatStore((s) => s.openRequest)
  const seenReq = useRef(openReq)
  useEffect(() => {
    if (openReq === seenReq.current) return
    seenReq.current = openReq
    setChatOpen(true)
    useVrmChatStore.getState().setMini(false)
  }, [openReq])
  /** Ctrl+Shift+I khi nhân vật đang hiện: bật/tắt bong bóng chat. Cùng kiểu bộ đếm đã thấy như trên. */
  const toggleReq = useVrmChatStore((s) => s.toggleRequest)
  const seenToggle = useRef(toggleReq)
  useEffect(() => {
    if (toggleReq === seenToggle.current) return
    seenToggle.current = toggleReq
    useVrmChatStore.getState().setMini(false)
    setChatOpen((v) => !v)
  }, [toggleReq])
  /** Ctrl+Shift+I lúc nhân vật đang tắt: App bật panel + đặt cờ; mở chat khi đã đứng trên màn. */
  const openWhenReady = useVrmChatStore((s) => s.openWhenReady)
  useEffect(() => {
    if (!openWhenReady || !stage || !chromeless) return
    useVrmChatStore.getState().setOpenWhenReady(false)
    useVrmChatStore.getState().setMini(false)
    setChatOpen(true)
  }, [openWhenReady, stage, chromeless])
  /** Bảng hai bên đang mở: biểu cảm / đổi nhân vật; `null` = không mở. */
  const [side, setSide] = useState<'expr' | 'models' | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  /**
   * ==== DẠNG BONG BÓNG ==== (`vrmMini.ts`)
   *
   * Mở cài đặt thì tạm về toàn thân: khung cài đặt chừa sẵn một khe cho cả người, và đó là chỗ xem
   * thử nhân vật. Đóng lại là về bong bóng.
   *
   * Thu gọn mà đang mở chat thì hiện mặt ra trong lúc chat — nói chuyện với một cái chấm thì kỳ.
   */
  const miniOn = mini && chromeless && !showSettings
  const collapsedOn = miniOn && miniCollapsed && !chatOpen
  collapsedRef.current = collapsedOn
  // Canvas là con của khung nhưng do stage tự chèn, nên bo tròn phải ghi thẳng lên nó
  useLayoutEffect(() => {
    if (!stage) return
    stage.canvas.style.borderRadius = miniOn ? '50%' : ''
    stage.setFraming(miniOn ? 'bust' : 'full')
  }, [stage, miniOn])
  /**
   * Không ai dùng app (mất focus, không rê chuột, không sự kiện — `useVrmAway`) → đứng yên ở khung
   * cuối. Cờ bận gán ở dưới, sau khi biết đang ló ra / đi dạo hay không: hook đọc nó lúc hết giờ.
   */
  const awayBusyRef = useRef(false)
  const still = useVrmAway({ enabled: stage !== null, busyRef: awayBusyRef })
  // Thu gọn hoặc đang đứng yên = NGỪNG VẼ. Chấm tròn là khung hình cuối, trình duyệt tự co lại — không tốn GPU nữa
  useEffect(() => {
    stage?.setPaused(collapsedOn || still)
  }, [stage, collapsedOn, still])
  // Chế độ yên: không tự xoay một vòng (cử chỉ nhỏ, nháy mắt vẫn còn). Bong bóng cũng vậy: quay một
  // vòng trong khung chỉ thấy đầu là vài giây nhìn vào gáy
  useEffect(() => {
    stage?.setCalm(focus || miniOn)
  }, [stage, focus, miniOn])
  const miniPose = useVrmMini({
    enabled: miniOn,
    size: miniSize,
    collapsed: collapsedOn,
    saved: miniPos,
    area: { bottomReserve: STATUSBAR_H, dockW },
    onCommit: (f) => onMini({ miniPosX: f.x, miniPosY: f.y })
  })
  const miniShown = collapsedOn ? VRM_MINI_DOT : miniSize
  // Bong bóng nảy nhẹ khi hiện ra — thay cho lượt trồi lên từ vòng sáng (dạng này không có chân)
  useEffect(() => {
    if (!miniOn || !stage || collapsedRef.current || !vrmIntroWanted()) return
    boxRef.current?.animate(
      [
        // Nảy từ TÂM: neo góc trên trái của khung chỉ dành cho lúc thu gọn
        { transform: 'scale(0.6)', transformOrigin: 'center', opacity: 0 },
        { transform: 'scale(1.05)', transformOrigin: 'center', opacity: 1, offset: 0.7 },
        { transform: 'scale(1)', transformOrigin: 'center', opacity: 1 }
      ],
      { duration: 320, easing: 'ease-out' }
    )
  }, [miniOn, stage, boxRef])
  /** Cảnh báo tới lúc đang thu gọn: chấm giữ màu của nó cho tới khi mở ra — bong bóng thoại thì tự tắt. */
  const bubbleAlert = miniAlertOf(bubble)
  const [unseen, setUnseen] = useState<MiniAlert | null>(null)
  useEffect(() => {
    if (!collapsedOn) setUnseen(null)
    else if (bubbleAlert) setUnseen(bubbleAlert)
  }, [collapsedOn, bubbleAlert, bubble?.id])
  // Mọi bảng nổi bám theo `anchorRect()` ĐO LÚC RENDER, tức trước khi khung kịp đổi dạng → vẽ lại
  // một lần nữa khi đã đổi xong, không thì bong bóng thoại treo ở chỗ của dạng cũ
  const [, bumpAnchor] = useState(0)
  useEffect(() => {
    const h = window.setTimeout(() => bumpAnchor((n) => n + 1), 340)
    return () => clearTimeout(h)
  }, [miniOn])

  const toggleMini = (): void => {
    if (mini) {
      onMini({ mini: false })
      onSpeak('Em đứng dậy nè~ ✨')
      return
    }
    /**
     * Lần đầu đổi dạng mà user đã kéo nhân vật đi chỗ khác: bong bóng hiện đúng chỗ cái ĐẦU đang đứng.
     * Cho về góc mặc định thì nhân vật vụt sang đầu kia màn hình. Chưa kéo bao giờ thì góc mặc định
     * của hai dạng vốn trùng nhau.
     */
    let seed: MiniPatch = {}
    if (miniPos === null && pos) {
      const r = anchorRect()
      const f = miniFracOf({ x: r.left + r.width / 2 - miniSize / 2, y: r.top }, miniSize, {
        viewportW: window.innerWidth,
        viewportH: window.innerHeight,
        bottomReserve: STATUSBAR_H,
        dockW: 0
      })
      seed = { miniPosX: f.x, miniPosY: f.y }
    }
    onMini({ mini: true, miniCollapsed: false, ...seed })
    onSpeak('Em vào bong bóng rồi nè~ kéo em đi đâu cũng được 🎈')
  }
  const setCollapsed = (on: boolean): void => {
    // Đang chat thì chấm bị giữ mở (xem trên) — bấm thu gọn mà không đóng chat là bấm không ăn
    if (on) setChatOpen(false)
    onMini(on ? { mini: true, miniCollapsed: true } : { miniCollapsed: false })
  }

  /** Vòng sáng dưới chân có đang vẽ không, và nó thò dưới đáy khung bao nhiêu px (xem `VrmGroundRing`). */
  const ringShown = groundRing && chromeless && !showSettings && !miniOn
  const [ringBelow, setRingBelow] = useState(0)
  /**
   * Lượt xuất hiện (trồi lên từ vòng sáng + vẫy tay) — mỗi sân khấu mới một lần. Trong bảng cài đặt
   * thì không vẽ vòng (đã có bệ sáng), người vẫn trồi lên từ mặt sàn. User tắt vòng sáng thì vòng chỉ
   * hiện làm "cửa" trong lượt này rồi mờ đi (`'leave'`).
   */
  const intro = useVrmIntro(stage, chromeless && !miniOn)
  const introRing = intro.active && chromeless && !showSettings && !miniOn
  /**
   * Lối vào ngoài panel (mục "Trợ lý ảo" ở sidebar, palette…) xin mở khung cài đặt. Chỉ tiêu thụ
   * khi đã `chromeless`: lần mở đầu model còn đang nạp, khung chưa dựng được (khe giữa đo theo
   * bề ngang model) — cờ chờ tới lúc nhân vật hiện rồi mới mở, nên một cú bấm là đủ.
   */
  const settingsRequested = useUiStore((s) => s.vrmSettingsRequested)
  useEffect(() => {
    // `stageAspect` có = nhân vật đã hiện và đo được bề ngang thật: nay panel không khung ngay từ
    // lúc đang nạp, nên phải chờ thêm cái này thì khe giữa khung cài đặt mới tính đúng
    if (!settingsRequested || !chromeless || stageAspect === null) return
    setShowSettings(true)
    setMenu(null)
    setToolRing(null)
    setSide(null)
    useUiStore.getState().setVrmSettingsRequested(false)
  }, [settingsRequested, chromeless, stageAspect])

  /**
   * ==== GỢI Ý THAO TÁC — nhân vật tự kể lúc rảnh ====
   *
   * Mọi thao tác với nhân vật đều vô hình (nhấn giữ, click phải, Shift+kéo, Ctrl+lăn) — không
   * nói thì user không bao giờ biết. Lịch thưa: 25 s sau khi nạp, rồi 3–6 phút một câu; **chỉ
   * gợi thao tác chưa làm** (`useVrmHintsStore` nhớ qua các lần mở app), làm hết thì im hẳn.
   *
   * Im khi đang bận: chat/menu/bảng bên/dock đang mở, hoặc đang có bong bóng khác (cảnh báo hệ
   * thống quan trọng hơn lời gợi ý). Đọc trạng thái qua `ref` để không phải đặt lại hẹn giờ mỗi
   * lần một cờ đổi — đặt lại là nhịp bị trôi và câu gợi ý tới đúng lúc user vừa đóng menu.
   */
  const hintsDone = useVrmHintsStore((s) => s.done)
  const markHintDone = useVrmHintsStore((s) => s.markDone)
  const hintBusyRef = useRef(false)
  // Thu gọn = user muốn nó đứng ngoài lề → gợi ý, giới thiệu công cụ và clip chờ đều nghỉ. Đứng yên
  // cũng vậy: không ai nhìn, mà sân khấu đã dừng thì đi dạo / ló ra chỉ là trượt một tấm ảnh tĩnh
  hintBusyRef.current =
    !!menu || !!toolRing || !!side || showSettings || chatOpen || dockOpen || !!bubble || collapsedOn || still
  /** Lượt ló ra (`useVrmPeek`) chờ cả lượt xuất hiện và hộp thoại của app — chúng không làm đi dạo/gợi ý phải chờ. */
  const peekBlockRef = useRef(false)
  peekBlockRef.current = hintBusyRef.current || intro.active || !!openModal

  /**
   * ==== CLICK XUYÊN QUA ==== (`vrmClickThrough.ts`)
   *
   * Khung nhân vật thôi nhận chuột (`pointer-events-none`), nên bấm/cuộn/kéo trên người đều rơi
   * xuống app phía sau. Vì khung không còn sự kiện nào, "con trỏ có trên người không" phải hỏi từ
   * `pointermove` của CẢ CỬA SỔ — rồi đi đúng đường hit-test của cú click (`hitTest`, hộp quanh
   * xương), nên vùng làm mờ trùng với vùng bấm vào được khi tắt tính năng.
   *
   * Không cần tạm tắt click-through khi mở menu như `desktop-companion`: bên đó cả cửa sổ pet mù
   * chuột, ở đây menu và các bảng là phần tử riêng ngoài khung, luôn bấm được.
   */
  // Chấm thu gọn thì luôn bấm được: nó chỉ 48px, và bấm vào là cách duy nhất ai cũng biết để mở lại
  const ctActive =
    clickThroughActive({ setting: clickThrough, chromeless, settingsOpen: showSettings, dockOpen }) && !collapsedOn
  const miniOnRef = useRef(miniOn)
  miniOnRef.current = miniOn
  const ctActiveRef = useRef(ctActive)
  ctActiveRef.current = ctActive
  /** Con trỏ đang trên người (đã trễ `SEE_THROUGH_LEAVE_MS` lúc rời) — chỉ đổi khi vào/ra, không mỗi lần di chuột. */
  const [ctHover, setCtHover] = useState(false)
  const ctFaded = seeThroughFaded({ active: ctActive, over: ctHover, uiOpen: !!menu || !!toolRing || !!side || chatOpen })
  useEffect(() => {
    if (!ctActive || !stage) return
    let leave = 0
    let hovering = false
    let last: { x: number; y: number } | null = null
    let lastMoveAt = 0
    /** Có iframe plugin trên trang? Chỉ khi đó `pointermove` mới có thể "biến mất" dưới con trỏ. */
    const hasFrames = (): boolean => document.querySelector('iframe') !== null
    const over = (x: number, y: number): boolean => {
      const box = boxRef.current
      if (!box) return false
      const p = pointInBoxNdc(x, y, box.getBoundingClientRect())
      if (p === null) return false
      return miniOnRef.current ? inMiniCircle(p.nx, p.ny) : stage.hitTest(p.nx, p.ny)
    }
    const setHover = (v: boolean): void => {
      if (v) {
        clearTimeout(leave)
        leave = 0
        if (!hovering) {
          hovering = true
          setCtHover(true)
        }
        return
      }
      if (!hovering || leave) return
      leave = window.setTimeout(() => {
        leave = 0
        hovering = false
        setCtHover(false)
      }, SEE_THROUGH_LEAVE_MS)
    }
    const onMove = (e: PointerEvent): void => {
      lastMoveAt = Date.now()
      last = { x: e.clientX, y: e.clientY }
      setHover(over(e.clientX, e.clientY))
    }
    /**
     * Nhân vật tự đi khỏi chỗ con trỏ đang ĐỨNG YÊN (đi dạo bắt đầu đúng lúc user không đụng
     * chuột): không có `pointermove` nào báo, thiếu bước này thì nó đi dạo trong trạng thái mờ 15%.
     * Chỉ làm việc khi đang mờ.
     */
    const recheck = window.setInterval(() => {
      if (hovering && last) setHover(over(last.x, last.y))
    }, 400)
    /**
     * Con trỏ ở TRÊN iframe plugin (tiến trình khác): trang này không nhận `pointermove` nào, nên
     * hỏi main con trỏ đang ở đâu. Chỉ hỏi khi có iframe và đã vài trăm ms không có `pointermove`.
     */
    let polling = false
    const poll = window.setInterval(() => {
      if (polling || document.hidden || !hasFrames() || Date.now() - lastMoveAt < CURSOR_POLL_MS * 2) return
      polling = true
      void window.infra.vrm
        .cursor()
        .then((p) => {
          last = p
          setHover(p !== null && over(p.x, p.y))
        })
        .catch(() => undefined)
        .finally(() => {
          polling = false
        })
    }, CURSOR_POLL_MS)
    // Con trỏ ra khỏi cửa sổ (sang app khác): từ đó không còn `pointermove` nào → coi như đã rời người
    const onOut = (e: MouseEvent): void => {
      if (e.relatedTarget !== null) return
      // Vào iframe plugin cũng báo relatedTarget null: để vòng hỏi main quyết định con trỏ còn trong cửa sổ không
      if (hasFrames()) return
      last = null
      setHover(false)
    }
    const inOverlay = (e: Event): boolean =>
      e.target instanceof Element && e.target.closest('[data-vrm-overlay]') !== null
    const wanted = (e: MouseEvent): boolean =>
      !inOverlay(e) && ctrlMenuWanted({ active: true, over: over(e.clientX, e.clientY), ctrlKey: e.ctrlKey })
    /**
     * Nuốt CẢ CHUỖI sự kiện của cú Ctrl + chuột phải đó, không chỉ `contextmenu`: terminal (xterm)
     * phản ứng ngay từ `mousedown` (lấy focus, chọn từ) — chặn mỗi bước cuối là app phía sau vẫn
     * nhận nửa đầu. Nghe ở pha CAPTURE của `window` để chạy trước mọi listener của app, kể cả
     * listener gốc của React. Cú nào không dành cho nhân vật thì để nguyên, không đụng tới.
     */
    const swallow = (e: MouseEvent): void => {
      if (e.button !== 2 || !wanted(e)) return
      e.preventDefault()
      e.stopPropagation()
    }
    const onContext = (e: MouseEvent): void => {
      if (!wanted(e)) return
      e.preventDefault()
      e.stopPropagation()
      setMenu({ x: e.clientX, y: e.clientY })
      markHintDone('menu')
    }
    const SWALLOW = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick'] as const
    window.addEventListener('pointermove', onMove, { capture: true, passive: true })
    window.addEventListener('mouseout', onOut, true)
    for (const t of SWALLOW) window.addEventListener(t, swallow, true)
    window.addEventListener('contextmenu', onContext, true)
    return () => {
      clearTimeout(leave)
      clearInterval(recheck)
      clearInterval(poll)
      window.removeEventListener('pointermove', onMove, { capture: true })
      window.removeEventListener('mouseout', onOut, true)
      for (const t of SWALLOW) window.removeEventListener(t, swallow, true)
      window.removeEventListener('contextmenu', onContext, true)
      setCtHover(false)
    }
  }, [ctActive, stage, boxRef, markHintDone])

  const hintsDoneRef = useRef(hintsDone)
  hintsDoneRef.current = hintsDone
  const lastHintRef = useRef<string | null>(null)
  /** Lượt nói trước là gợi ý thao tác hay giới thiệu công cụ — để xen kẽ hai loại (`pickTipKind`). */
  const lastTipKindRef = useRef<'gesture' | 'tool' | null>(null)
  const tTip = useT()
  const tTipRef = useRef(tTip)
  tTipRef.current = tTip
  useEffect(() => {
    // Chế độ tập trung: không gợi ý, không giới thiệu — nhân vật chỉ lên tiếng khi có cảnh báo
    if (!chromeless || focus) return
    let timer = 0
    /** Công cụ trong danh mục THẬT (Sơ đồ hạ tầng có thể đang ẩn) — tính lại mỗi lượt vì lượt dùng đổi liên tục. */
    const introInput = (): { candidates: string[]; used: string[]; introduced: string[]; shownAt: number[] } => {
      const usage = useToolUsageStore.getState().usage
      const candidates = TOOL_INTRO_IDS.filter((id) => TOOLS.some((x) => x.id === id))
      const used = candidates.filter((id) => {
        const tool = TOOLS.find((x) => x.id === id)
        return !!tool && (usage[toolKey(tool)]?.count ?? 0) > 0
      })
      const { introduced, introAt } = useVrmHintsStore.getState()
      return { candidates, used, introduced, shownAt: introAt }
    }
    const fire = (): void => {
      if (hintBusyRef.current) {
        timer = window.setTimeout(fire, HINT_RETRY_MS)
        return
      }
      // Đang click xuyên qua thì không gợi THAO TÁC: mọi gợi ý đều dạy chạm/kéo/nhấn giữ/chuột phải
      // trần — đúng những thứ lúc này rơi xuống app phía sau. Giới thiệu công cụ thì vẫn được.
      // Dạng bong bóng: kéo trần là DỜI, không níu và không cần Ctrl → hai câu đó thành chỉ sai
      const done = miniOnRef.current ? [...hintsDoneRef.current, 'move', 'tug'] : hintsDoneRef.current
      const gesture = ctActiveRef.current ? null : pickHint(done, lastHintRef.current, Math.random)
      const input = introInput()
      const now = Date.now()
      const toolId = pickToolIntro({ ...input, now })
      const kind = pickTipKind(!!gesture, !!toolId, lastTipKindRef.current)
      if (kind === 'gesture' && gesture) {
        lastHintRef.current = gesture.id
        lastTipKindRef.current = 'gesture'
        onSpeak(gesture.text)
      } else if (kind === 'tool' && toolId) {
        const tool = TOOLS.find((x) => x.id === toolId)!
        const t = tTipRef.current
        useVrmHintsStore.getState().markIntroduced(toolId, now)
        lastTipKindRef.current = 'tool'
        onSpeak(toolIntroLine(t(tool.menuKey), t(tool.descKey)), [{ tool: toolId, hostId: null, tryIt: true }])
      } else if (!toolIntroLeft(input) && pickHint(hintsDoneRef.current, null, Math.random) === null) {
        return // đã làm hết thao tác và hết công cụ để giới thiệu → thôi hẳn, không hẹn nữa
      }
      timer = window.setTimeout(fire, hintDelayMs(Math.random))
    }
    timer = window.setTimeout(fire, HINT_FIRST_MS)
    return () => clearTimeout(timer)
  }, [chromeless, onSpeak, focus])
  /** Toạ độ X lúc bắt đầu Shift+kéo; `null` = không đang xoay. */
  const rotating = useRef<number | null>(null)
  /** Điểm bấm lúc bắt đầu kéo-níu (kéo trần trên thân người); `null` = không đang níu. */
  const tugStart = useRef<{ x: number; y: number } | null>(null)

  /**
   * Nhấn GIỮ trên người → mở chat (§5).
   *
   * Ba ref chứ không state: tất cả đều đọc/ghi ngay trong handler chuột, mà state thì phải chờ
   * một vòng render mới thấy giá trị mới — đủ để bỏ lỡ đúng cái sự kiện cần chặn.
   */
  const holdTimer = useRef<number | null>(null)
  const holdStart = useRef<{ x: number; y: number } | null>(null)
  /** Nhấn giữ vừa kích hoạt → nuốt luôn `click` theo sau. */
  const holdFired = useRef(false)
  const cancelHold = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current)
    holdTimer.current = null
    holdStart.current = null
  }, [])
  // Panel đóng giữa lúc đang hẹn giờ thì hẹn vẫn nổ và mở chat của một panel đã biến mất
  useEffect(() => cancelHold, [cancelHold])

  /**
   * Công cụ đã ghim trên Dashboard, đưa thẳng vào vòng con.
   *
   * Dùng lại `useToolUsageStore.pinned` + `openTool()` — **không** tự dựng danh sách thứ hai:
   * `openTool` là nơi duy nhất biết công cụ nào mở dạng popup, cái nào mở dạng tab, nên đi
   * đường khác là sớm muộn cũng lệch với Dashboard.
   *
   * Cắt ở 10 mục: vòng tròn còn phải đủ chỗ cho nút "Tất cả", và quá nhiều nút thì vòng nở ra
   * to hơn cả nhân vật.
   */
  const pinnedIds = useToolUsageStore((s) => s.pinned)
  const t = useT()
  const pinnedToolActions = useMemo<RadialAction[]>(() => {
    const byKey = new Map(TOOLS.map((tool) => [toolKey(tool), tool]))
    const actions: RadialAction[] = []
    for (const id of pinnedIds.slice(0, 10)) {
      const tool = byKey.get(id)
      if (!tool) continue // công cụ đã bị bỏ khỏi catalog nhưng còn sót trong danh sách ghim
      const { icon, name } = splitMenuLabel(t(tool.menuKey))
      actions.push({
        id,
        icon,
        label: name,
        onSelect: () => {
          openTool(tool)
          onSpeak(openedLine(name))
        }
      })
    }
    actions.push({
      id: 'all-tools',
      icon: '⊞',
      label: 'Tất cả công cụ',
      onSelect: () => useTabsStore.getState().openToolTab('features')
    })
    return actions
  }, [pinnedIds, t, onSpeak])

  /** Nút trên bong bóng → nút bấm được. Công cụ không có trong danh mục (đang ẩn) thì bỏ nút đó. */
  const bubbleButtons = useMemo<VrmBubbleButton[] | undefined>(() => {
    if (!bubble?.actions?.length) return undefined
    const out: VrmBubbleButton[] = []
    for (const a of bubble.actions) {
      const tool = TOOLS.find((x) => x.id === a.tool)
      if (!tool) continue
      const { name } = splitMenuLabel(t(tool.menuKey))
      out.push({
        label: a.tryIt ? t('vrmChat.tryTool') : t('vrmChat.openTool', { name }),
        onClick: () => {
          openTool(tool)
          onBubbleClose()
        }
      })
    }
    return out.length > 0 ? out : undefined
  }, [bubble, t, onBubbleClose])

  /**
   * Vùng **THÂN NGƯỜI** trên màn hình, để bảng hai bên bám đúng hai mép người.
   *
   * ⚠️ Phải quy về thân người bằng `vrmBodyRect`, **không** dùng thẳng vùng thẻ: thẻ rộng gấp
   * `VRM_WIDTH_MARGIN` (2,2×) lần người, phần dư là lề trong suốt cho clip giang tay. Dùng mép
   * thẻ thì hai cột của `VrmSidePanel` cách nhau đúng bề ngang thẻ — đo ở cỡ mặc định: người
   * ~150px mà hai cột cách 330px, tức **hở 180px** mỗi bên toàn khoảng trống. Đúng lỗi user
   * chụp được ("hai cột cách rất xa nhau").
   */
  const anchorRect = (): { left: number; top: number; width: number; height: number } => {
    // Bong bóng không có lề trong suốt, và chỗ đứng đã tính sẵn — khỏi đo DOM đang trượt dở
    if (miniOn) return { left: miniPose.box.x, top: miniPose.box.y, width: miniShown, height: miniShown }
    const r = boxRef.current?.getBoundingClientRect()
    return r
      ? vrmBodyRect({ left: r.left, top: r.top, width: r.width, height: r.height })
      : { left: 0, top: 56, width: 200, height: 440 }
  }

  // Quay lại trạng thái có khung thì dọn hết lớp nổi: lúc đó controls đã hiện thẳng trong
  // panel, để hộp nổi chồng lên nữa là hiện hai bản của cùng một thứ.
  useEffect(() => {
    if (!chromeless) {
      setShowSettings(false)
      setMenu(null)
      setToolRing(null)
      setChatOpen(false)
      setSide(null)
    }
  }, [chromeless])

  /**
   * Bề rộng khung ôm sát thân người.
   *
   * Chiều cao cố định, bề rộng suy từ tỉ lệ THẬT của model. Đặt số cứng (260px như trước) thì
   * model gầy thừa khoảng trống hai bên — mà khoảng trống ấy vẫn nuốt chuột — còn model có
   * váy xoè thì **bị cắt mất hai bên**. `stageAspect` chưa có (đang nạp) thì dùng 0.6 tạm.
   */
  /**
   * Khung phóng to theo `zoom`: phóng model mà giữ nguyên khung thì nhân vật tràn ra ngoài và
   * **bị cắt** bởi mép khung — vùng nhận chuột cũng lệch theo.
   */
  /**
   * Mở cài đặt thì **kẹp cỡ** về trần thấp, kể cả khi user đã đặt lớn từ trước.
   *
   * Chỉ chặn ở thanh trượt là chưa đủ: cỡ lưu trong settings có thể đã là 300% từ lần trước, mở
   * cài đặt ra là nhân vật tràn sang hai cột. Kẹp ở đây thì mọi đường vào đều an toàn, và đóng
   * cài đặt là về đúng cỡ user đã chọn — không ghi đè settings.
   */
  const effZoom = showSettings && chromeless ? Math.min(zoom, VRM_ZOOM_MAX_IN_SETTINGS) : zoom
  const H = Math.round(440 * effZoom)
  const width = Math.round(H * (stageAspect ?? 0.6))
  /**
   * Khung cài đặt + chỗ đứng trong khe giữa — **một nguồn** cho cả hai: `settingsBox` truyền thẳng
   * xuống `VrmSettingsFrame`, `settingsSlot` đặt nhân vật. Trước đây khung tự tính lại từ bề ngang
   * ĐO ĐƯỢC của thẻ nhân vật (đã bị `scale` co lại) nên khe bên khung khác khe bên nhân vật.
   */
  /** Lề trong suốt mỗi bên của thẻ — xem `vrmSideMargin`. */
  const sideMargin = vrmSideMargin(width)
  /**
   * Đi dạo lúc rảnh — chỉ ở chế độ không khung, và tắt khi cài đặt/dock mở: cả hai đặt nhân vật ở
   * chỗ khác (khe giữa khung cài đặt, sát cột dock), trượt thêm là lệch khỏi chỗ đó.
   */
  const strollingRef = useVrmStroll({
    stage,
    motion,
    panelRef,
    enabled: stroll && chromeless && !showSettings && !dockOpen && !miniOn,
    busyRef: hintBusyRef,
    restRotationRef,
    sideMargin,
    pos
  })
  /**
   * Thỉnh thoảng chìm xuống vòng sáng rồi ló lên ở mép một khung khác, vẫy tay rồi về. Đang ló thì
   * mọi thứ khác dùng `hintBusyRef` (đi dạo, clip idle, gợi ý) đều chờ — gán lại ở dưới vì dòng
   * tính cờ ở trên chạy trước khi có `peek.active`.
   */
  const peek = useVrmPeek({
    stage,
    enabled: peekSetting && chromeless && !showSettings && !dockOpen && !miniOn && vrmIntroWanted(),
    panelRef,
    blockedRef: peekBlockRef,
    busyRef: hintBusyRef,
    strollingRef,
    motion,
    restRotationRef
  })
  if (peek.active) hintBusyRef.current = true
  /**
   * Ngủ gật lúc rảnh (`useVrmRest`). `busy` tính TRƯỚC khi cộng cờ ngủ vào `hintBusyRef` ở dưới — nếu
   * không, đang ngủ là "đang bận", bận thì tỉnh, tỉnh thì hết bận: nhân vật nhấp nháy ngủ-thức mãi.
   */
  const rest = useVrmRest({
    stage,
    enabled: chromeless && !showSettings && !dockOpen && !collapsedOn && stage !== null,
    busy: hintBusyRef.current || intro.active,
    strollingRef
  })
  // Đang ngủ thì đi dạo, ló ra, clip chờ và lời gợi ý đều chờ — ngủ mà vẫn đi dạo là vô lý
  if (rest.resting) {
    hintBusyRef.current = true
    peekBlockRef.current = true
  }
  /**
   * Nhân vật đang làm gì đó trên màn hình → chưa được đứng yên (`useVrmAway` đọc lúc hết giờ). Dừng
   * giữa lượt ló ra là đóng băng nửa người dưới mép khung; dừng lúc bong bóng cảnh báo đang hiện là
   * mất phản ứng. Không tính chat / dock đang mở: chúng có thể mở cả ngày, mà chữ không cần canvas chạy.
   */
  awayBusyRef.current =
    !!menu ||
    !!toolRing ||
    !!side ||
    showSettings ||
    !!bubble ||
    celebrate !== null ||
    intro.active ||
    peek.active ||
    strollingRef.current ||
    miniPose.dragging
  // Cho console/harness: `vrmPeekNow()` ló ngay, khỏi chờ 2–3 phút; `vrmPeekNow('side')` chọn đúng kiểu
  useEffect(() => {
    const w = window as unknown as { vrmPeekNow?: (kind?: 'edge' | 'floor' | 'side') => void }
    w.vrmPeekNow = peek.trigger
    return () => {
      if (w.vrmPeekNow === peek.trigger) delete w.vrmPeekNow
    }
  }, [peek.trigger])
  const settingsBox = settingsFrameBox(window.innerWidth, window.innerHeight, width)
  const settingsSlot = characterSlotInSettings(settingsBox, width, H)
  // Hai thứ trên đọc cỡ màn hình lúc render: đổi cỡ cửa sổ khi bảng đang mở thì phải render lại,
  // không thì khung đứng ở tâm cũ còn nhân vật đứng theo khe cũ
  const [, bumpViewport] = useState(0)
  useEffect(() => {
    if (!showSettings) return
    const onResize = (): void => bumpViewport((n) => n + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [showSettings])

  return (
    <>
      {dialog}
      {/* Lớp hiệu ứng SAU người ở chỗ ló: TRƯỚC thẻ nhân vật, cùng tầng z-40 → nằm sau canvas (xem `VrmPeekPortal`) */}
      {peek.portal && (
        <div className="pointer-events-none absolute inset-0 z-40 overflow-clip">
          <VrmPeekPortal portal={peek.portal} />
        </div>
      )}
      <div
        ref={panelRef}
        // Đứng yên: hoạt ảnh CSS quanh nhân vật (vòng sáng, lấp lánh, dấu "!") dừng theo canvas — một
        // hoạt ảnh CSS còn chạy là trình duyệt vẫn ghép cả cửa sổ 60 lần/giây (main.css)
        data-vrm-still={still ? '' : undefined}
        /**
         * Chưa kéo lần nào → neo ở **góc dưới-phải**, đo từ hai mép đó chứ không phải left/top.
         *
         * Bề ngang khung đổi theo từng model (nó ôm sát người, `stageAspect` chỉ có sau khi đo
         * xong), nên neo bằng `left` thì mỗi lần đổi nhân vật là khung trượt ngang một đoạn.
         * Neo từ mép phải/dưới thì mép đó đứng yên, model rộng hẹp bao nhiêu cũng vậy.
         *
         * Chỉ neo đáy ở chế độ không khung: hộp có khung là bảng cài đặt, cao theo nội dung và
         * dính đáy thì che mất thanh trạng thái.
         *
         * Lề phải `CHROMELESS_RIGHT_GAP` chứ không sát mép: bảng nổi trên đầu nhân vật (chat rộng
         * 320px, cài đặt 256px) căn giữa theo thân người, mà thân chỉ ~150px — đứng sát mép thì
         * nửa bảng bị đẩy ngược vào trong và lệch hẳn khỏi nhân vật. Chừa sẵn nửa hiệu bề rộng
         * thì bảng nằm đúng giữa.
         */
        style={
          /**
           * Mở CÀI ĐẶT → nhân vật vào **chính giữa màn hình**, vì bảng cài đặt là khung lớn hai cột
           * và nhân vật đứng ở khe giữa hai cột (user yêu cầu). Tắt cài đặt thì về đúng chỗ cũ —
           * `left` tính từ tâm nên không đụng tới vị trí đã lưu.
           */
          miniOn
            ? { left: miniPose.box.x, top: miniPose.box.y }
            : showSettings && chromeless
            ? /**
               * Đứng trong KHE GIỮA khung cài đặt — công thức dùng chung, xem `characterSlotInSettings`.
               *
               * Nhân vật cao hơn lòng khung thì thu nhỏ bằng `transform: scale`, **không đổi
               * `width`/`height`**: đổi kích thước thẻ làm `ResizeObserver` gọi `stage.resize()`,
               * dựng lại render target và căn lại camera — giật một nhịp mỗi lần mở/đóng cài đặt.
               * `scale` chỉ co ảnh đã vẽ, không đụng gì tới scene.
               */
              {
                left: settingsSlot.left,
                top: settingsSlot.top,
                transform: settingsSlot.scale < 1 ? `scale(${settingsSlot.scale})` : undefined,
                transformOrigin: 'bottom center'
              }
            : pos && chromeless
              ? /**
                 * Đã kéo tay: giữ đúng chỗ user đặt, CHỈ đẩy sang trái khi chỗ đó lọt vào vùng dock.
                 *
                 * Chỉ khi KHÔNG khung. Có khung (mất file, nạp lỗi) thì đứng ở góc mặc định: chỗ đã
                 * lưu có thể sát mép, khung chữ đặt ở đó bị cắt mất nút "Chọn lại file".
                 *
                 * Cộng lại `sideMargin`: giới hạn phải tính theo mép **THÂN NGƯỜI**, không phải mép
                 * thẻ. Thiếu nó thì nhân vật dừng khi người còn cách cột dock 158px — user chụp được
                 * và mô tả đúng: "cho model gần sát lại khung chat".
                 */
                { left: vrmLeftBesideDock(clampVrmLeft(pos.x, width, window.innerWidth), width, dockW, window.innerWidth), top: pos.y }
              : chromeless
                ? /**
                   * Vị trí MẶC ĐỊNH (chưa kéo tay).
                   *
                   * Dock mở → **hút sát cột chat** như nhánh đã-kéo-tay ở trên: `right` đo từ mép
                   * phải cửa sổ, nên để thân người chạm mép trái cột thì `right` phải là bề rộng
                   * dock TRỪ đi lề trong suốt bên phải của thẻ.
                   *
                   * ⚠️ Dock ĐÓNG thì giữ nguyên `CHROMELESS_RIGHT_GAP`, **không** trừ `sideMargin`:
                   * nó không phải lề thẩm mỹ mà là chỗ chừa cho **bảng nổi trên đầu** (chat 320px)
                   * khỏi bị kẹp mép cửa sổ. Trừ đi thì số ra âm và người thò ra ngoài màn hình.
                   */
                  {
                    /**
                     * Có vòng sáng → đứng cao hơn đúng phần vòng thò xuống, cộng thanh trạng thái
                     * (`h-6`) + 4px: không thì nửa dưới vòng đè lên chữ của thanh trạng thái. Không
                     * có vòng thì giữ `bottom-3` như cũ.
                     */
                    bottom: ringShown && ringBelow > 0 ? STATUSBAR_H + 4 + ringBelow : undefined,
                    right:
                      dockW > 0
                        ? Math.max(0, dockW - sideMargin)
                        : // Cả hai hằng số đo từ THÂN NGƯỜI, mà `right` đặt mép THẺ → trừ lề trong
                          // suốt. Số âm là đúng và an toàn: phần thẻ thò ra ngoài cửa sổ chỉ là lề
                          // trong suốt, thân người vẫn nằm trọn trong màn hình.
                          CHROMELESS_RIGHT_GAP - sideMargin
                  }
                : { top: 56 }
        }
        /**
         * `absolute` theo thẻ gốc `App` (`relative isolate`, phủ đúng màn hình, không transform) —
         * nên toạ độ màn hình của `characterSlotInSettings` dùng thẳng được, trùng hệ với khung cài
         * đặt `fixed`. Khung đó là **ANH EM** của thẻ này (xem cuối hàm), không phải con: con `fixed`
         * của một cha có `transform: scale()` sẽ bị co và dời theo cha — đúng lỗi user chụp được.
         */
        // Trượt xong mới đo lại chỗ bám của các bảng nổi: hẹn giờ cứng thì máy bận là đo giữa đường trượt
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget) bumpAnchor((n) => n + 1)
        }}
        className={`absolute z-40 flex flex-col ${
          // Bong bóng đặt bằng left/top: thêm `bottom-3` nữa là khung bị kéo giãn giữa hai mép
          miniOn || (showSettings && chromeless) ? '' : !chromeless ? 'right-3' : pos ? '' : 'bottom-3'
        } ${
          chromeless
            ? /**
               * Trượt khi cùng một thuộc tính đổi giá trị (dock mở/đóng dời `left`/`right`; đã kéo
               * tay rồi mở cài đặt thì `left`/`top` trượt vào khe). Từ neo mặc định `right`/`bottom`
               * sang `left`/`top` thì **nhảy** — trình duyệt không nội suy giữa hai thuộc tính khác.
               */
              // Đang kéo bong bóng thì KHÔNG trượt: có transition là nó lẽo đẽo sau con trỏ 0,3 giây
              `pointer-events-none ${miniPose.dragging ? '' : 'transition-[left,right,bottom,top,transform] duration-300'}`
            : 'bg-elevated/95 border-edge-strong w-80 gap-2 overflow-hidden rounded-lg border p-3 opacity-95 shadow-2xl transition-opacity hover:opacity-100'
        } ${hideFrame && !chromeless ? 'invisible' : ''}`}
      >
        {/* Canvas phải có kích thước THẬT từ CSS: WebGLRenderer đọc clientWidth/Height lúc dựng,
            canvas cao 0 thì scene trống mà không báo lỗi gì. Kéo bằng chính thân nhân vật —
            không khung thì không còn header để nắm; chuột phải mở menu. */}
        {/**
         * Khi CỘT DOCK AI mở (⛶ từ bong bóng chat, hoặc mở Trợ lý AI/Chẩn đoán/Codex): nhân vật
         * mờ đi và **không nhận chuột nữa**. Đóng dock là bấm/kéo lại bình thường.
         *
         * Bong bóng chat NHỎ thì KHÔNG tắt: nó chỉ chiếm một dải trên đầu, người vẫn phải bấm/kéo
         * được — user đã yêu cầu rõ. Bản đầu tắt cả lúc chat nhỏ và bị bắt sửa lại.
         *
         * Tắt chuột lúc dock mở còn chặn một lỗi thật: model đang bị đẩy sang trái né dock, chỉ
         * cần một cú click xê dịch 1px là hook kéo-thả **ghi lại vị trí đã đẩy** thành vị trí user
         * chọn — đóng dock xong nhân vật ở lại đó, "không về chỗ cũ". Không nhận chuột thì không
         * có gì để ghi.
         *
         * `pointer-events-none` chứ không `opacity-0`: ẩn bằng opacity KHÔNG tắt vùng nhận chuột
         * — đã dính đúng bẫy đó với hai nút ✕/⚙ trước đây.
         *
         * ⚠️ Chỉ đổi CLASS trên chính div này, tuyệt đối không bọc thêm/bỏ bớt thẻ: `boxRef` là
         * nơi canvas WebGL cắm vào, đổi cấu trúc DOM là mất context và phải nạp lại model 40 MB.
         */}
        {/**
         * Nút ✕ của khung — **lối thoát luôn tồn tại**, không phụ thuộc `controls`.
         *
         * Chỉ ở chế độ CÓ KHUNG: không khung thì đã có menu chuột phải và nút trong bảng cài đặt,
         * còn một chữ ✕ trần trên nền trong suốt vừa không đọc nổi vừa che mất nhân vật.
         *
         * Vì sao cần: trước đây nút tắt duy nhất nằm cuối `controls`, mà khung `w-80` không cuộn
         * nên nội dung dài là nó bị cắt mất — và `controls` nay là `null` khi chưa có model. Hai
         * đường đó đều có thể biến mất; nút này thì không.
         *
         * Là ANH EM của `boxRef`, không bọc quanh nó: cảnh báo ngay dưới đây nói rõ đổi cấu trúc
         * DOM quanh thẻ đó là mất context WebGL.
         */}
        {!chromeless && (
          <button
            className="text-subtle hover:text-content absolute right-2 top-2 z-10 rounded px-1.5 py-0.5 text-xs leading-none"
            title="Tắt trợ lý ảo"
            aria-label="Tắt trợ lý ảo"
            onClick={onCloseCharacter}
          >
            ✕
          </button>
        )}
        <div
          ref={boxRef}
          /**
           * Thu gọn bằng `transform: scale`, KHÔNG đổi `width`/`height`: đổi cỡ thật là `ResizeObserver`
           * gọi `resize()` và bộ đệm bị xoá, mà sân khấu đang ngừng vẽ. Neo góc trên trái vì
           * `miniPose.box` lúc thu gọn đã là góc trên trái của CHẤM.
           */
          style={
            miniOn
              ? {
                  height: miniSize,
                  width: miniSize,
                  transform: collapsedOn ? `scale(${VRM_MINI_DOT / miniSize})` : undefined,
                  transformOrigin: 'top left'
                }
              : chromeless
                ? { height: H, width }
                : undefined
          }
          /**
           * Click xuyên qua: `pointer-events-none` + mờ còn 15% khi con trỏ trên người. Mờ nhanh
           * (200ms) để chữ phía sau đọc được ngay, hiện lại chậm hơn (400ms) cho dịu mắt — cùng nhịp
           * với `desktop-companion`. Duration theo TRẠNG THÁI ĐÍCH: lúc đang mờ là 200, lúc không
           * mờ là 400, nên chiều vào và chiều ra mỗi chiều một tốc độ.
           */
          className={`relative shrink-0 ${
            miniOn
              ? // `rounded-full` còn là vùng nhận chuột: bốn góc vuông ngoài hình tròn không nuốt cú bấm
                'group/mini rounded-full transition-[opacity,transform] duration-300'
              : `transition-opacity ${ctActive && !ctFaded ? 'duration-400' : 'duration-200'}`
          } ${
            chromeless
              ? // Đang trồi lên: chưa cho bấm/kéo — nửa người còn dưới sàn mà raycast vẫn trúng cả thân
                ctActive || intro.active || peek.active
                ? 'pointer-events-none'
                : collapsedOn
                  ? 'pointer-events-auto cursor-pointer'
                  : 'pointer-events-auto cursor-grab active:cursor-grabbing'
              : 'h-[380px] w-full overflow-hidden'
          } ${
            // Bong bóng tự nép ra ngoài dock và chỉ ghi vị trí khi user kéo thật → không cần khoá chuột
            dockOpen && !miniOn
              ? 'pointer-events-none opacity-40'
              : showSettings && chromeless
                ? 'opacity-55'
                : ctFaded
                  ? 'opacity-15'
                  : ''
          }`}
          /**
           * Tooltip NGẮN. Bản trước liệt kê cả 5 thao tác nên Windows vẽ ra một dải chữ chạy ngang
           * gần hết màn hình, che mất chính nhân vật — mà tooltip thì tự hiện khi rê chuột, user
           * không bấm gì cũng phải chịu. Danh sách đầy đủ đã có ở menu chuột phải và ở các câu gợi ý
           * nhân vật tự nói, nên ở đây chỉ cần chỉ đường tới đó.
           */
          title={collapsedOn ? 'Bấm để mở lại' : 'Chuột phải để mở menu'}
          onContextMenu={(e) => {
            if (!chromeless) return
            // Chuột phải TRONG một bảng nổi là việc của bảng đó, không phải mở menu nhân vật
            if ((e.target as HTMLElement).closest('[data-vrm-overlay]')) return
            // Chặn menu ngữ cảnh mặc định của Chromium, nếu không nó đè lên menu của mình
            e.preventDefault()
            // Toạ độ MÀN HÌNH: vòng tròn vẽ ở lớp phủ toàn cửa sổ, không trong khung hẹp
            setMenu({ x: e.clientX, y: e.clientY })
            markHintDone('menu')
          }}
          onWheel={(e) => {
            // CHỈ khi giữ Ctrl: lăn trần phải để nguyên cho trang phía sau cuộn
            if (!e.ctrlKey) return
            // Lăn trong bảng nổi là để CUỘN BẢNG (bảng cài đặt có vùng cuộn), không phóng nhân vật
            if ((e.target as HTMLElement).closest('[data-vrm-overlay]')) return
            e.preventDefault()
            if (miniOn) onMini({ miniSize: miniSizeStep(miniSize, e.deltaY) })
            else onZoom(e.deltaY)
            markHintDone('zoom')
          }}
          onPointerMove={(e) => {
            // Nhích quá 6px là user đang KÉO chứ không phải nhấn giữ → huỷ hẹn mở chat
            const h = holdStart.current
            if (h && (Math.abs(e.clientX - h.x) > 6 || Math.abs(e.clientY - h.y) > 6)) {
              cancelHold()
              // Nhích quá ngưỡng từ một cú bấm trên người (không Shift) = đang KÉO dời nhân vật
              if (!e.shiftKey && !miniOn) markHintDone('move')
            }

            // Vị trí con trỏ do listener toàn cửa sổ lo (xem effect `pointermove` ở trên) —
            // ở đây chỉ còn việc kéo xoay
            const r = e.currentTarget.getBoundingClientRect()
            if (rotating.current !== null) {
              // Kéo ngang cả bề rộng khung = xoay đúng một vòng
              onRotateBy(((e.clientX - rotating.current) / r.width) * Math.PI * 2, false)
              rotating.current = e.clientX
              return
            }
            // Dạng bong bóng: kéo trần là dời
            if (miniOn) {
              if (miniPose.onPointerMove(e)) cancelHold()
              return
            }
            /**
             * Kéo TRẦN = níu nhân vật (không dời khung). Gửi độ lệch theo TỈ LỆ khung nên kéo trên
             * khung nhỏ hay to đều ra cùng độ ngả — stage không biết gì về pixel.
             */
            const tg = tugStart.current
            if (tg) {
              stage?.setTug({ x: (e.clientX - tg.x) / r.width, y: (e.clientY - tg.y) / r.height })
              if (Math.abs(e.clientX - tg.x) > 12 || Math.abs(e.clientY - tg.y) > 12) markHintDone('tug')
              return
            }
            // Còn lại là Ctrl+kéo dời khung — chuyển tiếp cho hook kéo-di-chuyển
            headerHandlers.onPointerMove(e)
          }}
          onPointerDown={(e) => {
            /**
             * Ba kiểu kéo, phân biệt bằng phím bổ trợ:
             * - **Shift+kéo** = xoay người.
             * - **Ctrl+kéo** = dời nhân vật đi chỗ khác (trước đây là kéo trần).
             * - **kéo trần** = níu nhân vật, buông thì bật về chỗ cũ.
             *
             * Đổi kéo-trần từ "dời" sang "níu" là yêu cầu của user. Dời vẫn phải còn một đường
             * vào (Ctrl) — không thì nhân vật kẹt cứng tại chỗ, không cách nào dời.
             */
            if (e.shiftKey && chromeless) {
              e.stopPropagation()
              rotating.current = e.clientX
              e.currentTarget.setPointerCapture(e.pointerId)
              markHintDone('rotate')
              return
            }
            /**
             * ⚠️ Bấm vào một BẢNG NỔI (cài đặt, chat, danh sách) thì **không phải** chạm vào nhân vật.
             *
             * Các bảng đó mở ĐÈ lên người, mà `hitTest` chỉ là hộp bao quanh xương — nó không biết
             * có tấm bảng nào nằm trên. Thiếu bước này thì bấm một nút trong bảng sẽ vừa khởi động
             * kéo-níu vừa hẹn mở chat, và `setPointerCapture` kéo con trỏ về div này nên **nút không
             * bao giờ nhận được `click`** (cùng họ với bẫy `setPointerCapture` đã làm ô checkbox
             * không tích được). `onClick` đã có bước chặn này, nhưng thiếu ở `pointerdown` thì hỏng
             * ngay từ đầu chuỗi sự kiện.
             *
             * Từ v0.4.11 các bảng nổi đã ra ngoài khung (xem chỗ render, lý do `translate`), nên sự
             * kiện của chúng không còn nổi lên tới đây — chốt này giữ lại làm lớp phòng hờ.
             */
            if ((e.target as HTMLElement).closest('[data-vrm-overlay]')) return

            /**
             * Dạng bong bóng: kéo trần (hay Ctrl+kéo, theo thói quen cũ) đều là DỜI — níu một cái đầu
             * trong khung tròn không ra hình gì, còn bong bóng thì ai cũng chờ là kéo đi được.
             * Nhấn giữ vẫn mở chat. Nút trong bong bóng (thu gọn) để yên cho nó tự nhận cú bấm.
             */
            if (miniOn) {
              if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
              miniPose.onPointerDown(e)
              holdStart.current = { x: e.clientX, y: e.clientY }
              holdTimer.current = window.setTimeout(() => {
                holdTimer.current = null
                holdFired.current = true
                setChatOpen(true)
                useVrmChatStore.getState().setMini(false)
                markHintDone('hold')
              }, 500)
              return
            }

            // Kéo trần trên THÂN NGƯỜI = níu. Bấm vào góc khung trống thì không — ở đó không có gì
            // để níu, và để nguyên cho hook kéo xử lý thì user vẫn dời được như thói quen cũ.
            if (chromeless && !e.ctrlKey && !e.metaKey && e.button === 0) {
              const r = e.currentTarget.getBoundingClientRect()
              const nx = ((e.clientX - r.left) / r.width) * 2 - 1
              const ny = -(((e.clientY - r.top) / r.height) * 2 - 1)
              if (stage?.hitTest(nx, ny)) {
                tugStart.current = { x: e.clientX, y: e.clientY }
                e.currentTarget.setPointerCapture(e.pointerId)
              }
            }
            /**
             * Nhấn GIỮ ~500ms trên người → mở chat.
             *
             * Ghi lại điểm bấm để `onPointerMove` huỷ khi user thật ra đang **kéo**: không có
             * bước đó thì mỗi lần dời nhân vật lại bật khung chat ra giữa chừng.
             */
            if (chromeless && e.button === 0) {
              const r = e.currentTarget.getBoundingClientRect()
              const nx = ((e.clientX - r.left) / r.width) * 2 - 1
              const ny = -(((e.clientY - r.top) / r.height) * 2 - 1)
              // Chỉ tính khi bấm trúng THÂN NGƯỜI, không phải góc khung trống
              if (stage?.hitTest(nx, ny)) {
                holdStart.current = { x: e.clientX, y: e.clientY }
                holdTimer.current = window.setTimeout(() => {
                  holdTimer.current = null
                  holdFired.current = true
                  setChatOpen(true)
                  useVrmChatStore.getState().setMini(false)
                  markHintDone('hold')
                }, 500)
              }
            }
            headerHandlers.onPointerDown(e)
          }}
          onPointerUp={(e) => {
            // Thả tay trước 500ms → không phải nhấn giữ, huỷ hẹn
            cancelHold()
            if (rotating.current !== null) {
              rotating.current = null
              // Thả tay mới ghi xuống đĩa (xem `onRotateBy`)
              onRotateBy(0, true)
              return
            }
            if (miniOn) {
              // Xử cú bấm ở ĐÂY chứ không ở `onClick`: kéo xong trình duyệt vẫn sinh `click`, dời bong
              // bóng mà nó giật mình (hoặc chấm tự bung ra) mỗi lần thả tay
              if (miniPose.onPointerUp(e) !== 'click') return
              if (holdFired.current) {
                holdFired.current = false
                return
              }
              if (collapsedOn) {
                setCollapsed(false)
                return
              }
              stage?.poke()
              motion.play('poke')
              markHintDone('poke')
              return
            }
            // Buông tay níu → lò xo trong stage tự đưa thân về chỗ cũ
            if (tugStart.current) {
              tugStart.current = null
              stage?.setTug(null)
              return
            }
            headerHandlers.onPointerUp(e)
          }}
          onPointerCancel={() => {
            cancelHold()
            miniPose.onPointerCancel()
            // Mất pointer giữa chừng (chuyển cửa sổ, alt-tab) cũng phải buông — không thì thân
            // ngả mãi một bên vì không bao giờ có `pointerup`
            if (tugStart.current) {
              tugStart.current = null
              stage?.setTug(null)
            }
          }}
          onClick={(e) => {
            if (!chromeless || !stage || miniOn) return // bong bóng: xem `onPointerUp`
            // Nhấn giữ vừa mở chat → KHÔNG `poke` nữa: trình duyệt vẫn sinh `click` sau đó, để
            // nguyên là nhân vật vừa mở chat vừa giật mình phản ứng
            if (holdFired.current) {
              holdFired.current = false
              return
            }
            // Bấm vào bảng nổi (cài đặt, chat, danh sách) thì không phải là chạm vào nhân vật —
            // các bảng đó nằm đè lên người nên raycast vẫn trúng nếu không chặn ở đây
            if ((e.target as HTMLElement).closest('[data-vrm-overlay]')) return
            const r = e.currentTarget.getBoundingClientRect()
            const nx = ((e.clientX - r.left) / r.width) * 2 - 1
            const ny = -(((e.clientY - r.top) / r.height) * 2 - 1)
            // Raycast: chỉ phản ứng khi click trúng THÂN NGƯỜI, không phải góc khung trống
            // `poke` tự bốc kiểu phản ứng và biểu cảm hợp với kiểu đó
            if (stage.hitTest(nx, ny)) {
              stage.poke()
              // Clip giật mình — chạy một lần rồi tự trả về chuyển động thường
              motion.play('poke')
              markHintDone('poke')
            }
          }}
        >
          {/* Canvas do `createVrmStage` tự tạo và tự gỡ — KHÔNG render ở đây. Canvas đã bị
              `forceContextLoss()` thì chết vĩnh viễn, nên mỗi model phải có thẻ riêng; để React
              giữ một thẻ dùng lại thì đổi model là vỡ ngay. */}
          {/* `z-10`: canvas do stage chèn thẳng vào DOM nên đứng sau các nút của React trong
              thứ tự anh em — thiếu z-index thì lời báo lỗi/tiến độ bị canvas che mất. */}
          {miniOn && (
            <VrmMiniFrame
              stage={stage}
              size={miniSize}
              scale={miniShown / miniSize}
              still={focus}
              alert={bubbleAlert ?? unseen}
              collapsed={collapsedOn}
              onCollapse={() => setCollapsed(true)}
            />
          )}
          {overlay && <div className="absolute inset-0 z-10 flex items-center justify-center">{overlay}</div>}
          {(ringShown || introRing) && stage && (
            <VrmGroundRing stage={stage} onBelow={setRingBelow} intro={introRing ? (ringShown ? 'stay' : 'leave') : false} />
          )}
          {/* Tim bay lên khi clip "Bắn tim" chạy — tự canh theo giây của clip, xem `VrmHeartBurst` */}
          {!focus && <VrmHeartBurst stage={stage} started={motion.started} />}
          {/* Pháo giấy khi hết lỗi + chữ Zzz lúc ngủ gật — cả hai là hiệu ứng, chế độ tập trung tắt */}
          {!focus && <VrmConfettiBurst stage={stage} fire={celebrate} />}
          <VrmZzz stage={stage} active={rest.resting && !focus} />
        </div>

        {/* Có khung thì controls hiện THẲNG, không giấu sau menu: trong đó có tác giả + giấy phép
            model, mà quy tắc của `ModelInfo` là "hiện chứ không chặn" — giấu đi thì user không
            biết mình đang dùng model tác giả cấm dùng thương mại. Không khung thì đành phải giấu
            (chữ trên nền trong suốt không đọc nổi), đó là cái giá của việc bỏ khung. */}
        {!chromeless && controls?.()}
      </div>

      {/**
       * Lớp nổi của nhân vật (menu tròn, bong bóng, chat, bảng hai bên) là **ANH EM** của thẻ nhân
       * vật, cố ý không đặt bên trong — cùng lý do với khung cài đặt ngay dưới.
       *
       * Thẻ nhân vật có lúc mang `translate` (đi dạo, `useVrmStroll` — và độ dời Ở LẠI sau khi
       * dừng) hoặc `transform: scale()` (cài đặt). Cả hai biến thẻ thành **khối chứa của con
       * `fixed`**: `fixed inset-0` co lại đúng bằng thẻ, và toạ độ màn hình (clientX của cú chuột
       * phải) bị cộng thêm vị trí thẻ. Đo trên Electron 42: thẻ dời −150px, nút đặt ở (900, 600)
       * bị vẽ ra (1599, 926), ngoài cửa sổ rộng 1184px. User thấy "đi dạo xong thì chuột phải
       * không mở menu nữa" — menu CÓ mở, chỉ là nằm ngoài màn hình, và không một lỗi nào báo ra.
       *
       * Lớp bọc `z-40` giữ đúng tầng cũ: các bảng tự khai `z-50`, nhưng trước đây số đó chỉ có
       * nghĩa BÊN TRONG thẻ nhân vật `z-40`. Thả thẳng ra gốc App là đổi thứ tự lớp với mọi thứ
       * khác trong App. Đứng sau thẻ trong DOM nên vẫn nằm trên người như cũ. `pointer-events-none`
       * vì lớp bọc phủ cả cửa sổ — từng bảng tự bật `pointer-events-auto` cho phần bấm được.
       */}
      <div className="pointer-events-none absolute inset-0 z-40">
        {/* Lớp hiệu ứng TRƯỚC người ở chỗ ló: cánh hoa, nửa trước vòng quỹ đạo, dấu "!", bong bóng */}
        {peek.portal && <VrmPeekFx portal={peek.portal} />}
        {menu && (
          <VrmRadialMenu
            x={menu.x}
            y={menu.y}
            onDismiss={() => setMenu(null)}
            /**
             * THỨ TỰ CÓ CHỦ Ý — vòng chia đều từ 12 giờ thuận chiều kim đồng hồ, nên với 10 nút:
             * index 0 = đỉnh, index 5 = đáy. Giữ SỐ CHẴN để hai mục neo trục dọc thẳng hàng.
             *
             * User yêu cầu: **chat ở trên cùng, cài đặt ở dưới cùng** — chat là việc dùng nhiều
             * nhất, cài đặt ít dùng nhưng phải tìm thấy ngay. Bên phải là ngoại hình (biểu cảm, đổi
             * nhân vật), bên trái là reset và công cụ.
             *
             * 0.9.5 bỏ "Trang phục" và "Chuyển động" cho menu gọn (user yêu cầu): chuyển động nay
             * chỉ tự chạy theo trạng thái, không còn clip nào để bấm tay.
             */
            actions={[
              {
                id: 'chat',
                icon: '💬',
                label: 'Hỏi trợ lý AI',
                // Bỏ thu nhỏ: chọn "hỏi" mà ra bong bóng chỉ đọc được thì user phải bấm thêm
                // một lần nữa mới gõ được — trạng thái mini là của lần trước, không phải ý bây giờ
                onSelect: () => {
                  useVrmChatStore.getState().setMini(false)
                  setChatOpen(true)
                }
              },
              {
                id: 'expr',
                icon: '😊',
                label: `Biểu cảm (${expressions.length})`,
                onSelect: () => setSide('expr')
              },
              { id: 'models', icon: '🧑‍🎤', label: 'Đổi trợ lý ảo', onSelect: () => setSide('models') },
              { id: 'photo', icon: '📸', label: 'Chụp ảnh (PNG)', onSelect: () => onSnapshot() },
              {
                id: 'mini',
                icon: mini ? '🧍' : '🔵',
                label: mini ? 'Hiện toàn thân' : 'Dạng bong bóng',
                onSelect: toggleMini
              },
              { id: 'settings', icon: '⚙', label: 'Cài đặt', onSelect: () => setShowSettings(true) },
              {
                id: 'focus',
                icon: '🎯',
                // Nhãn nói việc SẼ xảy ra khi bấm, không nói trạng thái hiện tại
                label: focus ? 'Tắt chế độ tập trung' : 'Chế độ tập trung',
                onSelect: () => {
                  onToggleFocus()
                  onSpeak(focus ? 'Em quay lại chơi với Onii~ nè~ ✨' : 'Em ngồi yên cho Onii~ tập trung nha 🎯 — có cảnh báo em vẫn báo.')
                }
              },
              {
                id: 'collapse',
                icon: mini && miniCollapsed ? '➕' : '➖',
                label: mini && miniCollapsed ? 'Mở bong bóng' : 'Thu gọn',
                onSelect: () => setCollapsed(!(mini && miniCollapsed))
              },
              {
                id: 'reset',
                icon: '↺',
                label: 'Về cỡ & góc mặc định',
                onSelect: () => onResetView()
              },
              {
                id: 'tools',
                icon: '🧰',
                label: 'Công cụ',
                onSelect: () => setToolRing({ x: menu.x, y: menu.y })
              }
            ]}
          />
        )}

        {/* Bong bóng thoại khi có thông báo — chỉ ở chế độ không khung, vì lúc có khung thì
            panel đã là một hộp có chữ, thêm bong bóng nữa là hai lớp chữ chồng nhau.
            Đang mở chat thì nhường chỗ: hai bong bóng cùng nằm trên đầu là chồng lên nhau. */}
        {/* Dạng bong bóng: người nhỏ nên câu nói nằm đúng chỗ vòng menu → mở menu thì câu nói nhường */}
        {bubble && chromeless && !chatOpen && !(miniOn && (menu || toolRing)) && (
          <VrmSpeechBubble
            text={bubble.text}
            severity={bubble.severity}
            tone={bubble.tone}
            anchor={anchorRect()}
            actions={bubbleButtons}
            onHover={onBubbleHover}
          />
        )}

        {chatOpen && (
          <VrmChatBubble
            anchor={anchorRect()}
            onClose={() => setChatOpen(false)}
            onOpenFull={() => {
              setChatOpen(false)
              // Mở qua `openTool` như mọi lối vào khác — nó là nơi DUY NHẤT biết Trợ lý AI mở
              // dạng dock hay tab, và lượt dùng cũng được đếm đúng
              const ai = TOOLS.find((x) => x.id === 'ai')
              if (ai) openTool(ai)
            }}
          />
        )}

        {/* Vòng con: công cụ đã ghim trên Dashboard + nút "Tất cả" + đường quay lại vòng chính */}
        {toolRing && (
          <VrmRadialMenu
            x={toolRing.x}
            y={toolRing.y}
            onDismiss={() => setToolRing(null)}
            /**
             * Đường quay lại nằm ở TÂM, không phải một nút trên vành.
             *
             * Vành là chỗ của các lựa chọn cùng cấp; "lùi một bước" khác loại nên lẫn vào đó
             * thì vừa chiếm một ô vừa phải đi tìm. Tâm thì luôn nằm ngay dưới con trỏ lúc vòng
             * vừa mở.
             */
            center={{
              label: 'Menu',
              onSelect: () => {
                setMenu({ x: toolRing.x, y: toolRing.y })
                setToolRing(null)
              }
            }}
            actions={pinnedToolActions}
          />
        )}

        {/* Bảng hai bên: giữa để trống cho nhân vật nên vừa chọn vừa thấy kết quả */}
        {side === 'expr' && (
          <VrmSidePanel
            title="Biểu cảm"
            items={expressions.map((e) => ({ id: e, label: e }))}
            onPick={(id) => stage?.playExpression([id])}
            anchor={anchorRect()}
            onClose={() => setSide(null)}
          />
        )}
        {side === 'models' && (
          <VrmSidePanel
            title="Trợ lý ảo"
            items={models.map((m) => ({ id: m.id, label: m.label + (m.missing ? ' (mất file)' : '') }))}
            activeId={activeModelId}
            onPick={(id) => {
              onPickModel(id)
              setSide(null)
            }}
            // Bảng vẫn mở sau khi xoá: dọn danh sách thường là xoá vài cái liền một lúc
            onRemove={onRemoveModel}
            anchor={anchorRect()}
            onClose={() => setSide(null)}
          />
        )}
      </div>

      {/**
       * Khung cài đặt là **ANH EM** của thẻ nhân vật, cố ý không đặt bên trong: thẻ nhân vật có
       * `transform: scale()` + `opacity`, con `fixed` của nó sẽ bị co, dời và mờ theo — đúng ba
       * lỗi user chụp được (bảng văng khỏi tâm, kéo cỡ thì bảng to nhỏ theo, bảng mờ). Xem
       * `VrmSettingsFrame`. Hộp `settingsBox` là hộp nhân vật cũng dùng để đứng vào khe.
       */}
      {chromeless && showSettings && controls && (
        /**
         * Cột **Model · Chuyển động** đứng BÊN TRÁI, cột công tắc bên phải (user đổi chỗ).
         *
         * Hai tên `'left'`/`'right'` của `VrmControls` là tên NỘI DUNG, không phải vị trí — đổi
         * chỗ là đổi ở đây, không đụng vào bên trong. Đừng đổi tên chúng theo vị trí: lần sau
         * hoán đổi nữa là tên lại sai, mà tên nội dung thì luôn đúng.
         */
        <VrmSettingsFrame
          box={settingsBox}
          right={controls('left')}
          footerStart={controls('reset')}
          footer={controls('footer')}
          stageBar={
            <>
              <StageButton icon="reset" label="Về cỡ và góc mặc định" onClick={onResetView} />
              {/* Chạy thử LẶP một clip lúc rảnh, mỗi lần bấm đổi sang clip khác; ■ mới dừng. Đi
                  `playById` chứ không `play`: `play` im lặng không làm gì khi tắt "Phản ứng khi
                  có cảnh báo", còn đây là user tự bấm */}
              <StageButton
                icon="play"
                label={motion.installed.length > 0 ? 'Chạy thử một chuyển động' : 'Chưa tải bộ chuyển động'}
                disabled={motion.installed.length === 0}
                active={motion.playing !== null}
                onClick={() => {
                  const clip = nextMotionForRole('idle', motion.playing, motion.installed)
                  if (clip) motion.playById(clip.id)
                }}
              />
              <StageButton
                icon="stop"
                label="Dừng chuyển động"
                disabled={motion.playing === null}
                onClick={motion.stop}
              />
            </>
          }
          onClose={() => setShowSettings(false)}
        >
          {controls('right')}
        </VrmSettingsFrame>
      )}
    </>
  )
}

/**
 * Cụm chỉnh nhân vật, dùng chung cho cả hai chế độ (trong khung panel và trong hộp ⚙).
 */
function VrmControls({
  models,
  active,
  settings,
  onPatch,
  onPick,
  onDropFile,
  onRemoveModel,
  motion,
  onCloseCharacter,
  onDownloaded,
  only
}: {
  readonly models: VrmModelDto[]
  readonly active: VrmModelDto | null
  readonly settings: VrmSettingsDto
  readonly onPatch: (p: Partial<VrmSettingsDto>) => void
  /** Mở hộp chọn file `.vrm` để THÊM một nhân vật vào danh sách. */
  readonly onPick: () => void
  /** User kéo-thả một file vào ô "Thêm nhân vật" — main vẫn kiểm đủ như khi chọn bằng hộp thoại. */
  readonly onDropFile: (file: File) => void
  /** Tải xong model mẫu → nạp lại danh sách. */
  readonly onDownloaded: () => void
  /** Bỏ model khỏi danh sách (không xoá file gốc). */
  readonly onRemoveModel: (id: string) => void
  /** Chỉ cần `installed` + `download`: máy chưa có bộ chuyển động thì nhắc tải. */
  readonly motion: VrmMotionApi
  /** Tắt hẳn nhân vật — chuyển từ menu vòng tròn về đây cho khỏi bấm nhầm. */
  readonly onCloseCharacter: () => void
  /**
   * Chỉ vẽ MỘT phần của bảng cài đặt. Tên là tên NỘI DUNG, không phải vị trí (nơi gọi quyết vị trí):
   *  - `'right'` — **Nhân vật + Thao tác** (đang đặt ở cột TRÁI của khung).
   *  - `'left'`  — **công tắc hằng ngày**: Hiển thị · Thông báo (đang đặt ở cột PHẢI).
   *  - `'footer'` — nút "Tắt trợ lý ảo" ở mép phải thanh chân.
   *  - `'reset'` — nút "Khôi phục mặc định" ở mép trái thanh chân.
   *
   * `VrmSettingsFrame` dựng hai khe thật với khoảng trống ở giữa cho nhân vật, nên nó gọi component
   * này nhiều lần, mỗi lần một phần. Không dùng `column-count` của CSS: nó chỉ chia khi nội dung
   * đủ cao để tràn. Bỏ trống = vẽ tất cả, xếp chồng (chế độ có khung).
   */
  readonly only?: 'left' | 'right' | 'footer' | 'reset'
}) {
  /** Nút cỡ đang sáng; `null` = cỡ tuỳ chỉnh (Ctrl + lăn chuột ra ngoài ba cỡ). */
  const sizePreset = vrmSizePresetOf(settings.zoom)
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [dragOver, setDragOver] = useState(false)

  /**
   * Phần CÔNG TẮC hằng ngày — hai thẻ.
   *
   * 0.9.5 bỏ ba công tắc "Tóc/váy đu đưa", "Nhìn theo chuột", "Đi dạo lúc rảnh" cho bảng gọn
   * (user yêu cầu): cả ba nay luôn bật. Mỗi công tắc có một dòng mô tả hiện sẵn thay cho tooltip.
   */
  const left = (
    <>
      <SettingsGroup title="Hiển thị" icon="monitor">
        {/**
         * Ba nút cỡ thay thanh trượt % (user yêu cầu): con số % không nói được gì với người dùng,
         * còn Nhỏ / Vừa / Lớn thì ai cũng chọn được. Icon to dần theo cỡ để nhìn là hiểu.
         */}
        <div className="bg-app/50 border-edge/50 flex flex-col gap-2 rounded-lg border px-2.5 py-2">
          <span className="text-content flex items-center gap-1.5 text-xs font-medium">
            <span className="text-accent/90">
              <SetIcon id="user" size={14} />
            </span>
            Kích cỡ hiển thị
            {/* Cùng hàng với tiêu đề: thêm một dòng riêng là cột này tràn thêm 24px */}
            {settings.mini && (
              <span className="text-subtle ml-auto text-[11px] font-normal">thấy khi đóng hộp này</span>
            )}
          </span>
          {/* Cột cuối `auto`: chia đều bốn ô thì "Bong bóng" tràn ra ngoài ô ở cửa sổ ~1100px */}
          <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-1.5" role="group" aria-label="Kích cỡ hiển thị">
            {VRM_SIZE_PRESETS.map((p, i) => {
              const on = !settings.mini && sizePreset === p.id
              return (
                <button
                  key={p.id}
                  aria-pressed={on}
                  className={`flex flex-col items-center justify-end gap-1 rounded-lg border px-2 py-2 text-xs transition-colors ${
                    on
                      ? 'border-accent bg-accent/15 text-content font-semibold'
                      : 'border-edge text-muted hover:border-accent/50 hover:text-content'
                  }`}
                  onClick={() => onPatch({ zoom: p.zoom, mini: false })}
                >
                  <span className={on ? 'text-accent' : ''}>
                    <SetIcon id="user" size={15 + i * 3} />
                  </span>
                  {p.label}
                </button>
              )
            })}
            <button
              aria-pressed={settings.mini}
              title="Khung tròn chỉ thấy đầu và vai, kéo đi được, thu gọn được"
              className={`flex flex-col items-center justify-end gap-1 rounded-lg border px-2 py-2 text-xs whitespace-nowrap transition-colors ${
                settings.mini
                  ? 'border-accent bg-accent/15 text-content font-semibold'
                  : 'border-edge text-muted hover:border-accent/50 hover:text-content'
              }`}
              onClick={() => onPatch({ mini: true, miniCollapsed: false })}
            >
              <span className={settings.mini ? 'text-accent' : ''}>
                <SetIcon id="portrait" size={20} />
              </span>
              Bong bóng
            </button>
          </div>
          {!settings.mini && sizePreset === null && (
            <span className="text-subtle text-[11px] leading-snug">
              Đang dùng cỡ tuỳ chỉnh {Math.round(settings.zoom * 100)}% (Ctrl + lăn chuột). Chọn một cỡ ở trên
              để đặt lại.
            </span>
          )}
        </div>
        <SettingsToggle
          label="Hiện lúc mở app"
          title="Tự hiện trợ lý ảo mỗi khi mở app"
          icon="eye"
          checked={settings.autoShow}
          onChange={(v) => onPatch({ autoShow: v })}
        />
        <SettingsToggle
          label="Vòng sáng dưới chân"
          title="Vòng phép sáng dưới chân khi trợ lý ảo đứng trong app (không vẽ trong hộp cài đặt này)"
          icon="ring"
          checked={settings.groundRing !== false}
          // Dạng bong bóng không có chân và không rời chỗ → hai công tắc này không có gì để áp lên
          disabled={settings.mini}
          onChange={(v) => onPatch({ groundRing: v })}
        />
        <SettingsToggle
          label="Thỉnh thoảng ló ra chào"
          title="Vài phút một lần, lúc bạn để yên, trợ lý ảo chìm xuống vòng sáng rồi ló ra ở một chỗ khác trong app để vẫy chào"
          icon="user"
          checked={settings.peek !== false}
          disabled={settings.focus || settings.mini}
          onChange={(v) => onPatch({ peek: v })}
        />

        <label className="flex items-center justify-between gap-2 px-1">
          <span className="text-content text-xs font-medium">FPS</span>
          <select
            className="bg-elevated border-edge w-24 rounded-md border px-2 py-1 text-xs"
            value={settings.fpsCap}
            title="30 tiết kiệm pin · 60 mượt hơn"
            onChange={(e) => onPatch({ fpsCap: Number(e.target.value) === 60 ? 60 : 30 })}
          >
            <option value={30}>30</option>
            <option value={60}>60</option>
          </select>
        </label>
      </SettingsGroup>

      {/* Nhắc tải ở cột NÀY chứ không ở cột Nhân vật: cột kia đã gần kín, thêm thẻ là tràn ~150px */}
      {motion.installed.length === 0 && (
        /* Một DẢI gọn chứ không phải thẻ đủ tiêu đề: thẻ cao ~130px làm cột này tràn 42px khi chưa tải */
        <div className="border-accent/40 bg-accent/10 flex shrink-0 items-center gap-2.5 rounded-xl border px-3 py-2">
          <span className="text-accent shrink-0">
            <SetIcon id="download" size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="text-content block text-xs font-medium">Chưa tải bộ chuyển động</span>
            <span className="text-subtle block text-[11px] leading-snug">Cần để đi dạo và phản ứng khi có việc</span>
          </span>
          <button
            className="bg-accent shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            disabled={motion.downloading}
            onClick={() => void motion.download()}
          >
            {motion.downloading ? 'Đang tải…' : 'Tải về'}
          </button>
        </div>
      )}

      <SettingsGroup title="Thông báo" icon="bell" grow>
        <SettingsToggle
          label="Phản ứng khi có cảnh báo"
          description="Đổi nét mặt và nói khi có cảnh báo mới"
          icon="bubble"
          checked={settings.reactToEvents}
          onChange={(v) => onPatch({ reactToEvents: v })}
        />
        <SettingsToggle
          label="Hiện ngoài desktop khi app ở khay"
          description="Có cảnh báo thì hiện ở góc màn hình"
          title="App đang ở khay hoặc thu nhỏ mà có cảnh báo thì trợ lý ảo hiện ở góc màn hình để báo; bấm vào là mở lại app"
          icon="monitor"
          checked={settings.desktopOverlay}
          disabled={!settings.reactToEvents}
          onChange={(v) => onPatch({ desktopOverlay: v })}
        />
      </SettingsGroup>
    </>
  )

  /**
   * Phần NHÂN VẬT + THAO TÁC.
   *
   * Mọi thứ về "ai đang đứng đó" gom vào MỘT thẻ: thông tin model, đổi/bỏ model, tải nhân vật có
   * sẵn, thêm từ file (bấm hoặc kéo-thả). Thẻ Thao tác ở cùng cột để hai cột cao gần bằng nhau.
   *
   * Ô "🎬 Chuyển động" (danh sách clip + chọn vai trò) bỏ ở 0.9.5 cho gọn (user yêu cầu). Thẻ nhắc
   * tải bộ chuyển động (khi máy chưa có) nằm ở cột công tắc, xem `left`.
   */
  const right = (
    <>
      {active && (
        <SettingsGroup
          title="Nhân vật"
          icon="user"
          action={
            <button
              className="text-subtle hover:text-content shrink-0 text-[11px]"
              onClick={() => setDetailsOpen((v) => !v)}
            >
              {detailsOpen ? 'Thu gọn ▴' : 'Chi tiết ▾'}
            </button>
          }
        >
          <ModelCard model={active} details={detailsOpen} />
          <div className="flex gap-1.5">
            <select
              className="bg-elevated border-edge min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs"
              value={active.id}
              aria-label="Nhân vật đang dùng"
              onChange={(e) => onPatch({ activeId: e.target.value })}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.missing ? ' (mất file)' : ''}
                </option>
              ))}
            </select>
            {/* Xoá model ĐANG CHỌN: `<select>` gốc không gắn được nút cho từng dòng.
                Bảng chuột-phải (`VrmSidePanel`) thì xoá được bất kỳ dòng nào. */}
            <button
              className="border-edge text-subtle hover:text-danger hover:border-danger flex shrink-0 items-center rounded-lg border px-2.5"
              title={`Bỏ "${active.label}" khỏi danh sách (không xoá file gốc)`}
              aria-label="Bỏ nhân vật này khỏi danh sách"
              onClick={() => onRemoveModel(active.id)}
            >
              <SetIcon id="trash" size={15} />
            </button>
          </div>
          {/* Nhân vật có sẵn chưa tải — tự biến mất khi đã tải hết */}
          <SampleDownload onDownloaded={onDownloaded} models={models} compact />
          {/**
           * Bấm = hộp chọn file; thả file vào = thêm luôn. Chỉ bật `preventDefault` khi thứ đang
           * kéo là FILE — kéo chữ hay link qua thì để trình duyệt xử như thường.
           */}
          <button
            type="button"
            className={`flex items-center gap-3 rounded-xl border border-dashed px-3 py-2.5 text-left transition-colors ${
              dragOver ? 'border-accent bg-accent/10' : 'border-edge-strong hover:border-accent/60 hover:bg-hover/40'
            }`}
            onClick={onPick}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('Files')) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              if (!e.dataTransfer.types.includes('Files')) return
              e.preventDefault()
              setDragOver(false)
              const file = e.dataTransfer.files[0]
              if (file) onDropFile(file)
            }}
          >
            <span className="text-accent shrink-0">
              <SetIcon id="upload" size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="text-content block text-xs font-medium">Thêm nhân vật từ file VRM</span>
              <span className="text-subtle block text-[11px]">Kéo thả file vào đây hoặc bấm để chọn</span>
            </span>
            <span className="bg-accent/20 text-accent shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold">
              .vrm
            </span>
          </button>
        </SettingsGroup>
      )}

      {/**
       * Bảng tra thao tác — thay cho tooltip dài.
       *
       * Mọi thao tác với nhân vật đều vô hình (nhấn giữ, Ctrl+kéo, Shift+kéo, Ctrl+lăn), nên phải
       * có MỘT chỗ tra được. Trước đây nhét hết vào `title` của khung nhân vật: Windows vẽ ra một
       * dải chữ chạy gần hết màn hình, tự hiện mỗi lần rê chuột và che mất chính nhân vật.
       */}
      <SettingsGroup title="Thao tác" icon="mouse" grow>
        <SettingsToggle
          label="Click xuyên qua"
          description="Bấm, cuộn, kéo đều xuống app phía sau"
          title="Bấm, cuộn, kéo trên người trợ lý ảo đều xuống app phía sau; rê chuột vào thì trợ lý ảo mờ đi để đọc được chữ bên dưới. Giữ Ctrl + chuột phải lên người để mở menu"
          icon="mouse"
          checked={settings.clickThrough}
          onChange={(v) => onPatch({ clickThrough: v })}
        />
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 px-1 text-[11px]">
          {/* Đang bật thì chỉ liệt kê thứ CÒN dùng được — để nguyên bảy dòng cũ là bảng tra nói dối:
              click, kéo, nhấn giữ lúc này đều rơi xuống app phía sau */}
          {(settings.clickThrough ? GESTURES_CLICK_THROUGH : settings.mini ? GESTURES_MINI : GESTURES).map((g) => (
            <Fragment key={g.act + (g.key ?? '')}>
              <span className="text-content flex items-center gap-1.5 font-medium whitespace-nowrap">
                <span className="text-subtle">
                  <SetIcon id="mouse" size={14} />
                </span>
                {g.key && (
                  <>
                    <kbd className="border-edge-strong bg-app/60 rounded border px-1.5 py-px font-sans text-[10px]">
                      {g.key}
                    </kbd>
                    <span className="text-subtle">+</span>
                  </>
                )}
                {g.act}
              </span>
              <span className="text-subtle min-w-0 truncate text-right" title={g.desc}>
                {g.desc}
              </span>
            </Fragment>
          ))}
        </div>
      </SettingsGroup>
    </>
  )

  /**
   * "Tắt trợ lý ảo" — mép phải thanh chân.
   *
   * Chuyển từ menu vòng tròn về ĐÂY: ở vòng tròn nó nằm ngay cạnh các mục hay dùng nên rất dễ bấm
   * nhầm, mà bấm nhầm là mất luôn nhân vật. Việc "tắt" là việc làm một lần, hợp với chỗ cài đặt.
   *
   * `only === undefined` (panel nhỏ, không có khung cài đặt) thì KHÔNG có chỗ cho thanh chân —
   * nơi gọi tự nối `footer` vào cuối nội dung, xem nhánh cuối hàm.
   */
  const footer = (
    <button
      className="bg-accent flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-md hover:opacity-90"
      onClick={onCloseCharacter}
    >
      <SetIcon id="power" size={14} />
      Tắt trợ lý ảo
    </button>
  )

  /**
   * "Khôi phục mặc định": mọi công tắc, FPS, cỡ, góc và vị trí về như lúc mới cài. GIỮ nhân vật
   * đang chọn — đổi cài đặt không phải là đổi người. Mờ đi khi mọi thứ đã ở mặc định, để bấm vào
   * không phải là một cú bấm không làm gì.
   */
  const { activeId: _keepActive, ...defaults } = DEFAULT_VRM_SETTINGS
  const atDefaults = (Object.keys(defaults) as Array<keyof typeof defaults>).every((k) => settings[k] === defaults[k])
  /**
   * Chế độ tập trung ở THANH CHÂN chứ không trong thẻ "Hiển thị": thêm một dòng công tắc vào thẻ đó
   * là cột phải tràn 23px và hiện thanh cuộn (đo bằng harness `settings/cols`). Thanh chân còn
   * trống, và một công tắc "tắt hết cho yên" đứng riêng thì cũng dễ tìm hơn.
   */
  const reset = (
    <>
      <button
        className="border-edge text-muted hover:bg-hover hover:text-content flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs disabled:opacity-40"
        title="Đưa mọi cài đặt của trợ lý ảo về mặc định (giữ nhân vật đang chọn)"
        disabled={atDefaults}
        onClick={() => onPatch(defaults)}
      >
        <SetIcon id="reset" size={14} />
        Khôi phục mặc định
      </button>
      <button
        role="switch"
        aria-checked={settings.focus}
        className={`flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs transition-colors ${
          settings.focus
            ? 'border-accent bg-accent/15 text-content font-semibold'
            : 'border-edge text-muted hover:bg-hover hover:text-content'
        }`}
        title="Tắt ló ra chào, đi dạo, tự xoay, hiệu ứng (tim, pháo giấy, Zzz), lời gợi ý và giới thiệu công cụ. Có cảnh báo vẫn báo như thường."
        onClick={() => onPatch({ focus: !settings.focus })}
      >
        <SetIcon id="target" size={14} />
        {settings.focus ? 'Chế độ tập trung: đang bật' : 'Chế độ tập trung'}
      </button>
    </>
  )

  if (only === 'left') return left
  if (only === 'right') return right
  if (only === 'footer') return footer
  if (only === 'reset') return reset
  // Chế độ panel NHỎ (có khung, không phải bảng cài đặt lớn): xếp chồng, `footer` nối vào cuối vì
  // ở đây không có thanh chân riêng
  return (
    <div className="flex flex-col gap-3">
      {right}
      {left}
      <div className="border-edge flex items-center gap-2 border-t pt-2">
        {reset}
        <div className="flex-1" />
        {footer}
      </div>
    </div>
  )
}

/** Một dòng bảng tra thao tác: phím giữ (nếu có) + thao tác chuột → việc xảy ra. */
interface Gesture {
  readonly key?: string
  readonly act: string
  readonly desc: string
}

const GESTURES: readonly Gesture[] = [
  { act: 'Click', desc: 'trợ lý ảo phản ứng' },
  { act: 'Nhấn giữ', desc: 'mở khung chat' },
  { act: 'Kéo', desc: 'níu, thả ra là bật về' },
  { key: 'Ctrl', act: 'kéo', desc: 'di chuyển' },
  { key: 'Shift', act: 'kéo', desc: 'xoay người' },
  { key: 'Ctrl', act: 'lăn chuột', desc: 'to / nhỏ' },
  { act: 'Chuột phải', desc: 'mở menu' }
]

const GESTURES_MINI: readonly Gesture[] = [
  { act: 'Click', desc: 'phản ứng, hoặc mở lại' },
  { act: 'Nhấn giữ', desc: 'mở khung chat' },
  { act: 'Kéo', desc: 'di chuyển' },
  { key: 'Shift', act: 'kéo', desc: 'xoay người' },
  { key: 'Ctrl', act: 'lăn chuột', desc: 'to / nhỏ' },
  { act: 'Chuột phải', desc: 'mở menu' }
]

const GESTURES_CLICK_THROUGH: readonly Gesture[] = [
  { act: 'Rê chuột vào', desc: 'mờ đi, đọc được chữ phía sau' },
  { act: 'Click, cuộn, kéo', desc: 'xuống app phía sau' },
  { key: 'Ctrl', act: 'chuột phải', desc: 'mở menu' }
]

/**
 * Khối tải model mẫu — dùng ở **hai** chỗ: màn hình mời chọn (chưa có model nào) và bảng cài đặt
 * (đã có model rồi vẫn muốn thêm).
 *
 * Đặt ở cả hai là cần thiết: bản đầu chỉ để ở màn hình mời chọn, nên ai đã có sẵn một model thì
 * **không bao giờ thấy nút tải** — user báo đúng chuyện đó.
 *
 * Model mẫu KHÔNG nhúng trong app: 14 MB vào mọi bản cài của mọi người, kể cả phần lớn không bao
 * giờ bật nhân vật lên, là cái giá sai.
 */
function SampleDownload({
  onDownloaded,
  models,
  disabled,
  compact
}: {
  readonly onDownloaded: () => void
  /** Model đã có trong danh bạ — model mẫu nào đã tải rồi thì KHÔNG mời tải lại. */
  readonly models: VrmModelDto[]
  readonly disabled?: boolean
  /** Bản gọn cho bảng cài đặt: bớt chữ, không có đường kẻ "hoặc". */
  readonly compact?: boolean
}) {
  const [samples, setSamples] = useState<VrmSampleModel[]>([])
  const [progress, setProgress] = useState<VrmSampleProgress | null>(null)
  const [dlError, setDlError] = useState<string | null>(null)

  useEffect(() => {
    void window.infra.vrm.listSamples().then(setSamples)
  }, [])

  /**
   * Bỏ model mẫu đã tải khỏi danh sách mời.
   *
   * So theo **tên file**, không theo nhãn: nhãn là thứ đọc từ metadata trong file nên hai model
   * khác nhau có thể trùng tên, còn `fileName` là do chính app đặt khi tải về (`vrm-samples/`).
   * Kiểm bằng hậu tố đường dẫn để không phụ thuộc dấu gạch chéo của từng hệ điều hành.
   */
  const pending = samples.filter(
    (s) => !models.some((m) => m.path.replace(/\\/g, '/').endsWith(`/${s.fileName}`))
  )
  useEffect(() => window.infra.vrm.onSampleProgress(setProgress), [])

  const busy = progress?.phase === 'download' || progress?.phase === 'verify'
  // Tải hết rồi (hoặc chưa đọc được danh sách) → biến mất hẳn, không để lại khối rỗng
  if (pending.length === 0) return null

  const download = async (id: string): Promise<void> => {
    setDlError(null)
    setProgress({ id, phase: 'download', receivedBytes: 0, totalBytes: null, percent: 0 })
    const res = await window.infra.vrm.downloadSample(id)
    if (!res.ok) {
      setProgress(null)
      // Huỷ là do chính user bấm — không phải lỗi, không cần câu đỏ
      if (res.reason !== 'canceled') setDlError(sampleErrorMessage(res.reason))
      return
    }
    onDownloaded()
  }

  return (
    <>
      {!compact && (
        <p className="text-subtle text-xs leading-relaxed">Chưa có model? Tải một trợ lý ảo mẫu về dùng ngay.</p>
      )}
      {pending.map((s) => (
        <div key={s.id} className="border-edge bg-elevated/40 w-full rounded border p-2.5 text-left">
          <div className="text-content text-xs font-medium">{s.label}</div>
          {!compact && <div className="text-subtle mt-0.5 text-[11px] leading-relaxed">{s.note}</div>}
          <div className="text-subtle mt-1 text-[10px]">
            {s.author} · {s.license} · {(s.sizeBytes / 1024 / 1024).toFixed(0)} MB
          </div>
          {busy && progress?.id === s.id ? (
            <div className="mt-2">
              <div className="bg-input h-1.5 w-full overflow-hidden rounded-full">
                <div
                  className="bg-accent h-full transition-[width] duration-200"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-subtle text-[10px]">
                  {progress.phase === 'verify'
                    ? 'Đang kiểm tra file…'
                    : `${(progress.receivedBytes / 1024 / 1024).toFixed(1)} MB`}
                </span>
                <button
                  className="text-subtle hover:text-content text-[10px] underline"
                  onClick={() => window.infra.vrm.cancelSample()}
                >
                  Huỷ
                </button>
              </div>
            </div>
          ) : (
            <button
              className="border-edge hover:bg-elevated mt-2 w-full rounded border px-3 py-1.5 text-xs disabled:opacity-50"
              disabled={busy || disabled}
              onClick={() => void download(s.id)}
            >
              ⬇ Tải về và dùng
            </button>
          )}
        </div>
      ))}
      {dlError && <p className="text-danger text-[11px] leading-relaxed">{dlError}</p>}
    </>
  )
}

/**
 * Màn hình CÀI ĐẶT LẦN ĐẦU: một popup lớn giữa màn hình, MỘT nút tải cả nhân vật lẫn bộ chuyển động.
 *
 * Bản trước là một hộp nhỏ ở góc với hai lối (tải mẫu / chọn file .vrm), và bộ clip là một lượt tải
 * RIÊNG nằm trong menu 🎬 mà không gì nhắc tới — người mới tải xong model là có một nhân vật đứng
 * im, không đi dạo, và không biết còn thiếu một bước. Nay tải là điều kiện để dùng, và một lần bấm
 * là đủ cả hai. Muốn dùng file .vrm riêng thì có "＋ Thêm nhân vật từ file .vrm" trong cài đặt sau đó.
 *
 * Vẽ qua PORTAL ra `document.body`: thẻ cha là hộp `w-80` có `overflow-hidden`, popup nằm trong
 * đó thì bị cắt. `data-vrm-overlay` là bắt buộc — sự kiện React vẫn nổi bọt qua portal lên khung
 * nhân vật, mà khung đó bắt chuột để kéo; dấu này bảo nó bỏ qua.
 */
function StartScreen({
  onDownloaded,
  onDownloadMotions,
  onClose,
  error
}: {
  /** Tải xong → cha nạp lại danh sách + cấu hình. */
  readonly onDownloaded: () => void
  /** Tải bộ clip còn thiếu; `true` = đủ cả bộ. */
  readonly onDownloadMotions: () => Promise<boolean>
  readonly onClose: () => void
  readonly error: string | null
}) {
  const [sample, setSample] = useState<VrmSampleModel | null>(null)
  const [progress, setProgress] = useState<VrmSampleProgress | null>(null)
  /** `model` đang tải nhân vật · `motions` đang tải clip · `null` chưa bấm / đã dừng. */
  const [step, setStep] = useState<'model' | 'motions' | null>(null)
  const [dlError, setDlError] = useState<string | null>(null)

  useEffect(() => {
    void window.infra.vrm.listSamples().then((list) => setSample(list[0] ?? null))
  }, [])
  useEffect(() => window.infra.vrm.onSampleProgress(setProgress), [])

  const totalMb = (((sample?.sizeBytes ?? 0) + motionPackBytes()) / 1024 / 1024).toFixed(0)

  const download = async (): Promise<void> => {
    if (!sample) return
    setDlError(null)
    setStep('model')
    setProgress({ id: sample.id, phase: 'download', receivedBytes: 0, totalBytes: null, percent: 0 })
    const res = await window.infra.vrm.downloadSample(sample.id)
    if (!res.ok) {
      setStep(null)
      setProgress(null)
      // Huỷ là do chính user bấm — không phải lỗi, không cần câu đỏ
      if (res.reason !== 'canceled') setDlError(sampleErrorMessage(res.reason))
      return
    }
    setStep('motions')
    /**
     * Clip hỏng KHÔNG chặn việc dùng nhân vật: model đã về, giữ user ở màn hình này vì vài clip
     * là phạt nhầm chỗ. Nhưng phải NÓI — im lặng thì họ có một nhân vật không đi dạo mà không biết
     * vì sao, đúng cái lỗi màn hình này sinh ra để sửa.
     */
    let motionsOk = false
    try {
      motionsOk = await onDownloadMotions()
    } catch {
      motionsOk = false
    }
    if (!motionsOk) {
      useToastsStore
        .getState()
        .push('Đã tải trợ lý ảo, nhưng một số chuyển động chưa tải được. Mở menu 🎬 của trợ lý ảo để tải lại.', 'error')
    }
    onDownloaded()
  }

  const busy = step !== null
  const pct = step === 'motions' ? 100 : (progress?.percent ?? 0)

  return createPortal(
    <div data-vrm-overlay className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4">
      <div className="bg-elevated border-edge-strong relative flex w-full max-w-lg flex-col items-center gap-5 rounded-xl border px-8 py-10 text-center shadow-2xl">
        <button
          className="text-subtle hover:text-content absolute right-3 top-3 rounded px-2 py-1 text-sm leading-none"
          title="Đóng"
          aria-label="Đóng"
          onClick={() => {
            if (step === 'model') window.infra.vrm.cancelSample()
            onClose()
          }}
        >
          ✕
        </button>
        <span className="text-6xl">🧑‍🎤</span>
        <h2 className="text-content text-2xl font-semibold leading-snug">
          Tải trợ lý ảo{sample ? ` (${totalMb} MB)` : ''}
        </h2>
        <p className="text-subtle max-w-sm text-sm leading-relaxed">
          Trợ lý ảo cần tải về một lần mới dùng được: nhân vật {sample?.label ?? ''} và bộ chuyển động của cô ấy.
        </p>

        {busy ? (
          <div className="w-full max-w-sm">
            <div className="bg-input h-2 w-full overflow-hidden rounded-full">
              <div className="bg-accent h-full transition-[width] duration-200" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-subtle mt-2 flex items-center justify-between text-xs">
              <span>
                {step === 'motions'
                  ? 'Đang tải bộ chuyển động…'
                  : progress?.phase === 'verify'
                    ? 'Đang kiểm tra file…'
                    : `Đang tải nhân vật… ${((progress?.receivedBytes ?? 0) / 1024 / 1024).toFixed(1)} MB`}
              </span>
              {step === 'model' && (
                <button className="hover:text-content underline" onClick={() => window.infra.vrm.cancelSample()}>
                  Huỷ
                </button>
              )}
            </div>
          </div>
        ) : (
          <button
            className="bg-accent rounded-lg px-8 py-3 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
            disabled={!sample}
            onClick={() => void download()}
          >
            ⬇ Tải về và dùng
          </button>
        )}

        {(dlError ?? error) && <p className="text-danger max-w-sm text-sm leading-relaxed">{dlError ?? error}</p>}
        {sample && (
          <p className="text-subtle text-[11px]">
            {sample.author} · {sample.license}
          </p>
        )}
      </div>
    </div>,
    document.body
  )
}

/**
 * Thông tin tác giả khai trong file. **Hiện chứ không chặn**: app không phán xử giấy phép,
 * nhưng im lặng thì user không biết mình đang dùng model tác giả cấm dùng thương mại.
 */
/**
 * Thông tin model: **một dòng tên**, còn lại giấu sau "Chi tiết".
 *
 * Bản trước đổ hết bốn dòng (phiên bản, dung lượng, tác giả, thương mại, URL giấy phép) lên đầu
 * bảng cài đặt — chiếm gần nửa chiều cao cho thứ đọc một lần rồi thôi, đẩy các công tắc thật sự
 * hay dùng xuống dưới và ra ngoài màn hình.
 *
 * Vẫn **hiện chứ không chặn**: app không phán xử giấy phép, nhưng giấu hẳn thì user không biết
 * mình đang dùng model tác giả cấm dùng thương mại. `<details>` giữ đúng cân bằng đó, và là thẻ
 * HTML sẵn có nên có bàn phím + đọc màn hình miễn phí.
 */
/**
 * Thẻ thông tin model: ô chữ cái đầu, tên, chuẩn VRM · dung lượng · tác giả, rồi (khi mở chi
 * tiết) quyền dùng thương mại + giấy phép.
 *
 * Ô vuông là chữ cái đầu chứ không phải ảnh đại diện: file VRM có mang ảnh đại diện, nhưng app
 * chưa đọc nó ra — đọc phải giải ảnh trong file `.vrm` (có model 40+ MB) chỉ để vẽ một ô 56px.
 */
function ModelCard({ model, details }: { readonly model: VrmModelDto; readonly details: boolean }) {
  const mb = (model.sizeBytes / 1024 / 1024).toFixed(1)
  const initial = (model.label.trim()[0] ?? '?').toUpperCase()
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div
        aria-hidden
        className="border-accent/40 text-accent flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border text-2xl font-bold"
        style={{
          background:
            'linear-gradient(135deg, color-mix(in srgb, var(--c-accent) 35%, transparent), color-mix(in srgb, var(--c-accent) 8%, transparent))'
        }}
      >
        {initial}
      </div>
      {/* `min-w-0` trên CHÍNH thẻ này, không chỉ trên dòng con: `truncate` chỉ cắt khi tổ tiên
          gần nhất cho phép co lại. Thiếu nó thì URL giấy phép (dài 200+ ký tự, có model dùng
          chuỗi query kể hết mọi quyền) đẩy cả cột rộng ra và trải ngang màn hình — user chụp được. */}
      <div className="text-subtle min-w-0 flex-1 space-y-0.5 text-[11px]">
        <div className="text-content truncate text-sm font-semibold" title={model.path}>
          {model.label}
        </div>
        <div className="truncate" title={`VRM ${model.spec} · ${mb} MB${model.meta.author ? ` · ${model.meta.author}` : ''}`}>
          VRM {model.spec} · {mb} MB
          {model.meta.author ? ` · ${model.meta.author}` : ''}
        </div>
        {details && model.meta.commercialUse && (
          <div className="truncate">Dùng thương mại: {model.meta.commercialUse}</div>
        )}
        {details && model.meta.licenseUrl && (
          <div className="truncate" title={model.meta.licenseUrl}>
            Giấy phép: {model.meta.licenseUrl}
          </div>
        )}
      </div>
    </div>
  )
}

function pickError(reason: string, detail?: string): string {
  switch (reason) {
    case 'notVrm':
      // Ca thật hay gặp: file `.glb` xuất từ Blender chưa gắn phần mở rộng VRM
      return 'File này là glTF/GLB thường, chưa có dữ liệu VRM (xương, biểu cảm). Cần file xuất đúng định dạng VRM.'
    case 'tooLarge':
      return `File quá lớn${detail ? ` (${detail})` : ''} — giới hạn 200 MB.`
    case 'full':
      return 'Danh sách model đã đầy. Bỏ một model cũ trước khi thêm.'
    case 'badFile':
      return `File không đọc được (${detail ?? 'hỏng'}).`
    default:
      return `Không thêm được model${detail ? `: ${detail}` : ''}`
  }
}

/**
 * Lối vào cho harness đo bố cục (`_harness/settings/cols.tsx`) — **không dùng trong app**.
 *
 * `VrmControls` là component nội bộ, mà câu hỏi "hai cột cài đặt có cân nhau không" chỉ trả lời
 * được bằng số đo từ layout thật. Export một alias thay vì để harness chép lại component: bản
 * chép sẽ lệch khỏi bản thật ngay lần sửa kế tiếp, và lúc đó harness đo một thứ không còn tồn tại.
 */
export { VrmControls as VrmControlsForHarness }
