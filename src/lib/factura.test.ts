import { describe, expect, it } from 'vitest'
import { validarCompra, type BorradorCompra } from './compras'
import {
  aNombreDeOtro,
  buscarProveedor,
  cantidadQueEntra,
  claveItem,
  emparejar,
  emparejeCompleto,
  emparejeConInsumo,
  emparejeVacio,
  lineasDeFactura,
  mismoDocumento,
  type EmisorFactura,
  type Equivalencia,
  type FacturaLeida,
  type RenglonFactura,
} from './factura'

const EMISOR: EmisorFactura = { tipo_documento: 'NIT', numero_documento: '900123456', dv: 7, nombre: 'Lácteos La Pradera S.A.S.', tipo_persona: 'juridica' }

const renglon = (d: Partial<RenglonFactura> = {}): RenglonFactura => ({
  orden: 1,
  clave: 'c:cr-5k',
  codigo: 'CR-5K',
  descripcion: 'Crema de leche x 5 kg',
  cantidad: 3,
  unidadFactura: 'NIU',
  unidad: null,
  valor: 178500,
  iva: 28500,
  ...d,
})
const LECHE = renglon({ orden: 2, clave: 'c:le-01', codigo: 'LE-01', descripcion: 'LECHE ENTERA BOLSA 1 L', cantidad: 24, unidadFactura: 'LTR', unidad: 'l', valor: 72000, iva: 0 })
const FLETE = renglon({ orden: 3, clave: 'd:flete', codigo: null, descripcion: 'Flete', cantidad: 1, unidadFactura: '94', valor: 12000, iva: 0 })

const FACTURA: FacturaLeida = {
  cufe: 'ab12'.repeat(24),
  numero: 'FE-1042',
  fecha: '2026-12-05',
  formaPago: 'credito',
  emisor: EMISOR,
  adquirente: { numero_documento: '901234567', nombre: 'Alimentos de Prueba S.A.S.' },
  renglones: [renglon(), LECHE, FLETE],
  obsequios: [],
  iva: 28500,
  total: 262500,
}

const SABIDO: Equivalencia[] = [
  { clave: 'c:cr-5k', codigo: 'CR-5K', descripcion: 'Crema de leche x 5 kg', unidad_factura: 'NIU', destino: 'insumo', insumo_id: 4, categoria_id: null, unidad: 'kg', contenido: 5 },
  { clave: 'd:flete', codigo: null, descripcion: 'FLETE NACIONAL', unidad_factura: '94', destino: 'gasto', insumo_id: null, categoria_id: 9, unidad: null, contenido: null },
]

describe('reconocer el ítem y el proveedor', () => {
  it('la clave del ítem es su código; sin código, la descripción sin tildes ni mayúsculas', () => {
    expect(claveItem(' CR-5K ', 'Crema')).toBe('c:cr-5k')
    expect(claveItem(null, '  MENÚ   sin Sopa ')).toBe('d:menu sin sopa')
    expect(claveItem('', 'Flete')).toBe('d:flete')
  })

  it('el documento coincide con o sin dígito de verificación', () => {
    expect(mismoDocumento('900123456', EMISOR)).toBe(true)
    expect(mismoDocumento('900.123.456-7', EMISOR)).toBe(true)
    expect(mismoDocumento('9001234568', EMISOR)).toBe(false)
    expect(mismoDocumento(null, EMISOR)).toBe(false)
    expect(mismoDocumento('9001234567', { ...EMISOR, dv: null })).toBe(false)
  })

  it('encuentra al proveedor por documento; si no, propone los de nombre parecido sin documento', () => {
    const lista = [
      { id: 1, nombre: 'Lácteos del Valle', numero_documento: null },
      { id: 2, nombre: 'Lacteos la Pradera', numero_documento: null },
      { id: 3, nombre: 'La Pradera', numero_documento: '800111222' },
      { id: 4, nombre: 'Otro nombre', numero_documento: '9001234567' },
    ]
    expect(buscarProveedor(lista, EMISOR)).toEqual({ exacto: lista[3], parecidos: [] })
    const sin = buscarProveedor(lista.slice(0, 3), { ...EMISOR, nombre: 'LÁCTEOS LA PRADERA' })
    expect(sin.exacto).toBeNull()
    // El que ya tiene otro documento no se propone: es otro proveedor.
    expect(sin.parecidos.map((p) => p.id)).toEqual([2])
  })

  it('a nombre de quién salió', () => {
    expect(aNombreDeOtro({ numero_documento: '222222222222', nombre: 'Consumidor Final' }, null)).toBe('consumidor_final')
    expect(aNombreDeOtro(FACTURA.adquirente, null)).toBeNull()
    expect(aNombreDeOtro(FACTURA.adquirente, '901.234.567-8')).toBeNull()
    expect(aNombreDeOtro(FACTURA.adquirente, '901234567')).toBeNull()
    expect(aNombreDeOtro({ numero_documento: '1020304050', nombre: 'La dueña' }, '901.234.567-8')).toBe('otro')
  })
})

