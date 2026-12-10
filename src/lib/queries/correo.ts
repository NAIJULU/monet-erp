import { useMutation, useQuery } from '@tanstack/react-query'
import type { FacturaRecibida } from '@/lib/correo'
import { supabase } from '@/lib/supabase'
import { num } from './normalizar'
import { useInvalidarCompras } from './compras'

/** Lo que muestra cada pestaña de la bandeja. */
export type VistaBandeja = 'por_confirmar' | 'rechazadas' | 'otros_correos'

// Bajo «compras»: registrar o anular una compra refresca también la bandeja.
export const CLAVES_CORREO = {
  todo: ['compras', 'correo'] as const,
  lista: (vista: VistaBandeja) => ['compras', 'correo', 'lista', vista] as const,
  porConfirmar: ['compras', 'correo', 'por_confirmar'] as const,
  una: (id: number | null) => ['compras', 'correo', 'una', id] as const,
}

const COLUMNAS =
  'id, correo_id, adjunto, recibido_en, remitente, asunto, fragmento, estado, motivo, detalle, cufe, numero, fecha, emisor_documento, emisor_nombre, adquirente_documento, adquirente_nombre, total, xml_path, pdf_path, compra_id, tercero_id'

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const aRecibida = (f: any): FacturaRecibida => ({ ...f, total: f.total === null ? null : num(f.total) })

const ESTADO_DE: Record<VistaBandeja, string> = {
  por_confirmar: 'por_confirmar',
  rechazadas: 'rechazada',
  otros_correos: 'otro_correo',
}

/** Las filas de una pestaña de la bandeja, lo último primero. */
export function useBandeja(vista: VistaBandeja, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_CORREO.lista(vista),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('facturas_recibidas')
        .select(COLUMNAS)
        .eq('estado', ESTADO_DE[vista])
        .order('recibido_en', { ascending: false })
        .limit(100)
      if (error) throw error
      return (data ?? []).map(aRecibida)
    },
  })
}

/** Cuántas facturas esperan confirmación (para la pestaña y para Inicio). */
export function usePorConfirmar(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_CORREO.porConfirmar,
    enabled: habilitado,
    queryFn: async () => {
      const { count, error } = await supabase
        .from('facturas_recibidas')
        .select('id', { count: 'exact', head: true })
        .eq('estado', 'por_confirmar')
      if (error) throw error
      return count ?? 0
    },
  })
}

async function bajar(bucket: string, ruta: string): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from(bucket).download(ruta)
  if (error || !data) throw error ?? new Error('No se pudo bajar el archivo.')
  return new Uint8Array(await data.arrayBuffer())
}

/**
 * La factura que llegó por correo, lista para la compra: su fila y su XML
 * leído otra vez con el mismo lector (lo que se guarda es lo que se leyó).
 */
export function useFacturaRecibida(id: number | null) {
  return useQuery({
    queryKey: CLAVES_CORREO.una(id),
    enabled: id !== null,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.from('facturas_recibidas').select(COLUMNAS).eq('id', id!).maybeSingle()
      if (error) throw error
      if (!data) throw new Error('Esa factura ya no está en la bandeja.')
      const fila = aRecibida(data)
      if (!fila.xml_path) throw new Error('Esa fila no trae una factura.')
      const xml = await bajar('facturas', fila.xml_path)
      const { leerArchivoFactura } = await import('@/lib/ubl')
      const leida = leerArchivoFactura(xml)
      let pdf: File | null = null
      if (fila.pdf_path) {
        // Sin el PDF la compra igual se puede registrar: el XML es el soporte.
        try {
          const bytes = await bajar('comprobantes', fila.pdf_path)
          pdf = new File([bytes as BlobPart], `${leida.factura.numero || 'factura'}.pdf`, { type: 'application/pdf' })
        } catch {
          pdf = null
        }
      }
      return { fila, cargada: { factura: leida.factura, xml: leida.xml, pdf } }
    },
  })
}

/** Sacar una fila de la bandeja (no borra nada: queda como descartada). */
export function useDescartarRecibida() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: { id: number; motivo: string | null }) => {
      const { error } = await supabase.rpc('descartar_factura_recibida', { p_id: d.id, p_motivo: d.motivo })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}
