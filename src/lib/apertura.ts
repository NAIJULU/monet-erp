import { formatoFecha, formatoPesos } from '@/lib/formato'

/** La apertura de un día, como la devuelve `apertura(fecha)`. */
export interface Apertura {
  fecha: string
  inicio: string
  estado_contabilidad: 'practica' | 'oficial'
  estado: EstadoApertura
  comprobante: { id: number; tipo: string; numero: number } | null
  nota: string | null
  actualizado_en: string | null
  tesoreria: { cuenta_tesoreria_id: number; nombre: string; valor: number | null }[]
  socios: { tercero_id: number; nombre: string; porcentaje: number }[]
  socios_disponibles: { id: number; nombre: string }[]
  valores: ValoresApertura
}

export type EstadoApertura = 'sin_preparar' | 'preparada' | 'registrada' | 'sin_registrar'

export interface ValoresApertura {
  inventario: { cuenta_id: number; codigo: string; nombre: string; valor: number }[]
  sin_costo: number
  estimados: number
  equipos: { id: number; descripcion: string; fecha_compra: string; costo: number; desgaste: number; cuenta_id: number }[]
}

const redondear = (n: number, decimales = 2) => {
  const f = 10 ** decimales
  return Math.round(n * f) / f
}

/** Lo que entra solo: inventario y equipos (su costo menos lo ya desgastado). */
export function valorAutomatico(v: ValoresApertura) {
  const inventario = redondear(v.inventario.reduce((s, i) => s + Math.max(0, i.valor), 0))
  const equipos = redondear(v.equipos.reduce((s, e) => s + e.costo - e.desgaste, 0))
  return { inventario, equipos }
}

/** Con cuánto arranca la empresa: el dinero escrito más lo que entra solo. */
export function totalApertura(dinero: (number | null)[], v: ValoresApertura): number {
  const { inventario, equipos } = valorAutomatico(v)
  return redondear(dinero.reduce<number>((s, d) => s + (d ?? 0), 0) + inventario + equipos)
}

export function sumaPorcentajes(porcentajes: (number | null)[]): number {
  return redondear(porcentajes.reduce<number>((s, p) => s + (p ?? 0), 0), 4)
}

/** Lo que aporta cada socio en pesos; al último le toca el redondeo (igual que la base de datos). */
export function repartirPesos(total: number, porcentajes: number[]): number[] {
  let repartido = 0
  return porcentajes.map((p, i) => {
    const v = i === porcentajes.length - 1 ? redondear(total - repartido) : redondear((total * p) / 100)
    repartido = redondear(repartido + v)
    return v
  })
}

/** Porcentajes iguales para n socios, con cuatro decimales; el último completa 100. */
export function partesIguales(n: number): number[] {
  if (n <= 0) return []
  const parte = Math.floor((100 / n) * 10000) / 10000
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? redondear(100 - parte * (n - 1), 4) : parte))
}

/** En qué va la apertura, en una frase. */
export function textoEstadoApertura(a: Pick<Apertura, 'estado' | 'fecha' | 'comprobante'>): string {
  switch (a.estado) {
    case 'sin_preparar':
      return 'Sin preparar'
    case 'preparada':
      return `Preparada para el ${formatoFecha(a.fecha)}: se registra sola al iniciar con esa fecha`
    case 'registrada':
      return `Registrada como ${a.comprobante!.tipo}-${a.comprobante!.numero} el ${formatoFecha(a.fecha)}`
    case 'sin_registrar':
      return 'Guardada, sin nada que registrar todavía'
  }
}

/** Lo que conviene revisar del inventario antes de guardar. */
export function avisosApertura(v: ValoresApertura): string[] {
  const r: string[] = []
  if (v.sin_costo > 0) {
    r.push(`${v.sin_costo === 1 ? 'Un producto o insumo contado no tiene' : `${v.sin_costo} productos o insumos contados no tienen`} costo: entra en $0. Ponle su costo de referencia en Inventario.`)
  }
  if (v.estimados > 0) {
    r.push(`${v.estimados === 1 ? 'Un producto o insumo entra' : `${v.estimados} productos o insumos entran`} con costo estimado (el último conocido), no de una factura.`)
  }
  return r
}

/** «Socia A aporta $ 600.000 (60 %)» */
export function fraseAporte(nombre: string, valor: number, porcentaje: number): string {
  return `${nombre} aporta ${formatoPesos(valor)} (${porcentaje.toLocaleString('es-CO', { maximumFractionDigits: 4 })} %)`
}
