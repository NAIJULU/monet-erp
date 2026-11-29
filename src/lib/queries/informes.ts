import { useQuery } from '@tanstack/react-query'
import type { FilaVenta } from '@/lib/informes'
import { supabase } from '@/lib/supabase'
import { num } from './normalizar'

export function useInformeVentas(desde: string, hasta: string, habilitado = true) {
  return useQuery({
    queryKey: ['informes', 'ventas', desde, hasta],
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('informe_ventas', { p_desde: desde, p_hasta: hasta })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return (data ?? []).map((f: any): FilaVenta => ({ ...f, unidades: num(f.unidades) ?? 0, total: num(f.total) ?? 0 }))
    },
  })
}

export interface RegistroBitacora {
  id: number
  tabla: string
  registro_id: string | null
  accion: 'insert' | 'update' | 'delete'
  usuario: string | null
  datos: Record<string, unknown> | null
  creado_en: string
}

export function useBitacora(habilitado = true) {
  return useQuery({
    queryKey: ['informes', 'bitacora'],
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bitacora')
        .select('id, tabla, registro_id, accion, usuario, datos, creado_en')
        .order('creado_en', { ascending: false })
        .limit(100)
      if (error) throw error
      return (data ?? []) as RegistroBitacora[]
    },
  })
}
