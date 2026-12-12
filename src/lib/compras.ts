// Compras a proveedores: lo que se compró, cuánto se pagó y cuánto se debe.
// Los valores son lo pagado, con IVA incluido. La base hace las cuentas que
// importan (total, inventario, comprobantes); aquí se presentan y se validan
// antes de enviar.
import { z } from 'zod'
import { formatoCosto, formatoPesos, hoyBogota } from './formato'
import { aPagarProveedor, type RetencionCompra } from './impuestos'
import type { Unidad } from './tipos'
import { convertir } from './unidades'

export type TipoSoporte = 'factura_electronica' | 'documento_soporte' | 'cuenta_cobro' | 'tiquete' | 'otro'
/** Inventario, gasto o equipo (ni lo uno ni lo otro: un activo de la empresa). */
export type DestinoLinea = 'insumo' | 'gasto' | 'activo'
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
  /** Lo que se le descontó al proveedor por retención. */
  retenido: number
  iva: number
  /** Pendientes y marcas de impuestos (ver lib/impuestos). */
  avisos: string[]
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
  /** El IVA de este renglón (ya está dentro del valor). */
  iva: number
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
  /** Pago en efectivo por encima del tope. */
  sobre_tope_efectivo: boolean
  comprobante_id: number | null
  comprobante: string | null
}

export interface AvisoResuelto {
  aviso: string
  nota: string
  en: string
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
  /** El IVA que traía la factura (ya está dentro del total). */
  iva: number
  iva_descontable: boolean
  retenido: number
  avisos: string[]
  avisos_resueltos: AvisoResuelto[]
  documento_soporte_numero: string | null
  /** Solo si la compra salió de la factura electrónica del proveedor. */
  cufe: string | null
  xml_path: string | null
  /** A nombre de quién salió esa factura. */
  adquirente_documento: string | null
  adquirente_nombre: string | null
  retenciones: (RetencionCompra & { descontada: boolean })[]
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
  retenido: number
  avisos: string[]
  repetido: boolean
  /** false si algo quedó "por contabilizar" (lo resuelve quien lleva la contabilidad). */
  contabilizada: boolean
}

/** Cómo llama el proveedor a un ítem en su factura: con esto se reconoce la próxima vez. */
export interface AliasLinea {
  clave: string
  codigo?: string
  descripcion: string
  unidad_factura?: string
  /** Cuánto trae cada unidad facturada, en la unidad de la línea. */
  contenido?: number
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
  /** Solo desde la factura electrónica: el IVA de este renglón, tal como viene. */
  iva?: number
  alias?: AliasLinea
}

/** Lo que identifica la factura electrónica de la que sale una compra. */
export interface FacturaDeCompra {
  cufe: string
  /** Lo que dice la factura que se paga. */
  total: number
  emisor: { tipo_documento: string; numero_documento: string; dv: number | null }
  adquirente: { numero_documento: string | null; nombre: string | null }
}

const redondear = (n: number, decimales = 2) => {
  const f = 10 ** decimales
  return Math.round(n * f) / f
}

/** Suma de lo pagado por cada cosa. */
export function totalLineas(lineas: Pick<LineaBorrador, 'valor'>[]): number {
  return redondear(lineas.reduce((s, l) => s + (l.valor ?? 0), 0))
}

/** Lo que falta por pagar: el total, menos lo retenido, menos los pagos que siguen en pie. */
export function saldoCompra(total: number, pagos: Pick<PagoCompra, 'valor' | 'estado'>[], retenido = 0): number {
  const pagado = pagos.filter((p) => p.estado === 'registrado').reduce((s, p) => s + p.valor, 0)
  return redondear(total - retenido - pagado)
}

