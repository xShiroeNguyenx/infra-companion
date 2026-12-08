import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useT } from '../i18n'

/**
 * Chặn lỗi lúc render của một nhánh. Không có nó thì MỘT component ném lỗi là React gỡ CẢ cây —
 * cửa sổ còn trơn màu nền, mọi terminal biến mất, không một dòng báo lỗi.
 *
 * Đã dính thật: chạy `pnpm dev`, Vite đẩy renderer mới vào app (HMR) trong khi main vẫn là bản lúc
 * khởi động; hộp duyệt lệnh MCP nhận dữ liệu kiểu cũ, ném TypeError, và cả app đen thui — câu hỏi
 * đang chờ cũng không ai trả lời cho tới khi main tự hết giờ.
 */
export class ErrorBoundary extends Component<
  { readonly fallback: (error: Error) => ReactNode; readonly onError?: (error: Error) => void; readonly children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[render error]', error, info.componentStack)
    this.props.onError?.(error instanceof Error ? error : new Error(String(error)))
  }

  override render(): ReactNode {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children
  }
}

/** Màn hình khi cả cửa sổ sập: nói rằng app gặp lỗi, cho xem lỗi gì, và một nút nạp lại. */
export function CrashScreen({ error }: { readonly error: Error }) {
  const t = useT()
  return (
    <div className="bg-app text-content flex h-full min-h-screen items-center justify-center p-6">
      <div className="ui-card border-danger/50 w-[min(560px,92vw)] p-5" role="alert">
        <div className="text-danger mb-1 text-base font-semibold">{t('app.crashTitle')}</div>
        <p className="text-muted mb-3 text-xs leading-relaxed">{t('app.crashHint')}</p>
        <pre className="ui-well border-edge bg-input text-content mb-4 max-h-40 overflow-auto rounded border px-3 py-2 font-mono text-[11px] break-all whitespace-pre-wrap">
          {error.message || String(error)}
        </pre>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="bg-accent rounded px-4 py-1.5 text-sm font-semibold text-white hover:opacity-90"
        >
          {t('app.crashReload')}
        </button>
      </div>
    </div>
  )
}
