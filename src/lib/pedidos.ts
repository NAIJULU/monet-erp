// Utilidades de pedidos que no dependen de la interfaz.
import { formatoFecha, formatoNumero, formatoPesos, hoyBogota } from './formato'
import { etiquetaDescuento } from './descuentos'
import type { Pedido } from './tipos'
import { MARCA } from '@/lib/marca'

/** Días entre dos fechas "AAAA-MM-DD" (b − a). */
export function diasEntre(a: string, b: string): number {
  const ms = Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)
  return Math.round(ms / 86_400_000)
}

export type Tono = 'neutral' | 'info' | 'warning' | 'danger'

/** "Hoy", "Mañana", "Vencido hace 2 días"… para la fecha de entrega. */
export function etiquetaEntrega(
  fecha: string | null,
  { cerrado = false, hoy = hoyBogota() }: { cerrado?: boolean; hoy?: string } = {},
): { texto: string; tono: Tono } {
  if (!fecha) return { texto: 'Sin fecha de entrega', tono: 'neutral' }
  if (cerrado) return { texto: `Para el ${formatoFecha(fecha)}`, tono: 'neutral' }
  const d = diasEntre(hoy, fecha)
  if (d < 0) return { texto: `Vencido hace ${-d} ${d === -1 ? 'día' : 'días'}`, tono: 'danger' }
  if (d === 0) return { texto: 'Para hoy', tono: 'warning' }
  if (d === 1) return { texto: 'Para mañana', tono: 'info' }
  return { texto: `Para el ${formatoFecha(fecha)}`, tono: 'neutral' }
}

export interface LineaBorrador {
  cantidad: number
  precio_unitario: number | null
}

/** Total de un pedido en preparación; las líneas sin precio se señalan aparte. */
export function totalBorrador(lineas: LineaBorrador[]) {
  const conCantidad = lineas.filter((l) => l.cantidad > 0)
  return {
    total: conCantidad.reduce((s, l) => s + (l.precio_unitario ?? 0) * l.cantidad, 0),
    unidades: conCantidad.reduce((s, l) => s + l.cantidad, 0),
    sinPrecio: conCantidad.filter((l) => l.precio_unitario === null).length,
  }
}

/** Lo que valen los productos del pedido sin el descuento, y cuánto se rebajó. */
export function desglosePedido(pedido: Pick<Pedido, 'lineas' | 'descuento'>) {
  return {
    subtotal: totalBorrador(pedido.lineas).total,
    descuento: pedido.lineas.reduce((s, l) => s + l.descuento, 0),
    etiqueta: etiquetaDescuento(pedido.descuento),
  }
}

/**
 * Resumen para enviar al cliente (WhatsApp, correo o impresión).
 * Recibe solo datos visibles para el cliente: nunca notas internas ni costos.
 */
export function textoResumenPedido(
  pedido: Pick<Pedido, 'id' | 'cliente' | 'fecha_pedido' | 'fecha_solicitada' | 'notas' | 'descuento' | 'total' | 'precio_pendiente' | 'lineas'>,
  nombreEstado: string,
): string {
  const lineas = pedido.lineas.map((l) => {
    const producto = `${formatoNumero(l.cantidad)} × ${l.producto} (${l.presentacion})`
    return l.precio_unitario === null
      ? `• ${producto}: precio por confirmar`
      : `• ${producto} a ${formatoPesos(l.precio_unitario)} = ${formatoPesos(l.precio_unitario * l.cantidad)}`
  })
  const d = desglosePedido(pedido)
  const partes = [
    MARCA.encabezado,
    `Pedido #${pedido.id} — ${pedido.cliente}`,
    `Fecha del pedido: ${formatoFecha(pedido.fecha_pedido)}`,
    pedido.fecha_solicitada ? `Entrega: ${formatoFecha(pedido.fecha_solicitada)}` : null,
    `Estado: ${nombreEstado}`,
    '',
    ...lineas,
    '',
    d.descuento > 0 ? `Subtotal: ${formatoPesos(d.subtotal)}` : null,
    d.descuento > 0 ? `${d.etiqueta}: ${formatoPesos(-d.descuento)}` : null,
    `Total: ${formatoPesos(pedido.total)}${pedido.precio_pendiente ? ' (más los productos con precio por confirmar)' : ''}`,
    pedido.notas ? `Notas: ${pedido.notas}` : null,
  ]
  return partes
    .filter((p) => p !== null)
    .join('\n')
    .replace(/ /g, ' ')
}
