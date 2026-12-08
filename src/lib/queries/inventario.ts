import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { LineaPlan, TipoMovimiento } from '@/lib/inventario'
import { supabase } from '@/lib/supabase'
import type { Unidad } from '@/lib/tipos'
import { num, uno } from './normalizar'

export const CLAVES_INVENTARIO = {
  todo: ['inventario'] as const,
  existencias: ['inventario', 'existencias'] as const,
  movimientos: ['inventario', 'movimientos'] as const,
  plan: (presentacionId: number, cantidad: number) => ['inventario', 'plan', presentacionId, cantidad] as const,
}

export interface ItemInventario {
  clave: string
  tipo: 'producto' | 'insumo'
  id: number
  nombre: string
  detalle: string
  unidad: Unidad | null
  existencia: number
  minimo: number | null
  bajoMinimo: boolean
}

export function useExistencias({ habilitado = true }: { habilitado?: boolean } = {}) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.existencias,
    enabled: habilitado,
    queryFn: async () => {
      const [productos, insumos] = await Promise.all([
        supabase.from('existencias_productos').select('presentacion_id, producto, presentacion, stock_minimo, existencia, bajo_minimo').order('producto'),
        supabase.from('existencias_insumos').select('insumo_id, nombre, tipo, unidad_base, stock_minimo, existencia, bajo_minimo').order('nombre'),
      ])
      if (productos.error) throw productos.error
      if (insumos.error) throw insumos.error
      return {
        productos: (productos.data ?? []).map(
          (p): ItemInventario => ({
            clave: `p-${p.presentacion_id}`,
            tipo: 'producto',
            id: p.presentacion_id,
            nombre: p.producto,
            detalle: p.presentacion,
            unidad: 'und',
            existencia: num(p.existencia) ?? 0,
            minimo: num(p.stock_minimo),
            bajoMinimo: Boolean(p.bajo_minimo),
          }),
        ),
        insumos: (insumos.data ?? []).map(
          (i): ItemInventario => ({
            clave: `i-${i.insumo_id}`,
            tipo: 'insumo',
            id: i.insumo_id,
            nombre: i.nombre,
            detalle: i.tipo,
            unidad: i.unidad_base,
            existencia: num(i.existencia) ?? 0,
            minimo: num(i.stock_minimo),
            bajoMinimo: Boolean(i.bajo_minimo),
          }),
        ),
      }
    },
  })
}

export interface Movimiento {
  id: number
  fecha: string
  tipo: TipoMovimiento
  clave: string
  nombre: string
  unidad: Unidad | null
  cantidad: number
  motivo: string | null
  produccion_id: number | null
  pedido_id: number | null
  /** La compra que originó la entrada (o el ajuste, si se anuló). */
  compra_id: number | null
  creado_en: string
}

export function useMovimientos() {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.movimientos,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('movimientos_inventario')
        .select(
          'id, fecha, tipo, insumo_id, presentacion_id, cantidad, motivo, produccion_id, pedido_id, compra_id, creado_en, insumos(nombre, unidad_base), presentaciones(nombre, productos(nombre))',
        )
        .order('creado_en', { ascending: false })
        .limit(200)
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return (data ?? []).map((m: any): Movimiento => {
        const insumo = uno(m.insumos) as { nombre: string; unidad_base: Unidad | null } | null
        const pr = uno(m.presentaciones) as { nombre: string; productos: unknown } | null
        const producto = uno(pr?.productos as { nombre: string } | null)
        return {
          id: m.id,
          fecha: m.fecha,
          tipo: m.tipo,
          clave: m.insumo_id ? `i-${m.insumo_id}` : `p-${m.presentacion_id}`,
          nombre: insumo?.nombre ?? `${producto?.nombre ?? 'Producto'} · ${pr?.nombre ?? ''}`,
          unidad: insumo ? insumo.unidad_base : 'und',
          cantidad: num(m.cantidad) ?? 0,
          motivo: m.motivo,
          produccion_id: m.produccion_id,
          pedido_id: m.pedido_id,
          compra_id: m.compra_id ?? null,
          creado_en: m.creado_en,
        }
      })
    },
  })
}

export function useVistaPreviaProduccion(presentacionId: number | null, cantidad: number | null) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.plan(presentacionId ?? 0, cantidad ?? 0),
    enabled: presentacionId !== null && cantidad !== null && cantidad > 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('vista_previa_produccion', {
        p_presentacion_id: presentacionId,
        p_cantidad: cantidad,
      })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return (data ?? []).map((l: any): LineaPlan => ({ ...l, cantidad: num(l.cantidad) }))
    },
  })
}

function useInvalidarInventario() {
  const qc = useQueryClient()
  return () =>
    Promise.all([qc.invalidateQueries({ queryKey: CLAVES_INVENTARIO.todo }), qc.invalidateQueries({ queryKey: ['inicio'] })])
}

export interface ResultadoProduccion {
  produccion_id: number
  descontados?: number
  omitidos?: number
  repetido: boolean
}

export function useRegistrarProduccion() {
  const invalidar = useInvalidarInventario()
  return useMutation({
    mutationFn: async (d: {
      presentacionId: number
      cantidad: number
      procesosPor: 'propios' | 'delegados' | 'no_aplica'
      fecha: string | null
      nota: string | null
      clientUuid: string
    }) => {
      const { data, error } = await supabase.rpc('registrar_produccion', {
        p_presentacion_id: d.presentacionId,
        p_cantidad: d.cantidad,
        p_procesos_por: d.procesosPor,
        p_fecha: d.fecha,
        p_nota: d.nota,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      return data as ResultadoProduccion
    },
    onSuccess: invalidar,
  })
}

export function useRegistrarMovimiento() {
  const invalidar = useInvalidarInventario()
  return useMutation({
    mutationFn: async (d: {
      tipo: 'entrada' | 'merma' | 'ajuste'
      item: Pick<ItemInventario, 'tipo' | 'id'>
      cantidad: number
      motivo: string | null
      fecha: string | null
      clientUuid: string
    }) => {
      const { error } = await supabase.from('movimientos_inventario').insert({
        tipo: d.tipo,
        insumo_id: d.item.tipo === 'insumo' ? d.item.id : null,
        presentacion_id: d.item.tipo === 'producto' ? d.item.id : null,
        cantidad: d.cantidad,
        motivo: d.motivo,
        ...(d.fecha ? { fecha: d.fecha } : {}),
        client_uuid: d.clientUuid,
      })
      // Un reintento con el mismo identificador ya quedó guardado: no es error.
      if (error && error.code !== '23505') throw error
    },
    onSuccess: invalidar,
  })
}
