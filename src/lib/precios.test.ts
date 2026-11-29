import { describe, expect, it } from 'vitest'
import { describirRango, precioAplicable, seSolapan } from './precios'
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
