import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Conciliacion, ExtractoBancario, MotivoBanco, PedidoPorCobrar } from '@/lib/conciliacion'
import type { FormatoExtracto, LineaExtracto } from '@/lib/extracto'
import { supabase } from '@/lib/supabase'

/** Todo bajo «contabilidad»: cualquier comprobante nuevo cambia lo que queda por conciliar. */
export const CLAVES_CONCILIACION = {
  extractos: ['contabilidad', 'conciliacion', 'extractos'] as const,
  una: (id: number) => ['contabilidad', 'conciliacion', 'una', id] as const,
  pedidos: ['contabilidad', 'conciliacion', 'pedidos'] as const,
}

/** Clasificar registra traslados y cobros de pedidos: se refresca también lo operativo. */
function useInvalidarConciliacion() {
  const qc = useQueryClient()
  return () =>
    Promise.all([['contabilidad'], ['tesoreria'], ['finanzas'], ['pedidos'], ['inicio']].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

export function useExtractos() {
  return useQuery({
    queryKey: CLAVES_CONCILIACION.extractos,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('extractos_bancarios')
        .select('id, cuenta_tesoreria_id, desde, hasta, saldo_inicial, saldo_final, archivo_nombre, estado, cerrada_en')
        .order('hasta', { ascending: false })
      if (error) throw error
      return (data ?? []).map((e) => ({ ...e, saldo_inicial: Number(e.saldo_inicial), saldo_final: Number(e.saldo_final) })) as ExtractoBancario[]
    },
  })
}

export function useConciliacion(id: number | null) {
  return useQuery({
    queryKey: CLAVES_CONCILIACION.una(id ?? 0),
    enabled: id !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('conciliacion', { p_extracto_id: id })
      if (error) throw error
      return data as Conciliacion
    },
  })
}

/** Pedidos con saldo, para registrar el pago de un cliente desde la conciliación. */
export function usePedidosPorCobrar(activo: boolean) {
  return useQuery({
    queryKey: CLAVES_CONCILIACION.pedidos,
    enabled: activo,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pedidos_por_cobrar')
      if (error) throw error
      return ((data ?? []) as PedidoPorCobrar[]).map((p) => ({ ...p, total: Number(p.total), pagado: Number(p.pagado), saldo: Number(p.saldo) }))
    },
  })
}

export interface ExtractoPorImportar {
  cuenta_tesoreria_id: number
  desde: string
  hasta: string
  saldo_inicial: number
  saldo_final: number
  lineas: LineaExtracto[]
  archivo_nombre: string
  formato: FormatoExtracto
  client_uuid: string
}

export function useImportarExtracto() {
  const invalidar = useInvalidarConciliacion()
  return useMutation({
    mutationFn: async (d: ExtractoPorImportar) => {
      const { data, error } = await supabase.rpc('importar_extracto', {
        p_cuenta_tesoreria_id: d.cuenta_tesoreria_id,
        p_desde: d.desde,
        p_hasta: d.hasta,
        p_saldo_inicial: d.saldo_inicial,
        p_saldo_final: d.saldo_final,
        p_lineas: d.lineas,
        p_archivo_nombre: d.archivo_nombre,
        p_formato: d.formato,
        p_client_uuid: d.client_uuid,
      })
      if (error) throw error
      return data as { id: number; repetido: boolean; lineas?: number; emparejadas?: number }
    },
    onSuccess: invalidar,
  })
}

export function useEmparejarExtracto() {
  const invalidar = useInvalidarConciliacion()
  return useMutation({
    mutationFn: async (extractoId: number) => {
      const { data, error } = await supabase.rpc('emparejar_extracto', { p_extracto_id: extractoId })
      if (error) throw error
      return Number(data)
    },
    onSuccess: invalidar,
  })
}

export function useEmparejarLinea() {
  const invalidar = useInvalidarConciliacion()
  return useMutation({
    mutationFn: async (d: { lineaId: number; libros: number[] }) => {
      const { data, error } = await supabase.rpc('emparejar_linea', { p_linea_id: d.lineaId, p_comprobante_linea_ids: d.libros })
      if (error) throw error
      return Number(data)
    },
    onSuccess: invalidar,
  })
}

export interface DatosClasificacion {
  valor?: number
  fecha?: string
  nota?: string | null
  cuenta_id?: number | null
  tercero_id?: number | null
  cuenta_tesoreria_id?: number | null
  pedido_id?: number | null
  metodo_pago_id?: number | null
}

export function useClasificarLinea() {
  const invalidar = useInvalidarConciliacion()
  return useMutation({
    mutationFn: async (d: { lineaId: number; motivo: MotivoBanco; datos: DatosClasificacion; client_uuid: string }) => {
      const { data, error } = await supabase.rpc('clasificar_linea', {
        p_linea_id: d.lineaId,
        p_motivo: d.motivo,
        p_datos: d.datos,
        p_client_uuid: d.client_uuid,
      })
      if (error) throw error
      return data as { clasificacion_id: number; comprobante_id?: number; pendiente: number }
    },
    onSuccess: invalidar,
  })
}

export function useDeshacerLinea() {
  const invalidar = useInvalidarConciliacion()
  return useMutation({
    mutationFn: async (lineaId: number) => {
      const { error } = await supabase.rpc('deshacer_linea', { p_linea_id: lineaId })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

/** Cerrar, reabrir o eliminar una conciliación. */
export function useCambiarConciliacion() {
  const invalidar = useInvalidarConciliacion()
  return useMutation({
    mutationFn: async (d: { extractoId: number; accion: 'cerrar' | 'reabrir' | 'eliminar' }) => {
      const funcion = d.accion === 'cerrar' ? 'cerrar_conciliacion' : d.accion === 'reabrir' ? 'reabrir_conciliacion' : 'eliminar_extracto'
      const { error } = await supabase.rpc(funcion, { p_extracto_id: d.extractoId })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}
