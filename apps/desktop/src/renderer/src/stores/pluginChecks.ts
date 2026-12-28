import { create } from 'zustand'
import type { PluginChecksOverviewDto } from '@infra/shared'

interface PluginChecksState {
  overview: PluginChecksOverviewDto | null
  load: () => Promise<void>
  apply: (overview: PluginChecksOverviewDto) => void
}

/**
 * Kiểm tra định kỳ của plugin, phía renderer: bản chiếu của main (lịch chạy cả khi không màn hình nào mở).
 * Main đẩy ảnh chụp mới sau mỗi lượt; Dashboard và trang Lịch chạy tự động cùng đọc ở đây.
 */
export const usePluginChecksStore = create<PluginChecksState>((set) => ({
  overview: null,
  load: async () => set({ overview: await window.infra.pluginChecks.overview() }),
  apply: (overview) => set({ overview })
}))
