// Edge Function: recibe los avisos de Resend cuando llega un correo al buzón
// de facturas (fase 11 de la contabilidad) y deja cada factura en la bandeja
// de Compras, «por confirmar». Nada entra a los libros desde aquí.
//
// Secretos (los pone solo la dueña en Edge Functions → Secrets, nunca en el
// chat ni en la base):
//   RESEND_API_KEY         llave de la API de Resend (para leer el correo)
//   RESEND_WEBHOOK_SECRET  secreto de firma del webhook «email.received»
// Sin ellos la función responde «no configurada» y no toca nada.
//
// Responde 401 si la firma no es válida, y 200 cuando el aviso se atendió
// (aunque la factura se haya rechazado), para que Resend no lo repita. Si algo
// falla a medias responde 500 y Resend lo reintenta: la bandeja no duplica.
//
// Qué es factura y qué fila va a la bandeja lo decide nucleo.ts (probado en
// src/lib/correo.test.ts); a quién está dirigida y si ya se registró lo decide
// la base (public.recibir_factura_correo).
import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import {
  type AdjuntoCorreo,
  clasificarAdjuntos,
  CUFE_REPETIDO,
  datosParaBandeja,
  guardarSinPisar,
  hayQueDescargar,
  MAX_ADJUNTOS,
  leerAdjuntos,
  leerCorreo,
  rutasDeCorreo,
  verificarFirma,
} from './nucleo.ts'
import { MAX_ARCHIVO } from '../_compartido/factura-base.ts'

const URL_SUPABASE = Deno.env.get('SUPABASE_URL')!
const CLAVE_SECRETA = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY')!
const LLAVE_RESEND = (Deno.env.get('RESEND_API_KEY') ?? '').trim()
const SECRETO_WEBHOOK = (Deno.env.get('RESEND_WEBHOOK_SECRET') ?? '').trim()
const API_RESEND = 'https://api.resend.com'
const ESPERA_MS = 20_000

const responder = (estado: number, cuerpo: Record<string, unknown>) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } })

