import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { usePerfil } from '@/lib/auth'
import {
  type AjustesFacturacion,
  type ControlFacturacion,
  type DocumentoElectronico,
  type EstadoDocumento,
  type TipoDocumento,
  tocaIntentar,
  type VentaSinFactura,
} from '@/lib/facturacion'
import { supabase } from '@/lib/supabase'
import { num } from './normalizar'

export const CLAVES_FACTURACION = {
  todo: ['facturacion'] as const,
  ajustes: ['facturacion', 'ajustes'] as const,
  correspondencias: ['facturacion', 'correspondencias'] as const,
  abiertos: ['facturacion', 'abiertos'] as const,
  de: (origen: string, id: number) => ['facturacion', 'de', origen, id] as const,
  control: (anio: number | null, mes: number | null) => ['facturacion', 'control', anio, mes] as const,
  comprobante: (id: number) => ['facturacion', 'comprobante', id] as const,
}

const COLUMNAS =
  'id, origen, pedido_id, evento_id, grupo, compra_id, referencia, tipo, estado, motivo, errores, intentos, proximo_intento, numero, cufe, qr, total, fecha_venta, pago_hasta, emitido_en, nota_numero, anulado_en, creado_en'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const aDocumento = (d: any): DocumentoElectronico => ({ ...d, total: num(d.total) })

/** Un documento aceptado cambia la compra, el control del cierre y lo que se ve en el pedido. */
function useInvalidarFacturacion() {
  const qc = useQueryClient()
  return () =>
    Promise.all([['facturacion'], ['contabilidad'], ['compras'], ['inicio']].map((queryKey) => qc.invalidateQueries({ queryKey })))
}

const AJUSTES_APAGADOS: AjustesFacturacion = {
  activa: false,
  desde: null,
  tope_pos_uvt: null,
  plazo_credito_dias: null,
  medio_pago_credito: null,
  tipos_documento: {},
}

/** Si la facturación electrónica está encendida y con qué reglas. */
export function useAjustesFacturacion(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_FACTURACION.ajustes,
    enabled: habilitado,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ajustes_facturacion')
        .select('activa, desde, tope_pos_uvt, plazo_credito_dias, medio_pago_credito, tipos_documento')
        .eq('id', 1)
        .maybeSingle()
      if (error) throw error
      if (!data) return AJUSTES_APAGADOS
      return {
        ...data,
        tope_pos_uvt: num(data.tope_pos_uvt),
        tipos_documento: (data.tipos_documento ?? {}) as Record<string, string>,
      } as AjustesFacturacion
    },
  })
}

/** ¿A esta venta le toca documento electrónico? */
export function facturacionAplica(ajustes: AjustesFacturacion | undefined, fecha: string): boolean {
  return Boolean(ajustes?.activa && ajustes.desde && fecha >= ajustes.desde)
}

/** Los documentos de un pedido, de una feria o de una compra (sin los descartados). */
export function useDocumentosDe(origen: 'pedido' | 'evento' | 'compra', id: number, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_FACTURACION.de(origen, id),
    enabled: habilitado && Number.isFinite(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('documentos_electronicos')
        .select(COLUMNAS)
        .eq(`${origen}_id`, id)
        .neq('estado', 'descartado')
        .order('id', { ascending: false })
      if (error) throw error
      return (data ?? []).map(aDocumento)
    },
  })
}

/** El documento vigente de una lista (el más reciente que no está anulado). */
export function documentoVigente(documentos: DocumentoElectronico[] | undefined): DocumentoElectronico | null {
  return (documentos ?? []).find((d) => d.anulado_en === null) ?? null
}

/** Lo que todavía no está aceptado: en camino, rechazado o esperando un dato. */
export function useDocumentosAbiertos(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_FACTURACION.abiertos,
    enabled: habilitado,
    refetchInterval: (q) => ((q.state.data ?? []).length > 0 ? 60_000 : 5 * 60_000),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('documentos_electronicos')
        .select(COLUMNAS)
        .in('estado', ['por_solicitar', 'pendiente', 'rechazado', 'falta_dato'])
        .is('anulado_en', null)
        .order('id', { ascending: true })
        .limit(200)
      if (error) throw error
      return (data ?? []).map(aDocumento)
    },
  })
}

