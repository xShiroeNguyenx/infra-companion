import { useState } from 'react'
import type { GdriveStatusDto } from '@infra/shared'

/**
 * Ảnh đại diện tài khoản Google đang kết nối. Không có ảnh (tài khoản không đặt ảnh, chưa tải
 * xong, mất mạng lúc tải) → vòng tròn chữ cái đầu của email, để chỗ này không bao giờ trống.
 */
export function GoogleAvatar({ status, size = 14 }: { readonly status: Pick<GdriveStatusDto, 'email' | 'avatar'>; readonly size?: number }) {
  const [broken, setBroken] = useState<string | null>(null)
  const src = status.avatar && status.avatar !== broken ? status.avatar : null
  const style = { width: size, height: size }
  if (src) {
    return <img src={src} alt="" style={style} className="inline-block shrink-0 rounded-full object-cover" onError={() => setBroken(src)} draggable={false} />
  }
  const letter = (status.email ?? 'G').trim().charAt(0).toUpperCase() || 'G'
  return (
    <span
      style={{ ...style, fontSize: Math.max(8, Math.round(size * 0.6)) }}
      className="bg-accent inline-flex shrink-0 items-center justify-center rounded-full leading-none font-semibold text-white"
      aria-hidden
    >
      {letter}
    </span>
  )
}
