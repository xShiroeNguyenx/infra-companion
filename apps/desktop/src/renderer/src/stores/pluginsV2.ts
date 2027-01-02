import { create } from 'zustand'
import {
  PLUGIN_DB_PICK_TIMEOUT_MS,
  PROMPT_ANSWER_TIMEOUT_MS,
  type PluginsV2OverviewDto,
  type PluginV2ActionError,
  type PluginV2ActionResult,
  type PluginV2ConsentRequestDto,
  type PluginV2Dto,
  type PluginV2Lang,
  type PluginV2CheckSetupQuestion,
  type PluginV2PickDbQuestion,
  type PluginV2PickHostQuestion
} from '@infra/shared'
import { useTabsStore } from './tabs'
import { errorMessage, useToastsStore } from './toasts'

/**
 * Plugin v2 (docs/PLUGIN-V2.md) ở phía renderer: ảnh chụp tổng quan từ main, hộp "Cho phép plugin…",
 * hàng đợi hộp chọn host. Renderer KHÔNG quyết gì về quyền: mọi thứ ở đây chỉ để hiện và chuyển lời.
 */

/**
 * Plugin đang chạy được: bật, hợp phiên bản app, lần đồng ý còn hiệu lực, và (plugin hạn chế) còn
 * quyền chạy trên máy này. Main cũng kiểm y vậy.
 */
export function pluginRunnable(p: PluginV2Dto): boolean {
  return p.enabled && p.compatible && p.consent === 'ok' && (p.origin === null || p.origin.status === 'ok')
}

/** Tên tab / lệnh theo ngôn ngữ giao diện, rơi về tên gốc trong manifest. */
export function pluginText(item: { title: string; titles: Partial<Record<PluginV2Lang, string>> }, lang: string): string {
  return item.titles[lang as PluginV2Lang] ?? item.title
}

/**
 * Một câu hỏi chọn host. `expiresAt`: main tự trả "không chọn" sau `PROMPT_ANSWER_TIMEOUT_MS`, nên
 * hộp phải biến mất trước lúc đó (sớm 1 giây), không thì bấm chọn rơi vào khoảng không.
 */
export interface PickRequest {
  question: PluginV2PickHostQuestion
  expiresAt: number
}

/** Tab của Plugin Center mà nơi khác có thể mở thẳng tới. */
export type PluginCenterTarget = 'installed' | 'market' | 'updates'

/**
 * Plugin đã cài có bản mới trong nguồn của nó — nguồn cho trang Cập nhật VÀ huy hiệu số trên mọi
 * lối vào Market, để hai nơi không bao giờ nói hai con số khác nhau. Main kiểm lại danh mục 20 giây
 * sau khi mở app rồi 6 giờ một lần và đẩy overview mới sang, nên số tự lên mà không cần mở Market.
 */
export function pluginsWithUpdates(plugins: readonly PluginV2Dto[] | undefined): PluginV2Dto[] {
  return (plugins ?? []).filter((p) => p.origin?.update)
}

/** Số plugin có bản mới. Trả SỐ (giá trị nguyên thuỷ) nên dùng thẳng trong selector được. */
export function usePluginUpdateCount(): number {
  return usePluginsV2Store((s) => pluginsWithUpdates(s.overview?.plugins).length)
}

/** Lối vào Market (nút thanh tab, cột trái): có bản cập nhật thì mở thẳng trang Cập nhật, không thì Khám phá. */
export function openMarket(): void {
  const store = usePluginsV2Store.getState()
  store.openCenter(pluginsWithUpdates(store.overview?.plugins).length > 0 ? 'updates' : 'market')
}

/**
 * Plugin đặt được lên trang "Tất cả tính năng": chạy được và có ít nhất một trang (plugin chỉ có
 * lệnh / trang nền thì không có gì để mở). Yêu thích lên trước, rồi theo tên.
 */
