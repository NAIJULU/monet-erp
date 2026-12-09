import { describe, expect, it } from 'vitest'
import {
  capaEnUso,
  costoPorUnidad,
  csvInventarioValorizado,
  csvKardex,
  estadoCuadre,
  nombreTipoKardex,
  productosBajoCosto,
  resumenValorizado,
  textoCapa,
  type CapaCosto,
  type CostoRealProducto,
  type ItemValorizado,
  type PrecioActivo,
} from './costeo'

const capa = (c: Partial<CapaCosto>): CapaCosto => ({
  id: 1,
  fecha: '2026-12-03',
  origen: 'compra',
  cantidad: 100,
  saldo: 100,
  costo_total: 32500,
  costo_unitario: 325,
  estimado: false,
  incompleto: false,
  agotada_en: null,
  proveedor: null,
  compra_id: null,
  produccion_id: null,
  ...c,
})

const item = (i: Partial<ItemValorizado>): ItemValorizado => ({
  tipo: 'insumo',
  id: 1,
  nombre: 'Vasos',
  clase: 'empaque',
  unidad: 'und',
  cantidad: 70,
  valor: 24500,
  estimado: false,
  incompleto: false,
  descubierto: false,
  ...i,
})

describe('historial de costo por capas (unit:peps-01)', () => {
  const vieja = capa({ id: 1, saldo: 0, agotada_en: '2026-12-20', proveedor: 'Lácteos del Valle' })
  const nueva = capa({ id: 2, fecha: '2026-12-18', cantidad: 1500, saldo: 1200, costo_total: 525000, costo_unitario: 350 })
  const sinTocar = capa({ id: 3, fecha: '2026-12-22', costo_unitario: 360, costo_total: 36000 })

  it('la capa en uso es la más antigua que aún tiene existencia', () => {
    expect(capaEnUso([sinTocar, nueva, vieja])?.id).toBe(2)
    expect(capaEnUso([vieja])).toBeNull()
    expect(capaEnUso([capa({ id: 9, origen: 'descubierto', cantidad: 0, saldo: -5 })])).toBeNull()
  })

  it('con la misma fecha manda el orden en que entraron', () => {
    expect(capaEnUso([capa({ id: 8 }), capa({ id: 7 })])?.id).toBe(7)
  })

  it('dice cuánto costó, de dónde vino y cuándo se acabó', () => {
    const t = textoCapa(vieja, 'und')
    expect(t.costo).toMatch(/^\$\s325 por und$/)
    expect(t.detalle).toMatch(/^Comprado el 3 de dic\.? de 2026 a Lácteos del Valle · se acabó el 20 de dic\.? de 2026$/)
    expect(t.aviso).toBeNull()
  })

  it('en la capa en uso dice cuánto queda', () => {
    expect(textoCapa(nueva, 'und', true).detalle).toMatch(/en uso · quedan 1\.200 und$/)
    expect(textoCapa(sinTocar, 'und', true).detalle).toMatch(/en uso · está completa$/)
    expect(textoCapa(sinTocar, 'und').detalle).toMatch(/sin tocar · 100 und$/)
  })

  it('marca lo estimado y lo incompleto', () => {
    const estimada = textoCapa(capa({ origen: 'ajuste', estimado: true }), 'und')
    expect(estimada.costo).toMatch(/^≈ \$\s325 por und$/)
    expect(estimada.detalle).toMatch(/^Entró sin compra el/)
    expect(estimada.aviso).toMatch(/último costo conocido/)
    expect(textoCapa(capa({ origen: 'produccion', estimado: true }), 'und').aviso).toMatch(/costo estimado/)
    expect(textoCapa(capa({ origen: 'produccion', incompleto: true, estimado: true }), 'und').aviso).toMatch(/no incluye todo/)
  })

  it('una entrada sin costo no inventa un precio', () => {
    expect(textoCapa(capa({ costo_total: 0, costo_unitario: 0, estimado: true, origen: 'ajuste' }), 'g').costo).toBe('Sin costo conocido')
  })

  it('el descubierto explica que se gastó de más', () => {
    const t = textoCapa(capa({ origen: 'descubierto', cantidad: 0, saldo: -20, costo_total: 0, costo_unitario: null, estimado: true }), 'und')
    expect(t.costo).toBe('Sin costo real todavía')
    expect(t.detalle).toBe('Se gastaron 20 und más de lo que había entrado')
  })
})

const real = (c: Partial<CostoRealProducto>): CostoRealProducto => ({
  presentacion_id: 1,
  ultimo_costo: 2000,
  ultimo_fecha: '2026-12-05',
  ultimo_estimado: false,
  ultimo_incompleto: false,
  en_uso_costo: 2000,
  en_uso_fecha: '2026-12-05',
  existencia_valor: 20000,
  ...c,
})

const precio = (p: Partial<PrecioActivo>): PrecioActivo => ({
  regla_id: 1,
  presentacion_id: null,
  precio_unitario: 3000,
  regla: 'Mayorista general',
  cliente: null,
  canal: 'mayorista',
  ...p,
})

