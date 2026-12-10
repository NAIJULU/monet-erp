// Conciliación bancaria: lo que entrega la base, los motivos con que se
// clasifica lo que no tiene origen y el informe.
import { numeroExcel, tablaCSV } from './contabilidad'

const redondear = (n: number) => Math.round(n * 100) / 100

// -----------------------------------------------------------------------------
// La conciliación, como la entrega la base
// -----------------------------------------------------------------------------
export type MotivoBanco = 'gasto_bancario' | 'gmf' | 'intereses' | 'consignacion' | 'retiro' | 'cobro_pedido' | 'otro'

export interface ExtractoBancario {
  id: number
  cuenta_tesoreria_id: number
  desde: string
  hasta: string
  saldo_inicial: number
  saldo_final: number
  archivo_nombre: string | null
  estado: 'abierta' | 'cerrada'
  cerrada_en: string | null
}

export interface PartidaConciliacion {
  id: number
  comprobante_linea_id: number
  comprobante_id: number | null
  comprobante: string | null
  fecha: string | null
  descripcion: string | null
  valor: number
  automatico: boolean
  clasificacion_id: number | null
}

export interface ClasificacionBanco {
  id: number
  motivo: MotivoBanco
  valor: number
  fecha: string
  nota: string | null
  registro_tabla: string | null
  registro_id: number | null
}

export interface LineaBanco {
  id: number
  orden: number
  tipo: 'movimiento' | 'saldo_inicial'
  fecha: string
  descripcion: string
  referencia: string | null
  valor: number
  pendiente: number
  estado: 'emparejada' | 'sin_origen' | 'parcial'
  partidas: PartidaConciliacion[]
  clasificaciones: ClasificacionBanco[]
}

export interface MovimientoLibros {
  id: number
  comprobante_id: number
  comprobante: string
  fecha: string
  descripcion: string
  valor: number
  origen_tabla: string | null
  origen_id: number | null
  /** Registrado después de la fecha de corte del extracto. */
  posterior?: boolean
}

export interface ResumenConciliacion {
  fecha_corte: string
  saldo_extracto: number
  saldo_libros: number
  en_libros_no_banco: { total: number; partidas: MovimientoLibros[] }
  en_banco_posterior: { total: number; partidas: MovimientoLibros[] }
  por_explicar: number
  lineas_por_explicar: number
  diferencia: number
}

export interface Conciliacion {
  extracto: ExtractoBancario & { cuenta: string; es_ultimo: boolean }
  tolerancia_dias: number
  lineas: LineaBanco[]
  libros: MovimientoLibros[]
  resumen: ResumenConciliacion
}

export interface PedidoPorCobrar {
  pedido_id: number
  cliente: string
  fecha: string
  total: number
  pagado: number
  saldo: number
}

/** Los motivos con que se clasifica lo que no tiene origen. `evento` es el hecho de la matriz. */
export const MOTIVOS_BANCO: { codigo: MotivoBanco; nombre: string; ayuda: string; sentido: 'entra' | 'sale' | 'ambos'; evento?: string }[] = [
  { codigo: 'gasto_bancario', nombre: 'Gasto o comisión del banco', ayuda: 'Cuota de manejo, comisiones, chequeras.', sentido: 'sale', evento: 'gasto_bancario' },
  { codigo: 'gmf', nombre: 'Impuesto 4×1000', ayuda: 'El gravamen a los movimientos financieros.', sentido: 'sale', evento: 'gmf' },
  { codigo: 'intereses', nombre: 'Intereses que pagó el banco', ayuda: 'Rendimientos de la cuenta.', sentido: 'entra', evento: 'rendimiento_bancario' },
  { codigo: 'consignacion', nombre: 'Consignación de la caja', ayuda: 'Plata de la caja que se llevó al banco.', sentido: 'entra' },
  { codigo: 'retiro', nombre: 'Retiro para la caja', ayuda: 'Plata que se sacó del banco para la caja.', sentido: 'sale' },
  { codigo: 'cobro_pedido', nombre: 'Pago de un cliente', ayuda: 'Un cliente pagó un pedido por transferencia.', sentido: 'entra' },
  { codigo: 'otro', nombre: 'Otro', ayuda: 'Se elige la cuenta contable.', sentido: 'ambos', evento: 'otro_bancario' },
]

export const NOMBRE_MOTIVO = Object.fromEntries(MOTIVOS_BANCO.map((m) => [m.codigo, m.nombre])) as Record<MotivoBanco, string>

