import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type {
  BaseValor,
  EstadoDato,
  Insumo,
  LineaReceta,
  Presentacion,
  Producto,
  Receta,
  TipoInsumo,
  Unidad,
} from '@/lib/tipos'
import { lista, num, uno } from './normalizar'

export const CLAVES = {
  catalogo: ['catalogo'] as const,
  insumos: ['insumos'] as const,
}

const SELECT_INSUMO = 'id, nombre, tipo, unidad_base, stock_minimo, activo, nota, insumo_costos(costo_unitario, estado_dato, nota)'

/* eslint-disable @typescript-eslint/no-explicit-any */
function aInsumo(fila: any): Insumo {
  const costo = uno(fila.insumo_costos) as any
  return {
    id: fila.id,
    nombre: fila.nombre,
    tipo: fila.tipo,
    unidad_base: fila.unidad_base,
    stock_minimo: num(fila.stock_minimo),
    activo: fila.activo,
    nota: fila.nota,
    costo: costo
      ? { costo_unitario: num(costo.costo_unitario), estado_dato: costo.estado_dato, nota: costo.nota }
      : null,
  }
}

function aLinea(fila: any): LineaReceta {
  return {
    id: fila.id,
    receta_id: fila.receta_id,
    insumo_id: fila.insumo_id,
    orden: fila.orden,
    cantidad: num(fila.cantidad),
    unidad: fila.unidad,
    valor_registrado: num(fila.valor_registrado),
    base_valor: fila.base_valor,
    estado_dato: fila.estado_dato,
    delegable: fila.delegable,
    nota: fila.nota,
    insumo: aInsumo(uno(fila.insumos)),
  }
}

function aReceta(fila: any): Receta | null {
  if (!fila) return null
  return {
    id: fila.id,
    presentacion_id: fila.presentacion_id,
    rendimiento_cantidad: num(fila.rendimiento_cantidad),
    rendimiento_unidad: fila.rendimiento_unidad,
    nota: fila.nota,
    lineas: lista(fila.receta_lineas)
      .map(aLinea)
      .sort((a, b) => a.orden - b.orden || a.id - b.id),
  }
}

function aProducto(fila: any): Producto {
  return {
    id: fila.id,
    nombre: fila.nombre,
    descripcion: fila.descripcion,
    activo: fila.activo,
    presentaciones: lista(fila.presentaciones)
      .map(
        (p: any): Presentacion => ({
          id: p.id,
          producto_id: p.producto_id,
          nombre: p.nombre,
          unidad_venta: p.unidad_venta,
          activo: p.activo,
          stock_minimo: num(p.stock_minimo),
          receta: aReceta(uno(p.recetas)),
        }),
      )
      .sort((a, b) => a.id - b.id),
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Productos con presentaciones, recetas, líneas e insumos (con costos: solo admin). */
export function useCatalogo({ habilitado = true }: { habilitado?: boolean } = {}) {
  return useQuery({
    queryKey: CLAVES.catalogo,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('productos')
        .select(
          `id, nombre, descripcion, activo,
           presentaciones(id, producto_id, nombre, unidad_venta, activo, stock_minimo,
             recetas(id, presentacion_id, rendimiento_cantidad, rendimiento_unidad, nota,
               receta_lineas(id, receta_id, insumo_id, orden, cantidad, unidad, valor_registrado, base_valor, estado_dato, delegable, nota,
                 insumos(${SELECT_INSUMO}))))`,
        )
        .order('nombre')
      if (error) throw error
      return (data ?? []).map(aProducto)
    },
  })
}

export function useInsumos() {
  return useQuery({
    queryKey: CLAVES.insumos,
    queryFn: async () => {
      const { data, error } = await supabase.from('insumos').select(SELECT_INSUMO).order('nombre')
      if (error) throw error
      return (data ?? []).map(aInsumo)
    },
  })
}

function useInvalidarCatalogo() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: CLAVES.catalogo }),
      qc.invalidateQueries({ queryKey: CLAVES.insumos }),
      qc.invalidateQueries({ queryKey: ['inicio'] }),
      qc.invalidateQueries({ queryKey: ['inventario'] }),
    ])
}

