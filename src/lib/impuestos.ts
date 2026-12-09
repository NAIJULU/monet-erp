// Impuestos en las compras: avisos y textos en palabras de quien compra.
// Las cuentas (cuánto se retiene, si se pasa el tope) las hace la base con los
// parámetros que la administración confirma; aquí solo se explican.
import { formatoFecha, formatoNumero, formatoPesos, hoyBogota } from './formato'

export type RegimenEmpresa = 'por_definir' | 'ordinario' | 'simple'
export type IvaDescontable = 'por_definir' | 'si' | 'no'
export type ConceptoRetencion = 'compras' | 'servicios' | 'honorarios'
export type CondicionRetencion = 'declarante' | 'no_declarante' | 'juridica' | 'natural'

export const NOMBRE_REGIMEN: Record<RegimenEmpresa, string> = {
  por_definir: 'Por definir',
  ordinario: 'Ordinario',
  simple: 'SIMPLE',
}
export const NOMBRE_CONCEPTO: Record<ConceptoRetencion, string> = {
  compras: 'Compras',
  servicios: 'Servicios',
  honorarios: 'Honorarios',
}
export const NOMBRE_CONDICION: Record<CondicionRetencion, string> = {
  declarante: 'Proveedor que declara renta',
  no_declarante: 'Proveedor que no declara renta',
  juridica: 'Empresa',
  natural: 'Persona',
}

export interface AjustesTributarios {
  regimen_empresa: RegimenEmpresa
  iva_descontable: IvaDescontable
  rut_vigencia_meses: number
  tope_efectivo_uvt: number | null
}

export interface Uvt {
  anio: number
  valor: number
  confirmado: boolean
}

export interface TarifaRetencion {
  id: number
  concepto: ConceptoRetencion
  condicion: CondicionRetencion
  /** En porcentaje: 2.5 es 2,5 %. */
  tarifa: number
  /** Desde cuántas UVT aplica; nulo si falta cargarla. */
  base_min_uvt: number | null
  cuenta_id: number
  confirmado: boolean
}

/** Lo que se sabe del proveedor para impuestos. Nulo es «no sé». */
export interface DatosTributarios {
  tipo_persona: 'natural' | 'juridica' | null
  regimen: 'ordinario' | 'simple' | null
  declarante: boolean | null
  responsable_iva: boolean | null
  facturador_electronico: boolean | null
  rut_path: string | null
  rut_fecha: string | null
}

export interface RetencionCompra {
  concepto: ConceptoRetencion
  base: number
  tarifa: number
  valor: number
}

/** Lo que la base calcula antes de guardar una compra. */
export interface ImpuestosCompra {
  total: number
  iva: number
  ivaDescontable: boolean
  retenciones: RetencionCompra[]
  /** Suma de las retenciones sugeridas. */
  retencion: number
  avisos: string[]
  regimenEmpresa: RegimenEmpresa
}

export interface Equipo {
  id: number
  descripcion: string
  fecha_compra: string
  costo: number
  estado: 'activo' | 'anulado'
  compra_id: number | null
  proveedor: string | null
  cuenta: string | null
}

/* ----------------------------- Avisos de una compra ----------------------------- */

export type AvisoCompra =
  | 'falta_rut'
  | 'pendiente_documento_soporte'
  | 'datos_proveedor_pendientes'
  | 'retencion_por_revisar'
  | 'falta_uvt'
  | 'retencion_no_descontada'
  | 'efectivo_sobre_tope'
  | 'factura_a_otro'

/** Los que alguien puede resolver; los demás son marcas que se quedan. */
export const AVISOS_PENDIENTES: readonly string[] = [
  'falta_rut',
  'pendiente_documento_soporte',
  'datos_proveedor_pendientes',
  'retencion_por_revisar',
  'falta_uvt',
  'factura_a_otro',
]
/** Los que se arreglan completando el soporte o los datos del proveedor. */
export const AVISOS_DE_SOPORTE: readonly string[] = ['falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes']

const TEXTO_AVISO: Record<AvisoCompra, { titulo: string; detalle: string }> = {
  falta_rut: {
    titulo: 'No sirve para descontar impuestos: falta el RUT',
    detalle: 'El proveedor no da factura electrónica. Pídele el RUT y su número de documento, y guárdalos en sus datos.',
  },
  pendiente_documento_soporte: {
    titulo: 'Falta el documento soporte',
    detalle: 'El proveedor no da factura electrónica, así que la empresa debe hacer el documento soporte. Cuando esté hecho, la administración lo marca aquí.',
  },
  datos_proveedor_pendientes: {
    titulo: 'Faltan datos del proveedor',
    detalle: 'No se sabe si da factura electrónica. Complétalo en sus datos para saber si esta compra necesita documento soporte.',
  },
  retencion_por_revisar: {
    titulo: 'Retención por revisar',
    detalle: 'Por el valor, esta compra podría llevar retención, pero falta un dato del proveedor o confirmar la tarifa. La revisa quien lleva la contabilidad.',
  },
  falta_uvt: {
    titulo: 'Falta la UVT del año',
    detalle: 'Sin la UVT confirmada no se sabe si esta compra lleva retención. Se carga en Contabilidad › Configuración › Impuestos.',
  },
  retencion_no_descontada: {
    titulo: 'No se descontó la retención',
    detalle: 'Se le pagó completo al proveedor. La retención se debe igual y la asume la empresa.',
  },
  efectivo_sobre_tope: {
    titulo: 'Pago en efectivo por encima del tope',
    detalle: 'Un pago tan grande en efectivo puede no servir para descontar impuestos. Es mejor hacerlo por el banco.',
  },
  factura_a_otro: {
    titulo: 'La factura no salió a nombre del negocio',
    detalle: 'Salió a nombre de otra persona o de «consumidor final», así que puede no servir para descontar impuestos. La próxima vez pide la factura con el NIT del negocio. La revisa quien lleva la contabilidad.',
  },
}