describe('qué es cada renglón', () => {
  it('la primera vez no se sabe; si la factura viene en kilos o litros, cada uno trae 1', () => {
    expect(emparejeCompleto(emparejeVacio(renglon()))).toBe(false)
    expect(emparejeVacio(renglon())).toMatchObject({ destino: null, contenido: null, unidad: null, aprendido: false })
    expect(emparejeVacio(LECHE)).toMatchObject({ contenido: 1, unidad: 'l' })
  })

  it('lo aprendido llega lleno, y avisa si la factura ahora lo describe distinto', () => {
    const [crema, leche, flete] = emparejar(FACTURA.renglones, SABIDO)
    expect(crema).toMatchObject({ destino: 'insumo', insumo_id: 4, unidad: 'kg', contenido: 5, aprendido: true, cambio: null })
    expect(emparejeCompleto(crema)).toBe(true)
    expect(leche.aprendido).toBe(false)
    expect(flete).toMatchObject({ destino: 'gasto', categoria_id: 9, aprendido: true, cambio: 'FLETE NACIONAL' })
  })

  it('al elegir el insumo propone la unidad: la de la factura si sirve, o pregunta cuánto trae', () => {
    // Factura en litros, insumo que se lleva en mililitros: sirve.
    expect(emparejeConInsumo(emparejeVacio(LECHE), LECHE, 7, 'ml', 'l')).toMatchObject({ destino: 'insumo', insumo_id: 7, contenido: 1, unidad: 'l' })
    // Factura por cajas, insumo en gramos: hay que decir cuánto trae cada caja.
    expect(emparejeConInsumo(emparejeVacio(renglon()), renglon(), 4, 'g', 'kg')).toMatchObject({ contenido: null, unidad: 'kg' })
    // Factura por unidades, insumo por unidades.
    expect(emparejeConInsumo(emparejeVacio(renglon()), renglon(), 5, 'und', 'und')).toMatchObject({ contenido: 1, unidad: 'und' })
    // Factura en litros, insumo que se lleva en gramos: no sirve.
    expect(emparejeConInsumo(emparejeVacio(LECHE), LECHE, 4, 'g', 'kg')).toMatchObject({ contenido: null, unidad: 'kg' })
  })

  it('lo que entra es lo facturado por lo que trae cada uno', () => {
    const [crema] = emparejar(FACTURA.renglones, SABIDO)
    expect(cantidadQueEntra(renglon(), crema)).toBe(15)
    expect(cantidadQueEntra(renglon({ cantidad: 2.5 }), { ...crema, contenido: 0.75 })).toBe(1.875)
    expect(cantidadQueEntra(renglon(), emparejeVacio(renglon()))).toBeNull()
  })
})

