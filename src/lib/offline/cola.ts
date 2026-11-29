// Cola de ventas y gastos de feria: se guardan primero en el dispositivo y se
// envían a Supabase cuando hay conexión. Nada se muestra como "guardado" hasta
// que Supabase lo confirma.
import { esErrorDeConexion, mensajeError } from '@/lib/errores'
import { esperaReintento, type GastoEvento, type VentaEvento } from '@/lib/ferias'
import { supabase } from '@/lib/supabase'
import { baseLocal, clavePaquete, type ItemCola } from './db'

export function itemAVenta(i: ItemCola): VentaEvento {
  const d = i.datos as Omit<VentaEvento, 'estado' | 'error'>
  return { ...d, estado: i.estado, error: i.error }
}

export function itemAGasto(i: ItemCola): GastoEvento {
  const d = i.datos as Record<string, unknown>
  return {
    client_uuid: i.client_uuid,
    evento_id: i.eventoId,
    concepto: String(d.concepto),
    valor: Number(d.valor),
    categoria_id: (d.categoria_id as number | null) ?? null,
    metodo_pago_id: (d.metodo_pago_id as number | null) ?? null,
    fecha: String(d.fecha),
    estado: i.estado,
    error: i.error,
  }
}

export async function encolarVentas(usuarioId: string, ventas: Omit<VentaEvento, 'estado' | 'error'>[]) {
  const ahora = new Date().toISOString()
  await baseLocal.cola.bulkAdd(
    ventas.map((v) => ({
      client_uuid: v.client_uuid,
      usuarioId,
      eventoId: v.evento_id,
      tipo: 'venta' as const,
      datos: { ...v },
      estado: 'pendiente' as const,
      intentos: 0,
      error: null,
      creadoEn: ahora,
      siguienteIntento: 0,
    })),
  )
}

export async function encolarGasto(usuarioId: string, gasto: Omit<GastoEvento, 'estado' | 'error'>) {
  await baseLocal.cola.add({
    client_uuid: gasto.client_uuid,
    usuarioId,
    eventoId: gasto.evento_id,
    tipo: 'gasto',
    datos: {
      tipo: 'gasto',
      evento_id: gasto.evento_id,
      concepto: gasto.concepto,
      valor: gasto.valor,
      categoria_id: gasto.categoria_id,
      metodo_pago_id: gasto.metodo_pago_id,
      fecha: gasto.fecha,
      client_uuid: gasto.client_uuid,
    },
    estado: 'pendiente',
    intentos: 0,
    error: null,
    creadoEn: new Date().toISOString(),
    siguienteIntento: 0,
  })
}

/** Quitar de la cola algo que aún no llegó al servidor (con confirmación en la interfaz). */
export async function descartar(clientUuid: string) {
  await baseLocal.cola.delete(clientUuid)
}

export async function reintentar(clientUuid: string) {
  await baseLocal.cola.update(clientUuid, { estado: 'pendiente', siguienteIntento: 0, error: null })
}

/** Si la app se cerró en medio de un envío, se vuelve a intentar. */
export async function recuperarEnvios(usuarioId: string) {
  await baseLocal.cola
    .where('usuarioId')
    .equals(usuarioId)
    .filter((i) => i.estado === 'enviando')
    .modify({ estado: 'pendiente' })
}

type Resultado = { ok: true } | { ok: false; reintentar: boolean; detener: boolean; mensaje: string }

async function enviar(item: ItemCola): Promise<Resultado> {
  const tabla = item.tipo === 'venta' ? 'evento_ventas' : 'movimientos_financieros'
  let error: { code?: string; message?: string; status?: number } | null = null
  try {
    const r = await supabase.from(tabla).insert(item.datos)
    error = r.error ? { ...r.error, status: r.status } : null
  } catch (e) {
    error = e as Error
  }
  if (!error) return { ok: true }
  // Ya se había guardado en un envío anterior que no alcanzó a confirmar.
  if (error.code === '23505') return { ok: true }
  if (esErrorDeConexion(error)) return { ok: false, reintentar: true, detener: true, mensaje: 'Sin conexión; se reintentará.' }
  if (error.status === 401 || error.code === 'PGRST301' || /jwt/i.test(error.message ?? '')) {
    return { ok: false, reintentar: true, detener: true, mensaje: 'Tu sesión venció: ingresa de nuevo para enviar.' }
  }
  return { ok: false, reintentar: false, detener: false, mensaje: mensajeError(error, 'El servidor rechazó este registro.') }
}

/** Pasa lo confirmado al paquete local para que siga visible aunque se vaya la señal. */
async function moverAPaquete(item: ItemCola) {
  const clave = clavePaquete(item.usuarioId, item.eventoId)
  await baseLocal.paquetes
    .where('clave')
    .equals(clave)
    .modify((p) => {
      if (item.tipo === 'venta') {
        if (!p.ventas.some((v) => v.client_uuid === item.client_uuid)) p.ventas.push({ ...itemAVenta(item), estado: 'guardada', error: null })
      } else if (!p.gastos.some((g) => g.client_uuid === item.client_uuid)) {
        p.gastos.push({ ...itemAGasto(item), estado: 'guardada', error: null })
      }
    })
}

let enCurso: Promise<number> | null = null

/**
 * Envía la cola del usuario en orden. Devuelve cuántos registros quedaron
 * confirmados. Si se pierde la conexión, se detiene y espera.
 */
export function sincronizar(usuarioId: string): Promise<number> {
  if (enCurso) return enCurso
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve(0)
  // El candado se libera después de guardar la tarea (con .finally asíncrono);
  // liberarlo dentro de la tarea podía ocurrir antes de asignarlo y dejarlo tomado.
  const tarea = enviarCola(usuarioId).finally(() => {
    if (enCurso === tarea) enCurso = null
  })
  enCurso = tarea
  return tarea
}

async function enviarCola(usuarioId: string): Promise<number> {
  let confirmados = 0
  const items = (
    await baseLocal.cola
      .where('usuarioId')
      .equals(usuarioId)
      .filter((i) => i.estado === 'pendiente' && i.siguienteIntento <= Date.now())
      .toArray()
  ).sort((a, b) => a.creadoEn.localeCompare(b.creadoEn))

  for (const item of items) {
    await baseLocal.cola.update(item.client_uuid, { estado: 'enviando' })
    const r = await enviar(item)
    if (r.ok) {
      await moverAPaquete(item)
      await baseLocal.cola.delete(item.client_uuid)
      confirmados++
      continue
    }
    await baseLocal.cola.update(item.client_uuid, {
      estado: r.reintentar ? 'pendiente' : 'error',
      intentos: item.intentos + 1,
      siguienteIntento: r.reintentar ? Date.now() + esperaReintento(item.intentos) : 0,
      error: r.mensaje,
    })
    if (r.detener) break
  }
  return confirmados
}
