import { useState } from 'react'
import { useUiStore } from '../../stores/ui'
import { Sidebar } from '../Sidebar'
import { useT } from '../../i18n'

/**
 * Cột cạnh thanh icon của theme **Workbench** — luôn là **danh sách host** (`<Sidebar fluid />` của
 * theme Infra: khu "Quản lý máy chủ", ô tìm, ★, nhóm gập, hàng nút đáy). Hosts / Tunnels /
 * Snippets / Công cụ… hiện thành trang ở vùng chính (xem ActivityBar): cột hẹp không đủ chỗ.
 *
 * Thu gọn bằng « ở dòng thương hiệu hoặc Ctrl+Shift+H; mở lại bằng » ở đầu thanh icon (chỉ hiện
 * lúc đang thu gọn).
 *
 * **Kéo mép phải để đổi bề rộng** (200–520px, nhớ qua localStorage). Trong lúc kéo phủ một lớp
 * `fixed` lên toàn cửa sổ: không có nó thì xterm bên cạnh nuốt mousemove và thao tác kéo đứt
 * giữa chừng (cùng bẫy với kéo resize pane split).
 */
export function SidePanel() {
  const t = useT()
  const width = useUiStore((s) => s.workbenchPanelWidth)
  const setWidth = useUiStore((s) => s.setWorkbenchPanelWidth)
  const [dragging, setDragging] = useState(false)

  const startDrag = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    setDragging(true)
    const onMove = (ev: MouseEvent): void => setWidth(startW + ev.clientX - startX) // store tự kẹp min/max
    const onUp = (): void => {
      setDragging(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div data-vrm-peek className="border-edge relative flex shrink-0 flex-col border-r select-none" style={{ width }}>
      <Sidebar fluid />

      {/* Tay kéo đổi bề rộng — 6px ở mép phải, sáng lên khi hover/kéo. Chỉ lấn 1px vào trong: lấn hơn là
          đè lên thanh cuộn mảnh của danh sách host (`.ui-side-scroll`), khó nắm */}
      <div
        role="separator"
        aria-orientation="vertical"
        title={t('workbench.resize')}
        onMouseDown={startDrag}
        className={`hover:bg-accent/40 absolute inset-y-0 -right-[5px] z-10 w-1.5 cursor-col-resize ${
          dragging ? 'bg-accent/60' : ''
        }`}
      />
      {dragging && <div className="fixed inset-0 z-[60] cursor-col-resize" />}
    </div>
  )
}
