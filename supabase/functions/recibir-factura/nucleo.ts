// Lo que decide la función «recibir-factura», sin nada de Deno ni de red:
// si el aviso de Resend es auténtico, qué adjuntos son facturas y qué fila se
// deja en la bandeja por cada uno. La app lo reexporta en src/lib/correo.ts y
// ahí se prueba.
//
// Contrato (Resend, recepción de correos):
//   · el aviso llega firmado al estilo Svix: cabeceras svix-id, svix-timestamp
//     y svix-signature («v1,<base64>», separadas por espacio); el secreto es
//     «whsec_<base64>»;
//   · su cuerpo es { type: 'email.received', data: { email_id, ... } };
//   · el correo y sus adjuntos se piden con la llave de la API.
import { type ArchivoFactura, ErrorFactura, leerArchivoFactura } from '../_compartido/ubl.ts'
import { MAX_ARCHIVO } from '../_compartido/factura-base.ts'

/** Cuánto puede tener de viejo (o de adelantado) un aviso, en segundos. */
export const TOLERANCIA_FIRMA_S = 5 * 60

const base64ABytes = (b64: string): Uint8Array<ArrayBuffer> => {
  const binario = atob(b64)
  const bytes = new Uint8Array(binario.length)
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i)
  return bytes
}
const bytesABase64 = (bytes: Uint8Array): string => {
  let binario = ''
  for (const b of bytes) binario += String.fromCharCode(b)
  return btoa(binario)
}

/** Compara sin revelar por tiempo dónde está la primera diferencia. */
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

export interface CabecerasFirma {
  id: string | null
  timestamp: string | null
  firma: string | null
}

