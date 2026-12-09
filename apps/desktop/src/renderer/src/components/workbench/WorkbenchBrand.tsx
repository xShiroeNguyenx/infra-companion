import { useUiStore } from '../../stores/ui'
import { AppLogo } from '../icons'
import { useT } from '../../i18n'

/**
 * Dòng thương hiệu đầu cột trái của theme **Workbench**: logo + tên app + version + dòng phụ, trải
 * ngang qua cả thanh icon lẫn cột danh sách host. Cột đang thu gọn thì chỉ còn 56px → chỉ còn logo (nút » mở lại nằm đầu thanh icon).
 *
 * Version lấy từ `__APP_VERSION__` (vite chèn lúc build, cùng nguồn với StatusBar) — chip version
 * phải là số thật của bản đang chạy, không phải chữ trang trí.
 */
export function WorkbenchBrand() {
  const t = useT()
  const collapsed = useUiStore((s) => s.sidebarCollapsed)
  return (
    <div className="border-edge flex h-14 w-0 min-w-full shrink-0 items-center gap-2.5 border-r border-b px-3 select-none">
      <AppLogo size={30} />
      {!collapsed && (
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-content truncate text-[15px] font-bold tracking-tight">Infra Companion</span>
            <span
              className="text-accent-fg shrink-0 rounded-md border px-1.5 text-[10px] leading-4 font-semibold tabular-nums"
              style={{ borderColor: 'color-mix(in srgb, var(--c-accent) 60%, transparent)', background: 'color-mix(in srgb, var(--c-accent) 18%, transparent)' }}
            >
              v{__APP_VERSION__}
            </span>
          </div>
          <div className="text-subtle truncate text-[10.5px]">{t('workbench.brandTagline')}</div>
        </div>
      )}
      {!collapsed && (
        <button
          className="text-subtle hover:bg-hover hover:text-content shrink-0 rounded-md px-1.5 py-0.5 text-sm leading-none"
          title={`${t('sidebar.collapse')} (Ctrl+Shift+H)`}
          aria-label={t('sidebar.collapse')}
          onClick={() => useUiStore.getState().toggleSidebar()}
        >
          «
        </button>
      )}
    </div>
  )
}
