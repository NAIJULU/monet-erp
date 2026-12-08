import { describe, expect, it } from 'vitest'
import { formatoPesos } from './formato'
import {
  csvMovimientosTesoreria,
  diferenciaArqueo,
  efectivoPorConsignar,
  nombreTraslado,
  resultadoArqueo,
  textoDiferencia,
} from './tesoreria'

describe('efectivoPorConsignar (unit:tes-01)', () => {
  it('cuenta lo que había antes del corte, menos lo que ya salió y menos el fondo', () => {
    expect(efectivoPorConsignar({ saldoCorte: 300000, salidasDespues: 120000, fondo: 0 })).toBe(180000)
    expect(efectivoPorConsignar({ saldoCorte: 300000, salidasDespues: 120000, fondo: 50000 })).toBe(130000)
  })

  it('no avisa cuando lo viejo ya salió o cabe en el fondo', () => {
    expect(efectivoPorConsignar({ saldoCorte: 100000, salidasDespues: 100000, fondo: 0 })).toBe(0)
    expect(efectivoPorConsignar({ saldoCorte: 100000, salidasDespues: 250000, fondo: 0 })).toBe(0)
    expect(efectivoPorConsignar({ saldoCorte: 80000, salidasDespues: 0, fondo: 200000 })).toBe(0)
  })

  it('nunca da negativo, ni con la caja en rojo al corte', () => {
    expect(efectivoPorConsignar({ saldoCorte: -40000, salidasDespues: 0, fondo: 0 })).toBe(0)
    expect(efectivoPorConsignar({ saldoCorte: 0, salidasDespues: 0, fondo: 0 })).toBe(0)
  })

  it('redondea a centavos', () => {
    expect(efectivoPorConsignar({ saldoCorte: 0.3, salidasDespues: 0.1, fondo: 0 })).toBe(0.2)
  })
})

describe('conteo de caja (unit:tes-01)', () => {
  it('la diferencia es lo contado menos la base y menos lo que debía haber', () => {
    expect(diferenciaArqueo(61000, 60000)).toBe(1000)
    expect(diferenciaArqueo(53000, 60000)).toBe(-7000)
    expect(diferenciaArqueo(60000, 60000)).toBe(0)
    expect(diferenciaArqueo(110000, 60000, 50000)).toBe(0)
    expect(diferenciaArqueo(105000, 60000, 50000)).toBe(-5000)
  })

  it('dice si cuadra, sobra o falta en palabras', () => {
    expect(resultadoArqueo(0)).toBe('cuadra')
    expect(resultadoArqueo(1000)).toBe('sobra')
    expect(resultadoArqueo(-1)).toBe('falta')
    expect(textoDiferencia(0)).toBe('Cuadra')
    expect(textoDiferencia(2000)).toBe(`Sobran ${formatoPesos(2000)}`)
    expect(textoDiferencia(-7000)).toBe(`Faltan ${formatoPesos(7000)}`)
  })
})

describe('nombreTraslado (unit:tes-01)', () => {
  it('habla de consignación y de retiro, no de traslados', () => {
    expect(nombreTraslado('caja', 'banco')).toBe('Consignación')
    expect(nombreTraslado('caja', 'billetera')).toBe('Consignación')
    expect(nombreTraslado('banco', 'caja')).toBe('Retiro para la caja')
    expect(nombreTraslado('banco', 'billetera')).toBe('Traslado')
    expect(nombreTraslado('caja', 'caja')).toBe('Traslado')
    expect(nombreTraslado(undefined, undefined)).toBe('Traslado')
  })
})

describe('csvMovimientosTesoreria (unit:tes-01)', () => {
  it('lleva entra, sale y saldo; nunca débitos ni créditos', () => {
    const csv = csvMovimientosTesoreria([
      {
        fecha: null,
        descripcion: 'Saldo anterior',
        entra: null,
        sale: null,
        saldo: 100000,
        origen_tabla: null,
        origen_id: null,
        comprobante_id: null,
        comprobante: null,
        puede_abrir: false,
      },
      {
        fecha: '2026-12-09',
        descripcion: 'Consignación a Banco',
        entra: null,
        sale: 40000,
        saldo: 60000,
        origen_tabla: 'traslados_tesoreria',
        origen_id: 1,
        comprobante_id: 9,
        comprobante: 'TR-1',
        puede_abrir: true,
      },
    ])
    const lineas = csv.trim().split(/\r?\n/)
    expect(lineas).toHaveLength(3)
    expect(lineas[0]).toContain('Entra')
    expect(lineas[0]).not.toMatch(/d[ée]bito|cr[ée]dito/i)
    expect(lineas[2]).toContain('TR-1')
    expect(lineas[2]).toContain('40000')
  })
})
