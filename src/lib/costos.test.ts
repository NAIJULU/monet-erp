import { describe, expect, it } from 'vitest'
import { costoReceta, margen } from './costos'
import type { BaseValor, EstadoDato, Insumo, LineaReceta } from './tipos'

const insumo = (over: Partial<Insumo> = {}): Insumo => ({
  id: 1,
  nombre: 'Insumo',
  tipo: 'ingrediente',
  unidad_base: null,
  stock_minimo: null,
  activo: true,
  nota: null,
  costo: null,
  ...over,
})

let id = 0
const linea = (
  valor: number | null,
  base: BaseValor = 'pendiente',
  estado: EstadoDato = 'pendiente',
  over: Partial<LineaReceta> = {},
): LineaReceta => ({
  id: ++id,
  receta_id: 1,
  insumo_id: 1,
  orden: id,
  cantidad: null,
  unidad: null,
  valor_registrado: valor,
  base_valor: base,
  estado_dato: estado,
  delegable: false,
  nota: null,
  insumo: insumo(),
  ...over,
})

// Valores anotados por la dueña para el Envuelto.
const ENVUELTO = [325, 166.67, 350, 30, 192, 144, 42, 39, 133, 25]
const PROCESOS = [500, 300]

describe('costo del Envuelto con los datos iniciales', () => {
  const lineas = [
    ...ENVUELTO.map((v) => linea(v)),
    ...PROCESOS.map((v) => linea(v, 'pendiente', 'pendiente', { delegable: true })),
  ]

  it('con valores pendientes NO calcula costo ni margen', () => {
    const c = costoReceta({ rendimiento_cantidad: null, lineas })
    expect(c.estado).toBe('incompleto')
    expect(c.costoDelegando).toBeNull()
    expect(c.pendientesBase).toBe(12)
  })

  it('ofrece la hipótesis "si fueran por helado" solo como referencia', () => {
    const c = costoReceta({ rendimiento_cantidad: null, lineas })
    expect(c.hipotesisPorHelado).toBeCloseTo(2246.67, 2)
  })

  it('confirmado por helado: costo completo y ahorro de $800 si la dueña hace los procesos', () => {
    const confirmadas = lineas.map((l) => ({ ...l, base_valor: 'por_helado' as const, estado_dato: 'confirmado' as const }))
    const c = costoReceta({ rendimiento_cantidad: null, lineas: confirmadas })
    expect(c.estado).toBe('completo')
    expect(c.costoDelegando).toBeCloseTo(2246.67, 2)
    expect(c.ahorroPropio).toBe(800)
    expect(c.costoPropio).toBeCloseTo(1446.67, 2)
    expect(c.hipotesisPorHelado).toBeNull()
  })
})

describe('reglas de costeo', () => {
  it('un valor aproximado vuelve aproximado el costo', () => {
    const c = costoReceta({
      rendimiento_cantidad: null,
      lineas: [linea(325, 'por_helado', 'confirmado'), linea(313, 'por_helado', 'aproximado')],
    })
    expect(c.estado).toBe('aproximado')
    expect(c.costoDelegando).toBe(638)
  })

  it('por tanda divide entre el rendimiento y lo exige', () => {
    const l = linea(10000, 'por_lote', 'confirmado')
    expect(costoReceta({ rendimiento_cantidad: null, lineas: [l] }).lineas[0].falta).toBe('sin_rendimiento')
    expect(costoReceta({ rendimiento_cantidad: 40, lineas: [l] }).costoDelegando).toBe(250)
  })

  it('desde el insumo convierte unidades: 2 kg a $12 el gramo rinden 40', () => {
    const l = linea(null, 'desde_insumo', 'confirmado', {
      cantidad: 2,
      unidad: 'kg',
      insumo: insumo({ unidad_base: 'g', costo: { costo_unitario: 12, estado_dato: 'confirmado', nota: null } }),
    })
    expect(costoReceta({ rendimiento_cantidad: 40, lineas: [l] }).costoDelegando).toBe(600)
  })

  it('desde el insumo detecta unidades incompatibles y costos faltantes', () => {
    const ml = linea(null, 'desde_insumo', 'confirmado', {
      cantidad: 100,
      unidad: 'ml',
      insumo: insumo({ unidad_base: 'g', costo: { costo_unitario: 1, estado_dato: 'confirmado', nota: null } }),
    })
    const sinCosto = linea(null, 'desde_insumo', 'confirmado', { cantidad: 1, unidad: 'g', insumo: insumo({ unidad_base: 'g' }) })
    const r = costoReceta({ rendimiento_cantidad: 10, lineas: [ml, sinCosto] })
    expect(r.lineas.map((l) => l.falta)).toEqual(['unidad_incompatible', 'sin_costo_insumo'])
    expect(r.estado).toBe('incompleto')
  })

  it('costo del insumo aproximado vuelve aproximada la línea', () => {
    const l = linea(null, 'desde_insumo', 'confirmado', {
      cantidad: 100,
      unidad: 'g',
      insumo: insumo({ unidad_base: 'g', costo: { costo_unitario: 2, estado_dato: 'aproximado', nota: null } }),
    })
    expect(costoReceta({ rendimiento_cantidad: 10, lineas: [l] }).estado).toBe('aproximado')
  })

  it('receta vacía no tiene costo', () => {
    expect(costoReceta({ rendimiento_cantidad: null, lineas: [] }).estado).toBe('sin_lineas')
  })

  it('margen sobre el precio de venta', () => {
    expect(margen(8000, 2246.67).utilidad).toBeCloseTo(5753.33, 2)
    expect(margen(5000, 2500).porcentaje).toBe(0.5)
  })
})
