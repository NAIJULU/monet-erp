// Impuestos en las compras: avisos y textos en palabras de quien compra.
// Las cuentas (cuánto se retiene, si se pasa el tope) las hace la base con los
// parámetros que la administración confirma; aquí solo se explican.
import { numeroExcel, tablaCSV } from './contabilidad'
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
  /** Tarifa del impuesto de renta, en porcentaje. Solo se usa después de confirmarla. */
  tarifa_renta: number | null
  tarifa_renta_confirmada: boolean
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
  /** Vacía (junto con el uso): por definir, el equipo no se deprecia. */
  vida_util_meses: number | null
  uso: 'planta' | 'administracion' | null
  valor_residual: number
  /** Nula: se deprecia desde el mes de la compra. */
  inicio_depreciacion: string | null
  /** Lo ya desgastado antes de llevarlo en la app. */
  depreciacion_inicial: number
  /** Todo lo depreciado hasta hoy (incluye lo inicial). */
  depreciado: number
  meses_depreciados: number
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

/* ------------------------- Impuestos de lo que se vende ------------------------- */

export type TipoImpuestoVenta = 'iva' | 'otro'
/** De dónde sale la venta: un pedido o una feria. */
export type CanalVenta = 'pedido' | 'feria'
export const CANALES_VENTA: readonly CanalVenta[] = ['pedido', 'feria']
export const NOMBRE_CANAL: Record<CanalVenta, string> = { pedido: 'En pedidos', feria: 'En ferias' }

export interface ImpuestoVenta {
  id: number
  nombre: string
  tipo: TipoImpuestoVenta
  /** En porcentaje: 19 es 19 %. */
  tarifa: number
  cuenta_id: number
  /** Solo para «otro»: si hace parte de la base del IVA. Nulo: por definir. */
  suma_a_base_iva: boolean | null
  confirmado: boolean
  activo: boolean
}

/** La última respuesta de un producto para un impuesto en un canal. */
export interface RespuestaImpuesto {
  canal: CanalVenta
  impuesto_id: number
  aplica: boolean
  desde: string
}

export interface ProductoImpuestos {
  id: number
  nombre: string
  activo: boolean
  respuestas: RespuestaImpuesto[]
  /** En venta y con algún impuesto sin responder. */
  pendiente: boolean
}

export interface ImpuestosPorProducto {
  hoy: string
  productos: ProductoImpuestos[]
  pendientes: number
  /** Impuestos que ya lleva algún producto: su tarifa y su cuenta no se cambian. */
  en_uso: number[]
}

export interface IcaMunicipio {
  id: number
  municipio: string
  departamento: string
  base: 'ingresos' | 'cero'
  tarifa_por_mil: number | null
  confirmado: boolean
  activo: boolean
  nota: string | null
}

type ImpuestoALiquidar = Pick<ImpuestoVenta, 'id' | 'nombre' | 'tipo' | 'tarifa' | 'suma_a_base_iva'>

export interface Liquidacion {
  ingreso: number
  impuestos: { id: number; nombre: string; valor: number }[]
}

/**
 * Separa de un valor con impuestos incluidos lo que es de cada impuesto. Es la
 * misma cuenta que hace la base (privado.liquidar_venta), con enteros para que
 * dé lo mismo al centavo: con O = tarifas de los «otros», Ob = las de los que
 * hacen parte de la base del IVA y t = la del IVA,
 *   base = total / (1 + O + t × (1 + Ob)).
 * Cada impuesto se redondea al centavo y el ingreso es lo que queda.
 */
