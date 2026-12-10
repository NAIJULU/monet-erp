// Traduce errores de Supabase a mensajes claros en español.
import { MARCA } from '@/lib/marca'

interface ErrorConCodigo {
  code?: string
  status?: number
  message?: string
  name?: string
}

const MENSAJES_AUTH: Record<string, string> = {
  invalid_credentials: 'Correo o contraseña incorrectos.',
  email_not_confirmed: 'Tu correo aún no está confirmado. Revisa el mensaje que te enviamos.',
  over_request_rate_limit: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
  over_email_send_rate_limit: 'Ya enviamos un correo hace poco. Espera unos minutos antes de pedir otro.',
  weak_password: 'La contraseña es muy débil. Usa al menos 8 caracteres combinando letras y números.',
  same_password: 'La nueva contraseña debe ser diferente a la anterior.',
  session_not_found: 'Tu sesión terminó. Ingresa de nuevo.',
  user_banned: `Esta cuenta está bloqueada. Habla con la administración de ${MARCA.nombre}.`,
  signup_disabled: `El registro está cerrado. Las cuentas las crea ${MARCA.nombre}.`,
}

const MENSAJES_DB: Record<string, string> = {
  '42501': 'No tienes permiso para hacer esto.',
  '23505': 'Ya existe un registro con esos datos.',
  '23503': 'Este registro está en uso y no se puede borrar o cambiar así.',
  '23514': 'Algún dato no cumple las reglas. Revisa los campos.',
  PGRST301: 'Tu sesión terminó. Ingresa de nuevo.',
}

export function esErrorDeConexion(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const e = error as ErrorConCodigo | undefined
  const texto = `${e?.name ?? ''} ${e?.message ?? ''}`.toLowerCase()
  return (
    texto.includes('failed to fetch') ||
    texto.includes('networkerror') ||
    texto.includes('network request failed') ||
    texto.includes('load failed') ||
    e?.name === 'AuthRetryableFetchError'
  )
}

export function mensajeError(error: unknown, porDefecto = 'Algo salió mal. Inténtalo de nuevo.'): string {
  if (!error) return porDefecto
  if (esErrorDeConexion(error)) {
    return 'Sin conexión con el servidor. Revisa tu internet; no se guardó nada.'
  }
  const e = error as ErrorConCodigo & { parcial?: boolean }
  // Operaciones en dos pasos que quedaron a medias: el mensaje ya explica qué pasó.
  if (e.parcial && e.message) return e.message
  if (e.code && MENSAJES_AUTH[e.code]) return MENSAJES_AUTH[e.code]
  // Mensajes propios de la base de datos (RAISE ... P0001) ya vienen en español.
  if (e.code === 'P0001' && e.message) return e.message
  if (e.code && MENSAJES_DB[e.code]) return MENSAJES_DB[e.code]
  if (e.message?.includes('row-level security')) return MENSAJES_DB['42501']
  return porDefecto
}
