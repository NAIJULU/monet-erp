import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { InformeEstados, RevisionAnio, RevisionCierre, UsoEquipo } from '@/lib/estados'
import { supabase } from '@/lib/supabase'

/** Todo bajo «contabilidad»: cada comprobante, cierre o reversa cambia estos datos. */
export const CLAVES_ESTADOS = {
  informe: (anio: number, mes: number) => ['contabilidad', 'estados', anio, mes] as const,
  revisionMes: (anio: number, mes: number) => ['contabilidad', 'revision-mes', anio, mes] as const,
  revisionAnio: (anio: number) => ['contabilidad', 'revision-anio', anio] as const,
  rubros: ['contabilidad', 'rubros'] as const,
  rubrosDeCuentas: ['contabilidad', 'rubros-de-cuentas'] as const,
}

/** Cierres, depreciación y equipos tocan los libros, los impuestos y las compras. */
function useInvalidarCierre() {
  const qc = useQueryClient()
  return () => Promise.all([['contabilidad'], ['impuestos'], ['tesoreria'], ['compras']].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

/** Los estados financieros de un año hasta un mes, con el mismo periodo del año anterior. */
export function useEstadosFinancieros(anio: number, mes: number) {
  return useQuery({
    queryKey: CLAVES_ESTADOS.informe(anio, mes),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('informe_estados_financieros', { p_anio: anio, p_mes: mes })
      if (error) throw error
      return data as InformeEstados
    },
  })
}

/** Lo que hay que saber antes de cerrar un mes. */
export function useRevisionCierre(anio: number | null, mes: number | null) {
  return useQuery({
    queryKey: CLAVES_ESTADOS.revisionMes(anio ?? 0, mes ?? 0),
    enabled: anio !== null && mes !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('revision_cierre', { p_anio: anio, p_mes: mes })
      if (error) throw error
      return data as RevisionCierre
    },
  })
}

export function useRevisionAnio(anio: number | null) {
  return useQuery({
    queryKey: CLAVES_ESTADOS.revisionAnio(anio ?? 0),
    enabled: anio !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('revision_anio', { p_anio: anio })
      if (error) throw error
      return data as RevisionAnio
    },
  })
}

export function useCambiarAnio() {
  const invalidar = useInvalidarCierre()
  return useMutation({
    mutationFn: async (d: { anio: number; cerrar: boolean }) => {
      const { error } = await supabase.rpc(d.cerrar ? 'cerrar_anio' : 'reabrir_anio', { p_anio: d.anio })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

export function useRegistrarProvisionRenta() {
  const invalidar = useInvalidarCierre()
  return useMutation({
    mutationFn: async (d: { anio: number; base: number; clientUuid: string }) => {
      const { data, error } = await supabase.rpc('registrar_provision_renta', { p_anio: d.anio, p_base: d.base, p_client_uuid: d.clientUuid })
      if (error) throw error
      return data as number
    },
    onSettled: invalidar,
  })
}

export function useAnularProvisionRenta() {
  const invalidar = useInvalidarCierre()
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.rpc('anular_provision_renta', { p_id: id })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

export interface DatosEquipo {
  descripcion?: string
  fecha_compra?: string
  costo?: number
  vida_util_meses?: number | null
  uso?: UsoEquipo | null
  valor_residual?: number
  inicio_depreciacion?: string | null
  depreciacion_inicial?: number
  anular?: boolean
}

/** Completa los datos de un equipo, o agrega uno que ya se tenía (id nulo). */
export function useGuardarEquipo() {
  const invalidar = useInvalidarCierre()
  return useMutation({
    mutationFn: async ({ id, datos }: { id: number | null; datos: DatosEquipo }) => {
      const { data, error } = await supabase.rpc('guardar_activo', { p_id: id, p_datos: datos })
      if (error) throw error
      return data as number
    },
    onSettled: invalidar,
  })
}

export interface RubroEf {
  id: number
  codigo: string
  estado: 'situacion' | 'resultados'
  seccion: string
  nombre: string
  orden: number
}

export function useRubros() {
  return useQuery({
    queryKey: CLAVES_ESTADOS.rubros,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('rubros_ef').select('id, codigo, estado, seccion, nombre, orden').order('orden')
      if (error) throw error
      return (data ?? []) as RubroEf[]
    },
  })
}

/** A qué renglón va cada cuenta, y si se le asignó a mano. */
export function useRubrosDeCuentas() {
  return useQuery({
    queryKey: CLAVES_ESTADOS.rubrosDeCuentas,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rubros_de_cuentas')
      if (error) throw error
      return (data ?? []) as { cuenta_id: number; rubro_id: number; manual: boolean }[]
    },
  })
}

/** rubroId nulo: la cuenta vuelve al renglón que le toca por su código. */
export function useAsignarRubro() {
  const invalidar = useInvalidarCierre()
  return useMutation({
    mutationFn: async (d: { cuentaId: number; rubroId: number | null }) => {
      const { error } = await supabase.rpc('asignar_rubro_cuenta', { p_cuenta_id: d.cuentaId, p_rubro_id: d.rubroId })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}
