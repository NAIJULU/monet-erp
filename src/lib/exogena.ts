// Exógena (información para la DIAN): tipos, lo que le falta a cada tercero y
// los archivos por formato. Lo que se reporta lo calcula la base de datos a
// partir del mayor; aquí solo se revisa y se exporta para la contadora.

import { digitoVerificacion, numeroExcel, tablaCSV, type TipoDocumento } from '@/lib/contabilidad'

export const FORMATOS_EXOGENA = ['1001', '1003', '1005', '1006', '1007', '1008', '1009', '1010'] as const
export type FormatoExogena = (typeof FORMATOS_EXOGENA)[number]

/** Nombre corto de cada formato (R227 de 2025, cap. 1.3). */
export const NOMBRE_FORMATO: Record<FormatoExogena, string> = {
  '1001': 'Pagos y retenciones',
  '1003': 'Retenciones que nos practicaron',
  '1005': 'IVA descontable',
  '1006': 'IVA generado',
  '1007': 'Ingresos',
  '1008': 'Cuentas por cobrar',
  '1009': 'Cuentas por pagar',
  '1010': 'Socios',
}

export interface FilaExogena {
  concepto: string | null
  cuantias_menores: boolean
  tercero_id: number | null
  /** Código para la DIAN si está anotado en los ajustes; si no, el de la app. */
  tipo_documento: string | null
  tipo_documento_app: TipoDocumento | null
  numero_documento: string | null
  digito_verificacion: number | null
  tipo_persona: 'natural' | 'juridica' | null
  primer_apellido: string | null
  segundo_apellido: string | null
  primer_nombre: string | null
  otros_nombres: string | null
  nombre: string | null
  direccion: string | null
  municipio_codigo: string | null
  departamento_codigo: string | null
  pais_codigo: string | null
  valor: number
  no_deducible: number
  iva_mayor_valor: number
  retencion: number
  asumida: number
  /** Solo 1010. */
  porcentaje?: number
}

export interface SinIdentificar {
  comprobante_id: number
  origen_tabla: string | null
  origen_id: number | null
  fecha: string
  descripcion: string
  valor: number
  /** Es un gasto de Ingresos y gastos: se le puede decir a quién se le pagó. */
  puede_asignarse: boolean
}

export interface CruceExogena {
  cuenta_id: number
  cuenta_codigo: string
  cuenta: string
  columna: ColumnaCuenta
  mayor: number
  reportado: number
  sin_identificar: number
  otros: number
}

export interface Exogena {
  anio: number
  formato: FormatoExogena
  nombre: string
  usa_concepto: boolean
  tope_uvt: number | null
  uvt: number | null
  tope: number | null
  confirmado: boolean
  ajustes_confirmados: boolean
  conceptos_por_confirmar: number
  cuentas_por_confirmar: number
  cuentas_sin_concepto: number
  filas: FilaExogena[]
  sin_identificar: SinIdentificar[]
  cruce: CruceExogena[]
}

export interface TerceroExogena {
  id: number
  nombre: string
  tipo_documento: TipoDocumento | null
  numero_documento: string | null
  digito_verificacion: number | null
  tipo_persona: 'natural' | 'juridica' | null
  primer_apellido: string | null
  segundo_apellido: string | null
  primer_nombre: string | null
  otros_nombres: string | null
  direccion: string | null
  municipio: string | null
  municipio_codigo: string | null
  pais_codigo: string | null
  formatos: FormatoExogena[]
}

export type ColumnaCuenta = 'valor' | 'no_deducible' | 'retencion' | 'asumida'

export const NOMBRE_COLUMNA: Record<ColumnaCuenta, string> = {
  valor: 'Valor del formato',
  no_deducible: 'Pago no deducible',
  retencion: 'Retención practicada',
  asumida: 'Retención asumida',
}

export interface AjustesExogena {
  tipos_documento: Partial<Record<TipoDocumento, string>>
  pais_colombia: string | null
  confirmado: boolean
}

