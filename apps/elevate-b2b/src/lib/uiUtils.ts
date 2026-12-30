export function getReadableTextColor(hex?: string): '#0A1628' | '#FFFFFF' {
  if (!hex) return '#FFFFFF'
  const clean = hex.replace('#', '').trim()
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '#FFFFFF'
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.62 ? '#0A1628' : '#FFFFFF'
}

export function translateUserError(raw?: string | null, fallback = 'Ocurrió un problema. Intenta de nuevo en un momento.'): string {
  if (!raw) return fallback
  const msg = raw.toLowerCase()
  if (msg.includes('invalid login credentials') || msg.includes('invalid credentials')) {
    return 'Correo o contraseña incorrectos. Verifica tus datos.'
  }
  if (msg.includes('user already registered') || msg.includes('already registered')) {
    return 'Este correo ya está registrado. Inicia sesión con tu cuenta.'
  }
  if (msg.includes('email not confirmed')) {
    return 'Tu cuenta aún no está confirmada. Revisa tu bandeja de entrada para activarla.'
  }
  if (msg.includes('password should be at least') || msg.includes('password must be')) {
    return 'La contraseña debe tener al menos 6 caracteres.'
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Demasiados intentos seguidos. Espera un momento e intenta nuevamente.'
  }
  if (msg.includes('invalid email') || (msg.includes('email') && msg.includes('is invalid'))) {
    return 'El correo electrónico ingresado no es válido. Usa una dirección real (ej. Gmail, Outlook o tu dominio).'
  }
  if (msg.includes('otp_expired') || msg.includes('email link is invalid') || msg.includes('token has expired') || msg.includes('access_denied') || msg.includes('expired')) {
    return 'Este enlace ya fue usado o expiró. Si ya confirmaste tu correo, inicia sesión con tu contraseña o solicita un enlace nuevo.'
  }
  if (msg.includes('network') || msg.includes('failed to fetch')) {
    return 'Sin conexión estable. Verifica tu internet e intenta otra vez.'
  }
  if (
    msg.includes('jwt') ||
    msg.includes('pgrst301') ||
    msg.includes('pgrst303') ||
    msg.includes('invalid claim') ||
    msg.includes('not authenticated')
  ) {
    return 'Tu sesión expiró o se está reconectando. Toca "Reintentar" o inicia sesión nuevamente.'
  }
  if (msg.includes('row-level security') || msg.includes('permission denied') || msg.includes('42501')) {
    return 'No tienes permiso para realizar esta acción en este negocio.'
  }
  if (msg.includes('duplicate key') || msg.includes('unique constraint')) {
    return 'Este registro ya existe. Verifica los datos ingresados.'
  }
  if (msg.includes('database error') || msg.includes('relation') || msg.includes('column') || msg.includes('postgrest')) {
    return fallback
  }
  return raw
}

export function consumeAuthUrlError(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const rawHash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash
    const hashParams = new URLSearchParams(rawHash)
    const searchParams = new URLSearchParams(window.location.search)

    const errorCode = hashParams.get('error_code') || searchParams.get('error_code')
    const errorDesc = hashParams.get('error_description') || searchParams.get('error_description')
    const errorName = hashParams.get('error') || searchParams.get('error')

    const raw = errorCode || errorDesc || errorName
    if (!raw) return null

    if (searchParams.has('error') || searchParams.has('error_code') || searchParams.has('error_description')) {
      searchParams.delete('error')
      searchParams.delete('error_code')
      searchParams.delete('error_description')
    }
    const qs = searchParams.toString()
    const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`
    window.history.replaceState({}, '', cleanUrl)

    return translateUserError(raw, 'El enlace de verificación expiró o ya fue utilizado. Inicia sesión con tu contraseña.')
  } catch {
    return null
  }
}
