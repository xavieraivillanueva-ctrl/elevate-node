import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { applyB2BTheme, getStoredB2BTheme } from './data/b2bThemes'

// Apply saved B2B appearance theme synchronously before first render (zero FOUC)
applyB2BTheme(getStoredB2BTheme(), false)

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
    <App />
  </StrictMode>,
)
