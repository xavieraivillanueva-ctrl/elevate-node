import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

const CHUNK_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\d\w-]+ failed|ChunkLoadError/i

const DEFAULT_RELOAD_KEY = 'elevate_chunk_reload_at'
const RELOAD_COOLDOWN_MS = 15_000

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false
  const message =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? `${err.name}: ${err.message}`
        : String((err as any)?.message || err)
  return CHUNK_ERROR_PATTERN.test(message)
}

export function triggerStaleChunkReload(storageKey: string = DEFAULT_RELOAD_KEY): boolean {
  if (typeof window === 'undefined') return false
  try {
    const last = Number(window.sessionStorage.getItem(storageKey) || 0)
    const now = Date.now()
    if (Number.isFinite(last) && last > 0 && now - last < RELOAD_COOLDOWN_MS) {
      return false
    }
    window.sessionStorage.setItem(storageKey, String(now))
  } catch {
    // sessionStorage unavailable — avoid infinite loop if already attempted in this page lifetime
    if ((window as any).__elevateChunkReloadAttempted) return false
    ;(window as any).__elevateChunkReloadAttempted = true
  }
  window.location.reload()
  return true
}

export function installChunkRecoveryListeners(storageKey: string = DEFAULT_RELOAD_KEY): void {
  if (typeof window === 'undefined') return
  if ((window as any).__elevateChunkRecoveryInstalled) return
  ;(window as any).__elevateChunkRecoveryInstalled = true

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()
    triggerStaleChunkReload(storageKey)
  })
}

export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  storageKey: string = DEFAULT_RELOAD_KEY
): LazyExoticComponent<T> {
  return lazy(() =>
    factory().catch((err) => {
      if (isChunkLoadError(err) && triggerStaleChunkReload(storageKey)) {
        return new Promise<{ default: T }>(() => {})
      }
      throw err
    })
  )
}
