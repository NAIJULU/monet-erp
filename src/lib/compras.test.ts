import { describe, expect, it } from 'vitest'
import {
  cambioDePrecio,
  estadoPago,
  lineaDesdeItem,
  precioEnUnidad,
  precioPorUnidad,
  saldoCompra,
  textoPrecio,
  totalLineas,
  unidadDePrecio,
  validarCompra,
  validarPago,
  type BorradorCompra,
  type LineaBorrador,
} from './compras'
import { formatoPesos } from './formato'

const HOY = '2026-12-11'

const insumo = (d: Partial<LineaBorrador> = {}): LineaBorrador => ({
  clave: 'a',
  destino: 'insumo',
  insumo_id: 3,
  categoria_id: null,
  descripcion: '',
  cantidad: 5,
  unidad: 'kg',
  valor: 90000,
  ...d,
})
const gasto = (d: Partial<LineaBorrador> = {}): LineaBorrador => ({
  clave: 'b',
  destino: 'gasto',
  insumo_id: null,
  categoria_id: 8,
  descripcion: 'Domicilio',
  cantidad: null,
  unidad: null,
  valor: 8000,
  ...d,
})
const borrador = (d: Partial<BorradorCompra> = {}): BorradorCompra => ({
  tercero_id: 1,
  fecha: HOY,
  tipo_soporte: 'tiquete',
  numero_soporte: '',
  nota: '',
  lineas: [insumo(), gasto()],
  comoPago: 'toda',
  valorPagado: null,
  metodo_pago_id: 1,
  ...d,
})

describe('precios de compra (unit:com-10)', () => {
  it('calcula cuánto sale cada unidad en la unidad en que se compró', () => {
    expect(precioPorUnidad(90000, 5)).toBe(18000)
    expect(precioPorUnidad(2500, 500)).toBe(5)
    expect(precioPorUnidad(10000, 3)).toBe(3333.3333)
  })

  it('no inventa un precio si falta la cantidad o el valor', () => {
    expect(precioPorUnidad(null, 5)).toBeNull()
    expect(precioPorUnidad(90000, null)).toBeNull()
    expect(precioPorUnidad(90000, 0)).toBeNull()
    expect(precioPorUnidad(0, 5)).toBeNull()
  })

  it('pasa el último precio (guardado por unidad base) a la unidad que se está escribiendo', () => {
    expect(precioEnUnidad(18, 'g', 'kg')).toBe(18000)
    expect(precioEnUnidad(18000, 'kg', 'g')).toBe(18)
    expect(precioEnUnidad(5000, 'l', 'ml')).toBe(5)
    expect(precioEnUnidad(150, 'und', 'und')).toBe(150)
    expect(precioEnUnidad(18, 'g', 'l')).toBeNull()
    expect(precioEnUnidad(null, 'g', 'kg')).toBeNull()
    expect(precioEnUnidad(18, null, 'kg')).toBeNull()
  })

  it('habla de precios por kilo y por litro, no por gramo', () => {
    expect(unidadDePrecio('g')).toBe('kg')
    expect(unidadDePrecio('ml')).toBe('l')
    expect(unidadDePrecio('kg')).toBe('kg')
    expect(unidadDePrecio('und')).toBe('und')
    expect(textoPrecio(18000, 'kg')).toBe(`${formatoPesos(18000)} por kg`)
    expect(textoPrecio(150, 'und')).toBe(`${formatoPesos(150)} por unidad`)
    expect(textoPrecio(null, 'kg')).toBeNull()
  })

  it('dice si el precio subió, bajó o sigue igual frente a la última compra', () => {
    expect(cambioDePrecio(18000, 18000)).toBe('igual')
    expect(cambioDePrecio(18050, 18000)).toBe('igual')
    expect(cambioDePrecio(19000, 18000)).toBe('subio')
    expect(cambioDePrecio(17000, 18000)).toBe('bajo')
    expect(cambioDePrecio(18000, null)).toBeNull()
    expect(cambioDePrecio(null, 18000)).toBeNull()
  })
})

