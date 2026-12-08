// Edge Function: gestión de cuentas por parte del admin de Monet.
// Es el ÚNICO lugar donde se usa la clave secreta (service_role). Nunca va al navegador.
//
// Acciones (POST JSON):
//   { "accion": "invitar", "correo", "nombre", "rol": "admin|operador|mayorista|contador",
//     "cliente_id"?: number, "permisos"?: { produccion?, inventario?, pedidos?, finanzas?, ferias?, contabilidad?, compras? } }
//   { "accion": "reenviar_acceso", "correo" }
//
// Cambiar rol, permisos o desactivar una cuenta NO necesita esta función: el admin
// lo hace directamente sobre public.perfiles y la RLS lo autoriza.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2'

const URL_SUPABASE = Deno.env.get('SUPABASE_URL')!
const CLAVE_PUBLICA = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!
const CLAVE_SECRETA = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY')!
// URL pública de la app (p. ej. https://monet.example.com). Debe estar en Auth → URL Configuration → Redirect URLs.
const URL_APP = Deno.env.get('APP_URL')

const ORIGENES_PERMITIDOS = (Deno.env.get('ORIGENES_PERMITIDOS') ?? URL_APP ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

const ROLES = ['admin', 'operador', 'mayorista', 'contador'] as const
const PERMISOS = ['produccion', 'inventario', 'pedidos', 'finanzas', 'ferias', 'contabilidad', 'compras'] as const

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

const esCorreo = (v: unknown): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())

Deno.serve(async (req) => {
  const origen = req.headers.get('Origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecerasCors(origen) })
  if (req.method !== 'POST') return responder(origen, 405, { error: 'Método no permitido.' })
  if (!URL_APP) return responder(origen, 500, { error: 'Falta configurar APP_URL en los secretos de la función.' })

  // 1) ¿Quién llama? Se valida el token con Auth, no se confía en el cuerpo.
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) return responder(origen, 401, { error: 'Inicia sesión de nuevo.' })

  const comoUsuario = createClient(URL_SUPABASE, CLAVE_PUBLICA, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: datosUsuario, error: errorUsuario } = await comoUsuario.auth.getUser(token)
  if (errorUsuario || !datosUsuario.user) return responder(origen, 401, { error: 'Inicia sesión de nuevo.' })

  // 2) ¿Es admin activo? Se lee su propio perfil con su propio token (RLS).
  const { data: perfil } = await comoUsuario
    .from('perfiles')
    .select('rol, activo')
    .eq('id', datosUsuario.user.id)
    .maybeSingle()
  if (!perfil || perfil.rol !== 'admin' || !perfil.activo) {
    return responder(origen, 403, { error: 'Solo la administración puede gestionar cuentas.' })
  }

  const cuerpo = await req.json().catch(() => null)
  if (!cuerpo || typeof cuerpo !== 'object') return responder(origen, 400, { error: 'Solicitud inválida.' })

  const admin = createClient(URL_SUPABASE, CLAVE_SECRETA, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const redirectTo = `${URL_APP.replace(/\/$/, '')}/restablecer`

  if (cuerpo.accion === 'reenviar_acceso') {
    if (!esCorreo(cuerpo.correo)) return responder(origen, 400, { error: 'Revisa el correo.' })
    const { error } = await admin.auth.resetPasswordForEmail(cuerpo.correo.trim(), { redirectTo })
    if (error) return responder(origen, 502, { error: 'No se pudo enviar el correo. Inténtalo más tarde.' })
    return responder(origen, 200, { ok: true })
  }

  if (cuerpo.accion !== 'invitar') return responder(origen, 400, { error: 'Acción desconocida.' })

  // 3) Validar datos de la invitación.
  const correo = esCorreo(cuerpo.correo) ? cuerpo.correo.trim().toLowerCase() : null
  const nombre = typeof cuerpo.nombre === 'string' ? cuerpo.nombre.trim().slice(0, 120) : ''
  const rol = ROLES.find((r) => r === cuerpo.rol)
  const clienteId = Number.isInteger(cuerpo.cliente_id) ? (cuerpo.cliente_id as number) : null
  if (!correo) return responder(origen, 400, { error: 'Revisa el correo.' })
  if (!rol) return responder(origen, 400, { error: 'Elige un rol válido.' })
  if (rol === 'mayorista' && clienteId === null) {
    return responder(origen, 400, { error: 'Elige el cliente al que pertenece esta cuenta.' })
  }
  const permisos = Object.fromEntries(
    PERMISOS.map((p) => [p, rol === 'operador' && cuerpo.permisos?.[p] === true]),
  ) as Record<(typeof PERMISOS)[number], boolean>

  if (rol === 'mayorista') {
    const { data: cliente } = await admin.from('clientes').select('id').eq('id', clienteId).maybeSingle()
    if (!cliente) return responder(origen, 400, { error: 'Ese cliente no existe.' })
  }

  // 4) Invitar. El trigger crea el perfil inactivo; luego se le asigna rol y permisos.
  const { data: invitado, error: errorInvitar } = await admin.auth.admin.inviteUserByEmail(correo, { redirectTo })
  if (errorInvitar || !invitado.user) {
    const yaExiste = errorInvitar?.code === 'email_exists' || errorInvitar?.status === 422
    return responder(origen, yaExiste ? 409 : 502, {
      error: yaExiste ? 'Ya existe una cuenta con ese correo.' : 'No se pudo enviar la invitación.',
    })
  }

  const metadatos = { rol, nombre, activo: true, cliente_id: rol === 'mayorista' ? clienteId : null, permisos }
  await admin.auth.admin.updateUserById(invitado.user.id, { app_metadata: metadatos })

  const { error: errorPerfil } = await admin
    .from('perfiles')
    .update({
      nombre,
      rol,
      activo: true,
      cliente_id: rol === 'mayorista' ? clienteId : null,
      perm_produccion: permisos.produccion,
      perm_inventario: permisos.inventario,
      perm_pedidos: permisos.pedidos,
      perm_finanzas: permisos.finanzas,
      perm_ferias: permisos.ferias,
      perm_contabilidad: permisos.contabilidad,
      perm_compras: permisos.compras,
    })
    .eq('id', invitado.user.id)
  if (errorPerfil) {
    return responder(origen, 500, {
      error: 'La invitación se envió, pero no se pudo asignar el rol. Revísalo en Ajustes → Usuarios.',
      usuario_id: invitado.user.id,
    })
  }

  return responder(origen, 200, { ok: true, usuario_id: invitado.user.id })
})
