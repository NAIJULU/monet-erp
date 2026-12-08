// Compras a proveedores: lo que se compró, cuánto se pagó y cuánto se debe.
// Los valores son lo pagado, con IVA incluido. La base hace las cuentas que
// importan (total, inventario, comprobantes); aquí se presentan y se validan
// antes de enviar.
import { z } from 'zod'
import { formatoCosto, formatoPesos, hoyBogota } from './formato'
import type { Unidad } from './tipos'
import { convertir } from './unidades'

export type TipoSoporte = 'factura_electronica' | 'documento_soporte' | 'cuenta_cobro' | 'tiquete' | 'otro'
export type DestinoLinea = 'insumo' | 'gasto'
export type EstadoPago = 'pagada' | 'parcial' | 'por_pagar' | 'anulada'
/** Respuesta a "¿Ya la pagaste?". */
export type ComoPago = 'toda' | 'parte' | 'nada'

export const NOMBRE_SOPORTE: Record<TipoSoporte, string> = {
  factura_electronica: 'Factura electrónica',
  documento_soporte: 'Documento soporte',
  cuenta_cobro: 'Cuenta de cobro',
  tiquete: 'Tiquete o recibo de caja',
  otro: 'Otro o ninguno',
}
export const TIPOS_SOPORTE = Object.keys(NOMBRE_SOPORTE) as TipoSoporte[]

export const NOMBRE_ESTADO_PAGO: Record<EstadoPago, string> = {
  pagada: 'Pagada',
  parcial: 'Pagada en parte',
  por_pagar: 'Por pagar',
  anulada: 'Anulada',
}

/** Una compra en la lista. */
export interface CompraResumen {
  id: number
  fecha: string
  tercero_id: number
  proveedor: string
  tipo_soporte: TipoSoporte
  numero_soporte: string | null
  tiene_soporte: boolean
  total: number
  pagado: number
  saldo: number
  estado: 'registrada' | 'anulada'
  /** Lo comprado, en pocas palabras ("Leche, Azúcar"). */
  resumen: string | null
}

export interface LineaCompra {
  id: number
  destino: DestinoLinea
  insumo_id: number | null
  categoria_id: number | null
  nombre: string
  descripcion: string | null
  cantidad: number | null
  unidad: Unidad | null
  cantidad_base: number | null
  unidad_base: Unidad | null
  valor: number
  /** Pesos por unidad base del insumo. */
  costo_unitario: number | null
}

export interface PagoCompra {
  id: number
  fecha: string
  valor: number
  metodo_pago_id: number
  metodo: string
  nota: string | null
  estado: 'registrado' | 'anulado'
  motivo_anulacion: string | null
  comprobante_id: number | null
  comprobante: string | null
}

/** Una compra completa, con sus líneas y sus pagos. */
export interface Compra {
  id: number
  fecha: string
  tercero_id: number
  proveedor: string
  tipo_soporte: TipoSoporte
  numero_soporte: string | null
  soporte_path: string | null
  nota: string | null
  total: number
  pagado: number
  saldo: number
  estado: 'registrada' | 'anulada'
  anulada_en: string | null
  motivo_anulacion: string | null
  creado_en: string
  registrada_por: string | null
  /** Solo para quien ve la contabilidad. */
  comprobante_id: number | null
  comprobante: string | null
  por_contabilizar: boolean
  lineas: LineaCompra[]
  pagos: PagoCompra[]
}

export interface SaldoProveedor {
  tercero_id: number
  nombre: string
  compras: number
  pagado: number
  saldo: number
  compras_abiertas: number
}

/** Algo que ya se le compró a un proveedor, con lo último que se pagó. */
export interface ItemProveedor {
  destino: DestinoLinea
  insumo_id: number | null
  categoria_id: number | null
  nombre: string
  descripcion: string | null
  unidad: Unidad | null
  cantidad: number | null
  valor: number
  costo_unitario: number | null
  unidad_base: Unidad | null
  fecha: string
}

export interface UltimoPrecio {
  insumo_id: number
  /** Pesos por unidad base. */
  costo_unitario: number
  unidad_base: Unidad | null
  fecha: string
  proveedor: string
}

/** Un pago de compra visto como gasto del periodo. */
export interface PagoPeriodo {
  id: number
  compra_id: number
  fecha: string
  valor: number
  metodo_pago_id: number
  metodo: string
  proveedor: string
  resumen: string | null
}

