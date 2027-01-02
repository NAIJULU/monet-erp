import { describe, expect, it } from 'vitest'
import { descuentoDe, errorDescuento, etiquetaDescuento, repartirDescuento, valorDescuento } from './descuentos'

describe('descuento de una venta', () => {
  it('por porcentaje o en pesos, y nunca más de lo que vale', () => {
    expect(valorDescuento(71000, { tipo: 'porcentaje', valor: 10 })).toBe(7100)
    expect(valorDescuento(8999, { tipo: 'porcentaje', valor: 12.5 })).toBe(1125)
    expect(valorDescuento(71000, { tipo: 'valor', valor: 10000 })).toBe(10000)
    expect(valorDescuento(5000, { tipo: 'valor', valor: 10000 })).toBe(5000)
    expect(valorDescuento(5000, null)).toBe(0)
  })

  it('se reparte en pesos enteros y suma exacto, igual que en la base', () => {
    expect(repartirDescuento([50000, 21000], 7100)).toEqual([5000, 2100])
    expect(repartirDescuento([50000, 21000], 10000)).toEqual([7042, 2958])
    expect(repartirDescuento([8000, 8000, 8000], 1000)).toEqual([333, 334, 333])
    expect(repartirDescuento([0, 8000], 8000)).toEqual([0, 8000])
    expect(repartirDescuento([8000], 0)).toEqual([0])
  })

  it('ningún renglón queda en negativo ni se pierde un peso', () => {
    for (let subtotal = 1; subtotal <= 400; subtotal += 7) {
      const renglones = [1, subtotal, 3, subtotal * 2]
      const total = renglones.reduce((s, r) => s + r, 0)
      for (let d = 0; d <= total; d += 11) {
        const partes = repartirDescuento(renglones, d)
        expect(partes.reduce((s, p) => s + p, 0)).toBe(d)
        expect(partes.every((p, i) => p >= 0 && p <= renglones[i])).toBe(true)
      }
    }
  })

  it('avisa lo que no se puede; vacío es no tener descuento', () => {
    expect(errorDescuento(null, 8000)).toBeNull()
    expect(errorDescuento({ tipo: 'valor', valor: null }, 8000)).toBeNull()
    expect(errorDescuento({ tipo: 'porcentaje', valor: 101 }, 8000)).toContain('100 %')
    expect(errorDescuento({ tipo: 'valor', valor: 8001 }, 8000)).toContain('mayor')
    expect(errorDescuento({ tipo: 'valor', valor: 8000 }, 8000)).toBeNull()
    expect(descuentoDe({ tipo: 'valor', valor: 0 })).toBeNull()
    expect(descuentoDe({ tipo: 'porcentaje', valor: 10 })).toEqual({ tipo: 'porcentaje', valor: 10 })
    expect(etiquetaDescuento({ tipo: 'porcentaje', valor: 12.5 })).toBe('Descuento 12,5 %')
    expect(etiquetaDescuento({ tipo: 'valor', valor: 4000 })).toBe('Descuento')
  })
})