describe('saldo y estado de una compra (unit:com-11)', () => {
  it('el total es la suma de lo pagado por cada cosa', () => {
    expect(totalLineas([insumo(), gasto()])).toBe(98000)
    expect(totalLineas([insumo({ valor: null }), gasto()])).toBe(8000)
    expect(totalLineas([])).toBe(0)
    expect(totalLineas([insumo({ valor: 0.1 }), insumo({ valor: 0.2 })])).toBe(0.3)
  })

  it('el saldo descuenta solo los pagos que siguen en pie', () => {
    expect(saldoCompra(50000, [])).toBe(50000)
    expect(saldoCompra(50000, [{ valor: 20000, estado: 'registrado' }])).toBe(30000)
    expect(
      saldoCompra(50000, [
        { valor: 20000, estado: 'registrado' },
        { valor: 30000, estado: 'anulado' },
      ]),
    ).toBe(30000)
    expect(
      saldoCompra(50000, [
        { valor: 20000, estado: 'registrado' },
        { valor: 30000, estado: 'registrado' },
      ]),
    ).toBe(0)
  })

  it('dice si está pagada, pagada en parte, por pagar o anulada', () => {
    expect(estadoPago({ total: 50000, pagado: 50000, estado: 'registrada' })).toBe('pagada')
    expect(estadoPago({ total: 50000, pagado: 20000, estado: 'registrada' })).toBe('parcial')
    expect(estadoPago({ total: 50000, pagado: 0, estado: 'registrada' })).toBe('por_pagar')
    expect(estadoPago({ total: 50000, pagado: 50000, estado: 'anulada' })).toBe('anulada')
  })
})

describe('validar la compra antes de enviarla (unit:com-12)', () => {
  it('acepta una compra completa y la paga toda', () => {
    const r = validarCompra(borrador(), HOY)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pago).toEqual({ valor: 98000, metodo_pago_id: 1, toda: true })
    expect(r.datos.lineas).toEqual([
      { destino: 'insumo', insumo_id: 3, cantidad: 5, unidad: 'kg', valor: 90000 },
      { destino: 'gasto', categoria_id: 8, descripcion: 'Domicilio', valor: 8000 },
    ])
  })

  it('a crédito no pide método de pago ni manda pago', () => {
    const r = validarCompra(borrador({ comoPago: 'nada', metodo_pago_id: null }), HOY)
    expect(r).toMatchObject({ ok: true, pago: null })
  })

  it('pagada en parte exige un valor que no pase del total', () => {
    expect(validarCompra(borrador({ comoPago: 'parte', valorPagado: null }), HOY)).toEqual({ ok: false, mensaje: 'Escribe cuánto pagaste.', paso: 3 })
    expect(validarCompra(borrador({ comoPago: 'parte', valorPagado: 40000 }), HOY)).toMatchObject({
      ok: true,
      pago: { valor: 40000, metodo_pago_id: 1, toda: false },
    })
    const r = validarCompra(borrador({ comoPago: 'parte', valorPagado: 120000 }), HOY)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.mensaje).toContain('Pagaste más que el total')
  })

  it('si pagó, pide con qué', () => {
    expect(validarCompra(borrador({ metodo_pago_id: null }), HOY)).toEqual({ ok: false, mensaje: 'Elige con qué pagaste.', paso: 3 })
  })

  it('dice qué falta en palabras de quien compra', () => {
    expect(validarCompra(borrador({ tercero_id: null }), HOY)).toEqual({ ok: false, mensaje: 'Elige a quién le compraste.', paso: 1 })
    expect(validarCompra(borrador({ lineas: [] }), HOY)).toEqual({ ok: false, mensaje: 'Agrega al menos una cosa comprada.', paso: 2 })
    expect(validarCompra(borrador({ fecha: '2026-12-12' }), HOY)).toEqual({ ok: false, mensaje: 'La fecha no puede ser futura.', paso: 1 })
    expect(validarCompra(borrador({ lineas: [insumo({ insumo_id: null })] }), HOY)).toEqual({ ok: false, mensaje: 'Ítem 1: Elige qué compraste.', paso: 2 })
    expect(validarCompra(borrador({ lineas: [insumo(), insumo({ cantidad: null })] }), HOY)).toEqual({
      ok: false,
      mensaje: 'Ítem 2: Escribe cuánto compraste.',
      paso: 2,
    })
    expect(validarCompra(borrador({ lineas: [insumo({ unidad: null })] }), HOY)).toEqual({ ok: false, mensaje: 'Ítem 1: Elige la unidad.', paso: 2 })
    expect(validarCompra(borrador({ lineas: [insumo({ valor: 0 })] }), HOY)).toEqual({ ok: false, mensaje: 'Ítem 1: Escribe cuánto pagaste.', paso: 2 })
    expect(validarCompra(borrador({ lineas: [gasto({ categoria_id: null })] }), HOY)).toEqual({ ok: false, mensaje: 'Ítem 1: Elige en qué se gastó.', paso: 2 })
  })

  it('un pago posterior no pasa del saldo ni es anterior a la compra', () => {
    const base = { valor: 20000, saldo: 30000, fecha: HOY, fechaCompra: '2026-12-09', metodo_pago_id: 1 }
    expect(validarPago(base, HOY)).toBeNull()
    expect(validarPago({ ...base, valor: null }, HOY)).toBe('Escribe cuánto pagaste.')
    expect(validarPago({ ...base, valor: 30001 }, HOY)).toContain('Es más de lo que se debe')
    expect(validarPago({ ...base, metodo_pago_id: null }, HOY)).toBe('Elige con qué pagaste.')
    expect(validarPago({ ...base, fecha: '2026-12-12' }, HOY)).toBe('La fecha no puede ser futura.')
    expect(validarPago({ ...base, fecha: '2026-12-08' }, HOY)).toBe('El pago no puede ser anterior a la compra.')
  })

  it('un ítem ya comprado se agrega con su cantidad y unidad, sin valor', () => {
    expect(
      lineaDesdeItem(
        { destino: 'insumo', insumo_id: 4, categoria_id: null, nombre: 'Leche', descripcion: null, unidad: 'l', cantidad: 20, valor: 90000, costo_unitario: 4500, unidad_base: 'l', fecha: HOY },
        'x',
      ),
    ).toEqual({ clave: 'x', destino: 'insumo', insumo_id: 4, categoria_id: null, descripcion: '', cantidad: 20, unidad: 'l', valor: null })
  })
})