/** Ventas sin factura y facturas sin venta. Sin mes: todo lo que está abierto hoy. */
export function useControlFacturacion(anio: number | null = null, mes: number | null = null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_FACTURACION.control(anio, mes),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('control_facturacion', anio !== null && mes !== null ? { p_anio: anio, p_mes: mes } : {})
      if (error) throw error
      const c = (data ?? { activa: false, ventas_sin_factura: [], facturas_sin_venta: [] }) as ControlFacturacion
      return {
        activa: Boolean(c.activa),
        ventas_sin_factura: (c.ventas_sin_factura ?? []).map((v) => ({ ...v, total: num(v.total) ?? 0 })),
        facturas_sin_venta: (c.facturas_sin_venta ?? []).map((f) => ({ ...f, total: num(f.total) })),
      } as ControlFacturacion
    },
  })
}

export interface DocumentoDeComprobante {
  id: number
  tipo: TipoDocumento | null
  estado: EstadoDocumento
  numero: string | null
  cufe: string | null
  qr: string | null
  referencia: string
}

/** La factura (o el documento soporte) de la venta o compra que originó un comprobante. */
export function useDocumentoDeComprobante(comprobanteId: number | null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_FACTURACION.comprobante(comprobanteId ?? 0),
    enabled: habilitado && comprobanteId !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('documento_de_comprobante', { p_comprobante_id: comprobanteId })
      if (error) throw error
      return (data ?? null) as DocumentoDeComprobante | null
    },
  })
}

export interface RespuestaFacturar {
  configurada: boolean
  procesados?: { id: number; estado: string }[]
  detenido?: string
  ok?: boolean
  mensaje?: string
}

async function llamarFacturar(cuerpo: Record<string, unknown>): Promise<RespuestaFacturar> {
  const { data, error } = await supabase.functions.invoke('facturar', { body: cuerpo })
  if (error) {
    let mensaje = 'No se pudo hablar con el servicio de facturación. Se vuelve a intentar solo.'
    try {
      const ctx = (error as { context?: Response }).context
      const cuerpoError = ctx ? await ctx.json() : null
      if (cuerpoError?.error) mensaje = cuerpoError.error
    } catch {
      /* respuesta sin cuerpo JSON */
    }
    throw Object.assign(new Error(mensaje), { code: 'P0001', message: mensaje })
  }
  return (data ?? { configurada: false }) as RespuestaFacturar
}

/** Pide ya los documentos a los que les toca (o uno en particular). */
export function useFacturar() {
  const invalidar = useInvalidarFacturacion()
  return useMutation({
    mutationFn: (documentoId?: number) => llamarFacturar(documentoId === undefined ? {} : { documento_id: documentoId }),
    onSettled: invalidar,
  })
}

export function useProbarConexionInstapos() {
  return useMutation({ mutationFn: () => llamarFacturar({ accion: 'probar' }) })
}

/** A nombre de quién va la factura de un pedido. */
export function useElegirDestinatario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { pedidoId: number; facturarA: 'cliente' | 'consumidor_final' }) => {
      const { error } = await supabase.rpc('elegir_destinatario_factura', { p_pedido_id: d.pedidoId, p_facturar_a: d.facturarA })
      if (error) throw error
    },
    onSuccess: () => Promise.all([['facturacion'], ['pedidos']].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  })
}

export function usePedirDocumentoSoporte() {
  const invalidar = useInvalidarFacturacion()
  return useMutation({
    mutationFn: async (d: { compraId: number; pagoHasta: string | null }) => {
      const { data, error } = await supabase.rpc('pedir_documento_soporte', {
        p_compra_id: d.compraId,
        ...(d.pagoHasta ? { p_pago_hasta: d.pagoHasta } : {}),
      })
      if (error) throw error
      // Se pide de una vez; si InstaPOS no responde queda en camino y se reintenta solo.
      await llamarFacturar({ documento_id: Number(data) }).catch(() => null)
    },
    onSettled: invalidar,
  })
}

/** «Volver a intentar»: rearma lo rechazado o lo que esperaba un dato y lo pide ya. */
export function useReintentarDocumento() {
  const invalidar = useInvalidarFacturacion()
  return useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.rpc('reintentar_documento', { p_id: id })
      if (error) throw error
      return llamarFacturar({ documento_id: id })
    },
    onSettled: invalidar,
  })
}