export interface FormatoConfig {
  formato: FormatoExogena
  nombre: string
  orden: number
  usa_concepto: boolean
  tope_uvt: number | null
  cuantias_tipo_documento: string | null
  cuantias_numero: string | null
  cuantias_nombre: string | null
  fuente: string | null
  confirmado: boolean
}

export interface ConceptoExogena {
  formato: FormatoExogena
  codigo: string
  nombre: string
  fuente: string | null
  confirmado: boolean
}

export interface CuentaExogena {
  id: number
  formato: FormatoExogena
  cuenta_id: number
  columna: ColumnaCuenta
  concepto: string | null
  confirmado: boolean
}

export interface ConfigExogena {
  ajustes: AjustesExogena
  formatos: FormatoConfig[]
  conceptos: ConceptoExogena[]
  cuentas: CuentaExogena[]
}

/** Persona natural: lo dice el tercero o, si no se sabe, su documento no es un NIT. */
export function esPersonaNatural(t: Pick<TerceroExogena, 'tipo_persona' | 'tipo_documento'>): boolean {
  if (t.tipo_persona) return t.tipo_persona === 'natural'
  return t.tipo_documento !== null && t.tipo_documento !== 'NIT'
}

const DOCUMENTO_COLOMBIANO: (TipoDocumento | null)[] = ['NIT', 'CC', 'CE']

/**
 * Lo que le falta a un tercero para la exógena, en palabras de la operadora.
 * `paisColombia`: el código de país anotado en los ajustes, que cubre a quien
 * tiene documento colombiano.
 */
export function faltantesExogena(t: TerceroExogena, paisColombia: string | null = null): string[] {
  const falta: string[] = []
  if (!t.tipo_documento || !t.numero_documento) {
    falta.push('el documento')
  } else if (t.tipo_documento === 'NIT') {
    const dv = digitoVerificacion(t.numero_documento)
    if (t.digito_verificacion === null) falta.push('el dígito de verificación')
    else if (dv !== null && dv !== t.digito_verificacion) falta.push('revisar el NIT: el dígito de verificación no coincide')
    if (!t.tipo_persona) falta.push('si es persona o empresa')
  }
  if (esPersonaNatural(t) && (!t.primer_apellido || !t.primer_nombre)) falta.push('el primer apellido y el primer nombre')
  if (!t.direccion?.trim()) falta.push('la dirección')
  if (!t.municipio_codigo) falta.push('el código del municipio')
  if (!t.pais_codigo && !(paisColombia && DOCUMENTO_COLOMBIANO.includes(t.tipo_documento))) falta.push('el país')
  return falta
}

/** Columnas de valores de cada formato, con los nombres de la resolución. */
const VALORES: Record<FormatoExogena, [string, (f: FilaExogena) => number | undefined][]> = {
  '1001': [
    ['Pago o abono en cuenta deducible', (f) => f.valor],
    ['Pago o abono en cuenta no deducible', (f) => f.no_deducible],
    ['IVA mayor valor del costo o gasto', (f) => f.iva_mayor_valor],
    ['Retención en la fuente practicada en renta', (f) => f.retencion],
    ['Retención en la fuente asumida en renta', (f) => f.asumida],
  ],
  '1003': [['Retención que le practicaron', (f) => f.valor]],
  '1005': [['Impuesto descontable', (f) => f.valor]],
  '1006': [['Impuesto generado', (f) => f.valor]],
  '1007': [['Ingresos brutos recibidos', (f) => f.valor]],
  '1008': [['Saldo de la cuenta por cobrar a 31 de diciembre', (f) => f.valor]],
  '1009': [['Saldo del pasivo a 31 de diciembre', (f) => f.valor]],
  '1010': [
    ['Valor patrimonial de los aportes', (f) => f.valor],
    ['Porcentaje de participación', (f) => f.porcentaje],
  ],
}

const IDENTIFICACION = [
  'Tipo de documento',
  'Número de identificación',
  'DV',
  'Primer apellido',
  'Segundo apellido',
  'Primer nombre',
  'Otros nombres',
  'Razón social',
  'Dirección',
  'Código departamento',
  'Código municipio',
  'País',
]

