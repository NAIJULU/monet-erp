import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ClaveArranque, ListaArranque, MarcaDia, Seguimiento } from '@/lib/seguimiento'
import { supabase } from '@/lib/supabase'

// Cuelgan de «contabilidad»: cualquier cambio contable los vuelve a leer.
export const CLAVES_SEGUIMIENTO = {
  todo: ['contabilidad', 'seguimiento'] as const,
  dias: (desde: string, hasta: string) => ['contabilidad', 'seguimiento', 'dias', desde, hasta] as const,
  arranque: (fecha: string | null) => ['contabilidad', 'seguimiento', 'arranque', fecha] as const,
}

/** Qué se registró cada día entre dos fechas, del más reciente al más antiguo. */
export function useSeguimiento(rango: { desde: string; hasta: string } | null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_SEGUIMIENTO.dias(rango?.desde ?? '', rango?.hasta ?? ''),
    enabled: habilitado && rango !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('seguimiento_dias', { p_desde: rango!.desde, p_hasta: rango!.hasta })
      if (error) throw error
      return data as Seguimiento
    },
  })
}

/** Marca un día como revisado o sin movimiento; sin estado, quita la marca. Solo la administración. */
export function useMarcarDia() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { fecha: string; estado: MarcaDia | null; nota?: string | null }) => {
      const { error } = await supabase.rpc('marcar_dia', { p_fecha: d.fecha, p_estado: d.estado, p_nota: d.nota ?? null })
      if (error) throw error
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: CLAVES_SEGUIMIENTO.todo }), qc.invalidateQueries({ queryKey: ['inicio'] })]),
  })
}

/** La lista de lo que conviene tener listo para iniciar la oficial en esa fecha. */
export function useListaArranque(fecha: string | null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_SEGUIMIENTO.arranque(fecha),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('lista_arranque', { p_fecha: fecha })
      if (error) throw error
      return data as ListaArranque
    },
  })
}

export function useMarcarArranque() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { clave: ClaveArranque; hecho: boolean }) => {
      const { error } = await supabase.rpc('marcar_arranque', { p_clave: d.clave, p_hecho: d.hecho })
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: CLAVES_SEGUIMIENTO.todo }),
  })
}
