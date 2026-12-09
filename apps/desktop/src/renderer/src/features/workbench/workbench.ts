import type { I18nKey } from '../../i18n'
import { useTabsStore } from '../../stores/tabs'
import { useUiStore, type WorkbenchBottomTab, type WorkbenchPage } from '../../stores/ui'

/**
 * Hiện một trang ở vùng chính của theme Workbench MÀ KHÔNG tạo tab: đặt trang rồi về "home" (không
 * tab nào active). Hai việc phải đi cùng nhau — chỉ đổi trang mà một tab terminal vẫn đang active
 * thì người dùng bấm rồi không thấy gì đổi.
 */
export function goToWorkbenchPage(page: WorkbenchPage): void {
  useUiStore.getState().setWorkbenchPage(page)
  useTabsStore.getState().showDashboard()
}

/** Ba tab của panel ĐÁY (dưới terminal) — BottomPanel, ActivityBar và palette dùng chung bộ này. */
export interface WorkbenchBottomMeta {
  id: WorkbenchBottomTab
  icon: string
  titleKey: I18nKey
}

export const WORKBENCH_BOTTOM_TABS_META: readonly WorkbenchBottomMeta[] = [
  { id: 'monitor', icon: '📊', titleKey: 'workbench.bottomMonitor' },
  { id: 'mcp', icon: '🔌', titleKey: 'workbench.bottomMcp' },
  { id: 'tunnels', icon: '🔀', titleKey: 'workbench.bottomTunnels' }
]
