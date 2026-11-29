import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const insertar = vi.fn()
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ insert: insertar }) } }))

const { baseLocal } = await import('./db')
const { encolarVentas, sincronizar } = await import('./cola')

const venta = (client_uuid: string) => ({
  client_uuid,
  evento_id: 1,
  presentacion_id: 1,
  cantidad: 1,
  precio_unitario: 8000,
  metodo_pago_id: 1,
  vendido_en: '2026-12-05T15:00:00Z',
  grupo: null,
})
const conexion = (onLine: boolean) => vi.stubGlobal('navigator', { onLine })

beforeEach(async () => {
  await baseLocal.cola.clear()
  insertar.mockReset()
})

describe('cola de feria', () => {
  it('lo registrado sin señal se envía al volver la conexión (el candado no queda tomado)', async () => {
    conexion(false)
    await encolarVentas('u1', [venta('a')])
    expect(await sincronizar('u1')).toBe(0)
    conexion(true)
    insertar.mockResolvedValue({ error: null, status: 201 })
    expect(await sincronizar('u1')).toBe(1)
    expect(await baseLocal.cola.count()).toBe(0)
  })

  it('un reenvío que el servidor ya tenía cuenta como guardado', async () => {
    conexion(true)
    await encolarVentas('u1', [venta('b')])
    insertar.mockResolvedValue({ error: { code: '23505', message: 'duplicate key' }, status: 409 })
    expect(await sincronizar('u1')).toBe(1)
  })

  it('un rechazo del servidor queda como error con su motivo, sin reintentos automáticos', async () => {
    conexion(true)
    await encolarVentas('u1', [venta('c')])
    insertar.mockResolvedValue({ error: { code: 'P0001', message: 'El evento ya está cerrado; esta venta no se puede registrar.' }, status: 400 })
    await sincronizar('u1')
    const item = await baseLocal.cola.get('c')
    expect(item?.estado).toBe('error')
    expect(item?.error).toBe('El evento ya está cerrado; esta venta no se puede registrar.')
  })

  it('si se cae la red al enviar, queda pendiente con espera para reintentar', async () => {
    conexion(true)
    await encolarVentas('u1', [venta('d')])
    insertar.mockResolvedValue({ error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 })
    await sincronizar('u1')
    const item = await baseLocal.cola.get('d')
    expect(item?.estado).toBe('pendiente')
    expect(item?.siguienteIntento).toBeGreaterThan(Date.now())
  })

  it('solo envía la cola del usuario que tiene la sesión', async () => {
    conexion(true)
    await encolarVentas('otra', [venta('e')])
    insertar.mockResolvedValue({ error: null, status: 201 })
    expect(await sincronizar('u1')).toBe(0)
    expect(insertar).not.toHaveBeenCalled()
  })
})
