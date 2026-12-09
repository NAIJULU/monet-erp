// Formatos de Colombia: pesos (COP), fechas y hora de America/Bogota.

export const ZONA_HORARIA = 'America/Bogota'
const LOCALE = 'es-CO'

const pesos = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

const pesosConDecimales = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/**
 * El guion de los negativos deja partir el renglón justo después («Saldo -» y
 * abajo «$ 75.000»). El signo menos de verdad no se separa del número.
 */
function conMenos(texto: string): string {
  return texto.startsWith('-') ? `−${texto.slice(1)}` : texto
}

/** Precios y totales: sin decimales. "$ 8.000" */
export function formatoPesos(valor: number | string | null | undefined): string {
  const n = aNumero(valor)
  return n === null ? '—' : conMenos(pesos.format(n))
}

/** Costos unitarios: muestra decimales solo si los hay. "$ 166,67" / "$ 325" */
export function formatoCosto(valor: number | string | null | undefined): string {
  const n = aNumero(valor)
  if (n === null) return '—'
  return conMenos(Number.isInteger(Math.round(n * 100) / 100) ? pesos.format(n) : pesosConDecimales.format(n))
}

export function formatoNumero(valor: number | string | null | undefined, decimales = 0): string {
  const n = aNumero(valor)
  if (n === null) return '—'
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: decimales }).format(n)
}

/**
 * Fechas de negocio. Acepta "AAAA-MM-DD" (columna date) o un instante (timestamptz).
 * Las fechas sin hora se interpretan como día calendario, sin correrse por zona horaria.
 */
export function formatoFecha(
  fecha: string | Date | null | undefined,
  estilo: 'corta' | 'larga' = 'corta',
): string {
  const d = aFecha(fecha)
  if (!d) return '—'
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: ZONA_HORARIA,
    ...(estilo === 'corta'
      ? { day: 'numeric', month: 'short', year: 'numeric' }
      : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  }).format(d)
}

export function formatoFechaHora(fecha: string | Date | null | undefined): string {
  const d = aFecha(fecha)
  if (!d) return '—'
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: ZONA_HORARIA,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)
}

/** Fecha de hoy en Bogotá como "AAAA-MM-DD" (para columnas date). */
export function hoyBogota(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora)
}

/** Convierte lo que se escribe en un campo de dinero ("8.000", "$ 166,67") a número. */
export function parsearPesos(texto: string): number | null {
  const limpio = texto.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')
  if (limpio === '' || limpio === '-' || limpio === '.') return null
  const n = Number(limpio)
  return Number.isFinite(n) ? n : null
}

function aNumero(valor: number | string | null | undefined): number | null {
  if (valor === null || valor === undefined || valor === '') return null
  const n = typeof valor === 'number' ? valor : Number(valor)
  return Number.isFinite(n) ? n : null
}

function aFecha(fecha: string | Date | null | undefined): Date | null {
  if (!fecha) return null
  if (fecha instanceof Date) return Number.isNaN(fecha.getTime()) ? null : fecha
  const soloDia = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha)
  // Mediodía UTC = 7:00 a. m. en Bogotá: el día calendario no cambia.
  const d = soloDia ? new Date(Date.UTC(+soloDia[1], +soloDia[2] - 1, +soloDia[3], 12)) : new Date(fecha)
  return Number.isNaN(d.getTime()) ? null : d
}