/** Una venta que quedó sin documento (de antes de encender): se pide a mano, una por una. */
export function usePedirFacturaVenta() {
  const invalidar = useInvalidarFacturacion()
  return useMutation({
    mutationFn: async (v: Pick<VentaSinFactura, 'origen' | 'pedido_id' | 'evento_id' | 'grupo'>) => {
      const { error } = await supabase.rpc('pedir_factura_venta', {
        p_origen: v.origen,
        ...(v.origen === 'pedido' ? { p_pedido_id: v.pedido_id } : { p_evento_id: v.evento_id, p_grupo: v.grupo }),
      })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

/** El documento se anuló con una nota hecha en InstaPOS. */
export function useMarcarDocumentoAnulado() {
  const invalidar = useInvalidarFacturacion()
  return useMutation({
    mutationFn: async (d: { id: number; nota: string }) => {
      const { error } = await supabase.rpc('marcar_documento_anulado', { p_id: d.id, p_nota: d.nota })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export interface CorrespondenciasInstapos {
  impuestos: { id: number; nombre: string; codigo_instapos: string | null }[]
  metodos: { id: number; nombre: string; nombre_instapos: string | null }[]
}

/** Cómo se llaman en InstaPOS los impuestos y los medios de pago del negocio. */
export function useCorrespondenciasInstapos(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_FACTURACION.correspondencias,
    enabled: habilitado,
    queryFn: async (): Promise<CorrespondenciasInstapos> => {
      const [impuestos, metodos] = await Promise.all([
        supabase.from('impuestos_venta').select('id, nombre, codigo_instapos').order('id'),
        supabase.from('metodos_pago').select('id, nombre, nombre_instapos, activo').eq('activo', true).order('id'),
      ])
      if (impuestos.error) throw impuestos.error
      if (metodos.error) throw metodos.error
      return {
        impuestos: (impuestos.data ?? []) as CorrespondenciasInstapos['impuestos'],
        metodos: (metodos.data ?? []) as CorrespondenciasInstapos['metodos'],
      }
    },
  })
}

export interface CambiosFacturacion {
  activa?: boolean
  desde?: string | null
  tope_pos_uvt?: number | null
  plazo_credito_dias?: number | null
  medio_pago_credito?: string | null
  tipos_documento?: Record<string, string>
  impuestos?: { id: number; codigo: string }[]
  metodos?: { id: number; nombre: string }[]
}

export function useGuardarAjustesFacturacion() {
  const invalidar = useInvalidarFacturacion()
  return useMutation({
    mutationFn: async (d: CambiosFacturacion) => {
      const { error } = await supabase.rpc('guardar_ajustes_facturacion', { p_datos: d })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

const PAUSA_POR_DOCUMENTO_MS = 60_000

/**
 * Mantiene los documentos saliendo mientras alguien del equipo tenga la app
 * abierta: no hay un programa en el servidor que reintente. Llama a la función
 * cuando a algún documento le toca, y a cada uno a lo sumo una vez por minuto.
 */
export function useReintentoDeFacturas() {
  const { data: perfil } = usePerfil()
  const delEquipo = Boolean(perfil?.activo && perfil.rol !== 'mayorista')
  const ajustes = useAjustesFacturacion(delEquipo)
  const abiertos = useDocumentosAbiertos(delEquipo)
  const facturar = useFacturar()
  const ultimoIntento = useRef(new Map<number, number>())
  const sinConfigurar = useRef(false)
  const [reloj, setReloj] = useState(0)

  const hayEnCamino = (abiertos.data ?? []).some((d) => d.estado === 'por_solicitar' || d.estado === 'pendiente')
  useEffect(() => {
    if (!hayEnCamino) return
    const intervalo = window.setInterval(() => setReloj((r) => r + 1), 30_000)
    return () => window.clearInterval(intervalo)
  }, [hayEnCamino])

  const { mutate, isPending } = facturar
  const documentos = abiertos.data
  const activa = ajustes.data?.activa ?? false
  useEffect(() => {
    if (!delEquipo || isPending || sinConfigurar.current || !documentos) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const ahora = Date.now()
    const toca = documentos.filter(
      (d) =>
        tocaIntentar(d, new Date(ahora)) &&
        // Lo que ya salió se sigue consultando aunque la facturación se apague.
        (activa || d.estado === 'pendiente') &&
        ahora - (ultimoIntento.current.get(d.id) ?? 0) > PAUSA_POR_DOCUMENTO_MS,
    )
    if (toca.length === 0) return
    for (const d of toca) ultimoIntento.current.set(d.id, ahora)
    mutate(undefined, {
      onSuccess: (r) => {
        if (!r.configurada) sinConfigurar.current = true
      },
    })
  }, [delEquipo, isPending, documentos, activa, mutate, reloj])
}
