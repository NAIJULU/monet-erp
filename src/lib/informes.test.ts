import { describe, expect, it } from 'vitest'
import { margenPorProducto, marcasEje, pesosCompactos, rangoDias, ranking, resumenVentas, valorInventario, ventasPorPeriodo, type FilaVenta } from './informes'

const fila = (o: Partial<FilaVenta>): FilaVenta => ({
  fecha: '2026-11-10', canal: 'mayorista', pedido_id: 1, cliente_id: 1, cliente: 'Pargo Rojo', evento_id: null, evento: null,
  presentacion_id: 1, producto: 'Envuelto · Unidad', unidades: 10, total: 50000, sin_precio: false, ...o,
})

const filas = [
  fila({}),
  fila({ pedido_id: 2, cliente_id: 3, cliente: 'Los Arrayanes', unidades: 30, total: 180000, presentacion_id: 2, producto: 'Quesadillo · Unidad' }),
  fila({ canal: 'feria', pedido_id: null, cliente_id: null, cliente: null, evento_id: 1, evento: 'Feria', fecha: '2026-11-12', unidades: 3, total: 24000 }),
]

describe('ventas', () => {
  it('totales por canal y pedidos distintos', () => {
    expect(resumenVentas(filas)).toMatchObject({ total: 254000, unidades: 43, mayorista: 230000, feria: 24000, pedidos: 2 })
  })
  it('por día con ceros, o por mes en rangos largos', () => {
    const r = ventasPorPeriodo(filas, '2026-11-10', '2026-11-12')
    expect(r.porMes).toBe(false)
    expect(r.puntos).toEqual([
      { clave: '2026-11-10', mayorista: 230000, feria: 0 },
      { clave: '2026-11-11', mayorista: 0, feria: 0 },
      { clave: '2026-11-12', mayorista: 0, feria: 24000 },
    ])
    expect(ventasPorPeriodo(filas, '2026-01-01', '2026-12-31').puntos).toHaveLength(12)
    expect(rangoDias('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01'])
  })
  it('ranking por cliente, de mayor a menor, sin las ventas de feria', () => {
    const r = ranking(filas, (f) => (f.cliente_id ? { clave: String(f.cliente_id), etiqueta: f.cliente! } : null))
    expect(r.map((x) => x.etiqueta)).toEqual(['Los Arrayanes', 'Pargo Rojo'])
  })
})

describe('margen', () => {
  it('resta solo lo que tiene costo y cuenta lo excluido', () => {
    const m = margenPorProducto(filas, new Map([[1, { costo: 2246.67, estado: 'completo' as const }], [2, { costo: null, estado: 'incompleto' as const }]]))
    const envuelto = m.lineas.find((l) => l.presentacion_id === 1)!
    expect(envuelto.unidades).toBe(13)
    expect(envuelto.costoTotal).toBeCloseTo(29206.71, 2)
    expect(envuelto.margen).toBeCloseTo(74000 - 29206.71, 2)
    expect(m.unidadesSinCosto).toBe(30)
    expect(m.ventasSinCosto).toBe(180000)
    expect(m.lineas.find((l) => l.presentacion_id === 2)?.margen).toBeNull()
  })
})

describe('inventario y ejes', () => {
  it('valor del inventario sin inventar costos', () => {
    expect(
      valorInventario([
        { clave: 'i-1', nombre: 'Arequipe', existencia: 4000, costoUnitario: 12 },
        { clave: 'i-2', nombre: 'Leche', existencia: 10, costoUnitario: null },
        { clave: 'p-1', nombre: 'Envuelto', existencia: -3, costoUnitario: 2000 },
      ]),
    ).toEqual({ total: 48000, valorados: 1, sinCosto: 1 })
  })
  it('marcas de eje limpias y pesos compactos', () => {
    expect(marcasEje(230000)).toEqual([0, 100000, 200000, 300000])
    expect(marcasEje(24000)).toEqual([0, 10000, 20000, 30000])
    expect(marcasEje(0)).toEqual([0])
    expect(pesosCompactos(120000)).toBe('$ 120 mil')
  })
})
