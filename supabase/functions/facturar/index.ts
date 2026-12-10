// Edge Function: pide a InstaPOS los documentos electrónicos de Monet
// (factura, POS electrónico y documento soporte).
//
// La llave de InstaPOS vive SOLO aquí, como secreto de la función
// (INSTAPOS_URL e INSTAPOS_KEY). Sin esos secretos la función responde
// «no configurada» y no toca nada.
//
// Acciones (POST JSON), para cualquier persona activa del equipo:
//   {}                          → los documentos a los que ya les toca
//   { "documento_id": 12 }      → ese documento, sin esperar su turno
//   { "accion": "probar" }      → solo la administración: ¿InstaPOS responde y la llave sirve?
//
// Qué se pide y qué significa cada respuesta lo decide nucleo.ts (probado en
// src/lib/facturacion.test.ts). Aquí solo se toma el documento con candado, se
// habla con InstaPOS y se guarda lo que pasó.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { type DatosDocumento, type Instapos, procesarDocumento, type RespuestaInstapos } from './nucleo.ts'

const URL_SUPABASE = Deno.env.get('SUPABASE_URL')!
const CLAVE_PUBLICA = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!
const CLAVE_SECRETA = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY')!
const URL_APP = Deno.env.get('APP_URL')
const URL_INSTAPOS = (Deno.env.get('INSTAPOS_URL') ?? '').trim().replace(/\/+$/, '')
const LLAVE_INSTAPOS = (Deno.env.get('INSTAPOS_KEY') ?? '').trim()

const ORIGENES_PERMITIDOS = (Deno.env.get('ORIGENES_PERMITIDOS') ?? URL_APP ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

const ROLES_DEL_EQUIPO = ['admin', 'operador', 'contador']
const MAXIMO_POR_LLAMADA = 5
// La emisión espera a la DIAN: puede tardar. Una consulta no.
const ESPERA_ENVIO_MS = 90_000
const ESPERA_CONSULTA_MS = 20_000
// Pasado este tiempo no se empieza otro documento: quedan para la próxima llamada.
const PRESUPUESTO_MS = 30_000

function cabecerasCors(origen: string | null): HeadersInit {
  const permitido = origen && ORIGENES_PERMITIDOS.includes(origen) ? origen : ORIGENES_PERMITIDOS[0] ?? ''
  return {
    'Access-Control-Allow-Origin': permitido,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

function responder(origen: string | null, estado: number, cuerpo: Record<string, unknown>) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...cabecerasCors(origen), 'Content-Type': 'application/json' },
  })
}

