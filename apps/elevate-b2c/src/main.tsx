import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { installChunkRecoveryListeners } from './lib/chunkRecovery'
import { installGlobalErrorReporter } from './lib/elevateTelemetry'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { applyB2CTheme, getStoredB2CTheme } from './data/b2cThemes'

applyB2CTheme(getStoredB2CTheme(), false)
installChunkRecoveryListeners()
installGlobalErrorReporter('b2c')

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    ;(window as any).__elevateInstallPrompt = e
    window.dispatchEvent(new Event('elevate-install-available'))
  })
  window.addEventListener('appinstalled', () => {
    ;(window as any).__elevateInstallPrompt = null
  })
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary sourceApp="b2c">
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)
