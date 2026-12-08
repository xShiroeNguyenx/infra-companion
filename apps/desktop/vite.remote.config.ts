import { resolve, sep } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Trang web điện thoại (docs/PLAN-PHONE-REMOTE.md, giai đoạn 4). Build RIÊNG, sau electron-vite,
 * ra `out/remote-web` — main phục vụ thư mục này qua server loopback + `cloudflared`.
 *
 * Tách khỏi renderer vì hai trang khác hẳn nhau: renderer chạy trong Electron có `window.infra`,
 * trang này chạy trên trình duyệt điện thoại, tải qua mạng di động, CSP chỉ cho mã của chính nó.
 */
export default defineConfig({
  root: resolve(__dirname, 'src/remote-web'),
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: resolve(__dirname, 'out/remote-web'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    // CSP `script-src 'self'`: không được có script nội tuyến nào
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    reportCompressedSize: false,
    // xterm + React đã ~500 KB; báo động mặc định 500 KB chỉ gây nhiễu
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      // `@infra/shared` là mã thuần nhưng không khai `sideEffects`, nên rollup giữ cả những module trang này
      // không dùng (danh mục lệnh, bảng snippet…). Chỉ trong bản build này: coi nó là không có side effect.
      treeshake: { moduleSideEffects: (id) => !id.split(sep).join('/').includes('/packages/shared/src/') }
    }
  }
})
