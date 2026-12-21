import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// App: http://localhost:5173
// The Flask API runs on :5050. Proxying /api keeps the app and the API on one
// origin, so no CORS setup is needed in development.
//
// No _redirects file: with no 404.html in the build, Cloudflare Pages serves index.html for deep links like /r/ABC123.

/** Writes /version.json naming the Git commit Cloudflare built, so the GitHub workflow can tell when a push is live. */
function version(): Plugin {
  return {
    name: 'hearby-version',
    apply: 'build',
    generateBundle() {
      // The project has no Node types, so the build's environment is reached through globalThis
      const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
      const commit = env?.WORKERS_CI_COMMIT_SHA ?? ''
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ commit }) + '\n' })
    },
  }
}

export default defineConfig({
  plugins: [react(), version()],
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:5050', changeOrigin: false },
    },
  },
})
