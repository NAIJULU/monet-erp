import { describe, expect, it } from 'vitest'
import { diasEntre, etiquetaEntrega, textoResumenPedido, totalBorrador } from './pedidos'

describe('fecha de entrega', () => {
  const hoy = '2026-12-01'
  it('dice hoy, mañana o vencido', () => {
    expect(diasEntre('2026-11-30', '2026-12-02')).toBe(2)
    expect(etiquetaEntrega('2026-12-01', { hoy }).texto).toBe('Para hoy')
    expect(etiquetaEntrega('2026-12-02', { hoy }).texto).toBe('Para mañana')
    expect(etiquetaEntrega('2026-11-29', { hoy })).toEqual({ texto: 'Vencido hace 2 días', tono: 'danger' })
    expect(etiquetaEntrega(null, { hoy }).texto).toBe('Sin fecha de entrega')
  })
  it('un pedido cerrado no aparece como vencido', () => {
    expect(etiquetaEntrega('2026-11-29', { hoy, cerrado: true }).tono).toBe('neutral')
  })
})

describe('total de un pedido en preparación', () => {
  it('suma solo lo que tiene precio y cuenta lo pendiente', () => {
    expect(
      totalBorrador([
        { cantidad: 10, precio_unitario: 6500 },
        { cantidad: 30, precio_unitario: 6000 },
        { cantidad: 5, precio_unitario: null },
        { cantidad: 0, precio_unitario: 8000 },
      ]),
    ).toEqual({ total: 245000, unidades: 45, sinPrecio: 1 })
  })
})

describe('resumen para el cliente', () => {
  const texto = textoResumenPedido(
    {
      id: 12,
      cliente: 'Restaurante Pargo Rojo',
      fecha_pedido: '2026-12-01T15:00:00Z',
      fecha_solicitada: '2026-12-05',
      notas: 'Entregar en la mañana',
      descuento: null,
      total: 150000,
      precio_pendiente: true,
      lineas: [
        { id: 1, presentacion_id: 1, producto: 'Envuelto', presentacion: 'Unidad', cantidad: 30, precio_unitario: 5000, precio_manual: false, regla: 'x', descuento: 0, subtotal: 150000 },
        { id: 2, presentacion_id: 2, producto: 'Quesadillo', presentacion: 'Unidad', cantidad: 10, precio_unitario: null, precio_manual: false, regla: null, descuento: 0, subtotal: null },
      ],
    },
    'Confirmado',
  )
  it('incluye productos, precios y total en pesos', () => {
    expect(texto).toContain('Pedido #12 — Restaurante Pargo Rojo')
    expect(texto).toContain('• 30 × Envuelto (Unidad) a $ 5.000 = $ 150.000')
    expect(texto).toContain('• 10 × Quesadillo (Unidad): precio por confirmar')
    expect(texto).toContain('Total: $ 150.000 (más los productos con precio por confirmar)')
    expect(texto).toContain('Estado: Confirmado')
  })
  it('no expone el nombre de la regla de precio', () => {
    expect(texto).not.toContain('Regla')
  })
  it('con descuento, dice de dónde sale el total', () => {
    const conDescuento = textoResumenPedido(
      {
        id: 13,
        cliente: 'Pargo Rojo',
        fecha_pedido: '2026-12-01T15:00:00Z',
        fecha_solicitada: null,
        notas: null,
        descuento: { tipo: 'porcentaje', valor: 10 },
        total: 135000,
        precio_pendiente: false,
        lineas: [
          { id: 1, presentacion_id: 1, producto: 'Envuelto', presentacion: 'Unidad', cantidad: 30, precio_unitario: 5000, precio_manual: false, regla: null, descuento: 15000, subtotal: 135000 },
        ],
      },
      'Confirmado',
    )
    expect(conDescuento).toContain('a $ 5.000 = $ 150.000')
    expect(conDescuento).toContain('Subtotal: $ 150.000\nDescuento 10 %: −$ 15.000\nTotal: $ 135.000')
    expect(texto).not.toContain('Subtotal')
  })
})
