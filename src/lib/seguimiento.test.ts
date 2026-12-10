import { describe, expect, it } from 'vitest'
import { formatoPesos } from './formato'
import {
  avisosOficial,
  estadoDia,
  pideRevision,
  rangoSeguimiento,
  registrosDelDia,
  resumenDia,
  sumarDias,
  tituloPunto,
  type DiaSeguimiento,
} from './seguimiento'

const cero = { n: 0, total: 0 }
function dia(extra: Partial<DiaSeguimiento> = {}): DiaSeguimiento {
  return {
    fecha: '2026-12-14',
    ventas_pedidos: cero,
    ventas_feria: cero,
    ingresos: cero,
    gastos: cero,
    compras: cero,
    producciones: 0,
    mermas: 0,
    conteos: 0,
    arqueos: 0,
    marca: null,
    ...extra,
  }
}

describe('unit:seg-01 estado y resumen del día', () => {
  it('un día sin nada y sin marca queda «sin registros» y pide revisión', () => {
    const d = dia()
    expect(registrosDelDia(d)).toBe(0)
    expect(estadoDia(d)).toBe('sin_registros')
    expect(pideRevision(d)).toBe(true)
    expect(resumenDia(d)).toEqual([])
  })

  it('con registros sin marca queda «sin revisar»', () => {
    const d = dia({ gastos: { n: 2, total: 200000 }, arqueos: 1 })
    expect(registrosDelDia(d)).toBe(3)
    expect(estadoDia(d)).toBe('con_registros')
    expect(pideRevision(d)).toBe(true)
  })

  it('la marca de la administración manda', () => {
    const marca = { estado: 'revisado' as const, nota: null, en: '2026-12-15T10:00:00Z', por: 'Dueña' }
    expect(estadoDia(dia({ gastos: { n: 1, total: 5000 }, marca }))).toBe('revisado')
    expect(pideRevision(dia({ marca }))).toBe(false)
    expect(estadoDia(dia({ marca: { ...marca, estado: 'sin_movimiento' } }))).toBe('sin_movimiento')
  })

  it('el resumen dice cuántos y cuánto, en singular o plural', () => {
    const d = dia({
      ventas_pedidos: { n: 1, total: 50000 },
      ventas_feria: { n: 3, total: 24000 },
      gastos: { n: 2, total: 200000 },
      producciones: 1,
      mermas: 2,
      arqueos: 1,
    })
    expect(resumenDia(d)).toEqual([
      `1 pedido entregado · ${formatoPesos(50000)}`,
      `3 ventas en feria · ${formatoPesos(24000)}`,
      `2 gastos · ${formatoPesos(200000)}`,
      '1 producción',
      '2 mermas',
      '1 cierre de caja',
    ])
  })
})

describe('unit:seg-01 fechas del tablero', () => {
  it('suma días cruzando meses y años', () => {
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01')
    expect(sumarDias('2027-03-01', -1)).toBe('2027-02-28')
  })

  it('pide desde el inicio, sin pasar del máximo de días', () => {
    expect(rangoSeguimiento('2026-12-14', '2026-12-20')).toEqual({ desde: '2026-12-14', hasta: '2026-12-20' })
    expect(rangoSeguimiento('2026-12-14', '2027-03-01', 60)).toEqual({ desde: '2027-01-01', hasta: '2027-03-01' })
    expect(rangoSeguimiento('2026-12-14', '2026-12-10')).toBeNull()
  })
})

describe('unit:seg-01 lista de arranque', () => {
  it('el título lleva cuántos faltan o el año de la UVT', () => {
    expect(tituloPunto({ clave: 'impuestos_productos', manual: false, hecho: false, faltan: 2 })).toBe('Impuestos de cada producto (faltan 2)')
    expect(tituloPunto({ clave: 'impuestos_productos', manual: false, hecho: true, faltan: 0 })).toBe('Impuestos de cada producto')
    expect(tituloPunto({ clave: 'uvt', manual: false, hecho: false, anio: 2027 })).toBe('UVT de 2027')
  })

  it('la confirmación avisa lo que falta y lo que se borra', () => {
    expect(avisosOficial({ faltan: 0, manuales: 0 })).toEqual([])
    expect(avisosOficial({ faltan: 1, manuales: 0 })).toEqual(['Faltan 1 punto de la lista de arranque.'])
    const a = avisosOficial({ faltan: 3, manuales: 2 })
    expect(a[0]).toBe('Faltan 3 puntos de la lista de arranque.')
    expect(a[1]).toMatch(/^Se borran 2 asientos hechos a mano/)
  })
})
