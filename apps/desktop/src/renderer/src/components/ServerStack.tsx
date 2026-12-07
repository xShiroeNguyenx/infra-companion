/**
 * Chồng ba khối máy chủ nhìn nghiêng — icon lớn của thẻ máy ở theme Neon (theme khác ẩn đi bằng
 * CSS `ui-neon-only`; nơi dùng tự đặt icon thay thế cho theme khác).
 *
 * Tô theo `--tone` của phần tử chứa: mặt trên sáng, mặt trái màu gốc, mặt phải tối. Đèn trên mặt
 * trước sáng khi máy đang có việc / online. `className` quyết định chỗ đứng: thẻ host của văn phòng
 * đặt tuyệt đối bên trái (`ui-host-icon`), thẻ Dashboard để nằm trong hàng (`ui-dash-stack`).
 */
export function ServerStack({ live, className = 'ui-host-icon', size = 36 }: { live: boolean; className?: string; size?: number }) {
  const slab = (y: number) => (
    <g key={y}>
      <path d={`M4 ${y + 6} L18 ${y + 12} L18 ${y + 17} L4 ${y + 11} Z`} style={{ fill: 'var(--tone)' }} />
      <path d={`M18 ${y + 12} L32 ${y + 6} L32 ${y + 11} L18 ${y + 17} Z`} style={{ fill: 'color-mix(in srgb, var(--tone) 55%, #0b0c22)' }} />
      <path d={`M18 ${y} L32 ${y + 6} L18 ${y + 12} L4 ${y + 6} Z`} style={{ fill: 'color-mix(in srgb, var(--tone) 55%, white)' }} />
      <path
        d={`M7 ${y + 9.3} L12 ${y + 11.6}`}
        strokeWidth="1.2"
        strokeLinecap="round"
        style={{ stroke: live ? '#a5f3fc' : 'color-mix(in srgb, var(--tone) 40%, #0b0c22)' }}
      />
    </g>
  )
  return (
    <svg viewBox="0 0 36 36" width={size} height={size} className={`ui-neon-only shrink-0 ${className}`} aria-hidden>
      {[16, 9, 2].map(slab)}
    </svg>
  )
}
