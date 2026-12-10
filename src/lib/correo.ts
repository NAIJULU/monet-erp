// Facturas de proveedor por correo (fase 11). Lo que decide la función
// «recibir-factura» vive con ella (supabase/functions/recibir-factura/nucleo.ts)
// para que haya una sola fuente; aquí se reexporta, se prueba y se le suma lo
// que necesita la pantalla.
export * from '../../supabase/functions/recibir-factura/nucleo.ts'

export type EstadoRecibida = 'por_confirmar' | 'rechazada' | 'otro_correo' | 'registrada' | 'descartada'
export type MotivoRecibida = 'ya_registrada' | 'ya_en_bandeja' | 'otro_nit' | 'consumidor_final' | 'ilegible' | 'sin_nit'

/** Una fila de la bandeja, como la lee la app. */
export interface FacturaRecibida {
  id: number
  correo_id: string
  adjunto: string
  recibido_en: string
  remitente: string | null
  asunto: string | null
  fragmento: string | null
  estado: EstadoRecibida
  motivo: MotivoRecibida | null
  detalle: string | null
  cufe: string | null
  numero: string | null
  fecha: string | null
  emisor_documento: string | null
  emisor_nombre: string | null
  adquirente_documento: string | null
  adquirente_nombre: string | null
  total: number | null
  xml_path: string | null
  pdf_path: string | null
  compra_id: number | null
  tercero_id: number | null
}

/** Por qué quedó así, dicho en llano. */
export function motivoParaMostrar(f: Pick<FacturaRecibida, 'motivo' | 'detalle' | 'adquirente_nombre' | 'adquirente_documento'>): string | null {
  switch (f.motivo) {
    case 'ya_registrada':
      return 'Esta factura ya está registrada como compra.'
    case 'ya_en_bandeja':
      return 'Esta factura ya había llegado: está en «Por confirmar».'
    case 'otro_nit': {
      const quien = f.adquirente_nombre ?? f.adquirente_documento
      return `La factura no está a nombre de la empresa${quien ? ` (salió a nombre de ${quien})` : ''}.`
    }
    case 'consumidor_final':
      return 'La factura salió a nombre de «consumidor final», no de la empresa.'
    case 'ilegible':
      return f.detalle ? `No se pudo leer: ${f.detalle}` : 'No se pudo leer el archivo.'
    case 'sin_nit':
      return 'No se pudo revisar a nombre de quién está: falta el NIT de la empresa en Ajustes.'
    default:
      return null
  }
}

/**
 * ¿Se puede abrir como compra aunque esté rechazada? Sí cuando salió a nombre
 * de otro: puede ser un error del proveedor y la decisión es de quien compra.
 */
export const sePuedeRevisar = (f: Pick<FacturaRecibida, 'estado' | 'motivo' | 'xml_path'>): boolean =>
  !!f.xml_path && (f.estado === 'por_confirmar' || (f.estado === 'rechazada' && (f.motivo === 'otro_nit' || f.motivo === 'consumidor_final')))

/**
 * Una factura por confirmar de un NIT que no es proveedor conocido: cualquiera
 * puede mandar un correo con apariencia de factura, así que se pide confirmarla.
 */
export function avisoProveedorNuevo(f: Pick<FacturaRecibida, 'estado' | 'tercero_id'>): string | null {
  return f.estado === 'por_confirmar' && f.tercero_id === null ? 'Proveedor nuevo: confirma que la factura sea real antes de registrarla.' : null
}
