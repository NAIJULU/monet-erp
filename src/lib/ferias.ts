// Ferias y eventos: ventas (incluidas las pendientes en el dispositivo), cuadre y utilidad.
import { ZONA_HORARIA } from './formato'

export type EstadoLocal = 'guardada' | 'pendiente' | 'enviando' | 'error'

export interface VentaEvento {
  client_uuid: string
  id?: number
  evento_id: number
  presentacion_id: number
  cantidad: number
  precio_unitario: number
  /** Su parte del descuento del cobro, en pesos. Falta en lo que se guardó antes de que existiera. */
  descuento?: number
  metodo_pago_id: number | null
  vendido_en: string
  grupo: string | null
  /** Cuántos renglones tiene el cobro: así se sabe cuándo llegó completo para facturarlo. */
  renglones_grupo?: number | null
  estado: EstadoLocal
  error?: string | null
}

export interface GastoEvento {
  client_uuid: string
  id?: number
  evento_id: number
  concepto: string
  valor: number
  categoria_id: number | null
  metodo_pago_id: number | null
  fecha: string
  estado: EstadoLocal
  error?: string | null
}

/** Une lo confirmado por el servidor con la cola local; si ya llegó al servidor, gana el servidor. */
export function combinar<T extends { client_uuid: string; estado: EstadoLocal }>(servidor: T[], locales: T[], orden: (a: T, b: T) => number): T[] {
  const enServidor = new Set(servidor.map((x) => x.client_uuid))
  return [...servidor, ...locales.filter((x) => !enServidor.has(x.client_uuid))].sort(orden)
}

/** Lo que se cobró por un renglón, con el descuento restado. */
export const totalVenta = (v: Pick<VentaEvento, 'cantidad' | 'precio_unitario' | 'descuento'>) => v.cantidad * v.precio_unitario - (v.descuento ?? 0)

export const masReciente = (a: VentaEvento, b: VentaEvento) => b.vendido_en.localeCompare(a.vendido_en)

export interface ResumenEvento {
  ventas: number
  ventasPendientes: number
  unidades: number
  porProducto: Map<number, { unidades: number; total: number }>
  porMetodo: Map<number | null, number>
  gastos: number
  /** Solo si se conocen costos (admin). */
  costoEstimado: number | null
  unidadesSinCosto: number
  utilidad: number | null
  fallidas: number
}

/**
 * Las ventas rechazadas por el servidor no cuentan en los totales; las
 * pendientes sí, pero se informan aparte.
 */
export function resumenEvento(
  ventas: VentaEvento[],
  gastos: GastoEvento[],
  costoUnitario?: Map<number, number | null>,
): ResumenEvento {
  const validas = ventas.filter((v) => v.estado !== 'error')
  const porProducto = new Map<number, { unidades: number; total: number }>()
  const porMetodo = new Map<number | null, number>()
  for (const v of validas) {
    const total = totalVenta(v)
    const p = porProducto.get(v.presentacion_id) ?? { unidades: 0, total: 0 }
    porProducto.set(v.presentacion_id, { unidades: p.unidades + v.cantidad, total: p.total + total })
    porMetodo.set(v.metodo_pago_id, (porMetodo.get(v.metodo_pago_id) ?? 0) + total)
  }
  const ventasTotal = validas.reduce((s, v) => s + totalVenta(v), 0)
  const gastosTotal = gastos.filter((g) => g.estado !== 'error').reduce((s, g) => s + g.valor, 0)

  let costoEstimado: number | null = null
  let unidadesSinCosto = 0
  if (costoUnitario) {
    costoEstimado = 0
    for (const [id, p] of porProducto) {
      const c = costoUnitario.get(id)
      if (c === null || c === undefined) unidadesSinCosto += p.unidades
      else costoEstimado += c * p.unidades
    }
  }
  return {
    ventas: ventasTotal,
    ventasPendientes: validas.filter((v) => v.estado !== 'guardada').reduce((s, v) => s + totalVenta(v), 0),
    unidades: validas.reduce((s, v) => s + v.cantidad, 0),
    porProducto,
    porMetodo,
    gastos: gastosTotal,
    costoEstimado,
    unidadesSinCosto,
    utilidad: costoEstimado === null ? null : ventasTotal - costoEstimado - gastosTotal,
    fallidas: ventas.length - validas.length + gastos.filter((g) => g.estado === 'error').length,
  }
}

/** Espera antes de reintentar un envío: 2 s, 4 s, 8 s… hasta 1 minuto. */
export function esperaReintento(intentos: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, intentos))
}

/** Fecha de negocio (Bogotá) de un instante. */
export function fechaBogota(instante: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    typeof instante === 'string' ? new Date(instante) : instante,
  )
}

export interface VentaParaFinanzas {
  evento_id: number
  evento: string
  vendido_en: string
  cantidad: number
  total: number
  metodo_pago_id: number | null
  metodo_pago: string | null
}

export interface IngresoFeria {
  clave: string
  fecha: string
  evento_id: number
  concepto: string
  unidades: number
  valor: number
  metodo_pago: string | null
}

/** Ventas de ferias agrupadas por evento, día y método, para sumarlas a los ingresos. */
export function agruparVentasFeria(ventas: VentaParaFinanzas[]): IngresoFeria[] {
  const grupos = new Map<string, IngresoFeria>()
  for (const v of ventas) {
    const fecha = fechaBogota(v.vendido_en)
    const clave = `${v.evento_id}|${fecha}|${v.metodo_pago_id ?? '-'}`
    const g = grupos.get(clave) ?? {
      clave,
      fecha,
      evento_id: v.evento_id,
      concepto: `Ventas en ${v.evento}`,
      unidades: 0,
      valor: 0,
      metodo_pago: v.metodo_pago,
    }
    g.unidades += v.cantidad
    g.valor += v.total
    grupos.set(clave, g)
  }
  return [...grupos.values()].sort((a, b) => b.fecha.localeCompare(a.fecha) || a.concepto.localeCompare(b.concepto))
}
