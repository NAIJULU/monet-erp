import { nombreMes, numeroExcel, tablaCSV } from '@/lib/contabilidad'
import { formatoFecha, formatoPesos } from '@/lib/formato'

/**
 * Estados financieros, cierre y equipos (fase 7). Las cifras llegan armadas de
 * la base; aquí se decide qué estados muestra cada marco, cómo se ponen el año
 * y el anterior uno al lado del otro, y el texto de las notas.
 *
 * Signos: en la situación financiera cada renglón viene en positivo; en
 * resultados, patrimonio y flujo, positivo es a favor (ingreso, aumento, entrada).
 */

export type MarcoContable = 'por_definir' | 'grupo3' | 'grupo2'
export type EstadoFinanciero = 'situacion' | 'resultados' | 'patrimonio' | 'flujo' | 'notas'

export const NOMBRE_MARCO: Record<MarcoContable, string> = {
  por_definir: 'Por definir',
  grupo3: 'Grupo 3 (microempresas)',
  grupo2: 'Grupo 2 (NIIF para las PYMES)',
}

export const NOMBRE_ESTADO: Record<EstadoFinanciero, string> = {
  situacion: 'Situación financiera',
  resultados: 'Resultados',
  patrimonio: 'Cambios en el patrimonio',
  flujo: 'Flujos de efectivo',
  notas: 'Notas',
}

/**
 * Qué estados se presentan según el marco. Los cambios en el patrimonio y los
 * flujos de efectivo son del Grupo 2; mientras el marco esté por definir se
 * muestran los comunes a los dos grupos.
 */
export function estadosDelMarco(marco: MarcoContable): EstadoFinanciero[] {
  return marco === 'grupo2' ? ['situacion', 'resultados', 'patrimonio', 'flujo', 'notas'] : ['situacion', 'resultados', 'notas']
}

export interface CuentaEstado {
  codigo: string
  nombre: string
  valor: number
}

export interface FilaEstado {
  codigo: string
  seccion: string
  nombre: string
  orden: number
  valor: number
  sin_clasificar: boolean
  cuentas: CuentaEstado[]
}

export interface FilaPatrimonio {
  codigo: string
  nombre: string
  orden: number
  inicial: number
  movimiento: number
  final: number
}

export interface FilaFlujo {
  codigo: string
  nombre: string
  valor: number
}

export interface PeriodoEstados {
  desde: string
  hasta: string
  situacion: { filas: FilaEstado[]; activo: number; pasivo: number; patrimonio: number; cuadra: boolean }
  resultados: {
    filas: FilaEstado[]
    ingresos: number
    costos: number
    utilidad_bruta: number
    gastos: number
    utilidad_operacional: number
    otros: number
    antes_de_impuestos: number
    impuestos: number
    resultado: number
  }
  patrimonio: { filas: FilaPatrimonio[]; inicial: number; movimiento: number; final: number }
  flujo: {
    operacion: FilaFlujo[]
    inversion: FilaFlujo[]
    financiacion: FilaFlujo[]
    total_operacion: number
    total_inversion: number
    total_financiacion: number
    efectivo_inicial: number
    efectivo_final: number
    variacion: number
    concilia: boolean
  }
}

export type UsoEquipo = 'planta' | 'administracion'

export const NOMBRE_USO: Record<UsoEquipo, string> = {
  planta: 'Producción',
  administracion: 'Administración y ventas',
}

export interface EquipoNotas {
  descripcion: string
  costo: number
  vida_util_meses: number | null
  uso: UsoEquipo | null
  valor_residual: number
}

export interface InformeEstados {
  anio: number
  mes: number
  marco: MarcoContable
  estado_contabilidad: 'practica' | 'oficial'
  fecha_inicio: string
  anio_cerrado: boolean
  actual: PeriodoEstados
  /** Nulo cuando el año anterior es previo al inicio de la contabilidad. */
  anterior: PeriodoEstados | null
  nota_anterior: string | null
  /** Cuentas con movimiento que cayeron en un renglón «sin clasificar». */
  sin_clasificar: number
  notas: { formula_costo: 'peps'; metodo_depreciacion: 'linea_recta'; equipos: EquipoNotas[] }
}

/* ------------------------------ Año y año anterior ------------------------------ */

export type TipoRenglon = 'titulo' | 'fila' | 'cuenta' | 'subtotal' | 'total'

