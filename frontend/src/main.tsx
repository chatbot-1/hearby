import '@fontsource-variable/unbounded'
import '@fontsource-variable/schibsted-grotesk'
import './styles/global.css'
import './styles/app.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { AuthProvider } from './lib/auth'
import { ToastProvider } from './components/Toasts'
import { PersonSheetProvider } from './components/PersonSheet'
import { WakeBanner } from './components/WakeBanner'
import { WebPlayerKeeper } from './components/WebPlayerKeeper'
import { wakeServer, wakeServerOnReturn } from './lib/api'
import { initPalette } from './lib/palette'

initPalette()

// Free hosting sleeps when idle: start the API waking now, while the first screen is still being read.
wakeServer()
wakeServerOnReturn()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <WebPlayerKeeper />
          <WakeBanner />
          <PersonSheetProvider>
            <App />
          </PersonSheetProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
