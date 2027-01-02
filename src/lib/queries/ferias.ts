import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { GastoEvento, VentaEvento, VentaParaFinanzas } from '@/lib/ferias'
import { baseLocal, clavePaquete, type EventoLocal, type PaqueteEvento, type ProductoEvento } from '@/lib/offline/db'
import { supabase } from '@/lib/supabase'
import type { EfectivoEvento } from '@/lib/tesoreria'
import { num, uno } from './normalizar'

export const CLAVES_FERIAS = {
  todo: ['ferias'] as const,
  eventos: ['ferias', 'eventos'] as const,
  paquete: (id: number) => ['ferias', 'paquete', id] as const,
  efectivo: (id: number) => ['ferias', 'efectivo', id] as const,
  finanzas: (desde: string, hasta: string) => ['ferias', 'finanzas', desde, hasta] as const,
}

const SELECT_EVENTO = 'id, nombre, lugar, fecha_inicio, fecha_fin, estado, nota'

export function useEventos({ habilitado = true }: { habilitado?: boolean } = {}) {
  return useQuery({
    queryKey: CLAVES_FERIAS.eventos,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.from('eventos').select(SELECT_EVENTO).order('fecha_inicio', { ascending: false })
      if (error) throw error
      return (data ?? []) as EventoLocal[]
    },
  })
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const aVenta = (v: any): VentaEvento => ({
  client_uuid: v.client_uuid,
  id: v.id,
  evento_id: v.evento_id,
  presentacion_id: v.presentacion_id,
  cantidad: num(v.cantidad) ?? 0,
  precio_unitario: num(v.precio_unitario) ?? 0,
  descuento: num(v.descuento) ?? 0,
  metodo_pago_id: v.metodo_pago_id,
  vendido_en: v.vendido_en,
  grupo: v.grupo,
  estado: 'guardada',
  error: null,
})
const aGasto = (g: any): GastoEvento => ({
  client_uuid: g.client_uuid ?? `servidor-${g.id}`,
  id: g.id,
  evento_id: g.evento_id,
  concepto: g.concepto,
  valor: num(g.valor) ?? 0,
  categoria_id: g.categoria_id,
  metodo_pago_id: g.metodo_pago_id,
  fecha: g.fecha,
  estado: 'guardada',
  error: null,
})
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Descarga todo lo que se necesita para vender sin señal y lo guarda en el
 * dispositivo. Las ventas del servidor reemplazan las del paquete; lo que
 * está en la cola local no se toca.
 */
export async function prepararPaquete(usuarioId: string, eventoId: number): Promise<PaqueteEvento> {
  const [evento, productos, metodos, categorias, ventas, gastos, arqueo] = await Promise.all([
    supabase.from('eventos').select(SELECT_EVENTO).eq('id', eventoId).single(),
    supabase.from('evento_productos').select('presentacion_id, precio_unitario, presentaciones(nombre, activo, productos(nombre))').eq('evento_id', eventoId),
    supabase.from('metodos_pago').select('id, nombre, activo, orden').order('orden'),
    supabase.from('categorias_finanzas').select('id, nombre, tipo, activo, uso').eq('tipo', 'gasto').order('nombre'),
    supabase
      .from('evento_ventas')
      .select('id, evento_id, presentacion_id, cantidad, precio_unitario, descuento, metodo_pago_id, vendido_en, client_uuid, grupo')
      .eq('evento_id', eventoId)
      .order('vendido_en', { ascending: false }),
    supabase
      .from('movimientos_financieros')
      .select('id, evento_id, concepto, valor, categoria_id, metodo_pago_id, fecha, client_uuid')
      .eq('evento_id', eventoId)
      .eq('tipo', 'gasto'),
    supabase.from('arqueos_caja').select('base, esperado, contado, diferencia, nota').eq('evento_id', eventoId).maybeSingle(),
  ])
  for (const r of [evento, productos, metodos, categorias, ventas, gastos, arqueo]) if (r.error) throw r.error

  const paquete: PaqueteEvento = {
    clave: clavePaquete(usuarioId, eventoId),
    usuarioId,
    eventoId,
    evento: evento.data as EventoLocal,
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    productos: (productos.data ?? []).flatMap((p: any): ProductoEvento[] => {
      const pr = uno(p.presentaciones) as { nombre: string; activo: boolean; productos: unknown } | null
      if (!pr) return []
      return [
        {
          presentacion_id: p.presentacion_id,
          presentacion: pr.nombre,
          producto: (uno(pr.productos as { nombre: string } | null) as { nombre: string } | null)?.nombre ?? 'Producto',
          precio_unitario: num(p.precio_unitario) ?? 0,
        },
      ]
    }),
    metodos: (metodos.data ?? []).filter((m) => m.activo).map(({ id, nombre }) => ({ id, nombre })),
    // Insumos y empaques se registran en Compras (así entran al inventario), no como gasto de la feria.
    categorias: (categorias.data ?? []).filter((c) => c.activo && c.uso !== 'compra').map(({ id, nombre }) => ({ id, nombre })),
    ventas: (ventas.data ?? []).map(aVenta),
    gastos: (gastos.data ?? []).map(aGasto),
    arqueo: arqueo.data
      ? {
          base: num(arqueo.data.base) ?? 0,
          esperado: num(arqueo.data.esperado) ?? 0,
          contado: num(arqueo.data.contado) ?? 0,
          diferencia: num(arqueo.data.diferencia) ?? 0,
          nota: arqueo.data.nota,
        }
      : null,
    preparadoEn: new Date().toISOString(),
  }
  await baseLocal.paquetes.put(paquete)
  return paquete
}