/** Un renglón listo para mostrar: el valor del periodo y el del año anterior. */
export interface RenglonComparado {
  tipo: TipoRenglon
  nombre: string
  /** Nulo en los títulos. */
  actual: number | null
  /** Nulo en los títulos y cuando no hay año anterior. */
  anterior: number | null
  aviso?: string
}

/** Los renglones «Otros…» de la situación financiera: donde cae una cuenta sin renglón propio. */
export const SIN_RENGLON_PROPIO = ['otros_activos', 'otros_pasivos', 'otro_patrimonio']

const titulo = (nombre: string): RenglonComparado => ({ tipo: 'titulo', nombre, actual: null, anterior: null })

/** Junta los renglones del periodo con los del anterior, por código, en el orden del estado. */
export function unirFilas(actual: FilaEstado[], anterior: FilaEstado[] | null) {
  const mapa = new Map<string, { fila: FilaEstado; actual: number; anterior: number | null; cuentas: Map<string, { nombre: string; actual: number; anterior: number | null }> }>()
  const sinAnterior = anterior === null
  const poner = (f: FilaEstado, lado: 'actual' | 'anterior') => {
    let e = mapa.get(f.codigo)
    if (!e) {
      e = { fila: f, actual: 0, anterior: sinAnterior ? null : 0, cuentas: new Map() }
      mapa.set(f.codigo, e)
    }
    e[lado] = f.valor
    for (const c of f.cuentas) {
      const cuenta = e.cuentas.get(c.codigo) ?? { nombre: c.nombre, actual: 0, anterior: sinAnterior ? null : 0 }
      cuenta[lado] = c.valor
      e.cuentas.set(c.codigo, cuenta)
    }
  }
  actual.forEach((f) => poner(f, 'actual'))
  anterior?.forEach((f) => poner(f, 'anterior'))
  return [...mapa.values()]
    .sort((a, b) => a.fila.orden - b.fila.orden)
    .map((e) => ({
      codigo: e.fila.codigo,
      seccion: e.fila.seccion,
      nombre: e.fila.nombre,
      sin_clasificar: e.fila.sin_clasificar,
      actual: e.actual,
      anterior: e.anterior,
      cuentas: [...e.cuentas.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([codigo, c]) => ({ codigo, nombre: c.nombre, actual: c.actual, anterior: c.anterior })),
    }))
}

function renglonesDeSeccion(filas: ReturnType<typeof unirFilas>, secciones: string[], conCuentas: boolean): RenglonComparado[] {
  return filas
    .filter((f) => secciones.includes(f.seccion))
    .flatMap((f): RenglonComparado[] => [
      {
        tipo: 'fila',
        nombre: f.nombre,
        actual: f.actual,
        anterior: f.anterior,
        ...(SIN_RENGLON_PROPIO.includes(f.codigo) ? { aviso: 'Cuentas sin renglón propio: asígnales uno en Configuración.' } : {}),
      },
      ...(conCuentas && f.cuentas.length > 1
        ? f.cuentas.map((c): RenglonComparado => ({ tipo: 'cuenta', nombre: `${c.codigo} ${c.nombre}`, actual: c.actual, anterior: c.anterior }))
        : []),
    ])
}

const suma = (renglones: RenglonComparado[], lado: 'actual' | 'anterior') =>
  renglones.filter((r) => r.tipo === 'fila').reduce((s, r) => s + (r[lado] ?? 0), 0)

function grupo(nombre: string, total: string, renglones: RenglonComparado[], hayAnterior: boolean): RenglonComparado[] {
  if (renglones.length === 0) return []
  return [
    titulo(nombre),
    ...renglones,
    { tipo: 'subtotal', nombre: total, actual: suma(renglones, 'actual'), anterior: hayAnterior ? suma(renglones, 'anterior') : null },
  ]
}