export function useCrearProducto() {
  const invalidar = useInvalidarCatalogo()
  return useMutation({
    mutationFn: async (d: { nombre: string; descripcion: string | null; presentacion: string }) => {
      const { data, error } = await supabase.rpc('crear_producto', {
        p_nombre: d.nombre,
        p_descripcion: d.descripcion,
        p_presentacion: d.presentacion,
      })
      if (error) throw error
      return data as number
    },
    onSuccess: invalidar,
  })
}

export function useActualizarProducto() {
  const invalidar = useInvalidarCatalogo()
  return useMutation({
    mutationFn: async (d: {
      productoId: number
      nombre: string
      descripcion: string | null
      activo: boolean
      presentacionId: number
      presentacion: string
      stockMinimo: number | null
    }) => {
      const r1 = await supabase
        .from('productos')
        .update({ nombre: d.nombre, descripcion: d.descripcion, activo: d.activo })
        .eq('id', d.productoId)
      if (r1.error) throw r1.error
      const r2 = await supabase
        .from('presentaciones')
        .update({ nombre: d.presentacion, stock_minimo: d.stockMinimo })
        .eq('id', d.presentacionId)
      if (r2.error) throw r2.error
    },
    onSuccess: invalidar,
  })
}

export function useActualizarRendimiento() {
  const invalidar = useInvalidarCatalogo()
  return useMutation({
    mutationFn: async (d: { recetaId: number; rendimiento: number | null }) => {
      const { error } = await supabase.from('recetas').update({ rendimiento_cantidad: d.rendimiento }).eq('id', d.recetaId)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export interface DatosLinea {
  id?: number
  receta_id: number
  insumo_id: number
  orden: number
  valor_registrado: number | null
  base_valor: BaseValor
  estado_dato: EstadoDato
  cantidad: number | null
  unidad: Unidad | null
  delegable: boolean
  nota: string | null
}

export function useGuardarLinea() {
  const invalidar = useInvalidarCatalogo()
  return useMutation({
    mutationFn: async ({ id, ...d }: DatosLinea) => {
      const { error } = id
        ? await supabase.from('receta_lineas').update(d).eq('id', id)
        : await supabase.from('receta_lineas').insert(d)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useEliminarLinea() {
  const invalidar = useInvalidarCatalogo()
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from('receta_lineas').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useConfirmarBase() {
  const invalidar = useInvalidarCatalogo()
  return useMutation({
    mutationFn: async (d: { recetaId: number; base: 'por_helado' | 'por_lote' }) => {
      const { data, error } = await supabase.rpc('confirmar_base_receta', { p_receta_id: d.recetaId, p_base: d.base })
      if (error) throw error
      return data as number
    },
    onSuccess: invalidar,
  })
}

export interface DatosInsumo {
  id?: number
  nombre: string
  tipo: TipoInsumo
  unidad_base: Unidad | null
  stock_minimo: number | null
  activo: boolean
  nota: string | null
  costo_unitario: number | null
  estado_costo: EstadoDato
  /** El insumo ya se ha comprado: su costo lo pone la última compra y aquí no se toca. */
  conservarCosto?: boolean
}

/** Guarda el insumo y, aparte, su costo (tabla solo para admin). */
export function useGuardarInsumo() {
  const invalidar = useInvalidarCatalogo()
  return useMutation({
    mutationFn: async ({ id, costo_unitario, estado_costo, conservarCosto, ...d }: DatosInsumo) => {
      let insumoId = id
      if (insumoId) {
        const { error } = await supabase.from('insumos').update(d).eq('id', insumoId)
        if (error) throw error
      } else {
        const { data, error } = await supabase.from('insumos').insert(d).select('id').single()
        if (error) throw error
        insumoId = data.id as number
      }
      if (conservarCosto) return insumoId
      const { error } = await supabase
        .from('insumo_costos')
        .upsert({ insumo_id: insumoId, costo_unitario, estado_dato: estado_costo }, { onConflict: 'insumo_id' })
      if (error) {
        throw Object.assign(new Error('costo'), {
          parcial: true,
          message: 'Se guardó el insumo, pero no su costo. Vuelve a intentarlo.',
          causa: error,
        })
      }
      return insumoId
    },
    onSettled: invalidar,
  })
}
