import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Descuento } from '@/lib/descuentos'
import { supabase } from '@/lib/supabase'
import type { LineaPedido, Pedido } from '@/lib/tipos'
import { lista, num, uno } from './normalizar'

export const CLAVES_PEDIDOS = {
  todos: ['pedidos'] as const,
  lista: ['pedidos', 'lista'] as const,
  detalle: (id: number) => ['pedidos', 'detalle', id] as const,
  presentaciones: ['presentaciones-activas'] as const,
}

const SELECT_LINEAS =
  'pedido_lineas(id, presentacion_id, cantidad, precio_unitario, precio_manual, descuento, subtotal, presentaciones(nombre, productos(nombre)), reglas_precio(nombre))'
const SELECT_PEDIDO = `id, cliente_id, fecha_pedido, fecha_solicitada, estado, notas, origen, descuento_tipo, descuento_valor, total, precio_pendiente, facturar_a, clientes(nombre), ${SELECT_LINEAS}`

/* eslint-disable @typescript-eslint/no-explicit-any */
function aLinea(l: any): LineaPedido {
  const pr = uno(l.presentaciones) as any
  return {
    id: l.id,
    presentacion_id: l.presentacion_id,
    producto: uno(pr?.productos as any)?.nombre ?? 'Producto',
    presentacion: pr?.nombre ?? '',
    cantidad: num(l.cantidad) ?? 0,
    precio_unitario: num(l.precio_unitario),
    precio_manual: Boolean(l.precio_manual),
    regla: (uno(l.reglas_precio) as any)?.nombre ?? null,
    descuento: num(l.descuento) ?? 0,
    subtotal: num(l.subtotal),
  }
}

function aPedido(p: any): Pedido {
  return {
    id: p.id,
    cliente_id: p.cliente_id,
    cliente: (uno(p.clientes) as any)?.nombre ?? 'Cliente',
    fecha_pedido: p.fecha_pedido,
    fecha_solicitada: p.fecha_solicitada,
    estado: p.estado,
    notas: p.notas,
    origen: p.origen,
    descuento: p.descuento_tipo ? { tipo: p.descuento_tipo, valor: num(p.descuento_valor) ?? 0 } : null,
    total: num(p.total) ?? 0,
    precio_pendiente: Boolean(p.precio_pendiente),
    facturar_a: p.facturar_a ?? null,
    lineas: lista(p.pedido_lineas).map(aLinea).sort((a, b) => a.id - b.id),
    historial: lista(p.pedido_historial)
      .map((h: any) => ({ id: h.id, estado_anterior: h.estado_anterior, estado_nuevo: h.estado_nuevo, nota: h.nota, creado_en: h.creado_en }))
      .sort((a, b) => a.id - b.id),
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Pedidos visibles para quien consulta (la RLS limita al mayorista a los suyos). */
export function usePedidos({ habilitado = true }: { habilitado?: boolean } = {}) {
  return useQuery({
    queryKey: CLAVES_PEDIDOS.lista,
    enabled: habilitado,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pedidos')
        .select(SELECT_PEDIDO)
        .order('fecha_pedido', { ascending: false })
        .limit(300)
      if (error) throw error
      return (data ?? []).map(aPedido)
    },
  })
}

export function usePedido(id: number) {
  return useQuery({
    queryKey: CLAVES_PEDIDOS.detalle(id),
    enabled: Number.isFinite(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pedidos')
        .select(`${SELECT_PEDIDO}, pedido_historial(id, estado_anterior, estado_nuevo, nota, creado_en)`)
        .eq('id', id)
        .maybeSingle()
      if (error) throw error
      return data ? aPedido(data) : null
    },
  })
}

export interface PresentacionVenta {
  id: number
  nombre: string
  producto: string
}

/** Productos que se pueden pedir. */
export function usePresentacionesActivas() {
  return useQuery({
    queryKey: CLAVES_PEDIDOS.presentaciones,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('presentaciones')
        .select('id, nombre, activo, productos(nombre, activo)')
        .eq('activo', true)
        .order('id')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return (data ?? []).flatMap((p: any): PresentacionVenta[] => {
        const producto = uno(p.productos) as { nombre: string; activo: boolean } | null
        return producto?.activo ? [{ id: p.id, nombre: p.nombre, producto: producto.nombre }] : []
      })
    },
  })
}