/** Lo retenido no se le paga al proveedor: no cuenta como deuda. */
export function estadoPago(c: { total: number; pagado: number; estado: 'registrada' | 'anulada'; retenido?: number }): EstadoPago {
  if (c.estado === 'anulada') return 'anulada'
  if (c.pagado >= c.total - (c.retenido ?? 0)) return 'pagada'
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

// Solo cuando la compra sale de la factura electrónica del proveedor.
const DE_FACTURA = {
  iva: z.number().min(0).optional(),
  alias: z
    .object({
      clave: z.string().min(3).max(200),
      codigo: z.string().max(120).optional(),
      descripcion: z.string().max(200),
      unidad_factura: z.string().max(10).optional(),
      contenido: z.number().positive().optional(),
    })
    .optional(),
}

const lineaInsumo = z.object({
  destino: z.literal('insumo'),
  insumo_id: z.number({ error: 'Elige qué compraste.' }).int().positive(),
  cantidad: z.number({ error: 'Escribe cuánto compraste.' }).positive('Escribe cuánto compraste.'),
  unidad: UNIDAD,
  valor: z.number({ error: 'Escribe cuánto pagaste.' }).positive('Escribe cuánto pagaste.'),
  ...DE_FACTURA,
})
const lineaGasto = z.object({
  destino: z.literal('gasto'),
  categoria_id: z.number({ error: 'Elige en qué se gastó.' }).int().positive(),
  descripcion: z.string().trim().max(120).optional(),
  valor: z.number({ error: 'Escribe cuánto pagaste.' }).positive('Escribe cuánto pagaste.'),
  ...DE_FACTURA,
})

const lineaActivo = z.object({
  destino: z.literal('activo'),
  descripcion: z.string({ error: 'Escribe qué equipo compraste.' }).trim().min(2, 'Escribe qué equipo compraste.').max(120),
  valor: z.number({ error: 'Escribe cuánto pagaste.' }).positive('Escribe cuánto pagaste.'),
  iva: DE_FACTURA.iva,
})

export const esquemaCompra = z.object({
  tercero_id: z.number({ error: 'Elige a quién le compraste.' }).int().positive(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Revisa la fecha.'),
  tipo_soporte: z.enum(['factura_electronica', 'documento_soporte', 'cuenta_cobro', 'tiquete', 'otro']),
  numero_soporte: z.string().trim().max(60).optional(),
  nota: z.string().trim().max(300).optional(),
  lineas: z.array(z.discriminatedUnion('destino', [lineaInsumo, lineaGasto, lineaActivo])).min(1, 'Agrega al menos una cosa comprada.'),
  /** El IVA que trae la factura; ya está dentro de los valores. */
  iva: z.number().positive().optional(),
  /** Si se le descontó la retención al proveedor (solo cuando la hay). */
  retencion_descontada: z.boolean().optional(),
  /** La factura electrónica de la que sale la compra (la base revisa todo esto). */
  cufe: z.string().regex(/^[0-9a-f]{96}$/).optional(),
  total_factura: z.number().positive().optional(),
  emisor: z.object({ tipo_documento: z.string(), numero_documento: z.string().min(1), dv: z.number().int().min(0).max(9).nullable() }).optional(),
  adquirente: z.object({ numero_documento: z.string().nullable(), nombre: z.string().nullable() }).optional(),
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
  iva?: number | null
  /** La retención que propone la base para esta compra (0 si no aplica). */
  retencion?: number
  /** Respuesta a "¿se la descontaste?"; nulo mientras no se responde. */
  retencionDescontada?: boolean | null
  /** Con factura electrónica: el IVA va por renglón y los valores son los de la factura. */
  factura?: FacturaDeCompra | null
}

/** El pago que se envía con la compra. `toda`: la base paga todo lo que se le debe al proveedor. */
export interface PagoInicial {
  valor: number
  metodo_pago_id: number
  toda: boolean
}

/**
 * Revisa una compra antes de enviarla. Devuelve los datos listos para la base
 * o el primer problema, dicho en palabras de quien compra.
 */
/** Los tres pasos de Registrar compra: 1 proveedor y soporte, 2 lo comprado, 3 el pago. */
export type PasoCompra = 1 | 2 | 3

/** En qué paso del formulario está el campo que tiene el problema. */
export function pasoDeCampo(campo: PropertyKey | undefined): PasoCompra {
  if (campo === 'retencion_descontada') return 3
  if (campo === 'tercero_id' || campo === 'fecha' || campo === 'tipo_soporte' || campo === 'numero_soporte' || campo === 'nota') return 1
  return 2
}

export function validarCompra(
  b: BorradorCompra,
  hoy = hoyBogota(),
): { ok: true; datos: DatosCompra; pago: PagoInicial | null; aPagar: number } | { ok: false; mensaje: string; paso: PasoCompra } {
  if (b.fecha > hoy) return { ok: false, mensaje: 'La fecha no puede ser futura.', paso: 1 }
  const total = totalLineas(b.lineas)
  const f = b.factura ?? null
  // Con factura el IVA es el de cada renglón: no se manda uno para toda la compra.
  const iva = !f && b.iva && b.iva > 0 ? redondear(b.iva) : null
  const retencion = b.retencion && b.retencion > 0 ? b.retencion : 0
  const deFactura = (l: LineaBorrador) => (f ? { iva: l.iva ?? 0, alias: l.alias } : {})
  const r = esquemaCompra.safeParse({
    tercero_id: b.tercero_id ?? undefined,
    fecha: b.fecha,
    tipo_soporte: b.tipo_soporte,
    numero_soporte: b.numero_soporte || undefined,
    nota: b.nota || undefined,
    lineas: b.lineas.map((l) =>
      l.destino === 'insumo'
        ? { destino: 'insumo', insumo_id: l.insumo_id ?? undefined, cantidad: l.cantidad ?? undefined, unidad: l.unidad ?? undefined, valor: l.valor ?? undefined, ...deFactura(l) }
        : l.destino === 'activo'
          ? { destino: 'activo', descripcion: l.descripcion, valor: l.valor ?? undefined, iva: f ? (l.iva ?? 0) : undefined }
          : { destino: 'gasto', categoria_id: l.categoria_id ?? undefined, descripcion: l.descripcion || undefined, valor: l.valor ?? undefined, ...deFactura(l) },
    ),
    iva: iva ?? undefined,
    retencion_descontada: retencion > 0 ? (b.retencionDescontada ?? undefined) : undefined,
    ...(f ? { cufe: f.cufe, total_factura: f.total, emisor: f.emisor, adquirente: f.adquirente } : {}),
  })
  if (!r.success) {
    const problema = r.error.issues[0]
    const enLinea = problema.path[0] === 'lineas' && typeof problema.path[1] === 'number'
    const campo = problema.path[2]
    const mensaje =
      campo === 'unidad'
        ? 'Elige la unidad.'
        : campo === 'insumo_id'
          ? 'Elige qué compraste.'
          : campo === 'categoria_id'
            ? 'Elige en qué se gastó.'
            : campo === 'descripcion' && problema.code !== 'too_big'
              ? 'Escribe qué equipo compraste.'
              : problema.message
    return { ok: false, mensaje: enLinea ? `Ítem ${(problema.path[1] as number) + 1}: ${mensaje}` : mensaje, paso: pasoDeCampo(problema.path[0]) }
  }
  if (iva !== null && iva >= total) return { ok: false, mensaje: 'El IVA no puede ser igual ni mayor que lo que pagaste.', paso: 2 }
  if (f && Math.round(total * 100) !== Math.round(f.total * 100)) {
    return { ok: false, mensaje: `Los valores no suman el total de la factura (${formatoPesos(f.total)}). Quita la factura y regístrala a mano.`, paso: 2 }
  }
  if (retencion > 0 && (b.retencionDescontada === null || b.retencionDescontada === undefined)) {
    return { ok: false, mensaje: 'Dinos si le descontaste la retención al proveedor.', paso: 3 }
  }
  const aPagar = aPagarProveedor(total, retencion, b.retencionDescontada === true)
  if (b.comoPago === 'nada') return { ok: true, datos: r.data, pago: null, aPagar }
  if (b.metodo_pago_id === null) return { ok: false, mensaje: 'Elige con qué pagaste.', paso: 3 }
  const valor = b.comoPago === 'toda' ? aPagar : b.valorPagado
  if (!valor || valor <= 0) return { ok: false, mensaje: 'Escribe cuánto pagaste.', paso: 3 }
  if (valor > aPagar) {
    return {
      ok: false,
      mensaje:
        aPagar < total
          ? `Pagaste más de lo que le corresponde al proveedor (${formatoPesos(aPagar)}, ya sin la retención). Revisa el valor.`
          : `Pagaste más que el total de la compra (${formatoPesos(total)}). Revisa el valor.`,
      paso: 3,
    }
  }
  return { ok: true, datos: r.data, pago: { valor: redondear(valor), metodo_pago_id: b.metodo_pago_id, toda: b.comoPago === 'toda' }, aPagar }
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
