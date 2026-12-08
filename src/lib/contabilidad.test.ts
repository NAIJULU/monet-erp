import { describe, expect, it } from 'vitest'
import {
  agruparBalance,
  csvBalance,
  csvDiario,
  cuadre,
  digitoVerificacion,
  documentoTercero,
  nombreMes,
  nombreOrigen,
  parsearCatalogo,
  saldoNatural,
  totalComprobante,
  type Comprobante,
  type FilaBalance,
} from './contabilidad'

describe('parsearCatalogo (unit:cat-01)', () => {
  it('lee código y nombre con punto y coma, e ignora el encabezado', () => {
    const { cuentas, errores } = parsearCatalogo('Código;Nombre\n110505;Caja general\n111005;Banco\n')
    expect(errores).toEqual([])
    expect(cuentas).toEqual([
      { codigo: '110505', nombre: 'Caja general' },
      { codigo: '111005', nombre: 'Banco' },
    ])
  })

  it('acepta tabulador (pegado desde Excel), comas, puntos en el código y la naturaleza', () => {
    expect(parsearCatalogo('1105.05\tCaja general\tDébito\n2205 05\tProveedores\tcrédito').cuentas).toEqual([
      { codigo: '110505', nombre: 'Caja general', naturaleza: 'debito' },
      { codigo: '220505', nombre: 'Proveedores', naturaleza: 'credito' },
    ])
    expect(parsearCatalogo('523550,Transporte, fletes y domicilios').cuentas).toEqual([
      { codigo: '523550', nombre: 'Transporte, fletes y domicilios' },
    ])
    expect(parsearCatalogo('﻿"110505";"Caja; la de la tienda"').cuentas[0].codigo).toBe('110505')
  })

  it('señala renglones malos y repetidos sin detenerse', () => {
    const { cuentas, errores } = parsearCatalogo('110505;Caja\nABC;Mala\n110505;Otra caja\n130505;\n011;Con cero')
    expect(cuentas).toHaveLength(1)
    expect(errores).toEqual([
      'Renglón 2: "ABC" no es un código de cuenta.',
      'Renglón 3: la cuenta 110505 está repetida.',
      'Renglón 4: la cuenta 130505 no tiene nombre.',
      'Renglón 5: el código 011 no puede empezar por cero.',
    ])
  })

  it('avisa si el archivo viene vacío', () => {
    expect(parsearCatalogo('\n\n').errores).toEqual(['El archivo no trae cuentas.'])
    expect(parsearCatalogo('Código;Nombre').errores).toEqual(['El archivo no trae cuentas.'])
  })
})

describe('cuadre', () => {
  it('cuadra cuando débitos y créditos son iguales y mayores que cero', () => {
    expect(cuadre([{ debito: 180000, credito: null }, { debito: null, credito: 180000 }])).toEqual({
      debitos: 180000,
      creditos: 180000,
      diferencia: 0,
      cuadra: true,
    })
  })

  it('dice cuánto falta y no se confunde con centavos', () => {
    expect(cuadre([{ debito: 0.1, credito: null }, { debito: 0.2, credito: null }, { debito: null, credito: 0.3 }]).cuadra).toBe(true)
    expect(cuadre([{ debito: 100, credito: null }, { debito: null, credito: 90 }])).toMatchObject({ diferencia: 10, cuadra: false })
    expect(cuadre([]).cuadra).toBe(false)
  })
})

describe('balance de prueba', () => {
  const fila = (codigo: string, naturaleza: 'debito' | 'credito', debitos: number, creditos: number): FilaBalance => ({
    cuenta_id: Number(codigo),
    codigo,
    nombre: codigo,
    clase: Number(codigo[0]),
    naturaleza,
    saldo_inicial: 0,
    debitos,
    creditos,
    saldo_final: debitos - creditos,
  })

  it('agrupa por clase, en orden, y verifica que cuadre', () => {
    const r = agruparBalance([fila('412001', 'credito', 0, 500000), fila('130505', 'debito', 500000, 0), fila('110505', 'debito', 200000, 200000)])
    expect(r.grupos.map((g) => [g.nombre, g.filas.map((f) => f.codigo)])).toEqual([
      ['Activo', ['110505', '130505']],
      ['Ingresos', ['412001']],
    ])
    expect(r.grupos[0]).toMatchObject({ debitos: 700000, creditos: 200000, saldo_final: 500000 })
    expect(r).toMatchObject({ debitos: 700000, creditos: 700000, cuadra: true })
    expect(agruparBalance([fila('110505', 'debito', 10, 0)]).cuadra).toBe(false)
  })

  it('muestra el saldo por el lado natural de la cuenta', () => {
    expect(saldoNatural(500000, 'debito')).toBe(500000)
    expect(saldoNatural(-500000, 'credito')).toBe(500000)
    expect(saldoNatural(0, 'credito')).toBe(0)
  })

  it('exporta con coma decimal y punto y coma', () => {
    expect(csvBalance([{ ...fila('110505', 'debito', 1000.5, 0), nombre: 'Caja; general' }])).toBe(
      '﻿Cuenta;Nombre;Saldo anterior;Débitos;Créditos;Saldo final\r\n110505;"Caja; general";0;1000,50;0;1000,50\r\n',
    )
  })
})

describe('comprobantes', () => {
  const comprobante: Comprobante = {
    id: 1,
    tipo: 'CE',
    numero: 12,
    fecha: '2027-02-03',
    descripcion: 'Recibo de energía',
    evento: 'gasto',
    origen_tabla: 'movimientos_financieros',
    origen_id: 7,
    reversa_de: null,
    creado_en: '2027-02-03T15:00:00Z',
    lineas: [
      { id: 1, cuenta_id: 1, cuenta: '513530 Energía eléctrica', tercero: null, debito: 180000, credito: 0, detalle: null },
      { id: 2, cuenta_id: 2, cuenta: '110505 Caja general', tercero: null, debito: 0, credito: 180000, detalle: null },
    ],
  }

  it('suma el total y nombra el origen', () => {
    expect(totalComprobante(comprobante)).toBe(180000)
    expect(nombreOrigen('pedidos', 4)).toBe('Pedido #4')
    expect(nombreOrigen(null, null)).toBe('Asiento hecho a mano')
  })

  it('exporta el libro diario, una línea por movimiento', () => {
    const renglones = csvDiario([comprobante]).split('\r\n')
    expect(renglones[1]).toBe('2027-02-03;CE-12;Recibo de energía;513530;Energía eléctrica;;180000;0;Ingresos y gastos · registro #7')
    expect(renglones[2]).toBe('2027-02-03;CE-12;Recibo de energía;110505;Caja general;;0;180000;Ingresos y gastos · registro #7')
  })
})

describe('terceros y fechas', () => {
  it('calcula el dígito de verificación del NIT', () => {
    expect(digitoVerificacion('800197268')).toBe(4) // DIAN
    expect(digitoVerificacion('899.999.090')).toBe(2) // Ministerio de Hacienda
    expect(digitoVerificacion('')).toBeNull()
  })

  it('escribe el documento del tercero', () => {
    expect(documentoTercero({ tipo_documento: 'NIT', numero_documento: '800197268', digito_verificacion: 4 })).toBe('NIT 800197268-4')
    expect(documentoTercero({ tipo_documento: 'CC', numero_documento: '1020304050', digito_verificacion: null })).toBe('CC 1020304050')
    expect(documentoTercero({ tipo_documento: null, numero_documento: null, digito_verificacion: null })).toBe('Sin documento')
  })

  it('nombra el mes', () => {
    expect(nombreMes(2027, 2)).toBe('febrero de 2027')
  })
})