describe('productos que se venden por debajo de lo que cuestan (unit:inv-02, CA 4.8)', () => {
  it('avisa cuando el costo real supera el precio activo más bajo', () => {
    const r = productosBajoCosto(
      [real({ en_uso_costo: 2600 })],
      [precio({}), precio({ regla_id: 2, presentacion_id: 1, precio_unitario: 2500, regla: 'Tienda del barrio', cliente: 'Tienda' })],
    )
    expect(r).toEqual([
      { presentacion_id: 1, costo: 2600, diferencia: 100, precio: expect.objectContaining({ regla_id: 2, precio_unitario: 2500 }) },
    ])
  })

  it('no avisa si el precio más bajo cubre el costo, aunque sea justo', () => {
    expect(productosBajoCosto([real({ en_uso_costo: 2500 })], [precio({ precio_unitario: 2500 })])).toEqual([])
    expect(productosBajoCosto([real({})], [precio({})])).toEqual([])
  })

  it('compara con lo que se está vendiendo; sin existencia, con el último lote', () => {
    const precios = [precio({ precio_unitario: 2200 })]
    expect(productosBajoCosto([real({ en_uso_costo: 2100, ultimo_costo: 2400 })], precios)).toEqual([])
    expect(productosBajoCosto([real({ en_uso_costo: null, en_uso_fecha: null, ultimo_costo: 2400 })], precios)[0].costo).toBe(2400)
  })

  it('un precio de otro producto no cuenta, y uno general sí', () => {
    const precios = [precio({ regla_id: 5, presentacion_id: 2, precio_unitario: 500 }), precio({ regla_id: 6, precio_unitario: 1800 })]
    const r = productosBajoCosto([real({})], precios)
    expect(r.map((x) => [x.precio.regla_id, x.diferencia])).toEqual([[6, 200]])
  })

  it('sin costo conocido o sin precio activo no se puede juzgar', () => {
    expect(productosBajoCosto([real({ en_uso_costo: 0, ultimo_costo: 0 })], [precio({ precio_unitario: 100 })])).toEqual([])
    expect(productosBajoCosto([real({ en_uso_costo: null, ultimo_costo: null })], [precio({ precio_unitario: 100 })])).toEqual([])
    expect(productosBajoCosto([real({ en_uso_costo: 9000 })], [])).toEqual([])
  })

  it('ordena primero lo que más pierde por unidad', () => {
    const r = productosBajoCosto(
      [real({ presentacion_id: 1, en_uso_costo: 3100 }), real({ presentacion_id: 2, en_uso_costo: 4000 })],
      [precio({})],
    )
    expect(r.map((x) => x.presentacion_id)).toEqual([2, 1])
  })
})

describe('inventario valorizado contra los libros (unit:inv-01)', () => {
  it('suma el valor por clase y cuenta lo que no es firme', () => {
    const r = resumenValorizado({
      items: [
        item({}),
        item({ id: 2, nombre: 'Crema', clase: 'ingrediente', unidad: 'ml', cantidad: -520, valor: -5200, descubierto: true }),
        item({ id: 3, tipo: 'producto', nombre: 'Paleta', clase: 'producto', cantidad: 9, valor: 12150.5, estimado: true }),
        item({ id: 4, nombre: 'Cuerda', cantidad: 4, valor: 0, estimado: true }),
      ],
    })
    expect(r).toEqual({ total: 31450.5, insumos: 19300, productos: 12150.5, estimados: 2, descubiertos: 1, sinCosto: 1 })
  })

  it('una cuenta cuadra cuando los libros dicen lo mismo que las capas', () => {
    expect(estadoCuadre({ diferencia: 0, inicial: 0 })).toBe('cuadra')
    expect(estadoCuadre({ diferencia: 0.004, inicial: 10000 })).toBe('cuadra')
  })

  it('si solo falta el inventario inicial, lo dice', () => {
    expect(estadoCuadre({ diferencia: -10000, inicial: 10000 })).toBe('falta_inicial')
  })

  it('cualquier otra diferencia queda por revisar', () => {
    expect(estadoCuadre({ diferencia: -2500, inicial: 0 })).toBe('diferencia')
    expect(estadoCuadre({ diferencia: -12500, inicial: 10000 })).toBe('diferencia')
  })

  it('el costo por unidad no se calcula sin existencia', () => {
    expect(costoPorUnidad(24500, 70)).toBe(350)
    expect(costoPorUnidad(-5200, -520)).toBeNull()
    expect(costoPorUnidad(0, 0)).toBeNull()
  })

  it('exporta el inventario para Excel en español', () => {
    const csv = csvInventarioValorizado({
      fecha: '2026-12-31',
      inicio: '2026-12-08',
      items: [item({}), item({ id: 3, tipo: 'producto', nombre: 'Paleta; fresa', clase: 'producto', cantidad: 9, valor: 12150.5, estimado: true })],
      cuentas: [],
      por_contabilizar: 0,
      sin_valorizar: 0,
    })
    const lineas = csv.replace('﻿', '').trim().split('\r\n')
    expect(lineas[0]).toBe('Fecha;Tipo;Ítem;Unidad;Cantidad;Costo por unidad;Valor;Observación')
    expect(lineas[1]).toBe('2026-12-31;Empaque;Vasos;und;70;350;24500;')
    expect(lineas[2]).toBe('2026-12-31;Producto;"Paleta; fresa";und;9;1350,0556;12150,5;Costo estimado')
  })

  it('exporta el kardex con el saldo que va quedando', () => {
    const csv = csvKardex([
      { fecha: '2026-12-03', movimiento_id: 1, tipo: 'entrada', motivo: 'Compra #4', cantidad: 100, valor: 32500, saldo_cantidad: 100, saldo_valor: 32500 },
      { fecha: '2026-12-05', movimiento_id: null, tipo: 'ajuste_costo', motivo: null, cantidad: 0, valor: -1500, saldo_cantidad: 100, saldo_valor: 31000 },
    ])
    const lineas = csv.replace('﻿', '').trim().split('\r\n')
    expect(lineas[1]).toBe('2026-12-03;Entrada;Compra #4;100;32500;100;32500')
    expect(lineas[2]).toBe('2026-12-05;Ajuste de costo;;0;-1500;100;31000')
    expect(nombreTipoKardex('consumo_produccion')).toBe('Gastado en producción')
  })
})