async function pedir(ruta: string, espera: number, cuerpo?: unknown): Promise<RespuestaInstapos> {
  const respuesta = await fetch(`${URL_INSTAPOS}${ruta}`, {
    method: cuerpo === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${LLAVE_INSTAPOS}`,
      Accept: 'application/json',
      ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(espera),
    redirect: 'error',
  })
  return { status: respuesta.status, cuerpo: await respuesta.json().catch(() => null) }
}

const instapos: Instapos = {
  enviar: (solicitud) => pedir('/api/v2/documents', ESPERA_ENVIO_MS, solicitud),
  consultar: (sourceId) => pedir(`/api/v2/documents?source_id=${encodeURIComponent(sourceId)}`, ESPERA_CONSULTA_MS),
}

Deno.serve(async (req) => {
  const origen = req.headers.get('Origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecerasCors(origen) })
  if (req.method !== 'POST') return responder(origen, 405, { error: 'Método no permitido.' })

  // 1) ¿Quién llama? Se valida el token con Auth, no se confía en el cuerpo.
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) return responder(origen, 401, { error: 'Inicia sesión de nuevo.' })

  const comoUsuario = createClient(URL_SUPABASE, CLAVE_PUBLICA, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: datosUsuario, error: errorUsuario } = await comoUsuario.auth.getUser(token)
  if (errorUsuario || !datosUsuario.user) return responder(origen, 401, { error: 'Inicia sesión de nuevo.' })

  // 2) ¿Es del equipo y está activa? Se lee su propio perfil con su propio token (RLS).
  const { data: perfil } = await comoUsuario
    .from('perfiles')
    .select('rol, activo')
    .eq('id', datosUsuario.user.id)
    .maybeSingle()
  if (!perfil || !perfil.activo || !ROLES_DEL_EQUIPO.includes(perfil.rol)) {
    return responder(origen, 403, { error: 'No tienes permiso para esto.' })
  }

  const cuerpo = await req.json().catch(() => ({}))
  if (cuerpo === null || typeof cuerpo !== 'object') return responder(origen, 400, { error: 'Solicitud inválida.' })

  // 3) Sin la dirección o la llave de InstaPOS no se toca nada.
  const configurada = /^https:\/\//.test(URL_INSTAPOS) && LLAVE_INSTAPOS !== ''

  if (cuerpo.accion === 'probar') {
    if (perfil.rol !== 'admin') return responder(origen, 403, { error: 'Solo la administración prueba la conexión.' })
    if (!configurada) return responder(origen, 200, { configurada: false, ok: false, mensaje: 'Falta poner la dirección y la llave de InstaPOS en los secretos de la función.' })
    try {
      const r = await instapos.consultar('prueba-de-conexion')
      if (r.status === 200) return responder(origen, 200, { configurada: true, ok: true, mensaje: 'InstaPOS responde y la llave sirve.' })
      if (r.status === 401) return responder(origen, 200, { configurada: true, ok: false, mensaje: 'La llave de InstaPOS no es válida.' })
      return responder(origen, 200, { configurada: true, ok: false, mensaje: `InstaPOS respondió algo inesperado (${r.status}).` })
    } catch {
      return responder(origen, 200, { configurada: true, ok: false, mensaje: 'InstaPOS no respondió. Revisa la dirección.' })
    }
  }
  if (cuerpo.accion !== undefined) return responder(origen, 400, { error: 'Acción desconocida.' })

  const pedido = cuerpo.documento_id
  if (pedido !== undefined && !(Number.isInteger(pedido) && pedido > 0)) {
    return responder(origen, 400, { error: 'Solicitud inválida.' })
  }
  if (!configurada) return responder(origen, 200, { configurada: false, procesados: [] })

  const servicio = createClient(URL_SUPABASE, CLAVE_SECRETA, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // 4) De a uno: tomar con candado, hablar con InstaPOS, guardar lo que pasó.
  const inicio = Date.now()
  const procesados: { id: number; estado: string }[] = []
  let detenido: string | undefined
  const vueltas = pedido === undefined ? MAXIMO_POR_LLAMADA : 1

  for (let i = 0; i < vueltas && detenido === undefined; i++) {
    if (i > 0 && Date.now() - inicio > PRESUPUESTO_MS) break

    const { data: tomados, error: errorTomar } = await servicio.rpc('facturacion_tomar', {
      p_ids: pedido === undefined ? null : [pedido],
      p_max: 1,
    })
    if (errorTomar) return responder(origen, 500, { error: 'No se pudo leer la lista de documentos.', procesados })
    const id = (tomados as number[] | null)?.[0]
    if (id === undefined) break

    const { data: datos, error: errorDatos } = await servicio.rpc('facturacion_datos', { p_id: id })
    let resultado
    if (errorDatos || !datos) {
      resultado = { estado: 'por_solicitar', enviado: false, motivo: 'No se pudieron leer los datos de la venta.' } as const
    } else {
      try {
        resultado = await procesarDocumento(datos as DatosDocumento, instapos)
      } catch {
        resultado = { estado: 'por_solicitar', enviado: false, motivo: 'Algo falló al preparar el documento.' } as const
      }
    }
    if (resultado.detener) detenido = resultado.motivo ?? 'InstaPOS no está disponible.'

    const { data: estado, error: errorGuardar } = await servicio.rpc('facturacion_guardar', {
      p_id: id,
      p_resultado: resultado,
    })
    // Si no se pudo guardar, el candado vence solo y el siguiente intento
    // pregunta a InstaPOS por el mismo source_id: no se duplica.
    if (errorGuardar) return responder(origen, 500, { error: 'No se pudo guardar el resultado.', procesados })
    procesados.push({ id, estado: String(estado) })
  }

  return responder(origen, 200, { configurada: true, procesados, ...(detenido ? { detenido } : {}) })
})
