import { describe, expect, it } from 'vitest'
import {
  avisosExogena,
  csvExogena,
  cruceDescuadrado,
  encabezadoExogena,
  esPersonaNatural,
  faltantesExogena,
  filasExogena,
  totalExogena,
  type FilaExogena,
  type TerceroExogena,
} from './exogena'

// Datos inventados.
const completo: TerceroExogena = {
  id: 1,
  nombre: 'Lácteos de Prueba SAS',
  tipo_documento: 'NIT',
  numero_documento: '900123456',
  digito_verificacion: 8,
  tipo_persona: 'juridica',
  primer_apellido: null,
  segundo_apellido: null,
  primer_nombre: null,
  otros_nombres: null,
  direccion: 'Calle 1 # 2-3',
  municipio: 'Medellín',
  municipio_codigo: '05001',
  pais_codigo: '169',
  formatos: ['1001'],
}

const persona: TerceroExogena = {
  ...completo,
  id: 2,
  nombre: 'Ana Prueba Ejemplo',
  tipo_documento: 'CC',
  numero_documento: '10000001',
  digito_verificacion: null,
  tipo_persona: 'natural',
  primer_apellido: 'Prueba',
  segundo_apellido: 'Ejemplo',
  primer_nombre: 'Ana',
}

describe('unit:exo-01 terceros incompletos para la exógena', () => {
  it('un tercero completo no tiene faltantes', () => {
    expect(faltantesExogena(completo)).toEqual([])
    expect(faltantesExogena(persona)).toEqual([])
  })

  it('sin documento', () => {
    expect(faltantesExogena({ ...completo, tipo_documento: null, numero_documento: null })).toContain('el documento')
  })

  it('un NIT sin dígito de verificación, o con uno que no coincide', () => {
    expect(faltantesExogena({ ...completo, digito_verificacion: null })).toEqual(['el dígito de verificación'])
    expect(faltantesExogena({ ...completo, digito_verificacion: 3 })).toEqual(['revisar el NIT: el dígito de verificación no coincide'])
  })

  it('un NIT sin saber si es persona o empresa', () => {
    expect(faltantesExogena({ ...completo, tipo_persona: null })).toEqual(['si es persona o empresa'])
  })

  it('una persona natural sin apellido o sin nombre', () => {
    expect(faltantesExogena({ ...persona, primer_apellido: null })).toEqual(['el primer apellido y el primer nombre'])
    expect(faltantesExogena({ ...persona, primer_nombre: null })).toEqual(['el primer apellido y el primer nombre'])
    // El segundo apellido y los otros nombres no son obligatorios.
    expect(faltantesExogena({ ...persona, segundo_apellido: null, otros_nombres: null })).toEqual([])
    // Una empresa no necesita nombres.
    expect(faltantesExogena({ ...completo, primer_apellido: null, primer_nombre: null })).toEqual([])
  })

  it('una cédula sin tipo de persona se toma como persona natural', () => {
    expect(esPersonaNatural({ tipo_persona: null, tipo_documento: 'CC' })).toBe(true)
    expect(esPersonaNatural({ tipo_persona: null, tipo_documento: 'NIT' })).toBe(false)
    expect(esPersonaNatural({ tipo_persona: 'natural', tipo_documento: 'NIT' })).toBe(true)
    expect(faltantesExogena({ ...persona, tipo_persona: null, primer_nombre: null })).toEqual(['el primer apellido y el primer nombre'])
  })

  it('sin dirección ni código de municipio', () => {
    expect(faltantesExogena({ ...completo, direccion: '  ', municipio_codigo: null })).toEqual(['la dirección', 'el código del municipio'])
  })

  it('el país: el anotado, o el de los ajustes para un documento colombiano', () => {
    expect(faltantesExogena({ ...completo, pais_codigo: null })).toEqual(['el país'])
    expect(faltantesExogena({ ...completo, pais_codigo: null }, '169')).toEqual([])
    expect(faltantesExogena({ ...persona, tipo_documento: 'PAS', pais_codigo: null }, '169')).toEqual(['el país'])
  })
})

const fila = (f: Partial<FilaExogena>): FilaExogena => ({
  concepto: '5004',
  cuantias_menores: false,
  tercero_id: 1,
  tipo_documento: '31',
  tipo_documento_app: 'NIT',
  numero_documento: '900123456',
  digito_verificacion: 8,
  tipo_persona: 'juridica',
  primer_apellido: null,
  segundo_apellido: null,
  primer_nombre: null,
  otros_nombres: null,
  nombre: 'Lácteos de Prueba SAS',
  direccion: 'Calle 1 # 2-3',
  municipio_codigo: '05001',
  departamento_codigo: '05',
  pais_codigo: '169',
  valor: 0,
  no_deducible: 0,
  iva_mayor_valor: 0,
  retencion: 0,
  asumida: 0,
  ...f,
})

