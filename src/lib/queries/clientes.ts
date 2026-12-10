import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { Cliente, EstadoPedido, NotaInterna, ReglaPrecio } from '@/lib/tipos'
import { num } from './normalizar'

export const CLAVES_CLIENTES = {
  clientes: ['clientes'] as const,
  reglas: ['reglas-precio'] as const,
  notas: (entidad: string, id: number) => ['notas', entidad, id] as const,
  notasEntidad: (entidad: string) => ['notas', entidad] as const,
  pedidosCliente: (id: number) => ['pedidos', 'cliente', id] as const,
  estados: ['estados-pedido'] as const,
}

const SELECT_CLIENTE = 'id, nombre, tipo, contacto, telefono, correo, direccion, ciudad, condiciones, plazo_dias, activo'

export function useClientes() {
  return useQuery({
    queryKey: CLAVES_CLIENTES.clientes,
    queryFn: async () => {
      const { data, error } = await supabase.from('clientes').select(SELECT_CLIENTE).order('nombre')
      if (error) throw error
      return (data ?? []) as Cliente[]
    },
  })
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const aRegla = (r: any): ReglaPrecio => ({
  ...r,
  precio_unitario: num(r.precio_unitario),
  cantidad_min: num(r.cantidad_min),
  cantidad_max: num(r.cantidad_max),
})
/* eslint-enable @typescript-eslint/no-explicit-any */

export function useReglasPrecio() {
  return useQuery({
    queryKey: CLAVES_CLIENTES.reglas,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reglas_precio')
        .select(
          'id, nombre, descripcion, cliente_id, presentacion_id, canal, cantidad_min, cantidad_max, periodo, precio_unitario, estado, aplica_automaticamente',
        )
        .order('cantidad_min', { ascending: true, nullsFirst: true })
      if (error) throw error
      return (data ?? []).map(aRegla)
    },
  })
}

export function useNotasInternas(entidad: NotaInterna['entidad'], entidadId: number | null, habilitado = true) {
  return useQuery({
    queryKey: entidadId === null ? CLAVES_CLIENTES.notasEntidad(entidad) : CLAVES_CLIENTES.notas(entidad, entidadId),
    enabled: habilitado,
    queryFn: async () => {
      let consulta = supabase
        .from('notas_internas')
        .select('id, entidad, entidad_id, texto, creado_en, actualizado_en')
        .eq('entidad', entidad)
        .order('creado_en', { ascending: false })
      if (entidadId !== null) consulta = consulta.eq('entidad_id', entidadId)
      const { data, error } = await consulta
      if (error) throw error
      return (data ?? []) as NotaInterna[]
    },
  })
}

export interface ResumenPedido {
  id: number
  fecha_pedido: string
  fecha_solicitada: string | null
  estado: string
  total: number
  precio_pendiente: boolean
  origen: 'interno' | 'portal'
}

export function usePedidosCliente(clienteId: number) {
  return useQuery({
    queryKey: CLAVES_CLIENTES.pedidosCliente(clienteId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pedidos')
        .select('id, fecha_pedido, fecha_solicitada, estado, total, precio_pendiente, origen')
        .eq('cliente_id', clienteId)
        .order('fecha_pedido', { ascending: false })
        .limit(20)
      if (error) throw error
      return (data ?? []).map((p) => ({ ...p, total: num(p.total) ?? 0 })) as ResumenPedido[]
    },
  })
}

export function useEstadosPedido() {
  return useQuery({
    queryKey: CLAVES_CLIENTES.estados,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('estados_pedido')
        .select('codigo, nombre, color, orden, es_final, activo, descuenta_inventario')
        .order('orden')
      if (error) throw error
      return data as EstadoPedido[]
    },
  })
}

function useInvalidar(...claves: readonly (readonly unknown[])[]) {
  const qc = useQueryClient()
  return () => Promise.all([...claves, ['inicio']].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

export type DatosCliente = Omit<Cliente, 'id'> & { id?: number }

export function useGuardarCliente() {
  const invalidar = useInvalidar(CLAVES_CLIENTES.clientes)
  return useMutation({
    mutationFn: async ({ id, ...d }: DatosCliente) => {
      if (id) {
        const { error } = await supabase.from('clientes').update(d).eq('id', id)
        if (error) throw error
        return id
      }
      const { data, error } = await supabase.from('clientes').insert(d).select('id').single()
      if (error) throw error
      return data.id as number
    },
    onSuccess: invalidar,
  })
}

export type DatosRegla = Omit<ReglaPrecio, 'id'> & { id?: number }

export function useGuardarRegla() {
  const invalidar = useInvalidar(CLAVES_CLIENTES.reglas, ['portal'])
  return useMutation({
    mutationFn: async ({ id, ...d }: DatosRegla) => {
      const { error } = id
        ? await supabase.from('reglas_precio').update(d).eq('id', id)
        : await supabase.from('reglas_precio').insert(d)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useEliminarRegla() {
  const invalidar = useInvalidar(CLAVES_CLIENTES.reglas)
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from('reglas_precio').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useGuardarNota() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { id?: number; entidad: NotaInterna['entidad']; entidad_id: number; texto: string }) => {
      const { error } = d.id
        ? await supabase.from('notas_internas').update({ texto: d.texto }).eq('id', d.id)
        : await supabase.from('notas_internas').insert({ entidad: d.entidad, entidad_id: d.entidad_id, texto: d.texto })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notas'] }),
  })
}

export function useEliminarNota() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from('notas_internas').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notas'] }),
  })
}
