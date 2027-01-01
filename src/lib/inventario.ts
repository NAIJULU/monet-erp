// Reglas de inventario para la interfaz. Las cantidades se guardan siempre en
// la unidad base del insumo (o en unidades para producto terminado).
import { formatoNumero } from './formato'
import type { Unidad } from './tipos'
import { convertir } from './unidades'

export type TipoMovimiento = 'entrada' | 'produccion' | 'consumo_produccion' | 'venta' | 'ajuste' | 'merma'

export const NOMBRE_MOVIMIENTO: Record<TipoMovimiento, string> = {
  entrada: 'Entrada',
  produccion: 'Producción',
  consumo_produccion: 'Consumo en producción',
  venta: 'Venta / entrega',
  ajuste: 'Ajuste',
  merma: 'Merma',
}

const ABREV: Record<Unidad, string> = { g: 'g', kg: 'kg', ml: 'ml', l: 'l', und: 'und' }

export function formatoCantidad(cantidad: number | null | undefined, unidad: Unidad | null): string {
  if (cantidad === null || cantidad === undefined) return '—'
  return `${formatoNumero(cantidad, 3)}${unidad ? ` ${ABREV[unidad]}` : ''}`
}

/** Con signo, para movimientos: "+5.000 g", "−8 und". */
export function formatoCambio(cantidad: number, unidad: Unidad | null): string {
  const signo = cantidad > 0 ? '+' : cantidad < 0 ? '−' : ''
  return `${signo}${formatoCantidad(Math.abs(cantidad), unidad)}`
}

/** Unidades en las que se puede escribir una cantidad para un insumo con esta unidad base. */
export function unidadesCompatibles(base: Unidad): Unidad[] {
  if (base === 'g' || base === 'kg') return ['g', 'kg']
  if (base === 'ml' || base === 'l') return ['ml', 'l']
  return ['und']
}

export function aUnidadBase(cantidad: number, de: Unidad, base: Unidad): number | null {
  return convertir(cantidad, de, base)
}

export type MotivoOmision =
  | 'sin_rendimiento'
  | 'sin_cantidad'
  | 'insumo_sin_unidad'
  | 'unidad_incompatible'
  | 'proceso'
  | 'proceso_delegable'

export const TEXTO_OMISION: Record<MotivoOmision, string> = {
  sin_rendimiento: 'la receta no tiene rendimiento',
  sin_cantidad: 'falta la cantidad en la receta',
  insumo_sin_unidad: 'el insumo no tiene unidad de inventario',
  unidad_incompatible: 'la unidad de la receta no se puede convertir',
  proceso: 'es un proceso, no inventario',
  proceso_delegable: 'es un proceso, no inventario',
}

export interface LineaPlan {
  insumo_id: number
  insumo: string
  tipo: string
  cantidad: number | null
  unidad: Unidad | null
  motivo: MotivoOmision | null
}

export function resumirPlan(plan: LineaPlan[]) {
  const descontables = plan.filter((l) => l.motivo === null)
  const omitidos = plan.filter((l) => l.motivo !== null && l.motivo !== 'proceso' && l.motivo !== 'proceso_delegable')
  return {
    descontables,
    omitidos,
    sinRendimiento: plan.some((l) => l.motivo === 'sin_rendimiento'),
    hayDelegables: plan.some((l) => l.motivo === 'proceso_delegable'),
  }
}

/**
 * Unidades que piden los pedidos activos frente a la existencia.
 * faltante > 0 = hay que producir.
 */
export function porProducir(
  pedidosActivos: { lineas: { presentacion_id: number; cantidad: number }[] }[],
  existencias: Map<number, number>,
) {
  const pedido = new Map<number, number>()
  for (const p of pedidosActivos) {
    for (const l of p.lineas) pedido.set(l.presentacion_id, (pedido.get(l.presentacion_id) ?? 0) + l.cantidad)
  }
  return new Map(
    [...pedido].map(([id, n]) => {
      const existencia = existencias.get(id) ?? 0
      return [id, { pedido: n, existencia, faltante: Math.max(0, n - Math.max(existencia, 0)) }]
    }),
  )
}

/** Una producción registrada y lo que pasaría al anularla. Sin costos. */
export interface DetalleProduccion {
  id: number
  fecha: string
  presentacion_id: number
  producto: string
  cantidad: number
  procesos_por: 'propios' | 'delegados' | 'no_aplica'
  nota: string | null
  creado_en: string
  creado_por: string | null
  anulada_en: string | null
  anulada_por: string | null
  motivo_anulacion: string | null
  insumos: { insumo_id: number; nombre: string; cantidad: number; unidad: Unidad | null }[]
  /** Lo que hay hoy del producto. */
  existencia: number
  mes_cerrado: boolean
  /** Nombres de lo que se contó a mano después de registrarla. */
  contados_despues: string[]
}

export const MOTIVOS_ANULAR_PRODUCCION = ['Fecha equivocada', 'Cantidad equivocada', 'Producto equivocado', 'Se registró dos veces']

/** Cómo queda el producto al anular y qué conviene saber antes de hacerlo. */
export function alAnularProduccion(d: Pick<DetalleProduccion, 'existencia' | 'cantidad' | 'contados_despues' | 'procesos_por'>) {
  const queda = Math.round((d.existencia - d.cantidad) * 10000) / 10000
  return {
    queda,
    /** Ya salió (vendido, entregado o dañado) una parte: queda en negativo hasta registrar la correcta. */
    faltaran: queda < 0 ? -queda : 0,
    contados: d.contados_despues,
    revisarPago: d.procesos_por === 'delegados',
  }
}