describe('de la factura a la compra', () => {
  const emparejes = [
    ...emparejar(FACTURA.renglones, SABIDO).slice(0, 1),
    { ...emparejeConInsumo(emparejeVacio(LECHE), LECHE, 7, 'ml', 'l') },
    emparejar(FACTURA.renglones, SABIDO)[2],
  ]

  it('cada renglón pasa con su valor, su IVA y lo que se aprende', () => {
    const [crema, leche, flete] = lineasDeFactura(FACTURA, emparejes)
    expect(crema).toMatchObject({ destino: 'insumo', insumo_id: 4, cantidad: 15, unidad: 'kg', valor: 178500, iva: 28500 })
    expect(crema.alias).toEqual({ clave: 'c:cr-5k', codigo: 'CR-5K', descripcion: 'Crema de leche x 5 kg', unidad_factura: 'NIU', contenido: 5 })
    expect(leche).toMatchObject({ destino: 'insumo', insumo_id: 7, cantidad: 24, unidad: 'l', valor: 72000, iva: 0 })
    expect(flete).toMatchObject({ destino: 'gasto', categoria_id: 9, descripcion: 'Flete', valor: 12000, iva: 0 })
    expect(flete.alias).toEqual({ clave: 'd:flete', codigo: undefined, descripcion: 'Flete', unidad_factura: '94' })
  })

  it('un equipo no se aprende', () => {
    const [equipo] = lineasDeFactura(FACTURA, [{ ...emparejeVacio(renglon()), destino: 'activo', descripcion: 'Batidora' }])
    expect(equipo).toMatchObject({ destino: 'activo', descripcion: 'Batidora', valor: 178500, iva: 28500 })
    expect(equipo.alias).toBeUndefined()
  })

  const borrador = (d: Partial<BorradorCompra> = {}): BorradorCompra => ({
    tercero_id: 3,
    fecha: FACTURA.fecha,
    tipo_soporte: 'factura_electronica',
    numero_soporte: FACTURA.numero,
    nota: '',
    lineas: lineasDeFactura(FACTURA, emparejes),
    comoPago: 'nada',
    valorPagado: null,
    metodo_pago_id: null,
    factura: { cufe: FACTURA.cufe, total: FACTURA.total, emisor: { tipo_documento: 'NIT', numero_documento: '900123456', dv: 7 }, adquirente: FACTURA.adquirente },
    ...d,
  })

  it('la compra lleva el CUFE, el IVA por renglón y lo aprendido; no un IVA para toda la compra', () => {
    const r = validarCompra(borrador({ iva: 99999 }), '2026-12-09')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.datos.cufe).toBe(FACTURA.cufe)
    expect(r.datos.total_factura).toBe(262500)
    expect(r.datos.emisor).toEqual({ tipo_documento: 'NIT', numero_documento: '900123456', dv: 7 })
    expect(r.datos.iva).toBeUndefined()
    expect(r.datos.lineas.map((l) => l.iva)).toEqual([28500, 0, 0])
    expect(r.datos.lineas[0]).toMatchObject({ alias: { clave: 'c:cr-5k', contenido: 5 } })
    expect(r.aPagar).toBe(262500)
  })

  it('sin responder qué es un renglón no se puede guardar', () => {
    const r = validarCompra(borrador({ lineas: lineasDeFactura(FACTURA, FACTURA.renglones.map(emparejeVacio)) }), '2026-12-09')
    expect(r).toEqual({ ok: false, mensaje: 'Ítem 1: Elige en qué se gastó.', paso: 2 })
  })

  it('si los renglones no suman el total de la factura, se registra a mano', () => {
    const r = validarCompra(borrador({ factura: { ...borrador().factura!, total: 262500.01 } }), '2026-12-09')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.mensaje).toMatch(/no suman el total de la factura/)
  })

  it('una compra a mano no manda nada de factura', () => {
    const r = validarCompra(borrador({ factura: null, iva: 28500 }), '2026-12-09')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.datos.cufe).toBeUndefined()
    expect(r.datos.iva).toBe(28500)
    expect(r.datos.lineas.every((l) => l.iva === undefined && !('alias' in l && l.alias))).toBe(true)
  })
})