export function esPendiente(aviso: string): boolean {
  return AVISOS_PENDIENTES.includes(aviso)
}

/** Cuántos avisos de una compra están por resolver. */
export function pendientesDe(avisos: readonly string[] | null | undefined): number {
  return (avisos ?? []).filter(esPendiente).length
}

/** El aviso en palabras sencillas. Uno que la app todavía no conoce se muestra tal cual. */
export function textoAviso(aviso: string): { titulo: string; detalle: string } {
  return TEXTO_AVISO[aviso as AvisoCompra] ?? { titulo: 'Pendiente por revisar', detalle: aviso }
}

/* ------------------------------ Avisos del proveedor ------------------------------ */

export type AvisoProveedor = 'sin_rut' | 'rut_desactualizado' | 'faltan_datos'

/** ¿El RUT guardado tiene más meses de los que se aceptan? */
export function rutDesactualizado(rutFecha: string | null, meses: number, hoy = hoyBogota()): boolean {
  if (!rutFecha || !/^\d{4}-\d{2}-\d{2}/.test(rutFecha) || meses <= 0) return false
  const [anio, mes, dia] = rutFecha.slice(0, 10).split('-').map(Number)
  const total = anio * 12 + (mes - 1) + meses
  const vence = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
  return vence < hoy
}

/**
 * Lo que conviene avisar al elegir un proveedor. A quien da factura
 * electrónica no se le pide RUT: su factura ya sirve de soporte.
 */
export function avisosProveedor(p: DatosTributarios, meses: number, hoy = hoyBogota()): AvisoProveedor[] {
  const avisos: AvisoProveedor[] = []
  if (!p.rut_path && p.facturador_electronico !== true) avisos.push('sin_rut')
  if (p.rut_path && rutDesactualizado(p.rut_fecha, meses, hoy)) avisos.push('rut_desactualizado')
  if (p.facturador_electronico === null || p.declarante === null || p.tipo_persona === null || p.regimen === null) avisos.push('faltan_datos')
  return avisos
}

export function textoAvisoProveedor(aviso: AvisoProveedor, p: Partial<DatosTributarios>, meses: number): string {
  if (aviso === 'sin_rut') return 'No tiene RUT guardado. Sin RUT, lo que le compres sin factura electrónica no sirve para descontar impuestos.'
  if (aviso === 'rut_desactualizado') {
    return `Su RUT es del ${p.rut_fecha ? formatoFecha(p.rut_fecha) : 'pasado'}: tiene más de ${meses} meses. Pídele uno reciente.`
  }
  // Solo se nombra lo que de verdad falta.
  const faltan = [
    p.tipo_persona == null && 'si es persona o empresa',
    p.facturador_electronico == null && 'si da factura electrónica',
    p.declarante == null && 'si declara renta',
    p.regimen == null && 'si está en el régimen SIMPLE',
  ].filter((x): x is string => Boolean(x))
  if (faltan.length === 0) return 'Le faltan datos.'
  const lista = faltan.length === 1 ? faltan[0] : `${faltan.slice(0, -1).join(', ')} o ${faltan[faltan.length - 1]}`
  return `Falta saber ${lista}.`
}

/* ---------------------------------- Retención ---------------------------------- */

/** Lo que recibe el proveedor: el total, menos la retención si se le descontó. */
export function aPagarProveedor(total: number, retencion: number, descontada: boolean): number {
  return Math.round((total - (descontada ? retencion : 0)) * 100) / 100
}

/** «Descuéntale $ 25.000 de retención. Págale $ 975.000.» */
export function textoRetencion(retencion: number, total: number): string {
  return `Descuéntale ${formatoPesos(retencion)} de retención. Págale ${formatoPesos(aPagarProveedor(total, retencion, true))}.`
}

/** «2,5 %» */
export function textoPorcentaje(tarifa: number): string {
  return `${formatoNumero(tarifa, 3)} %`
}

/** «Compras: 2,5 % de $ 1.000.000» */
export function textoBaseRetencion(r: RetencionCompra): string {
  return `${NOMBRE_CONCEPTO[r.concepto] ?? r.concepto}: ${textoPorcentaje(r.tarifa)} de ${formatoPesos(r.base)}`
}

/* ------------------------------ Efectivo y la UVT ------------------------------ */

/** El tope de pagos en efectivo en pesos, o nulo si no se puede saber. */
export function topeEfectivoEnPesos(topeUvt: number | null, uvt: number | null): number | null {
  if (!topeUvt || !uvt || topeUvt <= 0 || uvt <= 0) return null
  return Math.round(topeUvt * uvt * 100) / 100
}

export function textoTopeEfectivo(tope: number | null): string {
  return (
    `Este pago en efectivo pasa ${tope === null ? 'del tope' : `de ${formatoPesos(tope)}`}. ` +
    'Un pago tan grande en efectivo puede no servir para descontar impuestos: si puedes, hazlo por el banco. Puedes guardarlo igual.'
  )
}
