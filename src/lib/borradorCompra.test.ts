import { describe, expect, it } from 'vitest'
import { borrarBorrador, guardarBorrador, leerBorrador, tieneContenido, type BorradorCompra } from './borradorCompra'

function memoria() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  }
}

const vacio: Omit<BorradorCompra, 'guardadoEn'> = {
  terceroId: null,
  fecha: '2026-12-12',
  tipoSoporte: 'factura_electronica',
  numeroSoporte: '',
  nota: '',
  lineas: [{ clave: 'a', destino: 'insumo', insumo_id: null, categoria_id: null, descripcion: '', cantidad: null, unidad: null, valor: null }],
  comoPago: 'toda',
  valorPagado: null,
  metodoId: 1,
  iva: null,
}

describe('borrador de compra', () => {
  it('un formulario recién abierto no cuenta como borrador', () => {
    expect(tieneContenido(vacio)).toBe(false)
    const a = memoria()
    guardarBorrador('u1', vacio, a)
    expect(a.m.size).toBe(0)
  })

  it('guarda y lee lo escrito, por usuario', () => {
    const a = memoria()
    const conProveedor = { ...vacio, terceroId: 7, lineas: [{ ...vacio.lineas[0], insumo_id: 3, cantidad: 2, valor: 12000 }] }
    guardarBorrador('u1', conProveedor, a, new Date('2026-12-12T15:00:00Z'))
    const leido = leerBorrador('u1', a)
    expect(leido?.terceroId).toBe(7)
    expect(leido?.lineas[0].valor).toBe(12000)
    expect(leido?.guardadoEn).toBe('2026-12-12T15:00:00.000Z')
    expect(leerBorrador('u2', a)).toBeNull()
  })

  it('al vaciar el formulario se borra el borrador', () => {
    const a = memoria()
    guardarBorrador('u1', { ...vacio, nota: 'hielo' }, a)
    guardarBorrador('u1', vacio, a)
    expect(leerBorrador('u1', a)).toBeNull()
  })

  it('ignora lo que no se puede leer y borra al terminar', () => {
    const a = memoria()
    a.setItem('monet:borrador-compra:u1', '{roto')
    expect(leerBorrador('u1', a)).toBeNull()
    guardarBorrador('u1', { ...vacio, nota: 'x' }, a)
    borrarBorrador('u1', a)
    expect(leerBorrador('u1', a)).toBeNull()
  })
})
