import { describe, expect, it } from 'vitest'
import { formatoPesos } from '@/lib/formato'
import {
  avisosApertura,
  fraseAporte,
  partesIguales,
  repartirPesos,
  sumaPorcentajes,
  textoEstadoApertura,
  totalApertura,
  valorAutomatico,
  type ValoresApertura,
} from './apertura'

const valores: ValoresApertura = {
  inventario: [
    { cuenta_id: 1, codigo: '140505', nombre: 'Materias primas', valor: 10000 },
    { cuenta_id: 2, codigo: '143005', nombre: 'Productos terminados', valor: 5000.5 },
  ],
  sin_costo: 0,
  estimados: 0,
  equipos: [{ id: 1, descripcion: 'Nevera', fecha_compra: '2025-11-01', costo: 2000000, desgaste: 500000, cuenta_id: 3 }],
}

describe('unit:ap-01 apertura', () => {
  it('suma lo que entra solo y el dinero escrito', () => {
    expect(valorAutomatico(valores)).toEqual({ inventario: 15000.5, equipos: 1500000 })
    expect(totalApertura([300000, null, 1200000], valores)).toBe(3015000.5)
  })

  it('reparte en pesos por porcentaje y el último se lleva el redondeo', () => {
    expect(repartirPesos(1000, [33.3333, 33.3333, 33.3334])).toEqual([333.33, 333.33, 333.34])
    expect(repartirPesos(3015000.5, [60, 40])).toEqual([1809000.3, 1206000.2])
    const v = repartirPesos(100.01, [50, 50])
    expect(v[0] + v[1]).toBeCloseTo(100.01, 2)
  })

  it('partes iguales suman 100', () => {
    expect(partesIguales(2)).toEqual([50, 50])
    expect(partesIguales(3)).toEqual([33.3333, 33.3333, 33.3334])
    expect(sumaPorcentajes(partesIguales(3))).toBe(100)
    expect(sumaPorcentajes(partesIguales(7))).toBe(100)
    expect(partesIguales(0)).toEqual([])
  })

  it('dice en qué va la apertura', () => {
    expect(textoEstadoApertura({ estado: 'sin_preparar', fecha: '2027-02-01', comprobante: null })).toBe('Sin preparar')
    expect(textoEstadoApertura({ estado: 'preparada', fecha: '2027-02-01', comprobante: null })).toMatch(/^Preparada para el .*se registra sola/)
    expect(textoEstadoApertura({ estado: 'registrada', fecha: '2027-02-01', comprobante: { id: 9, tipo: 'AP', numero: 1 } })).toMatch(
      /^Registrada como AP-1 el /,
    )
  })

  it('avisa el inventario sin costo o estimado', () => {
    expect(avisosApertura(valores)).toEqual([])
    const a = avisosApertura({ ...valores, sin_costo: 2, estimados: 1 })
    expect(a[0]).toMatch(/^2 productos o insumos contados no tienen costo/)
    expect(a[1]).toMatch(/^Un producto o insumo entra con costo estimado/)
  })

  it('la frase del aporte', () => {
    expect(fraseAporte('Ana', 600000, 60)).toBe(`Ana aporta ${formatoPesos(600000)} (60 %)`)
  })
})
