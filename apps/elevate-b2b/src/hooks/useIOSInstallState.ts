import { useState, useEffect, useCallback } from 'react'

export type PushPermissionState = 'default' | 'granted' | 'denied' | 'unsupported'

export interface IOSInstallState {
  isIOS: boolean
  isIPad: boolean
  isInAppBrowser: boolean
  isStandalone: boolean
  isSafari: boolean
  iosVersion: number | null
  pushSupported: boolean
  supportsIOSPush: boolean
  permission: PushPermissionState
  notificationPermission: PushPermissionState
  needsInstall: boolean
  needsPushPrompt: boolean
  needsIOSInstallForPush: boolean
  canPromptWebPush: boolean
  refreshPermission: () => void
  isDismissed: boolean
  dismissBanner: () => void
}

const DISMISS_TTL_MS = 3 * 24 * 60 * 60 * 1000 // 3 días

function readPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator
  )
}

function readPermission(): PushPermissionState {
  if (!readPushSupported()) return 'unsupported'
  return Notification.permission as PushPermissionState
}

function readStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const mqStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches ?? false
  const navStandalone = (window.navigator as any)?.standalone === true
  return mqStandalone || navStandalone
}

function readDismissed(storageKey: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return false
    const ts = Number(raw)
    if (!Number.isFinite(ts)) return false
    return Date.now() - ts < DISMISS_TTL_MS
  } catch {
    return false
  }
}

export function useIOSInstallState(storageKey = 'elevate_ios_pwa_dismissed_at'): IOSInstallState {
  const [isStandalone, setIsStandalone] = useState<boolean>(() => readStandalone())
  const [permission, setPermission] = useState<PushPermissionState>(() => readPermission())
  const [isDismissed, setIsDismissed] = useState<boolean>(() => readDismissed(storageKey))

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : ''
  const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : ''
  const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0
  const hasMSStream = typeof window !== 'undefined' && Boolean((window as any).MSStream)

  const isIPad = (/iPad/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) && !hasMSStream
  const isIOS = (/iPad|iPhone|iPod/.test(ua) || isIPad) && !hasMSStream
  const isInAppBrowser = /Instagram|FBAN|FBAV|TikTok|WhatsApp|Line|MicroMessenger|Twitter|LinkedInApp/i.test(ua)
  const isSafari = isIOS && !isInAppBrowser && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua)

  const versionMatch = ua.match(/OS (\d+)[_.](\d+)/i)
  const iosVersion = versionMatch
    ? Number(`${versionMatch[1]}.${versionMatch[2]}`)
    : null

  const pushSupported = readPushSupported()
  const supportsIOSPush = !isIOS || iosVersion === null || iosVersion >= 16.4
  const needsInstall = isIOS && !isStandalone && !isInAppBrowser
  const needsPushPrompt = isStandalone && pushSupported && permission === 'default'
  const needsIOSInstallForPush = isIOS && !isStandalone
  const canPromptWebPush =
    pushSupported &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    (!isIOS || isStandalone)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(display-mode: standalone)')
    const onChange = () => setIsStandalone(readStandalone())
    onChange()
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
    return undefined
  }, [])

  const refreshPermission = useCallback(() => {
    setPermission(readPermission())
    setIsStandalone(readStandalone())
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshPermission()
      }
    }
    window.addEventListener('focus', refreshPermission)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', refreshPermission)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refreshPermission])

  const dismissBanner = useCallback(() => {
    setIsDismissed(true)
    try {
      window.localStorage.setItem(storageKey, String(Date.now()))
    } catch {
      // ignore storage errors
    }
  }, [storageKey])

  return {
    isIOS,
    isIPad,
    isInAppBrowser,
    isStandalone,
    isSafari,
    iosVersion,
    pushSupported,
    supportsIOSPush,
    permission,
    notificationPermission: permission,
    needsInstall,
    needsPushPrompt,
    needsIOSInstallForPush,
    canPromptWebPush,
    refreshPermission,
    isDismissed,
    dismissBanner,
  }
}
