import type { ComoPago, LineaBorrador, TipoSoporte } from '@/lib/compras'

/**
 * Compra a medias guardada en el dispositivo (solo la registrada a mano).
 * Registrar una compra es largo: si se cierra la pestaña o entra una llamada, no se pierde lo escrito.
 * No guarda el soporte (foto o PDF): un archivo no cabe en localStorage.
 */
export interface BorradorCompra {
  guardadoEn: string
  terceroId: number | null
  fecha: string
  tipoSoporte: TipoSoporte
  numeroSoporte: string
  nota: string
  lineas: LineaBorrador[]
  comoPago: ComoPago
  valorPagado: number | null
  metodoId: number | null
  iva: number | null
}

const clave = (usuarioId: string) => `monet:borrador-compra:${usuarioId}`

/** Hay algo que valga la pena guardar: un proveedor, un número, una nota o un renglón con datos. */
export function tieneContenido(b: Omit<BorradorCompra, 'guardadoEn'>): boolean {
  return (
    b.terceroId !== null ||
    b.numeroSoporte.trim() !== '' ||
    b.nota.trim() !== '' ||
    b.lineas.some((l) => l.insumo_id !== null || l.categoria_id !== null || l.descripcion.trim() !== '' || l.cantidad !== null || l.valor !== null)
  )
}

export function leerBorrador(usuarioId: string, almacen: Pick<Storage, 'getItem'> = localStorage): BorradorCompra | null {
  try {
    const crudo = almacen.getItem(clave(usuarioId))
    if (!crudo) return null
    const b = JSON.parse(crudo) as BorradorCompra
    return Array.isArray(b.lineas) && typeof b.guardadoEn === 'string' ? b : null
  } catch {
    return null
  }
}

export function guardarBorrador(
  usuarioId: string,
  b: Omit<BorradorCompra, 'guardadoEn'>,
  almacen: Pick<Storage, 'setItem' | 'removeItem'> = localStorage,
  ahora = new Date(),
) {
  try {
    if (!tieneContenido(b)) almacen.removeItem(clave(usuarioId))
    else almacen.setItem(clave(usuarioId), JSON.stringify({ ...b, guardadoEn: ahora.toISOString() }))
  } catch {
    // Sin espacio o en modo privado: el borrador es una ayuda, no algo de lo que dependa la compra.
  }
}

export function borrarBorrador(usuarioId: string, almacen: Pick<Storage, 'removeItem'> = localStorage) {
  try {
    almacen.removeItem(clave(usuarioId))
  } catch {
    // Igual que arriba.
  }
}
