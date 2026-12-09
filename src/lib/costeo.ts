// Inventario valorizado por capas (PEPS). El cálculo vive en la base de datos:
// aquí solo están los tipos de lo que devuelve y los textos con que se muestra.
import { tablaCSV } from './contabilidad'
import { formatoCosto, formatoFecha, formatoNumero } from './formato'
import type { Unidad } from './tipos'

const ABREV: Record<Unidad, string> = { g: 'g', kg: 'kg', ml: 'ml', l: 'l', und: 'und' }

export interface ItemValorizado {
  tipo: 'insumo' | 'producto'
  id: number
  nombre: string
  /** ingrediente, empaque, otro o producto */
  clase: string
  unidad: Unidad
  cantidad: number
  valor: number
  /** Parte de lo que queda entró sin documento, al último costo conocido. */
  estimado: boolean
  /** Algún lote en existencia no incluye todo lo que dice su receta. */
  incompleto: boolean
  /** Se gastó más de lo que había entrado. */
  descubierto: boolean
}

export interface CuentaValorizada {
  cuenta_id: number
  codigo: string
  nombre: string
  /** Lo que valen las capas de esa cuenta. */
  capas: number
  /** El saldo de la cuenta en los libros. */
  libros: number
  /** Lo que había antes de empezar la contabilidad (no tiene asiento automático). */
  inicial: number
  /** libros − capas */
  diferencia: number
}

export interface InventarioValorizado {
  fecha: string
  inicio: string | null
  items: ItemValorizado[]
  cuentas: CuentaValorizada[]
  por_contabilizar: number
  sin_valorizar: number
}

export type OrigenCapa = 'compra' | 'produccion' | 'ajuste' | 'descubierto'

export interface CapaCosto {
  id: number
  fecha: string
  origen: OrigenCapa
  cantidad: number
  saldo: number
  costo_total: number
  costo_unitario: number | null
  estimado: boolean
  incompleto: boolean
  agotada_en: string | null
  proveedor: string | null
  compra_id: number | null
  produccion_id: number | null
}

export interface FilaKardex {
  fecha: string
  movimiento_id: number | null
  tipo: string
  motivo: string | null
  cantidad: number
  valor: number
  saldo_cantidad: number
  saldo_valor: number
}

export interface CostoRealProducto {
  presentacion_id: number
  /** Costo por unidad del último lote producido. */
  ultimo_costo: number | null
  ultimo_fecha: string | null
  ultimo_estimado: boolean
  ultimo_incompleto: boolean
  /** Costo por unidad de la capa que se está vendiendo (la más antigua con existencia). */
  en_uso_costo: number | null
  en_uso_fecha: string | null
  existencia_valor: number
}

const redondear = (n: number) => Math.round(n * 100) / 100

/** Totales del informe: cuánto vale el inventario y qué tan firme es ese número. */
export function resumenValorizado(inv: Pick<InventarioValorizado, 'items'>) {
  const con = inv.items.filter((i) => i.cantidad > 0)
  return {
    total: redondear(inv.items.reduce((s, i) => s + i.valor, 0)),
    insumos: redondear(inv.items.filter((i) => i.tipo === 'insumo').reduce((s, i) => s + i.valor, 0)),
    productos: redondear(inv.items.filter((i) => i.tipo === 'producto').reduce((s, i) => s + i.valor, 0)),
    estimados: inv.items.filter((i) => i.estimado || i.incompleto).length,
    descubiertos: inv.items.filter((i) => i.descubierto).length,
    sinCosto: con.filter((i) => i.valor === 0).length,
  }
}

export type EstadoCuadre = 'cuadra' | 'falta_inicial' | 'diferencia'

/**
 * Cómo está una cuenta de inventario frente a sus capas:
 * - cuadra: los libros dicen lo mismo que las capas.
 * - falta_inicial: la diferencia es justo lo que había antes de empezar; entra con el asiento de apertura.
 * - diferencia: hay algo más por revisar.
 */
export function estadoCuadre(c: Pick<CuentaValorizada, 'diferencia' | 'inicial'>): EstadoCuadre {
  if (redondear(c.diferencia) === 0) return 'cuadra'
  if (c.inicial !== 0 && redondear(c.diferencia + c.inicial) === 0) return 'falta_inicial'
  return 'diferencia'
}

/** Costo por unidad a partir de un total: null si no hay cantidad. */
export function costoPorUnidad(valor: number, cantidad: number): number | null {
  return cantidad > 0 ? valor / cantidad : null
}

