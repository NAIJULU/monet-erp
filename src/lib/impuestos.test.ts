import { describe, expect, it } from 'vitest'
import { formatoPesos } from './formato'
import {
  aPagarProveedor,
  avisosProveedor,
  csvIca,
  csvIva,
  csvRetenciones,
  esPendiente,
  liquidarVenta,
  mismaRespuesta,
  nombreImpuesto,
  pendientesDe,
  respuestasDe,
  rutDesactualizado,
  sentidoSaldo,
  textoAviso,
  textoAvisoProveedor,
  textoBaseRetencion,
  textoImpuestosProducto,
  textoPorcentaje,
  textoRespuesta,
  textoRetencion,
  textoTopeEfectivo,
  topeEfectivoEnPesos,
  type DatosTributarios,
  type ImpuestoVenta,
  type InformeImpuestos,
  type ProductoImpuestos,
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

/* ------------------------- Impuestos de lo que se vende ------------------------- */

const IVA: ImpuestoVenta = { id: 1, nombre: 'IVA', tipo: 'iva', tarifa: 19, cuenta_id: 10, suma_a_base_iva: null, confirmado: true, activo: true }
const ULTRA: ImpuestoVenta = {
  id: 2,
  nombre: 'Impuesto a ultraprocesados',
  tipo: 'otro',
  tarifa: 20,
  cuenta_id: 11,
  suma_a_base_iva: null,
  confirmado: true,
  activo: true,
}
const valores = (l: ReturnType<typeof liquidarVenta>) => [l.ingreso, ...l.impuestos.map((i) => i.valor)]

describe('liquidarVenta (unit:imp-01): el impuesto va dentro del precio', () => {
  it('sin impuestos todo es ingreso', () => {
    expect(liquidarVenta(8000, [])).toEqual({ ingreso: 8000, impuestos: [] })
  })

  it('separa el IVA y el ingreso es lo que queda', () => {
    expect(valores(liquidarVenta(24000, [IVA]))).toEqual([20168.07, 3831.93])
    expect(valores(liquidarVenta(4000, [IVA]))).toEqual([3361.34, 638.66])
    expect(valores(liquidarVenta(8000, [IVA]))).toEqual([6722.69, 1277.31])
  })

  it('otro impuesto solo no necesita saber nada del IVA', () => {
    expect(valores(liquidarVenta(13900, [ULTRA]))).toEqual([11583.33, 2316.67])
  })

  it('con IVA, el otro impuesto puede o no hacer parte de su base', () => {
    expect(valores(liquidarVenta(13900, [IVA, { ...ULTRA, suma_a_base_iva: false }]))).toEqual([10000, 1900, 2000])
    expect(valores(liquidarVenta(14280, [IVA, { ...ULTRA, suma_a_base_iva: true }]))).toEqual([10000, 2280, 2000])
  })

  it('no liquida si falta decir si hace parte de la base, ni con dos IVA', () => {
    expect(() => liquidarVenta(13900, [IVA, ULTRA])).toThrow(/hace parte de la base del IVA/)
    expect(() => liquidarVenta(13900, [IVA, { ...IVA, id: 3, tarifa: 5 }])).toThrow(/dos IVA/)
  })

  it('el ingreso más los impuestos siempre suman el total, al centavo', () => {
    const impuestos = [IVA, { ...ULTRA, suma_a_base_iva: true }]
    for (let centavos = 1; centavos <= 300_000; centavos += 37) {
      const total = centavos / 100
      const l = liquidarVenta(total, impuestos)
      const suma = Math.round((l.ingreso + l.impuestos.reduce((s, i) => s + i.valor, 0)) * 100)
      expect(suma).toBe(centavos)
    }
  })

  it('acepta tarifas con decimales', () => {
    expect(valores(liquidarVenta(10250, [{ ...IVA, tarifa: 2.5 }]))).toEqual([10000, 250])
  })
})

describe('respuestas por producto (unit:imp-02)', () => {
  const producto = (respuestas: ProductoImpuestos['respuestas']): ProductoImpuestos => ({
    id: 1,
    nombre: 'Paleta',
    activo: true,
    respuestas,
    pendiente: false,
  })
  const si = (canal: 'pedido' | 'feria', impuesto_id = 1, desde = '2027-02-01') => ({ canal, impuesto_id, aplica: true, desde })
  const no = (canal: 'pedido' | 'feria', impuesto_id = 1, desde = '2027-02-01') => ({ canal, impuesto_id, aplica: false, desde })

  it('nombra el impuesto con su tarifa una sola vez', () => {
    expect(nombreImpuesto(IVA)).toBe('IVA 19 %')
    expect(nombreImpuesto({ nombre: 'IVA 5 %', tarifa: 5 })).toBe('IVA 5 %')
  })

  it('separa la respuesta de cada canal', () => {
    const p = producto([si('pedido'), no('feria')])
    expect(respuestasDe(p, 1).pedido?.aplica).toBe(true)
    expect(respuestasDe(p, 1).feria?.aplica).toBe(false)
    expect(respuestasDe(p, 2)).toEqual({ pedido: null, feria: null })
    expect(mismaRespuesta(p, 1)).toBe(false)
    expect(mismaRespuesta(p, 2)).toBe(true)
    expect(mismaRespuesta(producto([si('pedido'), si('feria')]), 1)).toBe(true)
    expect(mismaRespuesta(producto([si('pedido'), si('feria', 1, '2027-03-01')]), 1)).toBe(false)
    expect(mismaRespuesta(producto([si('pedido')]), 1)).toBe(false)
  })

  it('dice la respuesta en palabras', () => {
    expect(textoRespuesta(null)).toBe('Sin definir')
    expect(textoRespuesta(si('pedido'), HOY)).toMatch(/^Sí, desde el 1 de feb/)
    expect(textoRespuesta(no('pedido', 1, '2026-01-01'), HOY)).toBe('No')
    expect(textoRespuesta(no('pedido'), HOY)).toMatch(/^No, desde el 1 de feb/)
  })

  it('resume el producto en una línea, solo con los impuestos activos', () => {
    expect(textoImpuestosProducto(producto([]), [IVA, ULTRA], HOY)).toBe('IVA 19 %: sin definir · Impuesto a ultraprocesados 20 %: sin definir')
    const p = producto([si('pedido'), si('feria'), no('pedido', 2), no('feria', 2)])
    expect(textoImpuestosProducto(p, [IVA, ULTRA], HOY)).toMatch(/^Lleva IVA 19 % desde el 1 de feb.* · No lleva Impuesto a ultraprocesados 20 %$/)
    expect(textoImpuestosProducto(p, [IVA, { ...ULTRA, activo: false }], HOY)).not.toMatch(/ultraprocesados/)
    expect(textoImpuestosProducto(producto([si('pedido'), no('feria')]), [IVA], HOY)).toMatch(/en pedidos sí, desde el 1 de feb.*, en ferias no/)
    expect(textoImpuestosProducto(producto([]), [], HOY)).toBe('No hay impuestos de venta activos.')
  })
})

describe('informe de impuestos (unit:imp-03)', () => {
  const informe: InformeImpuestos = {
    desde: '2027-02-01',
    hasta: '2027-02-28',
    retenciones: {
      filas: [
        {
          concepto: 'compras',
          tarifa: 2.5,
          cuenta_codigo: '236540',
          cuenta: 'Retención por compras',
          tercero_id: 7,
          tercero: 'Lácteos; del Valle',
          documento: '900123456',
          base: 1000000,
          valor: 25000,
        },
      ],
      otros_movimientos: -10000,
      total_periodo: 15000,
      saldo_anterior: 5000,
      saldo_final: 20000,
    },
    iva: { generado: 3831.93, descontable: 19000, diferencia: -15168.07, saldo: -15168.07 },
    otros: [{ cuenta_codigo: '249505', cuenta: 'Impuesto a ultraprocesados por pagar', nombre: 'Impuesto a ultraprocesados', valor: 2000, saldo: 2000 }],
    ica: {
      base: 20168.07,
      cuentas: [
        { id: 1, codigo: '412001', nombre: 'Venta de helados envueltos', suma_ica: true, valor: 20168.07 },
        { id: 2, codigo: '429505', nombre: 'Ingresos diversos', suma_ica: null, valor: 40000 },
      ],
      por_definir: 40000,
      municipios: [
        { id: 1, municipio: 'Restrepo', departamento: 'Meta', base: 'ingresos', tarifa_por_mil: 4, confirmado: false, nota: null, base_gravable: 20168.07, valor: null },
        { id: 2, municipio: 'Medellín', departamento: 'Antioquia', base: 'cero', tarifa_por_mil: null, confirmado: false, nota: null, base_gravable: 0, valor: 0 },
      ],
      regimen_empresa: 'por_definir',
    },
  }
  const filas = (csv: string) => csv.replace('\uFEFF', '').trim().split('\r\n')

  it('dice si el saldo es a pagar o a favor', () => {
    expect([sentidoSaldo(10), sentidoSaldo(-10), sentidoSaldo(0)]).toEqual(['a pagar', 'a favor', 'en cero'])
  })

  it('exporta las retenciones con sus totales', () => {
    const f = filas(csvRetenciones(informe))
    expect(f[0]).toBe('Concepto;Tercero;Documento;Cuenta;Base;Tarifa %;Retenido')
    expect(f[1]).toBe('Compras;"Lácteos; del Valle";900123456;236540;1000000;2,50;25000')
    expect(f[2]).toBe('Otros movimientos de las cuentas de retención;;;;;;-10000')
    expect(f.at(-1)).toBe('Queda por pagar;;;;;;20000')
    expect(filas(csvRetenciones({ ...informe, retenciones: { ...informe.retenciones, otros_movimientos: 0 } }))).toHaveLength(5)
  })

  it('exporta el IVA y los demás impuestos de la venta', () => {
    const f = filas(csvIva(informe))
    expect(f[1]).toBe('IVA generado en las ventas;;3831,93;')
    expect(f[3]).toBe('IVA: generado menos descontable;;-15168,07;-15168,07')
    expect(f[4]).toBe('Impuesto a ultraprocesados;249505;2000;2000')
  })

  it('exporta el ICA: municipios y cuentas, y avisa de la tarifa sin confirmar', () => {
    const f = filas(csvIca(informe))
    expect(f[1]).toBe('Restrepo;Meta;20168,07;4;Tarifa por confirmar')
    expect(f[2]).toBe('Medellín;Antioquia;0;;0')
    expect(f.at(-2)).toBe('412001;Venta de helados envueltos;20168,07;Sí;')
    expect(f.at(-1)).toBe('429505;Ingresos diversos;40000;Por definir;')
  })
})
