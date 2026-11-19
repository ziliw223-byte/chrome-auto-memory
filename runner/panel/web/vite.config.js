import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// 构建产物落 runner/panel/web/dist/ → 由 panel.mjs 静态服务在 /web/dist/（同源直连 /api/*）
// base './' = 相对路径，dev / 构建 / 挂载点变化三者皆稳；dev 期 /api 走 proxy 到本机 panel 19223
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:19223', changeOrigin: false } },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: 'assets',
    chunkSizeWarningLimit: 900,
  },
})
