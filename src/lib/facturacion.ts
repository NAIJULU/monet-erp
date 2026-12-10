// Documentos electrónicos (fase 9). La lógica que decide qué se pide a InstaPOS
// vive con la función "facturar" (supabase/functions/facturar/nucleo.ts) para
// que haya una sola fuente; aquí se reexporta, se prueba y se le suma lo que
// necesita la pantalla.
import type { EstadoDocumento, OrigenDocumento, TipoDocumento } from '../../supabase/functions/facturar/nucleo.ts'

export * from '../../supabase/functions/facturar/nucleo.ts'

/** Una fila de documentos_electronicos, como la lee la app. */
export interface DocumentoElectronico {
  id: number
  origen: OrigenDocumento
  pedido_id: number | null
  evento_id: number | null
  grupo: string | null
  compra_id: number | null
  referencia: string
  tipo: TipoDocumento | null
  estado: EstadoDocumento
  motivo: string | null
  errores: unknown
  intentos: number
  proximo_intento: string | null
  numero: string | null
  cufe: string | null
  qr: string | null
  total: number | null
  fecha_venta: string
  pago_hasta: string | null
  emitido_en: string | null
  nota_numero: string | null
  anulado_en: string | null
  creado_en: string
}

export interface AjustesFacturacion {
  activa: boolean
  desde: string | null
  tope_pos_uvt: number | null
  plazo_credito_dias: number | null
  medio_pago_credito: string | null
  tipos_documento: Record<string, string>
}

export interface VentaSinFactura {
  origen: 'pedido' | 'cobro_feria'
  pedido_id: number | null
  evento_id: number | null
  grupo: string | null
  referencia: string
  fecha: string
  total: number
  documento_id: number | null
  estado: EstadoDocumento | null
  motivo: string | null
}

export interface FacturaSinVenta {
  documento_id: number
  origen: OrigenDocumento
  referencia: string
  numero: string | null
  fecha: string
  total: number | null
  motivo: string
}

export interface ControlFacturacion {
  activa: boolean
  ventas_sin_factura: VentaSinFactura[]
  facturas_sin_venta: FacturaSinVenta[]
}

/** Cómo se llama el documento, para quien no sabe de siglas. */
export function nombreDocumento(tipo: TipoDocumento | null, origen: OrigenDocumento): string {
  if (tipo === 'pos') return 'POS electrónico'
  if (tipo === 'documento_soporte' || origen === 'compra') return 'Documento soporte'
  return 'Factura'
}

/** Cómo llama la DIAN al código único de cada documento. */
export function siglaCodigo(tipo: TipoDocumento | null, origen: OrigenDocumento): 'CUFE' | 'CUDE' | 'CUDS' {
  if (tipo === 'documento_soporte' || origen === 'compra') return 'CUDS'
  return tipo === 'pos' ? 'CUDE' : 'CUFE'
}

export type TonoDocumento = 'listo' | 'espera' | 'atencion' | 'apagado'

/** Lo que ve la operadora: una frase y si tiene que hacer algo. */
export function estadoParaMostrar(doc: Pick<DocumentoElectronico, 'estado' | 'tipo' | 'origen' | 'numero' | 'anulado_en' | 'nota_numero'>): {
  titulo: string
  tono: TonoDocumento
} {
  const nombre = nombreDocumento(doc.tipo, doc.origen)
  const femenino = nombre === 'Factura'
  if (doc.anulado_en) {
    return { titulo: `${nombre} ${doc.numero ?? ''} ${femenino ? 'anulada' : 'anulado'} con la nota ${doc.nota_numero ?? ''}`.replace(/\s+/g, ' ').trim(), tono: 'apagado' }
  }
  switch (doc.estado) {
    case 'aceptado':
      return { titulo: `${nombre} ${femenino ? 'lista' : 'listo'}${doc.numero ? ` · N.º ${doc.numero}` : ''}`, tono: 'listo' }
    case 'por_solicitar':
    case 'pendiente':
      return { titulo: `${nombre} en camino`, tono: 'espera' }
    case 'rechazado':
      return { titulo: `La DIAN ${femenino ? 'la' : 'lo'} rechazó`, tono: 'atencion' }
    case 'falta_dato':
      return { titulo: `Falta un dato para ${femenino ? 'la factura' : `el ${nombre.toLowerCase()}`}`, tono: 'atencion' }
    default:
      return { titulo: `${nombre} ${femenino ? 'descartada' : 'descartado'}`, tono: 'apagado' }
  }
}

/** Los errores que devolvió la DIAN o InstaPOS, como lista de frases. */
export function erroresParaMostrar(errores: unknown): string[] {
  if (errores === null || errores === undefined) return []
  if (typeof errores === 'string') return [errores]
  if (Array.isArray(errores)) return errores.flatMap(erroresParaMostrar)
  if (typeof errores === 'object') return Object.values(errores as Record<string, unknown>).flatMap(erroresParaMostrar)
  return [String(errores)]
}

/** ¿Hay que llamar ya a la función por este documento? */
export function tocaIntentar(doc: Pick<DocumentoElectronico, 'estado' | 'proximo_intento'>, ahora: Date = new Date()): boolean {
  if (doc.estado !== 'por_solicitar' && doc.estado !== 'pendiente') return false
  return doc.proximo_intento === null || new Date(doc.proximo_intento).getTime() <= ahora.getTime()
}