/** Mantiene el paquete del evento al día mientras haya conexión. */
export function useActualizarPaquete(usuarioId: string | undefined, eventoId: number) {
  return useQuery({
    queryKey: CLAVES_FERIAS.paquete(eventoId),
    enabled: Boolean(usuarioId) && Number.isFinite(eventoId),
    refetchInterval: 30_000,
    queryFn: () => prepararPaquete(usuarioId!, eventoId),
  })
}

export function useCrearEvento() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { nombre: string; lugar: string | null; fecha_inicio: string; fecha_fin: string | null; nota: string | null }) => {
      const { data, error } = await supabase.rpc('crear_evento', {
        p_nombre: d.nombre,
        p_fecha_inicio: d.fecha_inicio,
        p_fecha_fin: d.fecha_fin,
        p_lugar: d.lugar,
        p_nota: d.nota,
      })
      if (error) throw error
      return data as number
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVES_FERIAS.todo }),
  })
}

export function useActualizarEvento() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...d }: Partial<EventoLocal> & { id: number }) => {
      const { error } = await supabase.from('eventos').update(d).eq('id', id)
      if (error) throw error
    },
    // Reabrir una feria deshace su conteo de efectivo: cambian los saldos y los libros.
    onSuccess: () => Promise.all(['ferias', 'tesoreria', 'contabilidad', 'inicio'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  })
}

/** Cuánto efectivo debería haber dejado la feria (ventas menos gastos pagados en efectivo). */
export function useEfectivoEvento(eventoId: number, habilitado: boolean) {
  return useQuery({
    queryKey: CLAVES_FERIAS.efectivo(eventoId),
    enabled: habilitado && Number.isFinite(eventoId),
    // Siempre fresco: mientras se cuenta la plata pueden llegar ventas de otro celular.
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('efectivo_evento', { p_evento_id: eventoId })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const e = data as any
      return {
        cuenta_tesoreria_id: e.cuenta_tesoreria_id ?? null,
        ventas: num(e.ventas) ?? 0,
        gastos: num(e.gastos) ?? 0,
        esperado: num(e.esperado) ?? 0,
        hubo: Boolean(e.hubo),
      } satisfies EfectivoEvento
    },
  })
}

/** Cierra la feria; si hubo efectivo, guarda el conteo en el mismo paso. */
export function useCerrarEvento() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: {
      eventoId: number
      contado: number | null
      base: number
      nota: string | null
      esperado: number | null
      clientUuid: string
    }) => {
      const { data, error } = await supabase.rpc('cerrar_evento', {
        p_evento_id: d.eventoId,
        p_contado: d.contado,
        p_base: d.base,
        p_nota: d.nota,
        p_esperado: d.esperado,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const r = (data ?? {}) as any
      return { diferencia: r.arqueo_id == null ? null : (num(r.diferencia) ?? 0) }
    },
    onSuccess: () => Promise.all(['ferias', 'tesoreria', 'contabilidad', 'inicio'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  })
}

export function useGuardarPreciosEvento() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { eventoId: number; precios: { presentacion_id: number; precio_unitario: number }[]; quitar: number[] }) => {
      if (d.precios.length) {
        const { error } = await supabase
          .from('evento_productos')
          .upsert(d.precios.map((p) => ({ evento_id: d.eventoId, ...p })), { onConflict: 'evento_id,presentacion_id' })
        if (error) throw error
      }
      if (d.quitar.length) {
        const { error } = await supabase.from('evento_productos').delete().eq('evento_id', d.eventoId).in('presentacion_id', d.quitar)
        if (error) throw error
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVES_FERIAS.todo }),
  })
}

export function useAnularVenta() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: number[]) => {
      const { error } = await supabase.from('evento_ventas').delete().in('id', ids)
      if (error) throw error
    },
    onSuccess: () =>
      Promise.all(['ferias', 'inventario', 'finanzas', 'tesoreria', 'contabilidad'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  })
}

/** Ventas de ferias de un periodo (fechas de Bogotá), para sumarlas a los ingresos. */
export function useVentasFeriaPeriodo(desde: string, hasta: string, habilitado: boolean) {
  return useQuery({
    queryKey: CLAVES_FERIAS.finanzas(desde, hasta),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('evento_ventas')
        .select('evento_id, vendido_en, cantidad, total, metodo_pago_id, eventos(nombre), metodos_pago(nombre)')
        .gte('vendido_en', `${desde}T00:00:00-05:00`)
        .lte('vendido_en', `${hasta}T23:59:59.999-05:00`)
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return (data ?? []).map((v: any): VentaParaFinanzas => ({
        evento_id: v.evento_id,
        evento: (uno(v.eventos) as { nombre: string } | null)?.nombre ?? `Evento #${v.evento_id}`,
        vendido_en: v.vendido_en,
        cantidad: num(v.cantidad) ?? 0,
        total: num(v.total) ?? 0,
        metodo_pago_id: v.metodo_pago_id,
        metodo_pago: (uno(v.metodos_pago) as { nombre: string } | null)?.nombre ?? null,
      }))
    },
  })
}