/** Estado de situación financiera: activo, pasivo y patrimonio, con el año anterior al lado. */
export function renglonesSituacion(i: InformeEstados, conCuentas = false): RenglonComparado[] {
  const filas = unirFilas(i.actual.situacion.filas, i.anterior?.situacion.filas ?? null)
  const hay = i.anterior !== null
  const a = i.actual.situacion
  const b = i.anterior?.situacion ?? null
  return [
    ...grupo('Activo corriente', 'Total activo corriente', renglonesDeSeccion(filas, ['activo_corriente'], conCuentas), hay),
    ...grupo('Activo no corriente', 'Total activo no corriente', renglonesDeSeccion(filas, ['activo_no_corriente'], conCuentas), hay),
    { tipo: 'total', nombre: 'Total activo', actual: a.activo, anterior: b?.activo ?? null },
    ...grupo('Pasivo corriente', 'Total pasivo corriente', renglonesDeSeccion(filas, ['pasivo_corriente'], conCuentas), hay),
    ...grupo('Pasivo no corriente', 'Total pasivo no corriente', renglonesDeSeccion(filas, ['pasivo_no_corriente'], conCuentas), hay),
    { tipo: 'total', nombre: 'Total pasivo', actual: a.pasivo, anterior: b?.pasivo ?? null },
    ...grupo('Patrimonio', 'Total patrimonio', renglonesDeSeccion(filas, ['patrimonio'], conCuentas), hay),
    { tipo: 'total', nombre: 'Total pasivo y patrimonio', actual: a.pasivo + a.patrimonio, anterior: b ? b.pasivo + b.patrimonio : null },
  ]
}

/** Estado de resultados: de los ingresos al resultado del periodo. Los costos y gastos van en negativo. */
export function renglonesResultados(i: InformeEstados, conCuentas = false): RenglonComparado[] {
  const filas = unirFilas(i.actual.resultados.filas, i.anterior?.resultados.filas ?? null)
  const a = i.actual.resultados
  const b = i.anterior?.resultados ?? null
  const paso = (nombre: string, clave: 'utilidad_bruta' | 'utilidad_operacional' | 'antes_de_impuestos', tipo: TipoRenglon = 'subtotal'): RenglonComparado => ({
    tipo,
    nombre,
    actual: a[clave],
    anterior: b ? b[clave] : null,
  })
  return [
    ...renglonesDeSeccion(filas, ['ingresos'], conCuentas),
    ...renglonesDeSeccion(filas, ['costos'], conCuentas),
    paso('Utilidad bruta', 'utilidad_bruta'),
    ...renglonesDeSeccion(filas, ['gastos'], conCuentas),
    paso('Utilidad de la operación', 'utilidad_operacional'),
    ...renglonesDeSeccion(filas, ['otros'], conCuentas),
    paso('Utilidad antes de impuestos', 'antes_de_impuestos'),
    ...renglonesDeSeccion(filas, ['impuestos'], conCuentas),
    { tipo: 'total', nombre: a.resultado < 0 ? 'Pérdida del periodo' : 'Utilidad del periodo', actual: a.resultado, anterior: b ? b.resultado : null },
  ]
}

/** Flujos de efectivo (método indirecto) de un periodo. */
export function renglonesFlujo(i: InformeEstados): RenglonComparado[] {
  const a = i.actual.flujo
  const b = i.anterior?.flujo ?? null
  const hay = b !== null
  const seccion = (clave: 'operacion' | 'inversion' | 'financiacion', nombre: string, total: string): RenglonComparado[] => {
    const codigos = [...new Set([...a[clave], ...(b?.[clave] ?? [])].map((f) => f.codigo))]
    if (codigos.length === 0) return []
    const valor = (filas: FilaFlujo[] | undefined, codigo: string) => filas?.find((f) => f.codigo === codigo)?.valor ?? 0
    return [
      titulo(nombre),
      ...codigos.map((codigo): RenglonComparado => ({
        tipo: 'fila',
        nombre: [...a[clave], ...(b?.[clave] ?? [])].find((f) => f.codigo === codigo)!.nombre,
        actual: valor(a[clave], codigo),
        anterior: hay ? valor(b[clave], codigo) : null,
      })),
      { tipo: 'subtotal', nombre: total, actual: a[`total_${clave}`], anterior: hay ? b[`total_${clave}`] : null },
    ]
  }
  return [
    ...seccion('operacion', 'Actividades de operación', 'Efectivo de la operación'),
    ...seccion('inversion', 'Actividades de inversión', 'Efectivo de la inversión'),
    ...seccion('financiacion', 'Actividades de financiación', 'Efectivo de la financiación'),
    { tipo: 'subtotal', nombre: 'Aumento o disminución del efectivo', actual: a.variacion, anterior: hay ? b.variacion : null },
    { tipo: 'fila', nombre: 'Efectivo al comienzo', actual: a.efectivo_inicial, anterior: hay ? b.efectivo_inicial : null },
    { tipo: 'total', nombre: 'Efectivo al final', actual: a.efectivo_final, anterior: hay ? b.efectivo_final : null },
  ]
}