export interface ResultadoCompra {
  compra_id: number
  total: number
  pagado: number
  saldo: number
  repetido: boolean
  /** false si algo quedó "por contabilizar" (lo resuelve quien lleva la contabilidad). */
  contabilizada: boolean
}

/** Una línea mientras se está escribiendo la compra. */
export interface LineaBorrador {
  clave: string
  destino: DestinoLinea
  insumo_id: number | null
  categoria_id: number | null
  descripcion: string
  cantidad: number | null
  unidad: Unidad | null
  valor: number | null
}

const redondear = (n: number, decimales = 2) => {
  const f = 10 ** decimales
  return Math.round(n * f) / f
}

/** Suma de lo pagado por cada cosa. */
export function totalLineas(lineas: Pick<LineaBorrador, 'valor'>[]): number {
  return redondear(lineas.reduce((s, l) => s + (l.valor ?? 0), 0))
}

/** Lo que falta por pagar: el total menos los pagos que siguen en pie. */
export function saldoCompra(total: number, pagos: Pick<PagoCompra, 'valor' | 'estado'>[]): number {
  const pagado = pagos.filter((p) => p.estado === 'registrado').reduce((s, p) => s + p.valor, 0)
  return redondear(total - pagado)
}

export function estadoPago(c: { total: number; pagado: number; estado: 'registrada' | 'anulada' }): EstadoPago {
  if (c.estado === 'anulada') return 'anulada'
  if (c.pagado >= c.total) return 'pagada'
  return c.pagado > 0 ? 'parcial' : 'por_pagar'
}

/** Cuánto sale cada unidad, en la unidad en que se escribió la cantidad. */
export function precioPorUnidad(valor: number | null, cantidad: number | null): number | null {
  if (!valor || !cantidad || valor <= 0 || cantidad <= 0) return null
  return redondear(valor / cantidad, 4)
}

/** Un precio guardado por unidad base, expresado en otra unidad de la misma familia. */
export function precioEnUnidad(costoBase: number | null, base: Unidad | null, unidad: Unidad | null): number | null {
  if (costoBase === null || !base || !unidad) return null
  const factor = convertir(1, unidad, base)
  return factor === null ? null : redondear(costoBase * factor, 4)
}

/** La unidad en la que la gente habla de precios: por kilo y por litro, no por gramo. */
export function unidadDePrecio(base: Unidad): Unidad {
  return base === 'g' ? 'kg' : base === 'ml' ? 'l' : base
}

const POR: Record<Unidad, string> = { g: 'por gramo', kg: 'por kg', ml: 'por ml', l: 'por litro', und: 'por unidad' }

/** "$ 18.000 por kg" */
export function textoPrecio(precio: number | null, unidad: Unidad | null): string | null {
  if (precio === null || !unidad) return null
  return `${precio >= 100 ? formatoPesos(precio) : formatoCosto(precio)} ${POR[unidad]}`
}

/** Compara el precio de ahora con el de la última compra. */
export function cambioDePrecio(ahora: number | null, antes: number | null): 'igual' | 'subio' | 'bajo' | null {
  if (ahora === null || antes === null || antes <= 0) return null
  const cambio = (ahora - antes) / antes
  if (Math.abs(cambio) < 0.005) return 'igual'
  return cambio > 0 ? 'subio' : 'bajo'
}

const UNIDAD = z.enum(['g', 'kg', 'ml', 'l', 'und'])

const lineaInsumo = z.object({
  destino: z.literal('insumo'),
  insumo_id: z.number({ error: 'Elige qué compraste.' }).int().positive(),
  cantidad: z.number({ error: 'Escribe cuánto compraste.' }).positive('Escribe cuánto compraste.'),
  unidad: UNIDAD,
  valor: z.number({ error: 'Escribe cuánto pagaste.' }).positive('Escribe cuánto pagaste.'),
})
const lineaGasto = z.object({
  destino: z.literal('gasto'),
  categoria_id: z.number({ error: 'Elige en qué se gastó.' }).int().positive(),
  descripcion: z.string().trim().max(120).optional(),
  valor: z.number({ error: 'Escribe cuánto pagaste.' }).positive('Escribe cuánto pagaste.'),
})