describe('unit:exo-02 archivo por formato y cuantías menores', () => {
  it('el 1001 lleva concepto, identificación y sus cinco columnas de valores', () => {
    const enc = encabezadoExogena('1001', true)
    expect(enc[0]).toBe('Concepto')
    expect(enc).toContain('Razón social')
    expect(enc.slice(-5)).toEqual([
      'Pago o abono en cuenta deducible',
      'Pago o abono en cuenta no deducible',
      'IVA mayor valor del costo o gasto',
      'Retención en la fuente practicada en renta',
      'Retención en la fuente asumida en renta',
    ])
  })

  it('una empresa va con razón social; una persona, con apellidos y nombres', () => {
    const [empresa, natural] = filasExogena({
      formato: '1001',
      usa_concepto: true,
      filas: [
        fila({ valor: 714000, iva_mayor_valor: 114000 }),
        fila({
          tipo_documento: '13',
          tipo_documento_app: 'CC',
          numero_documento: '10000001',
          digito_verificacion: null,
          tipo_persona: 'natural',
          primer_apellido: 'Prueba',
          primer_nombre: 'Ana',
          nombre: 'Ana Prueba',
          valor: 100000.5,
          retencion: 4000,
        }),
      ],
    })
    expect(empresa).toEqual(['5004', '31', '900123456', 8, null, null, null, null, 'Lácteos de Prueba SAS', 'Calle 1 # 2-3', '05', '05001', '169', '714000', '0', '114000', '0', '0'])
    expect(natural.slice(1, 9)).toEqual(['13', '10000001', null, 'Prueba', null, 'Ana', null, null])
    expect(natural.slice(-5)).toEqual(['100000,50', '0', '0', '4000', '0'])
  })

  it('las cuantías menores van solo con su número y su nombre', () => {
    const [cuantias] = filasExogena({
      formato: '1007',
      usa_concepto: true,
      filas: [fila({ concepto: '4001', cuantias_menores: true, tercero_id: null, tipo_documento: '43', numero_documento: '222222222', nombre: 'CUANTÍAS MENORES', valor: 16000 })],
    })
    expect(cuantias).toEqual(['4001', '43', '222222222', null, null, null, null, null, 'CUANTÍAS MENORES', null, null, null, null, '16000'])
  })

  it('el 1010 no lleva concepto y sí el porcentaje', () => {
    const r = { formato: '1010' as const, usa_concepto: false, filas: [fila({ concepto: null, valor: 300000, porcentaje: 75 })] }
    expect(encabezadoExogena('1010', false).at(-1)).toBe('Porcentaje de participación')
    expect(filasExogena(r)[0].slice(-2)).toEqual(['300000', '75'])
    expect(filasExogena(r)[0][0]).toBe('31')
  })

  it('el CSV abre en Excel: punto y coma, BOM y comillas donde hace falta', () => {
    const csv = csvExogena({ formato: '1007', usa_concepto: true, filas: [fila({ concepto: '4001', nombre: 'Uno; Dos', valor: 1500 })] })
    expect(csv.startsWith('﻿Concepto;Tipo de documento;')).toBe(true)
    expect(csv).toContain('"Uno; Dos"')
    expect(csv.trimEnd().split('\r\n')).toHaveLength(2)
  })

  it('suma las columnas y encuentra un cruce que no cuadra', () => {
    expect(totalExogena([fila({ valor: 0.1 }), fila({ valor: 0.2 })])).toBe(0.3)
    expect(totalExogena([fila({ retencion: 4000 }), fila({ retencion: 1000 })], 'retencion')).toBe(5000)
    const bien = { cuenta_id: 1, cuenta_codigo: '513595', cuenta: 'Otros', columna: 'valor' as const, mayor: 500, reportado: 350, sin_identificar: 150, otros: 0 }
    expect(cruceDescuadrado([bien, { ...bien, cuenta_id: 2, otros: 1 }]).map((c) => c.cuenta_id)).toEqual([2])
  })

  it('avisa lo que falta confirmar', () => {
    const base = { confirmado: true, ajustes_confirmados: true, conceptos_por_confirmar: 0, cuentas_por_confirmar: 0, cuentas_sin_concepto: 0, tope_uvt: 3, uvt: 50000 }
    expect(avisosExogena(base)).toEqual([])
    expect(avisosExogena({ ...base, confirmado: false, conceptos_por_confirmar: 2, cuentas_por_confirmar: 1, uvt: null })).toEqual([
      'El formato (tope y cuantías menores) está por confirmar.',
      'Hay 2 conceptos por confirmar.',
      'Hay 1 cuenta por confirmar.',
      'La UVT del año no está confirmada: nadie se suma en cuantías menores.',
    ])
  })
})
