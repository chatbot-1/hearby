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
import { PalettePicker } from './components/PalettePicker'
import { initPalette } from './lib/palette'

initPalette()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <PersonSheetProvider>
            <App />
            {import.meta.env.DEV && <PalettePicker />}
          </PersonSheetProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
