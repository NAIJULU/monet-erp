// Ingresos y gastos: periodos, totales, exportación y comprobantes.
import { hoyBogota } from './formato'

export type TipoFinanciero = 'ingreso' | 'gasto'

export interface MovimientoFinanciero {
  id: number
  fecha: string
  tipo: TipoFinanciero
  categoria_id: number | null
  categoria: string | null
  concepto: string
  valor: number
  metodo_pago_id: number | null
  metodo_pago: string | null
  pedido_id: number | null
  evento_id: number | null
  /** A quién se le pagó un gasto (opcional; sirve para la exógena). */
  tercero_id?: number | null
  comprobante_path: string | null
  creado_por: string | null
  creado_en: string
}

export type Periodo = 'mes' | 'mes_anterior' | 'semana' | 'personalizado'

/** Rango de fechas (AAAA-MM-DD, inclusivo) para un periodo, en hora de Bogotá. */
export function rangoPeriodo(periodo: Exclude<Periodo, 'personalizado'>, hoy = hoyBogota()): { desde: string; hasta: string } {
  const [a, m] = hoy.split('-').map(Number)
  const pad = (n: number) => String(n).padStart(2, '0')
  const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate()
  if (periodo === 'mes') return { desde: `${a}-${pad(m)}-01`, hasta: `${a}-${pad(m)}-${pad(ultimoDia(a, m))}` }
  if (periodo === 'mes_anterior') {
    const [aa, mm] = m === 1 ? [a - 1, 12] : [a, m - 1]
    return { desde: `${aa}-${pad(mm)}-01`, hasta: `${aa}-${pad(mm)}-${pad(ultimoDia(aa, mm))}` }
  }
  const d = new Date(`${hoy}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 6)
  return { desde: d.toISOString().slice(0, 10), hasta: hoy }
}

export function resumenFinanciero(movs: Pick<MovimientoFinanciero, 'tipo' | 'valor'>[]) {
  const ingresos = movs.filter((m) => m.tipo === 'ingreso').reduce((s, m) => s + m.valor, 0)
  const gastos = movs.filter((m) => m.tipo === 'gasto').reduce((s, m) => s + m.valor, 0)
  return { ingresos, gastos, saldo: ingresos - gastos }
}

/** Número para Excel en español: sin miles, coma decimal ("90000", "166,67"). */
function numeroExcel(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')
}

function celda(v: string | number | null | undefined): string {
  const t = v === null || v === undefined ? '' : String(v)
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

/**
 * CSV que Excel en español abre bien: separador ";", BOM UTF-8 y valores
 * de gasto en negativo para poder sumar la columna.
 */
export function aCSV(movs: MovimientoFinanciero[]): string {
  const encabezado = ['Fecha', 'Tipo', 'Categoría', 'Concepto', 'Valor', 'Método de pago', 'Pedido', 'Evento', 'Comprobante']
  const filas = movs.map((m) => [
    m.fecha,
    m.tipo === 'ingreso' ? 'Ingreso' : 'Gasto',
    m.categoria ?? '',
    m.concepto,
    numeroExcel(m.tipo === 'gasto' ? -m.valor : m.valor),
    m.metodo_pago ?? '',
    m.pedido_id ? `#${m.pedido_id}` : '',
    m.evento_id ? `#${m.evento_id}` : '',
    m.comprobante_path ? 'Sí' : 'No',
  ])
  return '﻿' + [encabezado, ...filas].map((f) => f.map(celda).join(';')).join('\r\n') + '\r\n'
}

export const TIPOS_COMPROBANTE = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
export const MAX_COMPROBANTE = 10 * 1024 * 1024

/** Mensaje de error si el archivo no sirve como comprobante. */
export function validarComprobante(archivo: { type: string; size: number }): string | null {
  if (!TIPOS_COMPROBANTE.includes(archivo.type)) return 'Usa una foto (JPG, PNG, WEBP, HEIC) o un PDF.'
  if (archivo.size > MAX_COMPROBANTE) return 'El archivo pesa más de 10 MB.'
  return null
}

/** Ruta en Storage: carpeta del usuario + nombre aleatorio (nunca el nombre original). */
export function rutaComprobante(usuarioId: string, archivo: { name: string; type: string }, aleatorio: string = crypto.randomUUID()): string {
  const ext = archivo.type === 'application/pdf' ? 'pdf' : (archivo.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
  return `${usuarioId}/${aleatorio}.${ext || 'jpg'}`
}
