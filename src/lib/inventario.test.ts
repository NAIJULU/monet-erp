import { describe, expect, it } from 'vitest'
import { alAnularProduccion, aUnidadBase, formatoCambio, formatoCantidad, porProducir, resumirPlan, unidadesCompatibles, type LineaPlan } from './inventario'

describe('cantidades de inventario', () => {
  it('formatea con unidad y signo', () => {
    expect(formatoCantidad(1250, 'g')).toBe('1.250 g')
    expect(formatoCantidad(2.5, 'kg')).toBe('2,5 kg')
    expect(formatoCambio(-8, 'und')).toBe('−8 und')
    expect(formatoCambio(5000, 'g')).toBe('+5.000 g')
  })
  it('convierte a la unidad base y limita unidades compatibles', () => {
    expect(aUnidadBase(2, 'kg', 'g')).toBe(2000)
    expect(aUnidadBase(500, 'ml', 'l')).toBe(0.5)
    expect(aUnidadBase(1, 'g', 'ml')).toBeNull()
    expect(unidadesCompatibles('g')).toEqual(['g', 'kg'])
    expect(unidadesCompatibles('und')).toEqual(['und'])
  })
})

describe('plan de producción', () => {
  const plan: LineaPlan[] = [
    { insumo_id: 1, insumo: 'Arequipe', tipo: 'ingrediente', cantidad: 1000, unidad: 'g', motivo: null },
    { insumo_id: 2, insumo: 'Leche', tipo: 'ingrediente', cantidad: null, unidad: null, motivo: 'insumo_sin_unidad' },
    { insumo_id: 3, insumo: 'Proceso de envoltura', tipo: 'proceso', cantidad: null, unidad: null, motivo: 'proceso_delegable' },
  ]
  it('separa lo que se descuenta, lo que no y los procesos', () => {
    const r = resumirPlan(plan)
    expect(r.descontables.map((l) => l.insumo)).toEqual(['Arequipe'])
    expect(r.omitidos.map((l) => l.insumo)).toEqual(['Leche'])
    expect(r.hayDelegables).toBe(true)
    expect(r.sinRendimiento).toBe(false)
  })
})

describe('por producir', () => {
  it('suma pedidos activos y resta la existencia (sin contar negativos)', () => {
    const r = porProducir(
      [{ lineas: [{ presentacion_id: 1, cantidad: 30 }] }, { lineas: [{ presentacion_id: 1, cantidad: 10 }, { presentacion_id: 2, cantidad: 5 }] }],
      new Map([[1, 25], [2, -3]]),
    )
    expect(r.get(1)).toEqual({ pedido: 40, existencia: 25, faltante: 15 })
    expect(r.get(2)).toEqual({ pedido: 5, existencia: -3, faltante: 5 })
  })
})

describe('anular una producción', () => {
  const base = { existencia: 20, cantidad: 20, contados_despues: [], procesos_por: 'propios' as const }
  it('si no se ha vendido nada, queda lo que había y no hay nada que advertir', () => {
    expect(alAnularProduccion(base)).toEqual({ queda: 0, faltaran: 0, contados: [], revisarPago: false })
    expect(alAnularProduccion({ ...base, existencia: 32.5 }).queda).toBe(12.5)
  })
  it('avisa cuánto faltará si ya salió una parte', () => {
    expect(alAnularProduccion({ ...base, existencia: 14 })).toMatchObject({ queda: -6, faltaran: 6 })
  })
  it('recuerda el pago de los procesos y los conteos posteriores', () => {
    expect(alAnularProduccion({ ...base, procesos_por: 'delegados', contados_despues: ['Envuelto'] })).toMatchObject({
      revisarPago: true,
      contados: ['Envuelto'],
    })
  })
})
