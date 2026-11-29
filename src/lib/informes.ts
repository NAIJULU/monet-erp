// Cálculos de informes. Regla: lo que no tiene costo confirmado no se resta
// "a ojo": se excluye del margen y se informa cuánto quedó fuera.
import type { EstadoCosto } from './costos'

export interface FilaVenta {
  fecha: string
  canal: 'mayorista' | 'feria'
  pedido_id: number | null
  cliente_id: number | null
  cliente: string | null
  evento_id: number | null
  evento: string | null
  presentacion_id: number
  producto: string
  unidades: number
  total: number
  sin_precio: boolean
}

export function resumenVentas(filas: FilaVenta[]) {
  const suma = (fs: FilaVenta[]) => fs.reduce((s, f) => s + f.total, 0)
  return {
    total: suma(filas),
    unidades: filas.reduce((s, f) => s + f.unidades, 0),
    mayorista: suma(filas.filter((f) => f.canal === 'mayorista')),
    feria: suma(filas.filter((f) => f.canal === 'feria')),
    pedidos: new Set(filas.filter((f) => f.pedido_id !== null).map((f) => f.pedido_id)).size,
    lineasSinPrecio: filas.filter((f) => f.sin_precio).length,
  }
}

/** Todos los días entre dos fechas AAAA-MM-DD, inclusive. */
export function rangoDias(desde: string, hasta: string): string[] {
  const dias: string[] = []
  const d = new Date(`${desde}T12:00:00Z`)
  const fin = new Date(`${hasta}T12:00:00Z`)
  while (d <= fin && dias.length < 400) {
    dias.push(d.toISOString().slice(0, 10))
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return dias
}

export interface PuntoVentas {
  clave: string // AAAA-MM-DD o AAAA-MM
  mayorista: number
  feria: number
}

/** Ventas por día (o por mes si el rango pasa de 62 días), con ceros donde no hubo ventas. */
export function ventasPorPeriodo(filas: FilaVenta[], desde: string, hasta: string): { porMes: boolean; puntos: PuntoVentas[] } {
  const dias = rangoDias(desde, hasta)
  const porMes = dias.length > 62
  const claves = porMes ? [...new Set(dias.map((d) => d.slice(0, 7)))] : dias
  const mapa = new Map(claves.map((c) => [c, { clave: c, mayorista: 0, feria: 0 }]))
  for (const f of filas) {
    const p = mapa.get(porMes ? f.fecha.slice(0, 7) : f.fecha)
    if (p) p[f.canal] += f.total
  }
  return { porMes, puntos: [...mapa.values()] }
}

export interface FilaRanking {
  clave: string
  etiqueta: string
  total: number
  unidades: number
}

/** Agrupa y ordena de mayor a menor venta. */
export function ranking(filas: FilaVenta[], agrupar: (f: FilaVenta) => { clave: string; etiqueta: string } | null): FilaRanking[] {
  const mapa = new Map<string, FilaRanking>()
  for (const f of filas) {
    const g = agrupar(f)
    if (!g) continue
    const r = mapa.get(g.clave) ?? { ...g, total: 0, unidades: 0 }
    r.total += f.total
    r.unidades += f.unidades
    mapa.set(g.clave, r)
  }
  return [...mapa.values()].sort((a, b) => b.total - a.total || a.etiqueta.localeCompare(b.etiqueta))
}

export interface CostoProducto {
  costo: number | null
  estado: EstadoCosto
}

export interface FilaMargen {
  presentacion_id: number
  producto: string
  unidades: number
  ventas: number
  costoUnitario: number | null
  estado: EstadoCosto
  costoTotal: number | null
  margen: number | null
  porcentaje: number | null
}

export function margenPorProducto(filas: FilaVenta[], costos: Map<number, CostoProducto>) {
  const productos = ranking(filas, (f) => ({ clave: String(f.presentacion_id), etiqueta: f.producto }))
  const lineas: FilaMargen[] = productos.map((p) => {
    const c = costos.get(Number(p.clave)) ?? { costo: null, estado: 'sin_lineas' as const }
    const costoTotal = c.costo === null ? null : c.costo * p.unidades
    const margen = costoTotal === null ? null : p.total - costoTotal
    return {
      presentacion_id: Number(p.clave),
      producto: p.etiqueta,
      unidades: p.unidades,
      ventas: p.total,
      costoUnitario: c.costo,
      estado: c.estado,
      costoTotal,
      margen,
      porcentaje: margen === null || p.total === 0 ? null : margen / p.total,
    }
  })
  const conCosto = lineas.filter((l) => l.costoTotal !== null)
  return {
    lineas,
    ventasConCosto: conCosto.reduce((s, l) => s + l.ventas, 0),
    costoConocido: conCosto.reduce((s, l) => s + (l.costoTotal ?? 0), 0),
    margenConocido: conCosto.reduce((s, l) => s + (l.margen ?? 0), 0),
    unidadesSinCosto: lineas.filter((l) => l.costoTotal === null).reduce((s, l) => s + l.unidades, 0),
    ventasSinCosto: lineas.filter((l) => l.costoTotal === null).reduce((s, l) => s + l.ventas, 0),
    aproximado: conCosto.some((l) => l.estado === 'aproximado'),
  }
}

export interface ItemValorable {
  clave: string
  nombre: string
  existencia: number
  costoUnitario: number | null
}

/** Valor del inventario con lo que tiene costo; lo demás se cuenta aparte. */
export function valorInventario(items: ItemValorable[]) {
  const conExistencia = items.filter((i) => i.existencia > 0)
  const valorados = conExistencia.filter((i) => i.costoUnitario !== null)
  return {
    total: valorados.reduce((s, i) => s + i.existencia * (i.costoUnitario ?? 0), 0),
    valorados: valorados.length,
    sinCosto: conExistencia.length - valorados.length,
  }
}

/** Marcas "limpias" para un eje de 0 a max (≈4 divisiones). */
export function marcasEje(max: number, divisiones = 4): number[] {
  if (max <= 0) return [0]
  const bruto = max / divisiones
  const potencia = 10 ** Math.floor(Math.log10(bruto))
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * potencia).find((p) => p >= bruto) ?? bruto
  const marcas: number[] = []
  for (let v = 0; v < max + paso; v += paso) marcas.push(Math.round(v))
  return marcas
}

const decimal = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 })

/** "$ 120 mil", "$ 1,2 M" para ejes (formato propio: los datos regionales varían entre navegadores). */
export function pesosCompactos(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1_000_000) return `$ ${decimal.format(n / 1_000_000)} M`
  if (abs >= 1_000) return `$ ${decimal.format(n / 1_000)} mil`
  return `$ ${decimal.format(n)}`
}