/** "Al 31 de diciembre de 2027" o "Del 1 de enero al 30 de junio de 2027". */
export function tituloPeriodo(estado: EstadoFinanciero, p: Pick<PeriodoEstados, 'desde' | 'hasta'>): string {
  const largo = (f: string) => formatoFecha(f, 'larga').replace(/^[^,]+,\s*/, '')
  return estado === 'situacion' ? `Al ${largo(p.hasta)}` : `Del ${largo(p.desde).replace(/ de \d{4}$/, '')} al ${largo(p.hasta)}`
}

/* ----------------------------------- Archivos ----------------------------------- */

const valorCSV = (r: RenglonComparado, lado: 'actual' | 'anterior') => (r.tipo === 'titulo' ? '' : numeroExcel(r[lado]))

function csvComparado(i: InformeEstados, renglones: RenglonComparado[]): string {
  const filas = renglones.map((r) => [r.tipo === 'cuenta' ? `    ${r.nombre}` : r.nombre, valorCSV(r, 'actual'), ...(i.anterior ? [valorCSV(r, 'anterior')] : [])])
  if (!i.anterior && i.nota_anterior) filas.push([i.nota_anterior, ''])
  return tablaCSV(['Renglón', String(i.anio), ...(i.anterior ? [String(i.anio - 1)] : [])], filas)
}

/** El archivo de un estado, con las cuentas de cada renglón. */
export function csvEstado(estado: Exclude<EstadoFinanciero, 'notas'>, i: InformeEstados): string {
  if (estado === 'situacion') return csvComparado(i, renglonesSituacion(i, true))
  if (estado === 'resultados') return csvComparado(i, renglonesResultados(i, true))
  if (estado === 'flujo') return csvComparado(i, renglonesFlujo(i))
  const tabla = (anio: number, p: PeriodoEstados) => [
    ...p.patrimonio.filas.map((f) => [anio, f.nombre, numeroExcel(f.inicial), numeroExcel(f.movimiento), numeroExcel(f.final)]),
    [anio, 'Total patrimonio', numeroExcel(p.patrimonio.inicial), numeroExcel(p.patrimonio.movimiento), numeroExcel(p.patrimonio.final)],
  ]
  return tablaCSV(
    ['Año', 'Renglón', 'Saldo inicial', 'Movimiento del periodo', 'Saldo final'],
    [...tabla(i.anio, i.actual), ...(i.anterior ? tabla(i.anio - 1, i.anterior) : [])],
  )
}

/** "estado-de-resultados-2027-06.csv" */
export function nombreArchivoEstado(estado: EstadoFinanciero, i: Pick<InformeEstados, 'anio' | 'mes'>): string {
  const nombres: Record<EstadoFinanciero, string> = {
    situacion: 'situacion-financiera',
    resultados: 'estado-de-resultados',
    patrimonio: 'cambios-en-el-patrimonio',
    flujo: 'flujos-de-efectivo',
    notas: 'notas',
  }
  return `${nombres[estado]}-${i.anio}-${String(i.mes).padStart(2, '0')}.${estado === 'notas' ? 'txt' : 'csv'}`
}

/* ------------------------------------ Notas ------------------------------------ */

export interface SeccionNotas {
  titulo: string
  parrafos: string[]
}

const TEXTO_MARCO: Record<MarcoContable, string> = {
  por_definir:
    'El marco contable (Grupo 2 o Grupo 3) está por definir con quien lleva la contabilidad. Mientras tanto se presentan los estados comunes a los dos grupos.',
  grupo3:
    'Los estados se preparan con la norma de información financiera para microempresas (Grupo 3; Decreto 2420 de 2015, anexo 3).',
  grupo2:
    'Los estados se preparan con la NIIF para las PYMES (Grupo 2; Decreto 2420 de 2015, anexo 2), e incluyen el estado de cambios en el patrimonio y el de flujos de efectivo.',
}

/** "60 meses (5 años)" */
export function textoVidaUtil(meses: number | null): string {
  if (meses === null) return 'vida útil por definir'
  const anios = meses / 12
  if (meses < 12 || !Number.isInteger(anios)) return `${meses} ${meses === 1 ? 'mes' : 'meses'}`
  return `${meses} meses (${anios} ${anios === 1 ? 'año' : 'años'})`
}

