import { describe, expect, it } from 'vitest'
import { formatoPesos } from './formato'
import {
  aPagarProveedor,
  avisosProveedor,
  esPendiente,
  pendientesDe,
  rutDesactualizado,
  textoAviso,
  textoAvisoProveedor,
  textoBaseRetencion,
  textoPorcentaje,
  textoRetencion,
  textoTopeEfectivo,
  topeEfectivoEnPesos,
  type DatosTributarios,
} from './impuestos'

const HOY = '2026-12-11'

const proveedor = (d: Partial<DatosTributarios> = {}): DatosTributarios => ({
  tipo_persona: 'natural',
  regimen: 'ordinario',
  declarante: false,
  responsable_iva: false,
  facturador_electronico: false,
  rut_path: 'u/rut.jpg',
  rut_fecha: '2026-06-01',
  ...d,
})

describe('unit:com-01 retención y avisos en palabras sencillas', () => {
  it('dice cuánto descontar y cuánto pagar', () => {
    expect(textoRetencion(16250, 773500)).toBe(`Descuéntale ${formatoPesos(16250)} de retención. Págale ${formatoPesos(757250)}.`)
  })

  it('lo que recibe el proveedor depende de si se le descontó', () => {
    expect(aPagarProveedor(1000000, 25000, true)).toBe(975000)
    expect(aPagarProveedor(1000000, 25000, false)).toBe(1000000)
    expect(aPagarProveedor(1000000, 0, true)).toBe(1000000)
  })

  it('escribe las tarifas como se dicen', () => {
    expect(textoPorcentaje(2.5)).toBe('2,5 %')
    expect(textoPorcentaje(4)).toBe('4 %')
    expect(textoBaseRetencion({ concepto: 'compras', base: 1000000, tarifa: 2.5, valor: 25000 })).toBe(`Compras: 2,5 % de ${formatoPesos(1000000)}`)
  })

  it('cada aviso tiene un texto sin jerga contable', () => {
    for (const aviso of [
      'falta_rut',
      'pendiente_documento_soporte',
      'datos_proveedor_pendientes',
      'retencion_por_revisar',
      'falta_uvt',
      'retencion_no_descontada',
      'efectivo_sobre_tope',
    ]) {
      const t = textoAviso(aviso)
      expect(t.titulo.length).toBeGreaterThan(10)
      expect(`${t.titulo} ${t.detalle}`).not.toMatch(/d[eé]bito|cr[eé]dito|deducible|236540|PUC/i)
    }
    expect(textoAviso('falta_rut').titulo).toBe('No sirve para descontar impuestos: falta el RUT')
    expect(textoAviso('pendiente_documento_soporte').titulo).toBe('Falta el documento soporte')
  })

  it('un aviso que la app no conoce no rompe la pantalla', () => {
    expect(textoAviso('algo_nuevo')).toEqual({ titulo: 'Pendiente por revisar', detalle: 'algo_nuevo' })
  })

  it('distingue los pendientes de las marcas que se quedan', () => {
    expect(esPendiente('falta_rut')).toBe(true)
    expect(esPendiente('retencion_no_descontada')).toBe(false)
    expect(esPendiente('efectivo_sobre_tope')).toBe(false)
    expect(pendientesDe(['falta_rut', 'efectivo_sobre_tope', 'falta_uvt'])).toBe(2)
    expect(pendientesDe(null)).toBe(0)
  })
})

describe('unit:com-02 RUT del proveedor', () => {
  it('un RUT de más de 12 meses está desactualizado', () => {
    expect(rutDesactualizado('2025-12-10', 12, HOY)).toBe(true)
    expect(rutDesactualizado('2025-12-11', 12, HOY)).toBe(false)
    expect(rutDesactualizado('2026-06-01', 12, HOY)).toBe(false)
  })

  it('los meses de vigencia se pueden cambiar', () => {
    expect(rutDesactualizado('2026-06-01', 6, HOY)).toBe(true)
    expect(rutDesactualizado('2026-06-11', 6, HOY)).toBe(false)
    expect(rutDesactualizado('2024-01-01', 36, HOY)).toBe(false)
  })

  it('sin fecha no se puede decir que esté vencido', () => {
    expect(rutDesactualizado(null, 12, HOY)).toBe(false)
    expect(rutDesactualizado('', 12, HOY)).toBe(false)
  })

  it('avisa si no hay RUT, si está viejo o si faltan datos', () => {
    expect(avisosProveedor(proveedor(), 12, HOY)).toEqual([])
    expect(avisosProveedor(proveedor({ rut_path: null, rut_fecha: null }), 12, HOY)).toEqual(['sin_rut'])
    expect(avisosProveedor(proveedor({ rut_fecha: '2025-01-01' }), 12, HOY)).toEqual(['rut_desactualizado'])
    expect(avisosProveedor(proveedor({ declarante: null }), 12, HOY)).toEqual(['faltan_datos'])
    expect(
      avisosProveedor({ tipo_persona: null, regimen: null, declarante: null, responsable_iva: null, facturador_electronico: null, rut_path: null, rut_fecha: null }, 12, HOY),
    ).toEqual(['sin_rut', 'faltan_datos'])
  })

  it('a quien da factura electrónica no se le pide RUT', () => {
    expect(avisosProveedor(proveedor({ facturador_electronico: true, rut_path: null, rut_fecha: null }), 12, HOY)).toEqual([])
  })

  it('el aviso del RUT viejo dice de cuándo es', () => {
    const texto = textoAvisoProveedor('rut_desactualizado', { rut_fecha: '2025-01-01' }, 12)
    expect(texto).toContain('más de 12 meses')
    expect(texto).toContain('2025')
  })

  it('el aviso de datos nombra solo lo que falta', () => {
    expect(
      textoAvisoProveedor('faltan_datos', { tipo_persona: null, facturador_electronico: true, declarante: true, regimen: 'ordinario' }, 12),
    ).toBe('Falta saber si es persona o empresa.')
    expect(
      textoAvisoProveedor('faltan_datos', { tipo_persona: 'natural', facturador_electronico: null, declarante: null, regimen: 'simple' }, 12),
    ).toBe('Falta saber si da factura electrónica o si declara renta.')
  })
})

describe('unit:com-03 pagos en efectivo y la UVT', () => {
  it('el tope en pesos es el número de UVT por la UVT del año', () => {
    expect(topeEfectivoEnPesos(100, 52374)).toBe(5237400)
    expect(topeEfectivoEnPesos(100, 50000)).toBe(5000000)
  })

  it('sin tope o sin UVT no hay tope que revisar', () => {
    expect(topeEfectivoEnPesos(null, 52374)).toBeNull()
    expect(topeEfectivoEnPesos(100, null)).toBeNull()
    expect(topeEfectivoEnPesos(0, 52374)).toBeNull()
  })

  it('el aviso dice el tope y deja guardar', () => {
    expect(textoTopeEfectivo(5237400)).toContain(formatoPesos(5237400))
    expect(textoTopeEfectivo(5237400)).toContain('Puedes guardarlo igual')
    expect(textoTopeEfectivo(null)).toContain('del tope')
  })
})