/** La capa de la que se está gastando: la más antigua que aún tiene existencia. */
export function capaEnUso(capas: CapaCosto[]): CapaCosto | null {
  return (
    capas
      .filter((c) => c.origen !== 'descubierto' && c.saldo > 0)
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id)[0] ?? null
  )
}

const cantidadCon = (n: number, unidad: Unidad | null) => `${formatoNumero(n, 3)}${unidad ? ` ${ABREV[unidad]}` : ''}`

const ENTRADA: Record<OrigenCapa, string> = {
  compra: 'Comprado',
  produccion: 'Producido',
  ajuste: 'Entró sin compra',
  descubierto: 'Gastado sin existencias',
}

/**
 * Una capa en palabras: "$ 325 por und" y "Comprado el 3 de dic de 2026 a Lácteos · se acabó el 20 de dic de 2026".
 * `enUso` marca la capa de la que se está gastando.
 */
export function textoCapa(capa: CapaCosto, unidad: Unidad | null, enUso = false): { costo: string; detalle: string; aviso: string | null } {
  if (capa.origen === 'descubierto') {
    return {
      costo: 'Sin costo real todavía',
      detalle: `Se gastaron ${cantidadCon(-capa.saldo, unidad)} más de lo que había entrado`,
      aviso: 'Al registrar la compra se ajusta el costo.',
    }
  }
  const costo =
    capa.costo_unitario === null || capa.costo_total === 0
      ? 'Sin costo conocido'
      : `${capa.estimado ? '≈ ' : ''}${formatoCosto(capa.costo_unitario)}${unidad ? ` por ${ABREV[unidad]}` : ''}`
  const entrada = `${ENTRADA[capa.origen]} el ${formatoFecha(capa.fecha)}${capa.proveedor ? ` a ${capa.proveedor}` : ''}`
  const estado =
    capa.saldo <= 0
      ? `se acabó${capa.agotada_en ? ` el ${formatoFecha(capa.agotada_en)}` : ''}`
      : enUso
        ? `en uso · ${capa.saldo === capa.cantidad ? 'está completa' : `quedan ${cantidadCon(capa.saldo, unidad)}`}`
        : `sin tocar · ${cantidadCon(capa.saldo, unidad)}`
  const aviso = capa.incompleto
    ? 'El costo no incluye todo lo que dice la receta.'
    : capa.estimado
      ? capa.origen === 'produccion'
        ? 'Se hizo con insumos de costo estimado.'
        : 'Entró sin compra: se le puso el último costo conocido.'
      : null
  return { costo, detalle: `${entrada} · ${estado}`, aviso }
}

const NOMBRE_TIPO: Record<string, string> = {
  entrada: 'Entrada',
  produccion: 'Producción',
  consumo_produccion: 'Gastado en producción',
  venta: 'Venta',
  merma: 'Merma',
  ajuste: 'Ajuste',
  ajuste_costo: 'Ajuste de costo',
}

export function nombreTipoKardex(tipo: string): string {
  return NOMBRE_TIPO[tipo] ?? tipo
}

const numeroExcel = (n: number) => (Number.isInteger(n) ? String(n) : (Math.round(n * 10000) / 10000).toString().replace('.', ','))

const MARCA = (i: Pick<ItemValorizado, 'estimado' | 'incompleto' | 'descubierto'>) =>
  [i.descubierto ? 'Gastado sin existencias' : null, i.incompleto ? 'Costo incompleto' : null, i.estimado ? 'Costo estimado' : null]
    .filter(Boolean)
    .join(', ')

export function csvInventarioValorizado(inv: InventarioValorizado): string {
  return tablaCSV(
    ['Fecha', 'Tipo', 'Ítem', 'Unidad', 'Cantidad', 'Costo por unidad', 'Valor', 'Observación'],
    inv.items.map((i) => [
      inv.fecha,
      i.tipo === 'producto' ? 'Producto' : i.clase === 'empaque' ? 'Empaque' : 'Insumo',
      i.nombre,
      ABREV[i.unidad],
      numeroExcel(i.cantidad),
      numeroExcel(costoPorUnidad(i.valor, i.cantidad) ?? 0),
      numeroExcel(i.valor),
      MARCA(i),
    ]),
  )
}

export function csvKardex(filas: FilaKardex[]): string {
  return tablaCSV(
    ['Fecha', 'Movimiento', 'Detalle', 'Cantidad', 'Valor', 'Saldo en cantidad', 'Saldo en valor'],
    filas.map((f) => [
      f.fecha,
      nombreTipoKardex(f.tipo),
      f.motivo ?? '',
      numeroExcel(f.cantidad),
      numeroExcel(f.valor),
      numeroExcel(f.saldo_cantidad),
      numeroExcel(f.saldo_valor),
    ]),
  )
}