/**
 * Plantilla de notas con las políticas que la app aplica hoy: marco, fórmula de
 * costo, vidas útiles. Es un punto de partida para quien firma los estados.
 */
export function notasEstados(
  i: InformeEstados,
  negocio: { nombre: string; nit: string | null; ciudad: string | null } | null,
): SeccionNotas[] {
  const quien = [negocio?.nombre ?? 'La empresa', negocio?.nit ? `NIT ${negocio.nit}` : null, negocio?.ciudad].filter(Boolean).join(', ')
  const equipos = i.notas.equipos
  return [
    {
      titulo: '1. Quién informa',
      parrafos: [
        `${quien}. Estos estados van del 1 de enero al cierre de ${nombreMes(i.anio, i.mes)}, en pesos colombianos.`,
        ...(i.estado_contabilidad === 'practica'
          ? ['La contabilidad está en práctica: estas cifras son de ensayo y no son los estados oficiales de la empresa.']
          : []),
        ...(i.nota_anterior ? [i.nota_anterior] : []),
      ],
    },
    {
      titulo: '2. Marco contable y bases de preparación',
      parrafos: [
        TEXTO_MARCO[i.marco],
        'Se lleva contabilidad de causación: cada hecho se registra cuando ocurre, no cuando se paga o se cobra.',
      ],
    },
    {
      titulo: '3. Inventarios',
      parrafos: [
        'Los ingredientes, los empaques y el producto terminado se miden al costo. La fórmula de costo es «primeras en entrar, primeras en salir» (PEPS): lo que sale del inventario toma el costo de la compra o de la producción más antigua.',
        'El costo del producto terminado suma los ingredientes y empaques usados, los procesos que se pagan a terceros y los costos indirectos que se hayan configurado.',
      ],
    },
    {
      titulo: '4. Propiedades, planta y equipo',
      parrafos: [
        'Los equipos se llevan al costo menos la depreciación acumulada (modelo del costo). Se deprecian en línea recta, por meses completos, durante su vida útil; la depreciación se registra al cerrar cada mes.',
        ...(equipos.length === 0
          ? ['A la fecha no hay equipos registrados.']
          : equipos.map(
              (e) =>
                `${e.descripcion}: costo ${formatoPesos(e.costo)}, ${textoVidaUtil(e.vida_util_meses)}` +
                (e.uso ? `, uso en ${NOMBRE_USO[e.uso].toLowerCase()}` : '') +
                (e.vida_util_meses === null ? ' (todavía no se deprecia)' : e.valor_residual > 0 ? `, valor final ${formatoPesos(e.valor_residual)}` : '') +
                '.',
            )),
      ],
    },
    {
      titulo: '5. Ingresos',
      parrafos: [
        'Los ingresos se reconocen cuando se entrega el pedido o cuando se hace la venta en la feria, sin los impuestos que van dentro del precio.',
      ],
    },
    {
      titulo: '6. Impuestos',
      parrafos: [
        'Las retenciones, el IVA y los demás impuestos de la venta se registran en cuentas por pagar, separados de los ingresos. El impuesto de renta del año se estima al cierre con la tarifa confirmada por quien lleva la contabilidad.',
      ],
    },
    {
      titulo: 'Antes de firmar',
      parrafos: [
        'Esta es una plantilla hecha con lo que la app aplica hoy. Revísala y complétala con quien lleva la contabilidad: hechos posteriores al cierre, compromisos, y lo que la norma pida según el marco elegido.',
      ],
    },
  ]
}

export function textoNotas(secciones: SeccionNotas[]): string {
  return secciones.map((s) => [s.titulo, ...s.parrafos].join('\r\n')).join('\r\n\r\n') + '\r\n'
}

/* ------------------------------------ Cierre ------------------------------------ */

export interface RevisionCierre {
  anio: number
  mes: number
  estado: 'abierto' | 'cerrado' | 'sin_movimientos'
  mes_en_curso: boolean
  por_contabilizar: number
  anteriores_abiertos: number
  anio_cerrado: boolean
  depreciacion: { total: number; equipos: { id: number; descripcion: string; uso: UsoEquipo; valor: number }[] }
  equipos_sin_datos: { id: number; descripcion: string }[]
  /** Bancos sin una conciliación cerrada que llegue al fin del mes. Avisa, no bloquea. */
  bancos_sin_conciliar: { id: number; nombre: string; conciliado_hasta: string | null }[]
  /** Con la facturación electrónica encendida: ventas del mes sin su documento aceptado. Bloquea. */
  ventas_sin_factura?: number
  /** Documentos aceptados cuya venta o compra ya no está o cambió. Bloquea. */
  facturas_sin_venta?: number
}

