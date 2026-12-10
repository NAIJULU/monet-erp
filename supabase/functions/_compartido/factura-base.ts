// La factura de un proveedor ya leída: lo que comparten la app y las funciones
// del servidor (la que recibe facturas por correo). Sin dependencias, para que
// sirva igual en el navegador y en Deno.

/** Unidades de medida (la misma lista que src/lib/tipos.ts). */
export type Unidad = 'g' | 'kg' | 'ml' | 'l' | 'und'

/** El tamaño máximo de un archivo adjunto. */
export const MAX_ARCHIVO = 10 * 1024 * 1024

export type TipoDocumento = 'NIT' | 'CC' | 'CE' | 'PAS' | 'OTRO'

export const NOMBRE_DOCUMENTO: Record<TipoDocumento, string> = {
  NIT: 'NIT',
  CC: 'Cédula',
  CE: 'Cédula de extranjería',
  PAS: 'Pasaporte',
  OTRO: 'Documento',
}

/** Quien expidió la factura. */
export interface EmisorFactura {
  tipo_documento: TipoDocumento
  numero_documento: string
  /** Dígito de verificación, si la factura lo trae. */
  dv: number | null
  nombre: string
  tipo_persona: 'natural' | 'juridica' | null
}

export interface RenglonFactura {
  orden: number
  /** Con esto se reconoce el mismo ítem en la siguiente factura del proveedor. */
  clave: string
  codigo: string | null
  descripcion: string
  cantidad: number
  /** La unidad tal como la escribe la factura (código UN/ECE). */
  unidadFactura: string | null
  /** La misma unidad, cuando es de peso o de volumen. */
  unidad: Unidad | null
  /** Lo pagado por el renglón, con sus impuestos y su parte de descuentos y cargos. */
  valor: number
  /** El IVA del renglón (ya está dentro del valor). */
  iva: number
}

export interface FacturaLeida {
  cufe: string
  numero: string
  fecha: string
  formaPago: 'contado' | 'credito' | null
  emisor: EmisorFactura
  /** A nombre de quién salió. */
  adquirente: { numero_documento: string | null; nombre: string | null }
  renglones: RenglonFactura[]
  /** Renglones sin valor (obsequios): no entran a la compra. */
  obsequios: string[]
  iva: number
  total: number
}

/** El adquirente genérico de la DIAN cuando no se identifica al comprador. */
export const CONSUMIDOR_FINAL = '222222222222'

/** Sin tildes, en minúscula y con un solo espacio entre palabras. */
export function normalizarTexto(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Por el código del vendedor; si la factura no lo trae, por la descripción. */
export function claveItem(codigo: string | null, descripcion: string): string {
  const c = codigo?.trim()
  return (c ? `c:${normalizarTexto(c)}` : `d:${normalizarTexto(descripcion)}`).slice(0, 200)
}
