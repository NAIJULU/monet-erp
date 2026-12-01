import { describe, expect, it } from 'vitest'
import { describirRango, opacadaPorPropias, precioAplicable, reglasDelCliente, seSolapan } from './precios'
import type { ReglaPrecio } from './tipos'

let id = 0
const regla = (over: Partial<ReglaPrecio>): ReglaPrecio => ({
  id: ++id,
  nombre: 'r',
  descripcion: null,
  cliente_id: null,
  presentacion_id: null,
  canal: 'mayorista',
  cantidad_min: null,
  cantidad_max: null,
  periodo: 'pedido',
  precio_unitario: 5000,
  estado: 'activa',
  aplica_automaticamente: true,
  ...over,
})

const ARRAYANES = 3
const reglas = [
  regla({ canal: 'feria', precio_unitario: 8000 }),
  regla({ cliente_id: 1, precio_unitario: 5000 }),
  regla({ cliente_id: ARRAYANES, cantidad_min: 20, cantidad_max: 50, precio_unitario: 6000 }),
  regla({ cliente_id: ARRAYANES, cantidad_min: 51, precio_unitario: 5500 }),
  regla({ cantidad_min: 30, periodo: 'semanal', estado: 'pendiente_confirmar', aplica_automaticamente: false, precio_unitario: null }),
]

describe('precio aplicable (igual que en la base de datos)', () => {
  const precio = (clienteId: number | null, cantidad: number, canal: 'mayorista' | 'feria' = 'mayorista') =>
    precioAplicable(reglas, { clienteId, presentacionId: 1, cantidad, canal })?.precio_unitario ?? null

  it('Los Arrayanes por tramos', () => {
    expect(precio(ARRAYANES, 10)).toBeNull()
    expect(precio(ARRAYANES, 20)).toBe(6000)
    expect(precio(ARRAYANES, 50)).toBe(6000)
    expect(precio(ARRAYANES, 51)).toBe(5500)
  })
  it('feria a $8.000 y la condición pendiente nunca aplica', () => {
    expect(precio(null, 1, 'feria')).toBe(8000)
    expect(precio(99, 40)).toBeNull()
  })
  it('una regla del producto gana a la general del cliente', () => {
    const especifica = regla({ cliente_id: 1, presentacion_id: 1, precio_unitario: 4800 })
    expect(precioAplicable([...reglas, especifica], { clienteId: 1, presentacionId: 1, cantidad: 5, canal: 'mayorista' })?.precio_unitario).toBe(4800)
  })
})

describe('tramos que se cruzan', () => {
  it('detecta cruces y deja pasar tramos contiguos', () => {
    const a = regla({ cliente_id: 7, cantidad_min: 20, cantidad_max: 50 })
    expect(seSolapan(a, regla({ cliente_id: 7, cantidad_min: 51 }))).toBe(false)
    expect(seSolapan(a, regla({ cliente_id: 7, cantidad_min: 50 }))).toBe(true)
    expect(seSolapan(a, regla({ cliente_id: 7 }))).toBe(true)
    expect(seSolapan(a, regla({ cliente_id: 8 }))).toBe(false)
    expect(seSolapan(a, regla({ cliente_id: 7, estado: 'inactiva', aplica_automaticamente: false }))).toBe(false)
  })
  it('describe los rangos en español', () => {
    expect(describirRango(null, null)).toBe('Cualquier cantidad')
    expect(describirRango(20, 50)).toBe('De 20 a 50 unidades')
    expect(describirRango(51, null)).toBe('Desde 51 unidades')
  })
})

describe('reglas generales para todos los mayoristas', () => {
  const menosDe20 = regla({ cantidad_max: 19, precio_unitario: 7000 })
  const desde20 = regla({ cantidad_min: 20, precio_unitario: 6800 })
  const quesadillo = regla({ presentacion_id: 2, precio_unitario: 6200 })
  const generales = [menosDe20, desde20, quesadillo]

  it('el precio general aplica donde el cliente no tiene tramo propio (igual que el servidor)', () => {
    const todas = [...reglas, ...generales]
    const precio = (cantidad: number, presentacionId = 1) =>
      precioAplicable(todas, { clienteId: ARRAYANES, presentacionId, cantidad, canal: 'mayorista' })?.precio_unitario ?? null
    expect(precio(10)).toBe(7000)
    expect(precio(20)).toBe(6000)
    expect(precio(60)).toBe(5500)
    expect(precio(10, 2)).toBe(6200) // entre generales, la del producto gana
    expect(precio(30, 2)).toBe(6000) // la propia del cliente gana a la general del producto
  })

  it('una regla general tapada por las propias no se muestra', () => {
    const propiasArrayanes = reglas.filter((r) => r.cliente_id === ARRAYANES)
    expect(opacadaPorPropias(desde20, propiasArrayanes)).toBe(true)
    expect(opacadaPorPropias(menosDe20, propiasArrayanes)).toBe(false)
    expect(opacadaPorPropias(quesadillo, propiasArrayanes)).toBe(false)
    const pargo = reglas.filter((r) => r.cliente_id === 1)
    for (const g of generales) expect(opacadaPorPropias(g, pargo)).toBe(true)
  })

  it('las propias manuales, inactivas o de otro producto no tapan', () => {
    const manual = regla({ cliente_id: 9, estado: 'activa', aplica_automaticamente: false })
    const inactiva = regla({ cliente_id: 9, estado: 'inactiva', aplica_automaticamente: false })
    const otroProducto = regla({ cliente_id: 9, presentacion_id: 3 })
    expect(opacadaPorPropias(menosDe20, [manual, inactiva, otroProducto])).toBe(false)
    expect(opacadaPorPropias(quesadillo, [regla({ cliente_id: 9, presentacion_id: 2 })])).toBe(true)
  })

  it('tramos propios contiguos cubren; con hueco, no', () => {
    const contiguos = [regla({ cliente_id: 9, cantidad_max: 9 }), regla({ cliente_id: 9, cantidad_min: 10, cantidad_max: 19 })]
    expect(opacadaPorPropias(menosDe20, contiguos)).toBe(true)
    const conHueco = [regla({ cliente_id: 9, cantidad_max: 9 }), regla({ cliente_id: 9, cantidad_min: 11 })]
    expect(opacadaPorPropias(menosDe20, conHueco)).toBe(false)
  })

  it('separa las propias de las generales que le aplican', () => {
    const { propias, generales: aplican } = reglasDelCliente([...reglas, ...generales], ARRAYANES)
    expect(propias.map((r) => r.precio_unitario)).toEqual([6000, 5500])
    expect(aplican).toEqual([menosDe20, quesadillo])
    // Ni ferias ni la condición pendiente cuentan como precio general.
    expect(reglasDelCliente(reglas, 99).generales).toEqual([])
  })
})