function useInvalidarPedidos() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: CLAVES_PEDIDOS.todos }),
      qc.invalidateQueries({ queryKey: ['notas'] }),
      qc.invalidateQueries({ queryKey: ['inicio'] }),
      // Entregar o reabrir un pedido mueve el inventario de producto terminado.
      qc.invalidateQueries({ queryKey: ['inventario'] }),
      // Y, con la facturación encendida, deja lista la factura por pedir.
      qc.invalidateQueries({ queryKey: ['facturacion'] }),
    ])
}

export interface LineaNueva {
  presentacion_id: number
  cantidad: number
  /** Solo si se escribe a mano; si no, el servidor aplica la regla de precio. */
  precio_unitario?: number
}

export function useCrearPedido() {
  const invalidar = useInvalidarPedidos()
  return useMutation({
    mutationFn: async (d: {
      clienteId: number
      lineas: LineaNueva[]
      fechaSolicitada: string | null
      notas: string | null
      notaInterna: string | null
      /** Solo al registrar un pedido de un día anterior; si no, queda con la fecha de hoy. */
      fechaPedido?: string | null
      descuento?: Descuento | null
    }) => {
      const { data, error } = await supabase.rpc('crear_pedido', {
        p_cliente_id: d.clienteId,
        p_lineas: d.lineas,
        p_fecha_solicitada: d.fechaSolicitada,
        p_notas: d.notas,
        p_nota_interna: d.notaInterna,
        ...(d.fechaPedido ? { p_fecha_pedido: d.fechaPedido } : {}),
        ...(d.descuento ? { p_descuento_tipo: d.descuento.tipo, p_descuento_valor: d.descuento.valor } : {}),
      })
      if (error) throw error
      return data as number
    },
    onSuccess: invalidar,
  })
}

export function useCrearPedidoPortal() {
  const invalidar = useInvalidarPedidos()
  return useMutation({
    mutationFn: async (d: { lineas: { presentacion_id: number; cantidad: number }[]; fechaSolicitada: string | null; notas: string | null }) => {
      const { data, error } = await supabase.rpc('crear_pedido_portal', {
        p_lineas: d.lineas,
        p_fecha_solicitada: d.fechaSolicitada,
        p_notas: d.notas,
      })
      if (error) throw error
      return data as number
    },
    onSuccess: invalidar,
  })
}

export function useCambiarEstado() {
  const invalidar = useInvalidarPedidos()
  return useMutation({
    // `fecha` solo cuando el cambio pasó un día anterior; si no, queda con la de hoy.
    mutationFn: async (d: { pedidoId: number; estado: string; nota: string | null; fecha?: string | null }) => {
      const { error } = await supabase.rpc('cambiar_estado_pedido', {
        p_pedido_id: d.pedidoId,
        p_estado: d.estado,
        p_nota: d.nota,
        ...(d.fecha ? { p_fecha: d.fecha } : {}),
      })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useActualizarPedido() {
  const invalidar = useInvalidarPedidos()
  return useMutation({
    mutationFn: async (d: { id: number; fecha_solicitada: string | null; notas: string | null }) => {
      const { error } = await supabase
        .from('pedidos')
        .update({ fecha_solicitada: d.fecha_solicitada, notas: d.notas })
        .eq('id', d.id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

/** La base reparte el descuento entre los productos y vuelve a sumar el total. */
export function useGuardarDescuentoPedido() {
  const invalidar = useInvalidarPedidos()
  return useMutation({
    mutationFn: async ({ id, descuento }: { id: number; descuento: Descuento | null }) => {
      const { error } = await supabase
        .from('pedidos')
        .update({ descuento_tipo: descuento?.tipo ?? null, descuento_valor: descuento?.valor ?? null })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useGuardarLineaPedido() {
  const invalidar = useInvalidarPedidos()
  return useMutation({
    mutationFn: async (d: {
      id?: number
      pedido_id: number
      presentacion_id: number
      cantidad: number
      precio_unitario: number | null
      precio_manual: boolean
    }) => {
      const { id, ...fila } = d
      const { error } = id
        ? await supabase.from('pedido_lineas').update(fila).eq('id', id)
        : await supabase.from('pedido_lineas').insert(fila)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useEliminarLineaPedido() {
  const invalidar = useInvalidarPedidos()
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from('pedido_lineas').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}