export function liquidarVenta(total: number, impuestos: readonly ImpuestoALiquidar[]): Liquidacion {
  const milesimas = (tarifa: number) => BigInt(Math.round(tarifa * 1000))
  const CIEN_MIL = 100_000n
  const ivas = impuestos.filter((i) => i.tipo === 'iva')
  const otros = impuestos.filter((i) => i.tipo !== 'iva')
  if (ivas.length > 1) {
    throw new Error('Un producto no puede llevar dos IVA a la vez. Deja uno solo en Contabilidad › Configuración › Impuestos.')
  }
  const sinDefinir = otros.find((i) => i.suma_a_base_iva === null)
  if (ivas.length === 1 && sinDefinir) {
    throw new Error(
      `Falta decir si «${sinDefinir.nombre}» hace parte de la base del IVA. Complétalo en Contabilidad › Configuración › Impuestos.`,
    )
  }
  const iva = ivas.reduce((s, i) => s + milesimas(i.tarifa), 0n)
  const suma = otros.reduce((s, i) => s + milesimas(i.tarifa), 0n)
  const enBase = otros.filter((i) => i.suma_a_base_iva).reduce((s, i) => s + milesimas(i.tarifa), 0n)
  const den = 10_000_000_000n + suma * CIEN_MIL + iva * (CIEN_MIL + enBase)
  const centavos = BigInt(Math.round(total * 100))

  let restante = centavos
  const salida = impuestos.map((i) => {
    const num = centavos * milesimas(i.tarifa) * (i.tipo === 'iva' ? CIEN_MIL + enBase : CIEN_MIL)
    const valor = (2n * num + den) / (2n * den)
    restante -= valor
    return { id: i.id, nombre: i.nombre, valor: Number(valor) / 100 }
  })
  return { ingreso: Number(restante) / 100, impuestos: salida }
}

/** «IVA 19 %» (o solo el nombre si ya trae el porcentaje). */
export function nombreImpuesto(i: Pick<ImpuestoVenta, 'nombre' | 'tarifa'>): string {
  return i.nombre.includes('%') ? i.nombre : `${i.nombre} ${textoPorcentaje(i.tarifa)}`
}

/** La respuesta de un producto para un impuesto: una por canal (nula = sin definir). */
export function respuestasDe(producto: ProductoImpuestos, impuestoId: number): Record<CanalVenta, RespuestaImpuesto | null> {
  const de = (canal: CanalVenta) => producto.respuestas.find((r) => r.impuesto_id === impuestoId && r.canal === canal) ?? null
  return { pedido: de('pedido'), feria: de('feria') }
}

/** ¿El producto responde lo mismo en pedidos y en ferias para ese impuesto? */
export function mismaRespuesta(producto: ProductoImpuestos, impuestoId: number): boolean {
  const { pedido, feria } = respuestasDe(producto, impuestoId)
  return (pedido?.aplica ?? null) === (feria?.aplica ?? null) && (pedido?.desde ?? null) === (feria?.desde ?? null)
}

/** «Sí, desde el 1 feb 2027» · «No» · «Sin definir» */
export function textoRespuesta(r: RespuestaImpuesto | null, hoy = hoyBogota()): string {
  if (!r) return 'Sin definir'
  if (!r.aplica) return r.desde > hoy ? `No, desde el ${formatoFecha(r.desde)}` : 'No'
  return `Sí, desde el ${formatoFecha(r.desde)}`
}

/**
 * El estado de un producto en una línea: «Lleva IVA 19 % · Impuesto a
 * ultraprocesados: sin definir». Solo cuenta los impuestos activos.
 */
export function textoImpuestosProducto(producto: ProductoImpuestos, impuestos: readonly ImpuestoVenta[], hoy = hoyBogota()): string {
  const partes = impuestos
    .filter((i) => i.activo)
    .map((i) => {
      const { pedido, feria } = respuestasDe(producto, i.id)
      const nombre = nombreImpuesto(i)
      if (!pedido && !feria) return `${nombre}: sin definir`
      if (!mismaRespuesta(producto, i.id)) {
        return `${nombre}: ${NOMBRE_CANAL.pedido.toLowerCase()} ${textoRespuesta(pedido, hoy).toLowerCase()}, ${NOMBRE_CANAL.feria.toLowerCase()} ${textoRespuesta(feria, hoy).toLowerCase()}`
      }
      return pedido!.aplica ? `Lleva ${nombre} desde el ${formatoFecha(pedido!.desde)}` : `No lleva ${nombre}`
    })
  return partes.length === 0 ? 'No hay impuestos de venta activos.' : partes.join(' · ')
}

/* ------------------------------ Informe de impuestos ------------------------------ */

