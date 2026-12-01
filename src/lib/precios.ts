import { formatoNumero } from './formato'
import type { CanalPrecio, ReglaPrecio } from './tipos'

export function describirRango(min: number | null, max: number | null): string {
  if (min === null && max === null) return 'Cualquier cantidad'
  if (min !== null && max !== null) return `De ${formatoNumero(min)} a ${formatoNumero(max)} unidades`
  if (min !== null) return `Desde ${formatoNumero(min)} unidades`
  return `Hasta ${formatoNumero(max)} unidades`
}

type Alcance = Pick<
  ReglaPrecio,
  'cliente_id' | 'presentacion_id' | 'canal' | 'cantidad_min' | 'cantidad_max' | 'periodo' | 'estado' | 'aplica_automaticamente'
>

/** Activa, automática y por pedido: la única que el servidor aplica sola. */
export const automatica = (r: Alcance) => r.estado === 'activa' && r.aplica_automaticamente && r.periodo === 'pedido'

/**
 * Misma lógica que privado.precio_para en la base de datos (allí es la que manda):
 * gana lo más específico (cliente, luego producto, luego el tramo más alto).
 */
export function precioAplicable(
  reglas: ReglaPrecio[],
  q: { clienteId: number | null; presentacionId: number; cantidad: number; canal: CanalPrecio },
): ReglaPrecio | null {
  const candidatas = reglas.filter(
    (r) =>
      automatica(r) &&
      r.canal === q.canal &&
      (r.cliente_id === q.clienteId || r.cliente_id === null) &&
      (r.presentacion_id === q.presentacionId || r.presentacion_id === null) &&
      (r.cantidad_min === null || q.cantidad >= r.cantidad_min) &&
      (r.cantidad_max === null || q.cantidad <= r.cantidad_max),
  )
  candidatas.sort(
    (a, b) =>
      Number(a.cliente_id === null) - Number(b.cliente_id === null) ||
      Number(a.presentacion_id === null) - Number(b.presentacion_id === null) ||
      (b.cantidad_min ?? -Infinity) - (a.cantidad_min ?? -Infinity) ||
      a.id - b.id,
  )
  return candidatas[0] ?? null
}

/** Dos reglas automáticas del mismo alcance cuyos tramos de cantidad se cruzan. */
export function seSolapan(a: ReglaPrecio, b: ReglaPrecio): boolean {
  if (a.id === b.id || !automatica(a) || !automatica(b)) return false
  if (a.canal !== b.canal || a.cliente_id !== b.cliente_id || a.presentacion_id !== b.presentacion_id) return false
  const aMin = a.cantidad_min ?? 1
  const bMin = b.cantidad_min ?? 1
  const aMax = a.cantidad_max ?? Infinity
  const bMax = b.cantidad_max ?? Infinity
  return aMin <= bMax && bMin <= aMax
}

/**
 * Una regla general nunca fija el precio de un cliente si sus reglas propias
 * automáticas cubren todo su tramo para ese producto: las del cliente ganan siempre.
 */
export function opacadaPorPropias(general: Alcance, propias: Alcance[]): boolean {
  if (!automatica(general)) return false
  const hasta = general.cantidad_max ?? Infinity
  const tramos = propias
    .filter(
      (r) =>
        automatica(r) &&
        r.canal === general.canal &&
        (r.presentacion_id === null || r.presentacion_id === general.presentacion_id),
    )
    .map((r) => [r.cantidad_min ?? 1, r.cantidad_max ?? Infinity] as const)
    .sort((a, b) => a[0] - b[0])
  let siguiente = general.cantidad_min ?? 1 // primera cantidad aún sin cubrir
  for (const [min, max] of tramos) {
    if (min > siguiente) return false
    if (max >= hasta) return true
    siguiente = Math.max(siguiente, max + 1)
  }
  return false
}

/**
 * Reglas que pueden fijar el precio de un cliente mayorista: las suyas (en
 * cualquier estado) y las activas para todos los mayoristas que sus reglas
 * propias no tapan por completo.
 */
export function reglasDelCliente<T extends Alcance>(reglas: T[], clienteId: number) {
  const propias = reglas.filter((r) => r.cliente_id === clienteId)
  const generales = reglas.filter(
    (r) => r.cliente_id === null && r.canal === 'mayorista' && r.estado === 'activa' && !opacadaPorPropias(r, propias),
  )
  return { propias, generales }
}
