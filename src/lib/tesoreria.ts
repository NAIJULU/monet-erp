// Caja y bancos: saldos, consignaciones y conteo de caja.
// Los saldos salen de la contabilidad; aquí solo se presentan en palabras de la operación.
import { tablaCSV } from './contabilidad'
import { formatoPesos } from './formato'

export type TipoTesoreria = 'caja' | 'banco' | 'billetera'

export interface SaldoTesoreria {
  id: number
  nombre: string
  tipo: TipoTesoreria
  activo: boolean
  saldo: number
  /** Lo que había antes del corte (hoy menos los días permitidos). */
  saldo_corte: number
  /** Lo que ha salido desde el corte. */
  salidas_despues_corte: number
}

export interface MovimientoTesoreria {
  /** null en la primera fila ("Saldo anterior"). */
  fecha: string | null
  descripcion: string
  entra: number | null
  sale: number | null
  saldo: number
  origen_tabla: string | null
  origen_id: number | null
  comprobante_id: number | null
  comprobante: string | null
  puede_abrir: boolean
}

export interface Traslado {
  id: number
  fecha: string
  origen_id: number
  destino_id: number
  valor: number
  nota: string | null
  soporte_path: string | null
  creado_por: string | null
  creado_en: string
}

export interface Arqueo {
  id: number
  cuenta_tesoreria_id: number
  evento_id: number | null
  fecha: string
  base: number
  esperado: number
  contado: number
  diferencia: number
  nota: string | null
  creado_en: string
}

export interface EfectivoEvento {
  cuenta_tesoreria_id: number | null
  ventas: number
  gastos: number
  esperado: number
  hubo: boolean
}

export const NOMBRE_TIPO_TESORERIA: Record<TipoTesoreria, string> = {
  caja: 'Efectivo',
  banco: 'Banco',
  billetera: 'Billetera digital',
}

const redondear = (n: number) => Math.round(n * 100) / 100

/**
 * Efectivo que lleva guardado más días de los permitidos.
 * Lo que había antes del corte, menos lo que ha salido desde entonces (lo más
 * viejo sale primero), menos el fondo que siempre se deja en la caja.
 */
export function efectivoPorConsignar(d: { saldoCorte: number; salidasDespues: number; fondo: number }): number {
  return Math.max(0, redondear(d.saldoCorte - d.salidasDespues - d.fondo))
}

/** Lo contado menos la base con la que se empezó y menos lo que debía haber. */
export function diferenciaArqueo(contado: number, esperado: number, base = 0): number {
  return redondear(contado - base - esperado)
}

export type ResultadoArqueo = 'cuadra' | 'sobra' | 'falta'

export function resultadoArqueo(diferencia: number): ResultadoArqueo {
  return diferencia === 0 ? 'cuadra' : diferencia > 0 ? 'sobra' : 'falta'
}

/** "Cuadra", "Sobran $ 2.000" o "Faltan $ 7.000". */
export function textoDiferencia(diferencia: number): string {
  const r = resultadoArqueo(diferencia)
  if (r === 'cuadra') return 'Cuadra'
  return `${r === 'sobra' ? 'Sobran' : 'Faltan'} ${formatoPesos(Math.abs(diferencia))}`
}

/** "Consignación" cuando la plata sale de una caja hacia un banco; si no, "Traslado". */
export function nombreTraslado(origen: TipoTesoreria | undefined, destino: TipoTesoreria | undefined): string {
  return origen === 'caja' && destino !== 'caja' ? 'Consignación' : origen !== 'caja' && destino === 'caja' ? 'Retiro para la caja' : 'Traslado'
}

export function csvMovimientosTesoreria(filas: MovimientoTesoreria[]): string {
  return tablaCSV(
    ['Fecha', 'Descripción', 'Entra', 'Sale', 'Saldo', 'Comprobante'],
    filas.map((f) => [f.fecha, f.descripcion, f.entra, f.sale, f.saldo, f.comprobante]),
  )
}