export interface RevisionAnio {
  anio: number
  terminado: boolean
  cerrado: boolean
  cerrado_en: string | null
  meses_abiertos: number
  por_contabilizar: number
  anio_anterior_abierto: number | null
  posterior_cerrado: boolean
  antes_de_impuestos: number
  impuestos: number
  resultado: number
  regimen_empresa: 'por_definir' | 'ordinario' | 'simple'
  tarifa_renta: number | null
  tarifa_renta_confirmada: boolean
  provision: { id: number; base: number; tarifa: number; valor: number } | null
  cuentas_inactivas: string[]
}

/** Lo que impide cerrar el mes. Vacío: se puede cerrar. */
export function bloqueosCierreMes(r: RevisionCierre): string[] {
  return [
    ...(r.por_contabilizar > 0
      ? [r.por_contabilizar === 1 ? 'Hay un registro por contabilizar.' : `Hay ${r.por_contabilizar} registros por contabilizar.`]
      : []),
    ...(r.anteriores_abiertos > 0 ? ['Hay meses anteriores sin cerrar: se cierran en orden.'] : []),
    ...((r.ventas_sin_factura ?? 0) > 0
      ? [r.ventas_sin_factura === 1 ? 'Hay una venta del mes sin su factura.' : `Hay ${r.ventas_sin_factura} ventas del mes sin su factura.`]
      : []),
    ...((r.facturas_sin_venta ?? 0) > 0
      ? [
          r.facturas_sin_venta === 1
            ? 'Hay un documento electrónico sin su venta o su compra.'
            : `Hay ${r.facturas_sin_venta} documentos electrónicos sin su venta o su compra.`,
        ]
      : []),
  ]
}

/** Lo que impide cerrar el año. Vacío: se puede cerrar. */
export function bloqueosCierreAnio(r: RevisionAnio): string[] {
  return [
    ...(!r.terminado ? [`El año ${r.anio} todavía no termina.`] : []),
    ...(r.anio_anterior_abierto !== null ? [`Primero se cierra el año ${r.anio_anterior_abierto}.`] : []),
    ...(r.meses_abiertos > 0 ? [r.meses_abiertos === 1 ? 'Queda un mes sin cerrar.' : `Quedan ${r.meses_abiertos} meses sin cerrar.`] : []),
    ...(r.por_contabilizar > 0
      ? [r.por_contabilizar === 1 ? 'Hay un registro por contabilizar.' : `Hay ${r.por_contabilizar} registros por contabilizar.`]
      : []),
    ...r.cuentas_inactivas.map((c) => `La cuenta ${c} tiene saldo y está desactivada: actívala para poder cerrarla.`),
  ]
}

/** Por qué no se puede registrar la provisión de renta. Nulo: se puede. */
export function bloqueoProvision(r: RevisionAnio): string | null {
  if (r.cerrado) return 'El año ya está cerrado.'
  if (!r.terminado) return `Se registra cuando termine el año ${r.anio}.`
  if (r.regimen_empresa === 'por_definir') return 'Falta definir el régimen de la empresa en Configuración › Impuestos.'
  if (r.regimen_empresa === 'simple') return 'En el régimen SIMPLE el impuesto no se provisiona así: consúltalo con quien lleva la contabilidad.'
  if (r.tarifa_renta === null || !r.tarifa_renta_confirmada) return 'Falta confirmar la tarifa de renta en Configuración › Impuestos.'
  return null
}

/** El impuesto que da una utilidad con la tarifa, a dos decimales (igual que la base). */
export function provisionRenta(base: number, tarifa: number): number {
  return Math.round(base * tarifa) / 100
}

/* ------------------------------------ Equipos ------------------------------------ */

/** Lo que falta por depreciar de un equipo. */
export function porDepreciar(e: { costo: number; valor_residual: number; depreciado: number }): number {
  return Math.max(0, Math.round((e.costo - e.valor_residual - e.depreciado) * 100) / 100)
}