export const esquemaCompra = z.object({
  tercero_id: z.number({ error: 'Elige a quién le compraste.' }).int().positive(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Revisa la fecha.'),
  tipo_soporte: z.enum(['factura_electronica', 'documento_soporte', 'cuenta_cobro', 'tiquete', 'otro']),
  numero_soporte: z.string().trim().max(60).optional(),
  nota: z.string().trim().max(300).optional(),
  lineas: z.array(z.discriminatedUnion('destino', [lineaInsumo, lineaGasto])).min(1, 'Agrega al menos una cosa comprada.'),
})
export type DatosCompra = z.infer<typeof esquemaCompra>

export interface BorradorCompra {
  tercero_id: number | null
  fecha: string
  tipo_soporte: TipoSoporte
  numero_soporte: string
  nota: string
  lineas: LineaBorrador[]
  comoPago: ComoPago
  /** Solo cuando se pagó una parte. */
  valorPagado: number | null
  metodo_pago_id: number | null
}

/**
 * Revisa una compra antes de enviarla. Devuelve los datos listos para la base
 * o el primer problema, dicho en palabras de quien compra.
 */
export function validarCompra(
  b: BorradorCompra,
  hoy = hoyBogota(),
): { ok: true; datos: DatosCompra; pago: { valor: number; metodo_pago_id: number } | null } | { ok: false; mensaje: string } {
  if (b.fecha > hoy) return { ok: false, mensaje: 'La fecha no puede ser futura.' }
  const r = esquemaCompra.safeParse({
    tercero_id: b.tercero_id ?? undefined,
    fecha: b.fecha,
    tipo_soporte: b.tipo_soporte,
    numero_soporte: b.numero_soporte || undefined,
    nota: b.nota || undefined,
    lineas: b.lineas.map((l) =>
      l.destino === 'insumo'
        ? { destino: 'insumo', insumo_id: l.insumo_id ?? undefined, cantidad: l.cantidad ?? undefined, unidad: l.unidad ?? undefined, valor: l.valor ?? undefined }
        : { destino: 'gasto', categoria_id: l.categoria_id ?? undefined, descripcion: l.descripcion || undefined, valor: l.valor ?? undefined },
    ),
  })
  if (!r.success) {
    const problema = r.error.issues[0]
    const enLinea = problema.path[0] === 'lineas' && typeof problema.path[1] === 'number'
    const campo = problema.path[2]
    const mensaje =
      campo === 'unidad' ? 'Elige la unidad.' : campo === 'insumo_id' ? 'Elige qué compraste.' : campo === 'categoria_id' ? 'Elige en qué se gastó.' : problema.message
    return { ok: false, mensaje: enLinea ? `Ítem ${(problema.path[1] as number) + 1}: ${mensaje}` : mensaje }
  }
  const total = totalLineas(b.lineas)
  if (b.comoPago === 'nada') return { ok: true, datos: r.data, pago: null }
  if (b.metodo_pago_id === null) return { ok: false, mensaje: 'Elige con qué pagaste.' }
  const valor = b.comoPago === 'toda' ? total : b.valorPagado
  if (!valor || valor <= 0) return { ok: false, mensaje: 'Escribe cuánto pagaste.' }
  if (valor > total) return { ok: false, mensaje: `Pagaste más que el total de la compra (${formatoPesos(total)}). Revisa el valor.` }
  return { ok: true, datos: r.data, pago: { valor: redondear(valor), metodo_pago_id: b.metodo_pago_id } }
}

/** Revisa un pago posterior contra lo que falta por pagar. */
export function validarPago(d: { valor: number | null; saldo: number; fecha: string; fechaCompra: string; metodo_pago_id: number | null }, hoy = hoyBogota()): string | null {
  if (!d.valor || d.valor <= 0) return 'Escribe cuánto pagaste.'
  if (d.valor > d.saldo) return `Es más de lo que se debe (${formatoPesos(d.saldo)}).`
  if (d.metodo_pago_id === null) return 'Elige con qué pagaste.'
  if (!d.fecha || d.fecha > hoy) return 'La fecha no puede ser futura.'
  if (d.fecha < d.fechaCompra) return 'El pago no puede ser anterior a la compra.'
  return null
}

/** Convierte un ítem ya comprado en una línea nueva, con la misma cantidad y unidad. */
export function lineaDesdeItem(item: ItemProveedor, clave: string): LineaBorrador {
  return {
    clave,
    destino: item.destino,
    insumo_id: item.insumo_id,
    categoria_id: item.categoria_id,
    descripcion: item.descripcion ?? '',
    cantidad: item.cantidad,
    unidad: item.unidad,
    valor: null,
  }
}
