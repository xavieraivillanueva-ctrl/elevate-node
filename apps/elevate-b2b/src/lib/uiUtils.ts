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
  if (msg.includes('invalid email')) {
    return 'Ingresa un correo electrónico válido.'
  }
  if (msg.includes('network') || msg.includes('failed to fetch')) {
    return 'Sin conexión estable. Verifica tu internet e intenta otra vez.'
  }
  if (msg.includes('row-level security') || msg.includes('permission denied') || msg.includes('jwt') || msg.includes('42501')) {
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