export interface FilaRetencion {
  concepto: string
  tarifa: number
  cuenta_codigo: string
  cuenta: string
  tercero_id: number
  tercero: string
  documento: string | null
  base: number
  valor: number
}

export interface InformeImpuestos {
  desde: string
  hasta: string
  retenciones: {
    filas: FilaRetencion[]
    /** Movimientos de las cuentas de retención que no vienen de una compra (por ejemplo, pagarlas). */
    otros_movimientos: number
    total_periodo: number
    saldo_anterior: number
    saldo_final: number
  }
  iva: { generado: number; descontable: number; diferencia: number; saldo: number }
  otros: { cuenta_codigo: string; cuenta: string; nombre: string; valor: number; saldo: number }[]
  ica: {
    base: number
    cuentas: { id: number; codigo: string; nombre: string; suma_ica: boolean | null; valor: number }[]
    /** Ingresos del periodo en cuentas que nadie ha dicho si suman o no. */
    por_definir: number
    municipios: {
      id: number
      municipio: string
      departamento: string
      base: 'ingresos' | 'cero'
      tarifa_por_mil: number | null
      confirmado: boolean
      nota: string | null
      base_gravable: number
      /** Nulo: falta confirmar la tarifa. */
      valor: number | null
    }[]
    regimen_empresa: RegimenEmpresa
  }
}

/** «a pagar», «a favor» o «en cero» según el signo. */
export function sentidoSaldo(valor: number): string {
  return valor > 0 ? 'a pagar' : valor < 0 ? 'a favor' : 'en cero'
}

export function csvRetenciones(i: InformeImpuestos): string {
  const r = i.retenciones
  return tablaCSV(
    ['Concepto', 'Tercero', 'Documento', 'Cuenta', 'Base', 'Tarifa %', 'Retenido'],
    [
      ...r.filas.map((f) => [
        NOMBRE_CONCEPTO[f.concepto as ConceptoRetencion] ?? f.concepto,
        f.tercero,
        f.documento ?? '',
        f.cuenta_codigo,
        numeroExcel(f.base),
        numeroExcel(f.tarifa),
        numeroExcel(f.valor),
      ]),
      ...(r.otros_movimientos !== 0 ? [['Otros movimientos de las cuentas de retención', '', '', '', '', '', numeroExcel(r.otros_movimientos)]] : []),
      ['Total del periodo', '', '', '', '', '', numeroExcel(r.total_periodo)],
      ['Venía de antes', '', '', '', '', '', numeroExcel(r.saldo_anterior)],
      ['Queda por pagar', '', '', '', '', '', numeroExcel(r.saldo_final)],
    ],
  )
}

export function csvIva(i: InformeImpuestos): string {
  return tablaCSV(
    ['Impuesto', 'Cuenta', 'Del periodo', 'Acumulado a la fecha'],
    [
      ['IVA generado en las ventas', '', numeroExcel(i.iva.generado), ''],
      ['IVA descontable de las compras', '', numeroExcel(i.iva.descontable), ''],
      ['IVA: generado menos descontable', '', numeroExcel(i.iva.diferencia), numeroExcel(i.iva.saldo)],
      ...i.otros.map((o) => [o.nombre, o.cuenta_codigo, numeroExcel(o.valor), numeroExcel(o.saldo)]),
    ],
  )
}

export function csvIca(i: InformeImpuestos): string {
  return tablaCSV(
    ['Municipio', 'Departamento', 'Base', 'Tarifa por mil', 'ICA'],
    [
      ...i.ica.municipios.map((m) => [
        m.municipio,
        m.departamento,
        numeroExcel(m.base_gravable),
        m.tarifa_por_mil === null ? '' : numeroExcel(m.tarifa_por_mil),
        m.valor === null ? 'Tarifa por confirmar' : numeroExcel(m.valor),
      ]),
      [],
      ['Cuenta de ingresos', 'Nombre', 'Del periodo', '¿Entra a la base?', ''],
      ...i.ica.cuentas.map((c) => [c.codigo, c.nombre, numeroExcel(c.valor), c.suma_ica === null ? 'Por definir' : c.suma_ica ? 'Sí' : 'No', '']),
    ],
  )
}