/** Los motivos que sirven para lo que le falta por explicar a una línea. */
export function motivosPara(linea: Pick<LineaBanco, 'pendiente' | 'tipo'>) {
  if (linea.tipo === 'saldo_inicial') return MOTIVOS_BANCO.filter((m) => m.codigo === 'otro')
  return MOTIVOS_BANCO.filter((m) => m.sentido === 'ambos' || (m.sentido === 'entra') === linea.pendiente > 0)
}

const dias = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000

/**
 * Los movimientos de los libros que podrían explicar una línea del banco: los
 * de lo mismo que falta primero, después los más cercanos en fecha.
 */
export function candidatos(linea: Pick<LineaBanco, 'pendiente' | 'fecha'>, libros: MovimientoLibros[]): MovimientoLibros[] {
  return libros
    .filter((m) => m.valor > 0 === linea.pendiente > 0)
    .sort((a, b) => {
      const exactoA = a.valor === linea.pendiente ? 0 : 1
      const exactoB = b.valor === linea.pendiente ? 0 : 1
      return exactoA - exactoB || dias(a.fecha, linea.fecha) - dias(b.fecha, linea.fecha) || a.id - b.id
    })
}

export interface RenglonResumen {
  clave: 'extracto' | 'libros' | 'no_banco' | 'posterior' | 'conciliado' | 'diferencia'
  nombre: string
  valor: number
  /** Las partidas que explican el renglón. */
  partidas: MovimientoLibros[]
}

/**
 * El informe de la conciliación:
 *   saldo en libros − lo que está en libros y no en el banco
 *   + lo que el banco ya trae y se registró después del corte = saldo del extracto.
 */
export function resumenConciliacion(r: ResumenConciliacion): { renglones: RenglonResumen[]; conciliado: number; diferencia: number; cuadra: boolean } {
  const conciliado = redondear(r.saldo_libros - r.en_libros_no_banco.total + r.en_banco_posterior.total)
  const diferencia = redondear(r.saldo_extracto - conciliado)
  return {
    renglones: [
      { clave: 'libros', nombre: 'Saldo en los libros', valor: r.saldo_libros, partidas: [] },
      { clave: 'no_banco', nombre: 'Menos: registrado en los libros que el banco aún no trae', valor: 0 - r.en_libros_no_banco.total, partidas: r.en_libros_no_banco.partidas },
      { clave: 'posterior', nombre: 'Más: lo que el banco ya trae y se registró después del corte', valor: r.en_banco_posterior.total, partidas: r.en_banco_posterior.partidas },
      { clave: 'conciliado', nombre: 'Saldo conciliado', valor: conciliado, partidas: [] },
      { clave: 'extracto', nombre: 'Saldo según el extracto', valor: r.saldo_extracto, partidas: [] },
      { clave: 'diferencia', nombre: 'Diferencia', valor: diferencia, partidas: [] },
    ],
    conciliado,
    diferencia,
    cuadra: diferencia === 0 && r.lineas_por_explicar === 0,
  }
}

/** El informe para Excel: el resumen, sus partidas y cada línea del banco con lo que la explica. */
export function csvConciliacion(c: Conciliacion): string {
  const { renglones } = resumenConciliacion(c.resumen)
  const filas: (string | number | null)[][] = [
    ['Cuenta', c.extracto.cuenta, '', '', ''],
    ['Periodo', `${c.extracto.desde} a ${c.extracto.hasta}`, '', '', ''],
    ['Estado', c.extracto.estado === 'cerrada' ? 'Cerrada' : 'Abierta', '', '', ''],
    ['', '', '', '', ''],
  ]
  for (const r of renglones) {
    filas.push([r.nombre, '', '', '', numeroExcel(r.valor)])
    for (const p of r.partidas) filas.push(['', p.fecha, p.comprobante, p.descripcion, numeroExcel(r.clave === 'no_banco' ? -p.valor : p.valor)])
  }
  filas.push(['', '', '', '', ''], ['Movimientos del banco', '', '', '', ''])
  for (const l of c.lineas) {
    filas.push([
      l.estado === 'emparejada' ? 'Explicado' : l.estado === 'parcial' ? 'Falta una parte' : 'Sin origen',
      l.fecha,
      l.partidas.map((p) => p.comprobante).filter(Boolean).join(' '),
      l.descripcion,
      numeroExcel(l.valor),
    ])
  }
  return tablaCSV(['Concepto', 'Fecha', 'Comprobante', 'Descripción', 'Valor'], filas)
}
