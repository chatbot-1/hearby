import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// App: http://localhost:5173
// The Flask API runs on :5050. Proxying /api keeps the app and the API on one
// origin, so no CORS setup is needed in development.
//
// No _redirects file: with no 404.html in the build, Cloudflare Pages serves index.html for deep links like /r/ABC123.
export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:5050', changeOrigin: false },
    },
  },
})