/** La firma HMAC-SHA256 de un aviso (base64), como la calcula Resend. */
export async function firmar(secreto: string, id: string, timestamp: string, cuerpo: string): Promise<string> {
  const llave = await crypto.subtle.importKey(
    'raw',
    base64ABytes(secreto.replace(/^whsec_/, '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const firma = await crypto.subtle.sign('HMAC', llave, new TextEncoder().encode(`${id}.${timestamp}.${cuerpo}`))
  return bytesABase64(new Uint8Array(firma))
}

/** ¿El aviso viene de Resend, sin cambios y a tiempo? */
export async function verificarFirma(secreto: string, cabeceras: CabecerasFirma, cuerpo: string, ahoraMs = Date.now()): Promise<boolean> {
  const { id, timestamp, firma } = cabeceras
  if (!secreto || !id || !timestamp || !firma || !/^\d+$/.test(timestamp)) return false
  if (Math.abs(ahoraMs / 1000 - Number(timestamp)) > TOLERANCIA_FIRMA_S) return false
  let esperada: string
  try {
    esperada = await firmar(secreto, id, timestamp, cuerpo)
  } catch {
    return false
  }
  return firma
    .split(' ')
    .map((f) => f.trim())
    .filter((f) => f.startsWith('v1,'))
    .some((f) => iguales(f.slice(3), esperada))
}

/** Un adjunto del correo. `bytes` es null si no se descargó. */
export interface AdjuntoCorreo {
  id: string
  nombre: string
  tipo: string | null
  tamano: number | null
  bytes: Uint8Array | null
}

const EXT_FACTURA = /\.(xml|zip)$/i
const EXT_PDF = /\.pdf$/i
const TIPO_FACTURA = /(xml|zip|octet-stream)/i

/** ¿Vale la pena descargar este adjunto? Solo XML, ZIP y PDF. */
export function hayQueDescargar(a: Pick<AdjuntoCorreo, 'nombre' | 'tipo' | 'tamano'>): boolean {
  if (a.tamano !== null && a.tamano > MAX_ARCHIVO) return false
  return EXT_FACTURA.test(a.nombre) || EXT_PDF.test(a.nombre) || TIPO_FACTURA.test(a.tipo ?? '') || /pdf/i.test(a.tipo ?? '')
}

const empiezaCon = (bytes: Uint8Array, firma: number[]) => firma.every((b, i) => bytes[i] === b)
const esPdf = (bytes: Uint8Array) => empiezaCon(bytes, [0x25, 0x50, 0x44, 0x46])

/** Lo que se deja en la bandeja por cada adjunto (o por el correo entero). */
export type FilaBandeja =
  | { tipo: 'factura'; adjunto: string; detalle: string; archivo: ArchivoFactura }
  | { tipo: 'ilegible'; adjunto: string; detalle: string }
  | { tipo: 'sin_factura'; adjunto: ''; detalle: string | null }

/**
 * Qué trae el correo. Cada factura y cada archivo que parece factura pero no
 * se pudo leer es una fila; si no hay ninguno, el correo entero es una fila
 * «sin factura». Los adjuntos que no son facturas (otro XML, un PDF suelto,
 * imágenes) no cuentan. Si el correo trae una sola factura y su ZIP no traía
 * el PDF, se le pega el PDF suelto del mismo correo.
 */
export function clasificarAdjuntos(adjuntos: AdjuntoCorreo[]): FilaBandeja[] {
  const filas: FilaBandeja[] = []
  const pdfs: { nombre: string; bytes: Uint8Array }[] = []
  for (const a of adjuntos) {
    const adjunto = (a.id || a.nombre).slice(0, 300)
    const detalle = a.nombre.slice(0, 200)
    const candidato = EXT_FACTURA.test(a.nombre) || EXT_PDF.test(a.nombre) || TIPO_FACTURA.test(a.tipo ?? '') || /pdf/i.test(a.tipo ?? '')
    if (!candidato) continue
    if (a.tamano !== null && a.tamano > MAX_ARCHIVO && EXT_FACTURA.test(a.nombre)) {
      filas.push({ tipo: 'ilegible', adjunto, detalle: `${detalle}: el archivo pesa más de 10 MB.` })
      continue
    }
    if (!a.bytes) continue
    if (esPdf(a.bytes)) {
      pdfs.push({ nombre: a.nombre, bytes: a.bytes })
      continue
    }
    try {
      filas.push({ tipo: 'factura', adjunto, detalle, archivo: leerArchivoFactura(a.bytes) })
    } catch (e) {
      if (e instanceof ErrorFactura) {
        if (!e.noEsFactura) filas.push({ tipo: 'ilegible', adjunto, detalle: `${detalle}: ${e.message}`.slice(0, 500) })
        continue
      }
      filas.push({ tipo: 'ilegible', adjunto, detalle: `${detalle}: no se pudo leer el archivo.` })
    }
  }
  const facturas = filas.filter((f) => f.tipo === 'factura')
  if (facturas.length === 1 && !facturas[0].archivo.pdf && pdfs.length > 0) {
    facturas[0].archivo = { ...facturas[0].archivo, pdf: pdfs[0] }
  }
  if (filas.length === 0) {
    const nombres = adjuntos.map((a) => a.nombre).filter(Boolean)
    return [{ tipo: 'sin_factura', adjunto: '', detalle: nombres.length ? `Adjuntos: ${nombres.join(', ')}`.slice(0, 500) : null }]
  }
  return filas
}

/** El texto de un HTML, sin etiquetas, estilos ni scripts. */
function textoDeHtml(html: string): string {
  return html
    .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
}

/** Las primeras líneas del correo, para leer (p. ej.) el código de Gmail. */
export function fragmentoDeTexto(texto: string | null | undefined, html: string | null | undefined, max = 1000): string | null {
  const base = texto?.trim() ? texto : html ? textoDeHtml(html) : ''
  const limpio = base
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
  if (!limpio) return null
  return limpio.length > max ? `${limpio.slice(0, max - 1)}…` : limpio
}

/** Lo que importa del correo, como lo devuelve Resend. */
export interface CorreoRecibido {
  id: string
  remitente: string | null
  asunto: string | null
  recibido_en: string | null
  texto: string | null
  html: string | null
}

/** El correo según la API de Resend (GET /emails/receiving/:id), leído con cuidado. */
export function leerCorreo(id: string, cuerpo: unknown): CorreoRecibido {
  const c = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as Record<string, unknown>
  const cadena = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
  const remitente = Array.isArray(c.from) ? cadena(c.from[0]) : cadena(c.from)
  return {
    id,
    remitente: remitente ? remitente.slice(0, 300) : null,
    asunto: cadena(c.subject)?.slice(0, 300) ?? null,
    recibido_en: cadena(c.created_at),
    texto: cadena(c.text),
    html: cadena(c.html),
  }
}

/** Los adjuntos según la API de Resend (GET /emails/receiving/:id/attachments). */
export interface AdjuntoResend {
  id: string
  nombre: string
  tipo: string | null
  tamano: number | null
  url: string | null
}

export function leerAdjuntos(cuerpo: unknown): AdjuntoResend[] {
  const c = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as Record<string, unknown>
  const lista = Array.isArray(c.data) ? c.data : Array.isArray(cuerpo) ? cuerpo : []
  return lista
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
    .map((a, i) => ({
      id: typeof a.id === 'string' && a.id ? a.id : `adjunto-${i + 1}`,
      nombre: typeof a.filename === 'string' ? a.filename : '',
      tipo: typeof a.content_type === 'string' ? a.content_type : null,
      tamano: typeof a.size === 'number' ? a.size : null,
      url: typeof a.download_url === 'string' && /^https:\/\//.test(a.download_url) ? a.download_url : null,
    }))
}

/** Lo que se le pasa a public.recibir_factura_correo por cada fila. */
export function datosParaBandeja(correo: CorreoRecibido, fila: FilaBandeja, rutas: { xml: string | null; pdf: string | null }) {
  const base = {
    correo_id: correo.id,
    adjunto: fila.adjunto,
    recibido_en: correo.recibido_en,
    remitente: correo.remitente,
    asunto: correo.asunto,
    tipo: fila.tipo,
    detalle: fila.detalle,
  }
  if (fila.tipo === 'sin_factura') return { ...base, fragmento: fragmentoDeTexto(correo.texto, correo.html) }
  if (fila.tipo === 'ilegible') return base
  const f = fila.archivo.factura
  return {
    ...base,
    xml_path: rutas.xml,
    pdf_path: rutas.pdf,
    factura: {
      cufe: f.cufe,
      numero: f.numero,
      fecha: f.fecha,
      total: f.total,
      emisor: { numero_documento: f.emisor.numero_documento, dv: f.emisor.dv, nombre: f.emisor.nombre },
      adquirente: f.adquirente,
    },
  }
}

/** Dónde se guardan los archivos de una factura que llegó por correo. */
export const rutasDeCorreo = (cufe: string) => ({ xml: `correo/${cufe}.xml`, pdf: `correo/${cufe}.pdf` })

/** Lo que dice la bandeja cuando llega otro archivo con el CUFE de uno ya guardado. */
export const CUFE_REPETIDO = 'ya había otro archivo con el mismo CUFE y se dejó el de antes. Revisa que esta factura sea real.'

/** Cuántos adjuntos de un correo se miran como máximo. */
export const MAX_ADJUNTOS = 10

export const mismosBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

/** ¿El error de Storage dice que el archivo ya estaba? */
export function yaExisteEnStorage(error: unknown): boolean {
  const e = error as { statusCode?: unknown; status?: unknown; message?: unknown } | null
  return String(e?.statusCode ?? e?.status ?? '') === '409' || /already exists|duplicate/i.test(String(e?.message ?? ''))
}

/**
 * Guarda un archivo sin reemplazar nunca el que ya estaba: el soporte de una
 * factura registrada no se puede cambiar con otro correo que traiga su CUFE.
 * «igual» = ya estaba con el mismo contenido (un reintento); «distinto» = ya
 * estaba con otro contenido, y se deja el de antes.
 */
export async function guardarSinPisar(
  bytes: Uint8Array,
  subir: () => Promise<{ error: unknown }>,
  bajar: () => Promise<Uint8Array | null>,
): Promise<'nuevo' | 'igual' | 'distinto'> {
  const { error } = await subir()
  if (!error) return 'nuevo'
  if (!yaExisteEnStorage(error)) throw error
  const antes = await bajar()
  return antes && mismosBytes(antes, bytes) ? 'igual' : 'distinto'
}
