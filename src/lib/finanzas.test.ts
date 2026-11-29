import { describe, expect, it } from 'vitest'
import { aCSV, rangoPeriodo, resumenFinanciero, rutaComprobante, validarComprobante, type MovimientoFinanciero } from './finanzas'

describe('periodos', () => {
  it('mes actual, mes anterior y últimos 7 días', () => {
    expect(rangoPeriodo('mes', '2026-12-03')).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' })
    expect(rangoPeriodo('mes_anterior', '2026-03-10')).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' })
    expect(rangoPeriodo('mes_anterior', '2027-01-05')).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' })
    expect(rangoPeriodo('semana', '2026-12-03')).toEqual({ desde: '2026-11-27', hasta: '2026-12-03' })
  })
})

const mov = (o: Partial<MovimientoFinanciero>): MovimientoFinanciero => ({
  id: 1, fecha: '2026-12-02', tipo: 'gasto', categoria_id: 1, categoria: 'Insumos', concepto: 'Arequipe', valor: 90000,
  metodo_pago_id: 1, metodo_pago: 'Efectivo', pedido_id: null, evento_id: null, comprobante_path: null, creado_por: null,
  creado_en: '2026-12-02T15:00:00Z', ...o,
})

describe('totales y exportación', () => {
  it('suma ingresos y gastos', () => {
    expect(resumenFinanciero([mov({ tipo: 'ingreso', valor: 150000 }), mov({ valor: 90000 })])).toEqual({ ingresos: 150000, gastos: 90000, saldo: 60000 })
  })
  it('CSV para Excel: BOM, punto y coma, gastos en negativo y textos con comillas', () => {
    const csv = aCSV([mov({ concepto: 'Arequipe; 5 kg "La Vaquita"', comprobante_path: 'u/x.pdf' }), mov({ tipo: 'ingreso', valor: 166.67, pedido_id: 12, categoria: 'Ventas a mayoristas' })])
    expect(csv.startsWith('﻿Fecha;Tipo;Categoría;Concepto;Valor')).toBe(true)
    expect(csv).toContain('2026-12-02;Gasto;Insumos;"Arequipe; 5 kg ""La Vaquita""";-90000;Efectivo;;;Sí')
    expect(csv).toContain('Ingreso;Ventas a mayoristas;Arequipe;166,67;Efectivo;#12;;No')
  })
})

describe('comprobantes', () => {
  it('acepta fotos y PDF de hasta 10 MB', () => {
    expect(validarComprobante({ type: 'image/jpeg', size: 2_000_000 })).toBeNull()
    expect(validarComprobante({ type: 'application/pdf', size: 11 * 1024 * 1024 })).toMatch(/10 MB/)
    expect(validarComprobante({ type: 'text/plain', size: 10 })).toMatch(/foto/)
  })
  it('guarda en la carpeta del usuario con nombre aleatorio', () => {
    expect(rutaComprobante('u1', { name: 'Factura Éxito.PDF', type: 'application/pdf' }, 'abc')).toBe('u1/abc.pdf')
    expect(rutaComprobante('u1', { name: 'foto.HEIC', type: 'image/heic' }, 'abc')).toBe('u1/abc.heic')
  })
})
