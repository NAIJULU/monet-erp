import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { rutaComprobante, type MovimientoFinanciero, type TipoFinanciero } from '@/lib/finanzas'
import { supabase } from '@/lib/supabase'
import { num, uno } from './normalizar'

export const CLAVES_FINANZAS = {
  todo: ['finanzas'] as const,
  lista: (desde: string, hasta: string) => ['finanzas', 'lista', desde, hasta] as const,
  pedido: (id: number) => ['finanzas', 'pedido', id] as const,
  categorias: ['categorias-finanzas'] as const,
  metodos: ['metodos-pago'] as const,
}

const SELECT =
  'id, fecha, tipo, categoria_id, concepto, valor, metodo_pago_id, pedido_id, evento_id, tercero_id, comprobante_path, creado_por, creado_en, categorias_finanzas(nombre), metodos_pago(nombre)'

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function aMovimiento(m: any): MovimientoFinanciero {
  return {
    id: m.id,
    fecha: m.fecha,
    tipo: m.tipo,
    categoria_id: m.categoria_id,
    categoria: (uno(m.categorias_finanzas) as { nombre: string } | null)?.nombre ?? null,
    concepto: m.concepto,
    valor: num(m.valor) ?? 0,
    metodo_pago_id: m.metodo_pago_id,
    metodo_pago: (uno(m.metodos_pago) as { nombre: string } | null)?.nombre ?? null,
    pedido_id: m.pedido_id,
    evento_id: m.evento_id,
    tercero_id: m.tercero_id ?? null,
    comprobante_path: m.comprobante_path,
    creado_por: m.creado_por,
    creado_en: m.creado_en,
  }
}

/** Registros del periodo (la RLS deja al operador solo los suyos). */
export function useMovimientosFinancieros(desde: string, hasta: string, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_FINANZAS.lista(desde, hasta),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('movimientos_financieros')
        .select(SELECT)
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false })
        .order('id', { ascending: false })
      if (error) throw error
      return (data ?? []).map(aMovimiento)
    },
  })
}

/** Un registro por su número, para abrirlo desde otra pantalla (caja y bancos). */
export function useMovimientoFinanciero(id: number | null) {
  return useQuery({
    queryKey: ['finanzas', 'uno', id] as const,
    enabled: id !== null,
    queryFn: async () => {
      const { data, error } = await supabase.from('movimientos_financieros').select(SELECT).eq('id', id!).maybeSingle()
      if (error) throw error
      return data ? aMovimiento(data) : null
    },
  })
}

export function usePagosPedido(pedidoId: number, habilitado: boolean) {
  return useQuery({
    queryKey: CLAVES_FINANZAS.pedido(pedidoId),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('movimientos_financieros')
        .select(SELECT)
        .eq('pedido_id', pedidoId)
        .eq('tipo', 'ingreso')
        .order('fecha')
      if (error) throw error
      return (data ?? []).map(aMovimiento)
    },
  })
}

export interface Categoria {
  id: number
  nombre: string
  tipo: TipoFinanciero
  activo: boolean
  /**
   * 'cobro_pedido' exige el pedido; 'venta_feria' se contabiliza sola y no se registra a mano;
   * 'compra' (insumos y empaques) se registra en Compras, no como gasto suelto.
   */
  uso: (typeof USOS)[number]
}

export const USOS = ['libre', 'cobro_pedido', 'venta_feria', 'compra'] as const

export function useCategorias() {
  return useQuery({
    queryKey: CLAVES_FINANZAS.categorias,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('categorias_finanzas').select('id, nombre, tipo, activo, uso').order('nombre')
      if (error) throw error
      return (data ?? []) as Categoria[]
    },
  })
}

export function useMetodosPago() {
  return useQuery({
    queryKey: CLAVES_FINANZAS.metodos,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('metodos_pago').select('id, nombre, activo, orden').order('orden')
      if (error) throw error
      return (data ?? []) as { id: number; nombre: string; activo: boolean; orden: number }[]
    },
  })
}

function useInvalidarFinanzas() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: CLAVES_FINANZAS.todo }),
      qc.invalidateQueries({ queryKey: ['inicio'] }),
      qc.invalidateQueries({ queryKey: ['tesoreria'] }),
    ])
}

export async function subirComprobante(archivo: File): Promise<string> {
  const { data: usuario } = await supabase.auth.getUser()
  if (!usuario.user) throw new Error('Inicia sesión de nuevo.')
  const ruta = rutaComprobante(usuario.user.id, archivo)
  const { error } = await supabase.storage.from('comprobantes').upload(ruta, archivo, { contentType: archivo.type, upsert: false })
  if (error) throw error
  return ruta
}

export interface DatosMovimientoFinanciero {
  id?: number
  fecha: string
  tipo: TipoFinanciero
  categoria_id: number | null
  concepto: string
  valor: number
  metodo_pago_id: number | null
  pedido_id: number | null
  evento_id: number | null
  /** Solo gastos: a quién se le pagó. */
  tercero_id: number | null
  clientUuid: string
  archivo: File | null
}

export interface ResultadoGuardado {
  id: number
  /** El registro quedó, pero el comprobante no se pudo subir. */
  comprobanteFallido: boolean
}

/**
 * Guarda el registro y después el comprobante. Si lo segundo falla, el
 * registro sigue guardado y se informa por separado (no se finge éxito).
 */
export function useGuardarMovimientoFinanciero() {
  const invalidar = useInvalidarFinanzas()
  return useMutation({
    mutationFn: async ({ id, clientUuid, archivo, ...d }: DatosMovimientoFinanciero): Promise<ResultadoGuardado> => {
      let movId = id
      if (movId) {
        const { error } = await supabase.from('movimientos_financieros').update(d).eq('id', movId)
        if (error) throw error
      } else {
        const { data, error } = await supabase
          .from('movimientos_financieros')
          .insert({ ...d, client_uuid: clientUuid })
          .select('id')
          .single()
        if (error?.code === '23505') {
          // Ya se había guardado en un intento anterior.
          const previo = await supabase.from('movimientos_financieros').select('id').eq('client_uuid', clientUuid).single()
          if (previo.error) throw previo.error
          movId = previo.data.id as number
        } else if (error) {
          throw error
        } else {
          movId = data.id as number
        }
      }
      if (!archivo) return { id: movId!, comprobanteFallido: false }
      try {
        const ruta = await subirComprobante(archivo)
        const { error } = await supabase.from('movimientos_financieros').update({ comprobante_path: ruta }).eq('id', movId!)
        if (error) throw error
        return { id: movId!, comprobanteFallido: false }
      } catch {
        return { id: movId!, comprobanteFallido: true }
      }
    },
    onSettled: invalidar,
  })
}

export function useAdjuntarComprobante() {
  const invalidar = useInvalidarFinanzas()
  return useMutation({
    mutationFn: async (d: { id: number; archivo: File }) => {
      const ruta = await subirComprobante(d.archivo)
      const { error } = await supabase.from('movimientos_financieros').update({ comprobante_path: ruta }).eq('id', d.id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useEliminarMovimientoFinanciero() {
  const invalidar = useInvalidarFinanzas()
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from('movimientos_financieros').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

/**
 * Enlace temporal (60 s) para ver un archivo privado: un comprobante o el XML
 * de una factura. Con `descargarComo`, el enlace lo descarga con ese nombre.
 */
export async function enlaceComprobante(ruta: string, bucket: 'comprobantes' | 'facturas' = 'comprobantes', descargarComo?: string): Promise<string> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(ruta, 60, descargarComo ? { download: descargarComo } : undefined)
  if (error) throw error
  return data.signedUrl
}
