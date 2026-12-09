import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { Arqueo, MovimientoTesoreria, SaldoTesoreria, Traslado } from '@/lib/tesoreria'
import { subirComprobante } from './finanzas'
import { num } from './normalizar'

export const CLAVES_TESORERIA = {
  todo: ['tesoreria'] as const,
  saldos: ['tesoreria', 'saldos'] as const,
  movimientos: (cuenta: number | null, desde: string, hasta: string) => ['tesoreria', 'movimientos', cuenta, desde, hasta] as const,
  traslado: (id: number | null) => ['tesoreria', 'traslado', id] as const,
}

/** Mover plata cambia los saldos, los libros y los avisos de Inicio. */
function useInvalidarTesoreria() {
  const qc = useQueryClient()
  return () =>
    Promise.all(
      [CLAVES_TESORERIA.todo, ['contabilidad'], ['inicio'], ['ferias']].map((queryKey) => qc.invalidateQueries({ queryKey })),
    )
}

/** Saldo de cada caja o banco que la persona puede ver (la base decide cuáles). */
export function useSaldosTesoreria(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_TESORERIA.saldos,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('saldos_tesoreria')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (s): SaldoTesoreria => ({
          id: s.id,
          nombre: s.nombre,
          tipo: s.tipo,
          activo: s.activo,
          saldo: num(s.saldo) ?? 0,
          saldo_corte: num(s.saldo_corte) ?? 0,
          salidas_despues_corte: num(s.salidas_despues_corte) ?? 0,
        }),
      )
    },
  })
}

export interface AvisoSaldoPago {
  cuenta: string
  quedaNegativo: boolean
  /** Solo llega a quien puede ver el saldo de esa caja o banco. */
  saldo: number | null
  /** Es efectivo y pasa del tope que la administración definió. */
  sobreTopeEfectivo: boolean
  /** El tope en pesos, si se puede calcular. */
  topeEfectivo: number | null
}

/**
 * Antes de guardar un pago: ¿deja la caja o el banco en negativo? Si la
 * pregunta falla no se muestra nada; es un aviso, no una validación.
 */
export function useAvisoSaldoPago(metodoId: number | null, valor: number | null, habilitado = true, fecha: string | null = null) {
  const activo = habilitado && metodoId !== null && valor !== null && valor > 0
  return useQuery({
    queryKey: ['tesoreria', 'aviso-saldo', metodoId, valor, fecha] as const,
    enabled: activo,
    retry: false,
    queryFn: async (): Promise<AvisoSaldoPago | null> => {
      const { data, error } = await supabase.rpc('aviso_saldo_pago', { p_metodo_pago_id: metodoId, p_valor: valor, p_fecha: fecha })
      if (error) throw error
      if (!data) return null
      return {
        cuenta: data.cuenta,
        quedaNegativo: Boolean(data.queda_negativo),
        saldo: num(data.saldo),
        sobreTopeEfectivo: Boolean(data.sobre_tope_efectivo),
        topeEfectivo: num(data.tope_efectivo),
      }
    },
  })
}

export function useMovimientosTesoreria(cuentaId: number | null, desde: string, hasta: string) {
  return useQuery({
    queryKey: CLAVES_TESORERIA.movimientos(cuentaId, desde, hasta),
    enabled: cuentaId !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('movimientos_tesoreria', {
        p_cuenta_tesoreria_id: cuentaId,
        p_desde: desde,
        p_hasta: hasta,
      })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (m): MovimientoTesoreria => ({
          fecha: m.fecha,
          descripcion: m.descripcion,
          entra: num(m.entra),
          sale: num(m.sale),
          saldo: num(m.saldo) ?? 0,
          origen_tabla: m.origen_tabla,
          origen_id: m.origen_id,
          comprobante_id: m.comprobante_id,
          comprobante: m.comprobante,
          puede_abrir: Boolean(m.puede_abrir),
        }),
      )
    },
  })
}

export function useTraslado(id: number | null) {
  return useQuery({
    queryKey: CLAVES_TESORERIA.traslado(id),
    enabled: id !== null,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('traslados_tesoreria')
        .select('id, fecha, origen_id, destino_id, valor, nota, soporte_path, creado_por, creado_en')
        .eq('id', id!)
        .maybeSingle()
      if (error) throw error
      return data ? ({ ...data, valor: num(data.valor) ?? 0 } as Traslado) : null
    },
  })
}

async function adjuntarSoporte(id: number, archivo: File) {
  const ruta = await subirComprobante(archivo)
  const { error } = await supabase.rpc('adjuntar_soporte_traslado', { p_id: id, p_path: ruta })
  if (error) throw error
}

export interface DatosTraslado {
  origen_id: number
  destino_id: number
  valor: number
  fecha: string
  nota: string | null
  clientUuid: string
  archivo: File | null
}

/**
 * Registra el traslado y después sube el soporte. Si lo segundo falla, el
 * traslado sigue guardado y se informa por separado.
 */
export function useRegistrarTraslado() {
  const invalidar = useInvalidarTesoreria()
  return useMutation({
    mutationFn: async (d: DatosTraslado): Promise<{ id: number; soporteFallido: boolean }> => {
      const { data, error } = await supabase.rpc('registrar_traslado', {
        p_origen_id: d.origen_id,
        p_destino_id: d.destino_id,
        p_valor: d.valor,
        p_fecha: d.fecha,
        p_nota: d.nota,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      const id = data as number
      if (!d.archivo) return { id, soporteFallido: false }
      try {
        await adjuntarSoporte(id, d.archivo)
        return { id, soporteFallido: false }
      } catch {
        return { id, soporteFallido: true }
      }
    },
    onSettled: invalidar,
  })
}

export function useAdjuntarSoporteTraslado() {
  const invalidar = useInvalidarTesoreria()
  return useMutation({
    mutationFn: (d: { id: number; archivo: File }) => adjuntarSoporte(d.id, d.archivo),
    onSuccess: invalidar,
  })
}

export function useAnularTraslado() {
  const invalidar = useInvalidarTesoreria()
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.rpc('anular_traslado', { p_id: id })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export type ResultadoConteo = Pick<Arqueo, 'id' | 'esperado' | 'contado' | 'diferencia'>

export function useRegistrarArqueo() {
  const invalidar = useInvalidarTesoreria()
  return useMutation({
    mutationFn: async (d: { cuenta_tesoreria_id: number; contado: number; nota: string | null; clientUuid: string }) => {
      const { data, error } = await supabase.rpc('registrar_arqueo', {
        p_cuenta_tesoreria_id: d.cuenta_tesoreria_id,
        p_contado: d.contado,
        p_nota: d.nota,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      const r = data as Record<string, unknown>
      return {
        id: Number(r.id),
        esperado: num(r.esperado) ?? 0,
        contado: num(r.contado) ?? 0,
        diferencia: num(r.diferencia) ?? 0,
      } satisfies ResultadoConteo
    },
    onSettled: invalidar,
  })
}
