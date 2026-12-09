import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AjustesTributarios, ConceptoRetencion, Equipo, TarifaRetencion, Uvt } from '@/lib/impuestos'
import { supabase } from '@/lib/supabase'
import { num } from './normalizar'

export const CLAVES_IMPUESTOS = {
  todo: ['impuestos'] as const,
  ajustes: ['impuestos', 'ajustes'] as const,
  uvt: ['impuestos', 'uvt'] as const,
  tarifas: ['impuestos', 'tarifas'] as const,
  equipos: ['impuestos', 'equipos'] as const,
}

/** Régimen, IVA, vigencia del RUT y tope de efectivo. Los lee quien compra (para los avisos). */
export function useAjustesTributarios(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.ajustes,
    enabled: habilitado,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<AjustesTributarios | null> => {
      const { data, error } = await supabase
        .from('ajustes_tributarios')
        .select('regimen_empresa, iva_descontable, rut_vigencia_meses, tope_efectivo_uvt')
        .maybeSingle()
      if (error) throw error
      if (!data) return null
      return {
        regimen_empresa: data.regimen_empresa,
        iva_descontable: data.iva_descontable,
        rut_vigencia_meses: Number(data.rut_vigencia_meses),
        tope_efectivo_uvt: num(data.tope_efectivo_uvt),
      }
    },
  })
}

export function useUvt() {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.uvt,
    queryFn: async () => {
      const { data, error } = await supabase.from('uvt').select('anio, valor, confirmado').order('anio', { ascending: false })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map((u): Uvt => ({ anio: Number(u.anio), valor: num(u.valor) ?? 0, confirmado: Boolean(u.confirmado) }))
    },
  })
}

export function useTarifasRetencion() {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.tarifas,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tarifas_retencion')
        .select('id, concepto, condicion, tarifa, base_min_uvt, cuenta_id, confirmado')
        .order('id')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (t): TarifaRetencion => ({
          id: t.id,
          concepto: t.concepto,
          condicion: t.condicion,
          tarifa: num(t.tarifa) ?? 0,
          base_min_uvt: num(t.base_min_uvt),
          cuenta_id: t.cuenta_id,
          confirmado: Boolean(t.confirmado),
        }),
      )
    },
  })
}

/** Cambiar un parámetro cambia lo que se propone en las compras nuevas. */
function useInvalidarImpuestos() {
  const qc = useQueryClient()
  return () => Promise.all([CLAVES_IMPUESTOS.todo, ['compras'], ['tesoreria'], ['contabilidad']].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

export function useGuardarAjustesTributarios() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: Partial<AjustesTributarios>) => {
      const { error } = await supabase.rpc('guardar_ajustes_tributarios', { p_datos: d })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

export function useGuardarUvt() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: Uvt) => {
      const { error } = await supabase.rpc('guardar_uvt', { p_anio: d.anio, p_valor: d.valor, p_confirmado: d.confirmado })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

export function useGuardarTarifaRetencion() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: Pick<TarifaRetencion, 'id' | 'tarifa' | 'base_min_uvt' | 'cuenta_id' | 'confirmado'>) => {
      const { error } = await supabase.rpc('guardar_tarifa_retencion', {
        p_id: d.id,
        p_tarifa: d.tarifa,
        p_base_min_uvt: d.base_min_uvt,
        p_cuenta_id: d.cuenta_id,
        p_confirmado: d.confirmado,
      })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

/** Qué tipo de retención le aplica a una categoría de gasto (o ninguna). */
export function useAsignarConceptoRetencion() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: { categoriaId: number; concepto: ConceptoRetencion | null }) => {
      const { error } = await supabase.rpc('asignar_concepto_retencion', { p_categoria_id: d.categoriaId, p_concepto: d.concepto })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

/** Equipos comprados, con la compra de la que vienen. */
export function useEquipos() {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.equipos,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('lista_activos')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (e): Equipo => ({
          id: e.id,
          descripcion: e.descripcion,
          fecha_compra: e.fecha_compra,
          costo: num(e.costo) ?? 0,
          estado: e.estado,
          compra_id: e.compra_id,
          proveedor: e.proveedor,
          cuenta: e.cuenta,
        }),
      )
    },
  })
}
