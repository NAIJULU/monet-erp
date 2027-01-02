import { describe, expect, it } from 'vitest'
import { agruparVentasFeria, combinar, esperaReintento, fechaBogota, masReciente, resumenEvento, type VentaEvento } from './ferias'

const venta = (o: Partial<VentaEvento>): VentaEvento => ({
  client_uuid: crypto.randomUUID(), evento_id: 1, presentacion_id: 1, cantidad: 1, precio_unitario: 8000, metodo_pago_id: 1,
  vendido_en: '2026-12-05T15:00:00Z', grupo: null, estado: 'guardada', ...o,
})

describe('ventas del evento', () => {
  it('el servidor gana sobre la cola y se ordena de lo más reciente a lo más antiguo', () => {
    const a = venta({ client_uuid: 'a', vendido_en: '2026-12-05T15:00:00Z' })
    const b = venta({ client_uuid: 'b', vendido_en: '2026-12-05T16:00:00Z', estado: 'pendiente' })
    const r = combinar([a], [{ ...a, estado: 'pendiente' }, b], masReciente)
    expect(r.map((x) => `${x.client_uuid}:${x.estado}`)).toEqual(['b:pendiente', 'a:guardada'])
  })

  it('resumen: las fallidas no cuentan, las pendientes sí pero aparte', () => {
    const r = resumenEvento(
      [
        venta({ cantidad: 2 }),
        venta({ cantidad: 1, presentacion_id: 2, metodo_pago_id: 2, estado: 'pendiente' }),
        venta({ cantidad: 5, estado: 'error' }),
      ],
      [{ client_uuid: 'g', evento_id: 1, concepto: 'Hielo', valor: 12000, categoria_id: 7, metodo_pago_id: 1, fecha: '2026-12-05', estado: 'pendiente' }],
    )
    expect(r.ventas).toBe(24000)
    expect(r.ventasPendientes).toBe(8000)
    expect(r.unidades).toBe(3)
    expect(r.porMetodo.get(1)).toBe(16000)
    expect(r.gastos).toBe(12000)
    expect(r.fallidas).toBe(1)
    expect(r.utilidad).toBeNull()
  })

  it('con descuento cuenta lo que se cobró', () => {
    const r = resumenEvento([venta({ cantidad: 3, descuento: 4000 }), venta({ cantidad: 1, presentacion_id: 2, estado: 'pendiente', descuento: 1000 })], [])
    expect(r.ventas).toBe(27000)
    expect(r.ventasPendientes).toBe(7000)
    expect(r.porMetodo.get(1)).toBe(27000)
    expect(r.porProducto.get(1)).toEqual({ unidades: 3, total: 20000 })
  })

  it('utilidad estimada solo con costos conocidos; lo demás se informa', () => {
    const r = resumenEvento(
      [venta({ cantidad: 10 }), venta({ presentacion_id: 2, cantidad: 4 })],
      [{ client_uuid: 'g', evento_id: 1, concepto: 'Stand', valor: 30000, categoria_id: 7, metodo_pago_id: 1, fecha: '2026-12-05', estado: 'guardada' }],
      new Map([[1, 2246.67], [2, null]]),
    )
    expect(r.costoEstimado).toBeCloseTo(22466.7, 1)
    expect(r.unidadesSinCosto).toBe(4)
    expect(r.utilidad).toBeCloseTo(112000 - 22466.7 - 30000, 1)
  })
})

describe('sincronización', () => {
  it('espera creciente con tope de un minuto', () => {
    expect([0, 1, 2, 10].map(esperaReintento)).toEqual([2000, 4000, 8000, 60000])
  })
  it('fecha de negocio en Bogotá', () => {
    expect(fechaBogota('2026-12-06T03:00:00Z')).toBe('2026-12-05')
  })
})

describe('ventas de ferias en finanzas', () => {
  it('agrupa por evento, día y método', () => {
    const r = agruparVentasFeria([
      { evento_id: 1, evento: 'Feria', vendido_en: '2026-12-05T15:00:00Z', cantidad: 2, total: 16000, metodo_pago_id: 1, metodo_pago: 'Efectivo' },
      { evento_id: 1, evento: 'Feria', vendido_en: '2026-12-05T20:00:00Z', cantidad: 1, total: 8000, metodo_pago_id: 1, metodo_pago: 'Efectivo' },
      { evento_id: 1, evento: 'Feria', vendido_en: '2026-12-05T21:00:00Z', cantidad: 1, total: 8000, metodo_pago_id: 2, metodo_pago: 'Nequi' },
    ])
    expect(r).toHaveLength(2)
    expect(r.find((g) => g.metodo_pago === 'Efectivo')).toMatchObject({ fecha: '2026-12-05', unidades: 3, valor: 24000, concepto: 'Ventas en Feria' })
  })
})
