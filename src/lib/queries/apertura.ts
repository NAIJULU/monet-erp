import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Apertura } from '@/lib/apertura'
import { supabase } from '@/lib/supabase'

// Cuelga de «contabilidad»: cualquier cambio contable la vuelve a leer.
export const CLAVES_APERTURA = {
  todo: ['contabilidad', 'apertura'] as const,
  dia: (fecha: string | null) => ['contabilidad', 'apertura', fecha] as const,
}

/** La apertura de un día; sin fecha, la más reciente o la del día de inicio. */
export function useApertura(fecha: string | null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_APERTURA.dia(fecha),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('apertura', { p_fecha: fecha })
      if (error) throw error
      return data as Apertura
    },
  })
}

export function useGuardarApertura() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: {
      fecha: string
      tesoreria: { cuenta_tesoreria_id: number; valor: number }[]
      socios: { tercero_id: number; porcentaje: number }[]
      nota: string | null
      clientUuid: string
    }) => {
      const { data, error } = await supabase.rpc('guardar_apertura', {
        p_fecha: d.fecha,
        p_tesoreria: d.tesoreria,
        p_socios: d.socios,
        p_nota: d.nota,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      return data as Apertura & { repetido: boolean }
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['contabilidad'] }), qc.invalidateQueries({ queryKey: ['tesoreria'] })]),
  })
}
