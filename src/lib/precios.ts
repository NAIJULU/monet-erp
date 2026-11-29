import { formatoNumero } from './formato'
import type { CanalPrecio, ReglaPrecio } from './tipos'

export function describirRango(min: number | null, max: number | null): string {
  if (min === null && max === null) return 'Cualquier cantidad'
  if (min !== null && max !== null) return `De ${formatoNumero(min)} a ${formatoNumero(max)} unidades`
  if (min !== null) return `Desde ${formatoNumero(min)} unidades`
  return `Hasta ${formatoNumero(max)} unidades`
}

const automatica = (r: ReglaPrecio) => r.estado === 'activa' && r.aplica_automaticamente && r.periodo === 'pedido'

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
