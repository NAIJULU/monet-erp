import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AjustesExogena,
  ColumnaCuenta,
  ConceptoExogena,
  ConfigExogena,
  CuentaExogena,
  Exogena,
  FormatoConfig,
  FormatoExogena,
  TerceroExogena,
} from '@/lib/exogena'
import { supabase } from '@/lib/supabase'
import { num } from './normalizar'

/** Bajo «contabilidad»: cualquier comprobante nuevo cambia la exógena. */
export const CLAVES_EXOGENA = {
  formato: (anio: number, formato: FormatoExogena) => ['contabilidad', 'exogena', anio, formato] as const,
  terceros: (anio: number) => ['contabilidad', 'exogena', 'terceros', anio] as const,
  config: ['contabilidad', 'exogena', 'config'] as const,
  proveedores: ['proveedores-gasto'] as const,
}

const n = (v: unknown) => num(v) ?? 0

export function useExogena(anio: number, formato: FormatoExogena, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_EXOGENA.formato(anio, formato),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('exogena', { p_anio: anio, p_formato: formato })
      if (error) throw error
      const r = data as Exogena
      return {
        ...r,
        tope_uvt: num(r.tope_uvt),
        uvt: num(r.uvt),
        tope: num(r.tope),
        filas: r.filas.map((f) => ({
          ...f,
          valor: n(f.valor),
          no_deducible: n(f.no_deducible),
          iva_mayor_valor: n(f.iva_mayor_valor),
          retencion: n(f.retencion),
          asumida: n(f.asumida),
          ...(f.porcentaje !== undefined ? { porcentaje: n(f.porcentaje) } : {}),
        })),
        sin_identificar: r.sin_identificar.map((s) => ({ ...s, valor: n(s.valor) })),
        cruce: r.cruce.map((c) => ({ ...c, mayor: n(c.mayor), reportado: n(c.reportado), sin_identificar: n(c.sin_identificar), otros: n(c.otros) })),
      } satisfies Exogena
    },
  })
}

export function useTercerosExogena(anio: number) {
  return useQuery({
    queryKey: CLAVES_EXOGENA.terceros(anio),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('exogena_terceros', { p_anio: anio })
      if (error) throw error
      return (data ?? []) as TerceroExogena[]
    },
  })
}

export function useConfigExogena() {
  return useQuery({
    queryKey: CLAVES_EXOGENA.config,
    queryFn: async (): Promise<ConfigExogena> => {
      const [ajustes, formatos, conceptos, cuentas] = await Promise.all([
        supabase.from('ajustes_exogena').select('tipos_documento, pais_colombia, confirmado').maybeSingle(),
        supabase
          .from('exogena_formatos')
          .select('formato, nombre, orden, usa_concepto, tope_uvt, cuantias_tipo_documento, cuantias_numero, cuantias_nombre, fuente, confirmado')
          .order('orden'),
        supabase.from('exogena_conceptos').select('formato, codigo, nombre, fuente, confirmado').order('formato').order('codigo'),
        supabase.from('exogena_cuentas').select('id, formato, cuenta_id, columna, concepto, confirmado').order('formato').order('id'),
      ])
      for (const r of [ajustes, formatos, conceptos, cuentas]) if (r.error) throw r.error
      return {
        ajustes: (ajustes.data as AjustesExogena | null) ?? { tipos_documento: {}, pais_colombia: null, confirmado: false },
        formatos: ((formatos.data ?? []) as FormatoConfig[]).map((f) => ({ ...f, tope_uvt: num(f.tope_uvt) })),
        conceptos: (conceptos.data ?? []) as ConceptoExogena[],
        cuentas: (cuentas.data ?? []) as CuentaExogena[],
      }
    },
  })
}

export interface CambiosExogena {
  ajustes?: AjustesExogena
  formatos?: Omit<FormatoConfig, 'nombre' | 'orden' | 'usa_concepto' | 'fuente'>[]
  conceptos?: ({ formato: FormatoExogena; codigo: string; nombre?: string; confirmado?: boolean; quitar?: boolean })[]
  cuentas?: ({ formato: FormatoExogena; cuenta_id: number; columna?: ColumnaCuenta; concepto?: string | null; confirmado?: boolean; quitar?: boolean })[]
}

export function useGuardarExogenaConfig() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (cambios: CambiosExogena) => {
      const { error } = await supabase.rpc('guardar_exogena_config', { p_datos: cambios })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['contabilidad', 'exogena'] }),
  })
}

/** Completar a quién se le pagó un gasto sin identificar (no cambia los libros). */
export function useAsignarTerceroGasto() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { movimientoId: number; terceroId: number }) => {
      const { error } = await supabase.rpc('asignar_tercero_gasto', { p_movimiento_id: d.movimientoId, p_tercero_id: d.terceroId })
      if (error) throw error
    },
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['contabilidad', 'exogena'] }), qc.invalidateQueries({ queryKey: ['finanzas'] })]),
  })
}

/** Para «¿A quién se le pagó?»: solo id y nombre de los proveedores activos. */
export function useProveedoresParaGasto(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_EXOGENA.proveedores,
    enabled: habilitado,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('proveedores_para_gasto')
      if (error) throw error
      return (data ?? []) as { id: number; nombre: string }[]
    },
  })
}