export function pluginsWithPages(plugins: readonly PluginV2Dto[]): PluginV2Dto[] {
  return plugins
    .filter((p) => pluginRunnable(p) && p.tabs.length > 0)
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

interface PluginsV2State {
  overview: PluginsV2OverviewDto | null
  loading: boolean
  /** Hộp "Cho phép plugin…" đang mở. */
  consent: PluginV2ConsentRequestDto | null
  consentBusy: boolean
  /** Plugin hỏi chọn host — trả lời lần lượt, cái đầu hàng đợi đang hiện. */
  pickQueue: PickRequest[]
  /** Câu hỏi chọn kết nối MySQL (`db.pick`) đang chờ. */
  dbQueue: { question: PluginV2PickDbQuestion; expiresAt: number }[]
  /** Plugin nhờ mở hộp đặt lịch kiểm (`checks.setup`). */
  setupQueue: { question: PluginV2CheckSetupQuestion; expiresAt: number }[]
  /** Plugin Center cần chuyển sang tab này (Plugin Center đọc xong thì xoá). */
  centerTarget: PluginCenterTarget | null
  /** Mở (hoặc đưa ra trước) tab Plugin Center, ở đúng tab con. */
  openCenter: (target: PluginCenterTarget) => void
  load: () => Promise<void>
  rescan: () => Promise<void>
  apply: (overview: PluginsV2OverviewDto) => void
  /** Bật cần đồng ý mà chưa có thì mở hộp cho phép thay vì báo lỗi. */
  setEnabled: (id: string, enabled: boolean) => Promise<void>
  setFavorite: (id: string, favorite: boolean) => Promise<void>
  openConsent: (id: string) => Promise<void>
  grantConsent: () => Promise<void>
  closeConsent: () => void
  remove: (id: string) => Promise<boolean>
  pushPick: (question: PluginV2PickHostQuestion) => void
  pushDb: (question: PluginV2PickDbQuestion) => void
  pushSetup: (question: PluginV2CheckSetupQuestion) => void
  answerSetup: (requestId: string, saved: boolean) => void
  answerDb: (requestId: string, id: string | null) => void
  answerPick: (requestId: string, hostId: string | null) => void
  /** Gỡ câu đã quá hạn (main đã tự trả lời). Trả về số câu bị gỡ. */
  expirePicks: (now: number) => number
}

const toast = (message: string, kind: 'error' | 'info' = 'error'): void => useToastsStore.getState().push(message, kind)

/** Câu báo lỗi cho từng mã của main. Chuỗi đã dịch truyền vào từ nơi gọi để store không phụ thuộc i18n hook. */
let actionErrorText: (error: PluginV2ActionError) => string = (e) => e
export function setPluginActionErrorText(fn: (error: PluginV2ActionError) => string): void {
  actionErrorText = fn
}

export const usePluginsV2Store = create<PluginsV2State>((set, get) => {
  /** Nhận kết quả của một thao tác: cập nhật ảnh chụp, lỗi thì nói được nguyên nhân. */
  const settle = (res: PluginV2ActionResult): PluginV2ActionError | null => {
    get().apply(res.overview)
    if (res.ok) return null
    return res.error
  }

  return {
    overview: null,
    loading: false,
    consent: null,
    consentBusy: false,
    pickQueue: [],
    dbQueue: [],
    setupQueue: [],
    centerTarget: null,

    openCenter: (target) => {
      set({ centerTarget: target })
      useTabsStore.getState().openToolTab('plugins')
    },

    load: async () => {
      set({ loading: true })
      try {
        get().apply(await window.infra.pluginsV2.overview())
      } catch (error) {
        toast(errorMessage(error))
      } finally {
        set({ loading: false })
      }
    },

    rescan: async () => {
      set({ loading: true })
      try {
        get().apply(await window.infra.pluginsV2.rescan())
      } catch (error) {
        toast(errorMessage(error))
      } finally {
        set({ loading: false })
      }
    },

    apply: (overview) => {
      set({ overview })
      // Plugin vừa bị tắt / gỡ / hết hợp lệ / cần duyệt lại: đóng tab của nó. Main đã chặn lời gọi,
      // để iframe lại chỉ còn một trang chết trông như đang chạy.
      const runnable = new Set(overview.plugins.filter(pluginRunnable).map((p) => p.id))
      const tabs = useTabsStore.getState()
      const stale = new Set(tabs.tabs.filter((t) => t.kind === 'plugin' && t.pluginId && !runnable.has(t.pluginId)).map((t) => t.pluginId!))
      for (const id of stale) tabs.closePluginTabs(id)
    },

    setEnabled: async (id, enabled) => {
      try {
        const error = settle(await window.infra.pluginsV2.setEnabled(id, enabled))
        if (error === 'needs-consent') return get().openConsent(id)
        if (error) toast(actionErrorText(error))
      } catch (error) {
        toast(errorMessage(error))
      }
    },

    setFavorite: async (id, favorite) => {
      try {
        const error = settle(await window.infra.pluginsV2.setFavorite(id, favorite))
        if (error) toast(actionErrorText(error))
      } catch (error) {
        toast(errorMessage(error))
      }
    },

    openConsent: async (id) => {
      try {
        const request = await window.infra.pluginsV2.consentRequest(id)
        if (!request) {
          toast(actionErrorText('not-found'))
          return
        }
        set({ consent: request })
      } catch (error) {
        toast(errorMessage(error))
      }
    },

    grantConsent: async () => {
      const request = get().consent
      if (!request || get().consentBusy) return
      set({ consentBusy: true })
      try {
        const error = settle(await window.infra.pluginsV2.grantConsent(request.pluginId, request.token))
        if (error === 'stale') {
          // Gói trên đĩa vừa đổi trong lúc hộp mở: hiện lại đúng thứ mới, không cấp theo bản cũ
          toast(actionErrorText('stale'))
          const fresh = await window.infra.pluginsV2.consentRequest(request.pluginId)
          set({ consent: fresh })
          return
        }
        if (error) {
          toast(actionErrorText(error))
          return
        }
        set({ consent: null })
      } catch (error) {
        toast(errorMessage(error))
      } finally {
        set({ consentBusy: false })
      }
    },

    closeConsent: () => set({ consent: null }),

    remove: async (id) => {
      try {
        const error = settle(await window.infra.pluginsV2.remove(id))
        if (error) {
          toast(actionErrorText(error))
          return false
        }
        return true
      } catch (error) {
        toast(errorMessage(error))
        return false
      }
    },

    pushPick: (question) =>
      set((s) => ({ pickQueue: [...s.pickQueue, { question, expiresAt: Date.now() + PROMPT_ANSWER_TIMEOUT_MS - 1000 }] })),

    answerPick: (requestId, hostId) => {
      window.infra.prompts.answer(requestId, hostId)
      set((s) => ({ pickQueue: s.pickQueue.filter((p) => p.question.requestId !== requestId) }))
    },

    pushDb: (question) => set((s) => ({ dbQueue: [...s.dbQueue, { question, expiresAt: Date.now() + PLUGIN_DB_PICK_TIMEOUT_MS - 1000 }] })),

    answerDb: (requestId, id) => {
      window.infra.prompts.answer(requestId, id)
      set((s) => ({ dbQueue: s.dbQueue.filter((p) => p.question.requestId !== requestId) }))
    },

    pushSetup: (question) => set((s) => ({ setupQueue: [...s.setupQueue, { question, expiresAt: Date.now() + PLUGIN_DB_PICK_TIMEOUT_MS - 1000 }] })),

    answerSetup: (requestId, saved) => {
      window.infra.prompts.answer(requestId, saved)
      set((s) => ({ setupQueue: s.setupQueue.filter((p) => p.question.requestId !== requestId) }))
    },

    expirePicks: (now) => {
      const before = get().pickQueue.length
      set((s) => ({ pickQueue: s.pickQueue.filter((p) => p.expiresAt > now) }))
      return before - get().pickQueue.length
    }
  }
})
