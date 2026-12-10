import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AjustesTributarios,
  CanalVenta,
  ConceptoRetencion,
  Equipo,
  IcaMunicipio,
  ImpuestoVenta,
  ImpuestosPorProducto,
  InformeImpuestos,
  TarifaRetencion,
  Uvt,
} from '@/lib/impuestos'
import { supabase } from '@/lib/supabase'
import { num } from './normalizar'

export const CLAVES_IMPUESTOS = {
  todo: ['impuestos'] as const,
  ajustes: ['impuestos', 'ajustes'] as const,
  uvt: ['impuestos', 'uvt'] as const,
  tarifas: ['impuestos', 'tarifas'] as const,
  equipos: ['impuestos', 'equipos'] as const,
  deVenta: ['impuestos', 'de-venta'] as const,
  porProducto: ['impuestos', 'por-producto'] as const,
  ica: ['impuestos', 'ica'] as const,
  // Bajo «contabilidad»: cada venta, compra o reversa cambia el informe.
  informe: (desde: string, hasta: string) => ['contabilidad', 'informe-impuestos', desde, hasta] as const,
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
        .select('regimen_empresa, iva_descontable, rut_vigencia_meses, tope_efectivo_uvt, tarifa_renta, tarifa_renta_confirmada')
        .maybeSingle()
      if (error) throw error
      if (!data) return null
      return {
        regimen_empresa: data.regimen_empresa,
        iva_descontable: data.iva_descontable,
        rut_vigencia_meses: Number(data.rut_vigencia_meses),
        tope_efectivo_uvt: num(data.tope_efectivo_uvt),
        tarifa_renta: num(data.tarifa_renta),
        tarifa_renta_confirmada: Boolean(data.tarifa_renta_confirmada),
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
          vida_util_meses: e.vida_util_meses === null || e.vida_util_meses === undefined ? null : Number(e.vida_util_meses),
          uso: e.uso ?? null,
          valor_residual: num(e.valor_residual) ?? 0,
          inicio_depreciacion: e.inicio_depreciacion ?? null,
          depreciacion_inicial: num(e.depreciacion_inicial) ?? 0,
          depreciado: num(e.depreciado) ?? 0,
          meses_depreciados: Number(e.meses_depreciados ?? 0),
        }),
      )
    },
  })
}

/* ------------------------- Impuestos de lo que se vende ------------------------- */

export function useImpuestosVenta(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.deVenta,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('impuestos_venta')
        .select('id, nombre, tipo, tarifa, cuenta_id, suma_a_base_iva, confirmado, activo')
        .order('id')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (i): ImpuestoVenta => ({
          id: i.id,
          nombre: i.nombre,
          tipo: i.tipo,
          tarifa: num(i.tarifa) ?? 0,
          cuenta_id: i.cuenta_id,
          suma_a_base_iva: i.suma_a_base_iva ?? null,
          confirmado: Boolean(i.confirmado),
          activo: Boolean(i.activo),
        }),
      )
    },
  })
}

/** Qué respondió cada producto y cuántos siguen con algún impuesto sin definir. */
export function useImpuestosPorProducto(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.porProducto,
    enabled: habilitado,
    queryFn: async (): Promise<ImpuestosPorProducto> => {
      const { data, error } = await supabase.rpc('impuestos_por_producto')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const d = (data ?? {}) as any
      return {
        hoy: d.hoy,
        productos: d.productos ?? [],
        pendientes: Number(d.pendientes ?? 0),
        en_uso: (d.en_uso ?? []).map(Number),
      }
    },
  })
}

export function useIcaMunicipios() {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.ica,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ica_municipios')
        .select('id, municipio, departamento, base, tarifa_por_mil, confirmado, activo, nota')
        .order('id')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (m): IcaMunicipio => ({
          id: m.id,
          municipio: m.municipio,
          departamento: m.departamento,
          base: m.base,
          tarifa_por_mil: num(m.tarifa_por_mil),
          confirmado: Boolean(m.confirmado),
          activo: Boolean(m.activo),
          nota: m.nota ?? null,
        }),
      )
    },
  })
}