describe('compras con IVA, retención y equipos (unit:com-01)', () => {
  const equipo = (d: Partial<LineaBorrador> = {}): LineaBorrador => ({
    clave: 'e',
    destino: 'activo',
    insumo_id: null,
    categoria_id: null,
    descripcion: 'Congelador',
    cantidad: null,
    unidad: null,
    valor: 2400000,
    ...d,
  })

  it('un equipo solo necesita qué es y cuánto costó', () => {
    const r = validarCompra(borrador({ lineas: [equipo()] }), HOY)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.datos.lineas).toEqual([{ destino: 'activo', descripcion: 'Congelador', valor: 2400000 }])
    expect(validarCompra(borrador({ lineas: [equipo({ descripcion: ' ' })] }), HOY)).toEqual({ ok: false, mensaje: 'Ítem 1: Escribe qué equipo compraste.', paso: 2 })
  })

  it('el IVA es opcional y no puede ser todo lo pagado', () => {
    const sin = validarCompra(borrador(), HOY)
    expect(sin.ok && sin.datos.iva).toBeUndefined()
    const con = validarCompra(borrador({ iva: 15647 }), HOY)
    expect(con.ok && con.datos.iva).toBe(15647)
    expect(validarCompra(borrador({ iva: 98000 }), HOY)).toEqual({ ok: false, mensaje: 'El IVA no puede ser igual ni mayor que lo que pagaste.', paso: 2 })
  })

  it('si hay retención hay que decir si se descontó', () => {
    expect(validarCompra(borrador({ retencion: 2450 }), HOY)).toEqual({ ok: false, mensaje: 'Dinos si le descontaste la retención al proveedor.', paso: 3 })
    expect(validarCompra(borrador({ retencion: 0 }), HOY).ok).toBe(true)
  })

  it('descontada: «sí, toda» paga el total menos la retención', () => {
    const r = validarCompra(borrador({ retencion: 2450, retencionDescontada: true }), HOY)
    expect(r).toMatchObject({ ok: true, aPagar: 95550, pago: { valor: 95550, toda: true }, datos: { retencion_descontada: true } })
    const pasada = validarCompra(borrador({ retencion: 2450, retencionDescontada: true, comoPago: 'parte', valorPagado: 96000 }), HOY)
    expect(pasada.ok).toBe(false)
    if (!pasada.ok) expect(pasada.mensaje).toContain('ya sin la retención')
  })

  it('no descontada: se le paga completo', () => {
    expect(validarCompra(borrador({ retencion: 2450, retencionDescontada: false }), HOY)).toMatchObject({
      ok: true,
      aPagar: 98000,
      pago: { valor: 98000, toda: true },
      datos: { retencion_descontada: false },
    })
  })

  it('lo retenido no cuenta como deuda', () => {
    expect(saldoCompra(1000000, [{ valor: 975000, estado: 'registrado' }], 25000)).toBe(0)
    expect(estadoPago({ total: 1000000, pagado: 975000, retenido: 25000, estado: 'registrada' })).toBe('pagada')
    expect(estadoPago({ total: 1000000, pagado: 975000, estado: 'registrada' })).toBe('parcial')
  })
})