export function encabezadoExogena(formato: FormatoExogena, usaConcepto: boolean): string[] {
  return [...(usaConcepto ? ['Concepto'] : []), ...IDENTIFICACION, ...VALORES[formato].map(([n]) => n)]
}

function identificacion(f: FilaExogena): (string | number | null)[] {
  // Las cuantías menores van solo con el número y el nombre que pide la norma.
  if (f.cuantias_menores) return [f.tipo_documento, f.numero_documento, null, null, null, null, null, f.nombre, null, null, null, null]
  const natural = esPersonaNatural({ tipo_persona: f.tipo_persona, tipo_documento: f.tipo_documento_app })
  return [
    f.tipo_documento,
    f.numero_documento,
    f.digito_verificacion,
    natural ? f.primer_apellido : null,
    natural ? f.segundo_apellido : null,
    natural ? f.primer_nombre : null,
    natural ? f.otros_nombres : null,
    natural ? null : f.nombre,
    f.direccion,
    f.departamento_codigo,
    f.municipio_codigo,
    f.pais_codigo,
  ]
}

/** Una fila por renglón del formato, en el orden de las columnas. */
export function filasExogena(r: Pick<Exogena, 'formato' | 'usa_concepto' | 'filas'>): (string | number | null)[][] {
  return r.filas.map((f) => [
    ...(r.usa_concepto ? [f.concepto] : []),
    ...identificacion(f),
    ...VALORES[r.formato].map(([, v]) => {
      const n = v(f)
      return n === undefined ? null : numeroExcel(n)
    }),
  ])
}

/** El archivo de un formato, para revisar en Excel y pasar al prevalidador. */
export function csvExogena(r: Pick<Exogena, 'formato' | 'usa_concepto' | 'filas'>): string {
  return tablaCSV(encabezadoExogena(r.formato, r.usa_concepto), filasExogena(r))
}

/** Total de una columna de valores del formato. */
export function totalExogena(filas: FilaExogena[], campo: 'valor' | 'no_deducible' | 'iva_mayor_valor' | 'retencion' | 'asumida' = 'valor'): number {
  return Math.round(filas.reduce((s, f) => s + Number(f[campo] ?? 0), 0) * 100) / 100
}

/** Las cuentas cuyo cruce no cuadra (no debería pasar: lo calcula la base). */
export function cruceDescuadrado(cruce: CruceExogena[]): CruceExogena[] {
  return cruce.filter((c) => Math.abs(c.mayor - (c.reportado + c.sin_identificar + c.otros)) > 0.005)
}

/** Avisos de lo que falta confirmar en la configuración de un formato. */
export function avisosExogena(r: Pick<Exogena, 'confirmado' | 'ajustes_confirmados' | 'conceptos_por_confirmar' | 'cuentas_por_confirmar' | 'cuentas_sin_concepto' | 'tope_uvt' | 'uvt'>): string[] {
  const avisos: string[] = []
  if (!r.confirmado) avisos.push('El formato (tope y cuantías menores) está por confirmar.')
  if (r.conceptos_por_confirmar > 0) avisos.push(`Hay ${r.conceptos_por_confirmar} ${r.conceptos_por_confirmar === 1 ? 'concepto' : 'conceptos'} por confirmar.`)
  if (r.cuentas_por_confirmar > 0) avisos.push(`Hay ${r.cuentas_por_confirmar} ${r.cuentas_por_confirmar === 1 ? 'cuenta' : 'cuentas'} por confirmar.`)
  if (r.cuentas_sin_concepto > 0) avisos.push(`${r.cuentas_sin_concepto === 1 ? 'Una cuenta no tiene' : `${r.cuentas_sin_concepto} cuentas no tienen`} concepto.`)
  if (!r.ajustes_confirmados) avisos.push('Los códigos de tipo de documento y de país están por confirmar.')
  if (r.tope_uvt !== null && r.uvt === null) avisos.push('La UVT del año no está confirmada: nadie se suma en cuantías menores.')
  return avisos
}