/** p_id nulo crea el impuesto. Solo se mandan los datos que cambian. */
export function useGuardarImpuestoVenta() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: { id: number | null; datos: Partial<Omit<ImpuestoVenta, 'id'>> }) => {
      const { error } = await supabase.rpc('guardar_impuesto_venta', { p_id: d.id, p_datos: d.datos })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

/** Responde si uno o varios productos llevan un impuesto desde una fecha. */
export function useDefinirImpuestoProducto() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: { productoIds: number[]; impuestoId: number; canales: CanalVenta[]; desde: string; aplica: boolean }) => {
      const { data, error } = await supabase.rpc('definir_impuesto_producto', {
        p_producto_ids: d.productoIds,
        p_impuesto_id: d.impuestoId,
        p_canales: d.canales,
        p_desde: d.desde,
        p_aplica: d.aplica,
      })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return { ventasYaContabilizadas: Number((data as any)?.ventas_ya_contabilizadas ?? 0) }
    },
    onSettled: invalidar,
  })
}

export function useGuardarIcaMunicipio() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: { id: number | null; datos: Partial<Omit<IcaMunicipio, 'id'>> }) => {
      const { error } = await supabase.rpc('guardar_ica_municipio', { p_id: d.id, p_datos: d.datos })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

/** suma nulo: la cuenta vuelve a «por definir». */
export function useMarcarCuentaIca() {
  const invalidar = useInvalidarImpuestos()
  return useMutation({
    mutationFn: async (d: { cuentaId: number; suma: boolean | null }) => {
      const { error } = await supabase.rpc('marcar_cuenta_ica', { p_cuenta_id: d.cuentaId, p_suma: d.suma })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

const n0 = (v: unknown) => num(v) ?? 0

/** Retenciones, IVA, otros impuestos e ICA de un periodo, tal como están en los libros. */
export function useInformeImpuestos(desde: string, hasta: string) {
  return useQuery({
    queryKey: CLAVES_IMPUESTOS.informe(desde, hasta),
    queryFn: async (): Promise<InformeImpuestos> => {
      const { data, error } = await supabase.rpc('informe_impuestos', { p_desde: desde, p_hasta: hasta })
      if (error) throw error
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const d = data as any
      return {
        desde: d.desde,
        hasta: d.hasta,
        retenciones: {
          filas: (d.retenciones.filas ?? []).map((f: any) => ({ ...f, tarifa: n0(f.tarifa), base: n0(f.base), valor: n0(f.valor) })),
          otros_movimientos: n0(d.retenciones.otros_movimientos),
          total_periodo: n0(d.retenciones.total_periodo),
          saldo_anterior: n0(d.retenciones.saldo_anterior),
          saldo_final: n0(d.retenciones.saldo_final),
        },
        iva: {
          generado: n0(d.iva.generado),
          descontable: n0(d.iva.descontable),
          diferencia: n0(d.iva.diferencia),
          saldo: n0(d.iva.saldo),
        },
        otros: (d.otros ?? []).map((o: any) => ({ ...o, valor: n0(o.valor), saldo: n0(o.saldo) })),
        ica: {
          base: n0(d.ica.base),
          cuentas: (d.ica.cuentas ?? []).map((c: any) => ({ ...c, suma_ica: c.suma_ica ?? null, valor: n0(c.valor) })),
          por_definir: n0(d.ica.por_definir),
          municipios: (d.ica.municipios ?? []).map((m: any) => ({
            ...m,
            tarifa_por_mil: num(m.tarifa_por_mil),
            base_gravable: n0(m.base_gravable),
            valor: num(m.valor),
          })),
          regimen_empresa: d.ica.regimen_empresa ?? 'por_definir',
        },
      }
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
  })
}