async function pedirResend(ruta: string): Promise<unknown> {
  const r = await fetch(`${API_RESEND}${ruta}`, {
    headers: { Authorization: `Bearer ${LLAVE_RESEND}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(ESPERA_MS),
    redirect: 'error',
  })
  if (!r.ok) throw new Error(`Resend respondió ${r.status} en ${ruta.split('/').slice(0, 3).join('/')}`)
  return await r.json()
}

async function descargar(url: string): Promise<Uint8Array | null> {
  const r = await fetch(url, { signal: AbortSignal.timeout(ESPERA_MS) })
  if (!r.ok) throw new Error(`No se pudo descargar un adjunto (${r.status}).`)
  // Si dice que pesa más de la cuenta, ni se baja; si no lo dice, se corta al pasar el tope.
  const declarado = Number(r.headers.get('content-length') ?? '')
  if (Number.isFinite(declarado) && declarado > MAX_ARCHIVO) {
    await r.body?.cancel()
    return null
  }
  if (!r.body) return null
  const partes: Uint8Array[] = []
  let total = 0
  for await (const parte of r.body) {
    total += parte.length
    if (total > MAX_ARCHIVO) {
      await r.body.cancel().catch(() => {})
      return null
    }
    partes.push(parte)
  }
  const bytes = new Uint8Array(total)
  let i = 0
  for (const p of partes) {
    bytes.set(p, i)
    i += p.length
  }
  return bytes
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return responder(405, { error: 'Método no permitido.' })
  if (!LLAVE_RESEND || !SECRETO_WEBHOOK) return responder(200, { configurada: false })

  // 1) ¿El aviso es de Resend? Se firma el cuerpo tal cual llegó.
  const cuerpo = await req.text()
  const autentico = await verificarFirma(
    SECRETO_WEBHOOK,
    { id: req.headers.get('svix-id'), timestamp: req.headers.get('svix-timestamp'), firma: req.headers.get('svix-signature') },
    cuerpo,
  )
  if (!autentico) return responder(401, { error: 'Firma inválida.' })

  let aviso: { type?: unknown; data?: { email_id?: unknown } }
  try {
    aviso = JSON.parse(cuerpo)
  } catch {
    return responder(400, { error: 'Aviso inválido.' })
  }
  // Otros eventos (si el webhook tiene más) se ignoran sin error.
  if (aviso.type !== 'email.received') return responder(200, { ignorado: true })
  const correoId = typeof aviso.data?.email_id === 'string' ? aviso.data.email_id : ''
  if (!/^[0-9A-Za-z_-]{1,100}$/.test(correoId)) return responder(400, { error: 'Aviso sin correo.' })

  try {
    // 2) El correo y sus adjuntos, pedidos a Resend con la llave.
    const ruta = `/emails/receiving/${encodeURIComponent(correoId)}`
    const correo = leerCorreo(correoId, await pedirResend(ruta))
    const enResend = leerAdjuntos(await pedirResend(`${ruta}/attachments`))
    const adjuntos: AdjuntoCorreo[] = []
    for (const a of enResend.slice(0, MAX_ADJUNTOS)) {
      const bytes = a.url && hayQueDescargar(a) ? await descargar(a.url) : null
      adjuntos.push({ id: a.id, nombre: a.nombre, tipo: a.tipo, tamano: bytes ? bytes.length : a.tamano, bytes })
    }

    // 3) Cada factura se guarda y pasa a la base, que decide su estado.
    const servicio = createClient(URL_SUPABASE, CLAVE_SECRETA, { auth: { persistSession: false, autoRefreshToken: false } })
    const resultados: unknown[] = []
    for (const fila of clasificarAdjuntos(adjuntos)) {
      const rutas: { xml: string | null; pdf: string | null } = { xml: null, pdf: null }
      if (fila.tipo === 'factura') {
        const { xml, pdf } = rutasDeCorreo(fila.archivo.factura.cufe)
        // Nunca se reemplaza un archivo guardado: si ya estaba con otro
        // contenido, la fila no apunta a él y la base decide (repetida).
        const bajar = async (balde: string, ruta: string) => {
          const { data } = await servicio.storage.from(balde).download(ruta)
          return data ? new Uint8Array(await data.arrayBuffer()) : null
        }
        const xmlGuardado = await guardarSinPisar(
          fila.archivo.xml,
          () => servicio.storage.from('facturas').upload(xml, fila.archivo.xml, { contentType: 'application/xml', upsert: false }),
          () => bajar('facturas', xml),
        )
        if (xmlGuardado === 'distinto') {
          // Otro XML con el CUFE de uno ya guardado: se deja el de antes y esta
          // fila queda rechazada, a la vista, sin tocar el soporte.
          const { data, error } = await servicio.rpc('recibir_factura_correo', {
            p_datos: datosParaBandeja(correo, { tipo: 'ilegible', adjunto: fila.adjunto, detalle: `${fila.detalle}: ${CUFE_REPETIDO}` }, rutas),
          })
          if (error) throw error
          resultados.push(data)
          continue
        }
        rutas.xml = xml
        const elPdf = fila.archivo.pdf
        if (elPdf) {
          try {
            const pdfGuardado = await guardarSinPisar(
              elPdf.bytes,
              () => servicio.storage.from('comprobantes').upload(pdf, elPdf.bytes, { contentType: 'application/pdf', upsert: false }),
              () => bajar('comprobantes', pdf),
            )
            if (pdfGuardado !== 'distinto') rutas.pdf = pdf
          } catch {
            // Sin el PDF la factura igual sirve: el XML es el soporte.
          }
        }
      }
      const { data, error } = await servicio.rpc('recibir_factura_correo', { p_datos: datosParaBandeja(correo, fila, rutas) })
      if (error) throw error
      resultados.push(data)
    }
    return responder(200, { ok: true, filas: resultados })
  } catch (e) {
    console.error('recibir-factura', correoId, e instanceof Error ? e.message : e)
    return responder(500, { error: 'No se pudo procesar el correo; Resend lo reintentará.' })
  }
})
