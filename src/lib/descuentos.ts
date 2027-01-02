// Descuentos de una venta: por porcentaje o por un valor en pesos.
import { formatoNumero, formatoPesos } from './formato.ts'

export type TipoDescuento = 'porcentaje' | 'valor'

export interface Descuento {
  tipo: TipoDescuento
  valor: number
}

/** Lo que va escrito en el campo; null = no se ha abierto. */
export type DescuentoEscrito = { tipo: TipoDescuento; valor: number | null } | null

/** Por qué no se puede usar lo escrito. Vacío o en cero no es un error: es no tener descuento. */
export function errorDescuento(escrito: DescuentoEscrito, subtotal: number): string | null {
  if (!escrito?.valor) return null
  if (escrito.valor < 0) return 'El descuento no puede ser negativo.'
  if (escrito.tipo === 'porcentaje' && escrito.valor > 100) return 'El descuento no puede pasar del 100 %.'
  if (escrito.tipo === 'valor' && escrito.valor > subtotal) return `El descuento no puede ser mayor que ${formatoPesos(subtotal)}.`
  return null
}

/** El descuento listo para usar, o null si no hay. */
export function descuentoDe(escrito: DescuentoEscrito): Descuento | null {
  return escrito?.valor && escrito.valor > 0 ? { tipo: escrito.tipo, valor: escrito.valor } : null
}

/** Cuánto se rebaja, en pesos. Nunca más de lo que vale la venta. */
export function valorDescuento(subtotal: number, descuento: Descuento | null): number {
  if (!descuento || descuento.valor <= 0) return 0
  // toFixed quita el ruido del punto flotante para redondear igual que la base.
  const valor = descuento.tipo === 'porcentaje' ? Math.round(Number(((subtotal * descuento.valor) / 100).toFixed(6))) : descuento.valor
  return Math.min(valor, subtotal)
}

/**
 * Reparte el descuento entre los renglones según lo que vale cada uno. Redondea
 * sobre el acumulado: la suma da exacta y ningún renglón queda en negativo.
 * Lo mismo que privado.repartir_descuento_pedido en la base.
 */
export function repartirDescuento(renglones: number[], descuento: number): number[] {
  const subtotal = renglones.reduce((s, r) => s + r, 0)
  if (subtotal <= 0 || descuento <= 0) return renglones.map(() => 0)
  const escala = [...renglones, descuento].every(Number.isInteger) ? 1 : 100
  const hasta = (acumulado: number) => Math.round(Number(((descuento * acumulado * escala) / subtotal).toFixed(6)))
  let acumulado = 0
  return renglones.map((r) => {
    const antes = hasta(acumulado)
    acumulado += r
    return (hasta(acumulado) - antes) / escala
  })
}

/** «Descuento 10 %» o «Descuento». */
export function etiquetaDescuento(descuento: Descuento | null): string {
  return descuento?.tipo === 'porcentaje' ? `Descuento ${formatoNumero(descuento.valor, 2)} %` : 'Descuento'
}
