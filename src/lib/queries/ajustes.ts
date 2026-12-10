import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Perfil, Permiso, Rol } from '@/lib/permisos'
import { supabase } from '@/lib/supabase'

export const CLAVES_AJUSTES = {
  negocio: ['ajustes', 'negocio'] as const,
  perfiles: ['ajustes', 'perfiles'] as const,
}

export interface AjustesNegocio {
  nombre: string
  nit: string | null
  telefono: string | null
  correo: string | null
  ciudad: string | null
  nota_costos: string | null
  /** Categoría de gasto donde se registra el pago de los procesos hechos por fuera. */
  categoria_procesos_id?: number | null
}

export function useAjustesNegocio() {
  return useQuery({
    queryKey: CLAVES_AJUSTES.negocio,
    queryFn: async () => {
      const { data, error } = await supabase.from('ajustes_negocio').select('nombre, nit, telefono, correo, ciudad, nota_costos, categoria_procesos_id').maybeSingle()
      if (error) throw error
      return data as AjustesNegocio | null
    },
  })
}

export function useGuardarAjustesNegocio() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: AjustesNegocio) => {
      const { error } = await supabase.from('ajustes_negocio').update(d).eq('id', 1)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVES_AJUSTES.negocio }),
  })
}

/** Todas las cuentas (la RLS solo deja a la administración verlas). */
export function usePerfiles(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_AJUSTES.perfiles,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('perfiles')
        .select('id, nombre, correo, rol, activo, cliente_id, perm_produccion, perm_inventario, perm_pedidos, perm_finanzas, perm_ferias, perm_contabilidad, perm_compras')
        .order('nombre')
      if (error) throw error
      return (data ?? []) as Perfil[]
    },
  })
}

export function useActualizarPerfil() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...d }: Partial<Perfil> & { id: string }) => {
      const { error } = await supabase.from('perfiles').update(d).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: CLAVES_AJUSTES.perfiles }), qc.invalidateQueries({ queryKey: ['perfil'] })]),
  })
}

export interface DatosInvitacion {
  correo: string
  nombre: string
  rol: Rol
  cliente_id: number | null
  permisos: Record<Permiso, boolean>
}

async function llamarFuncion(cuerpo: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('gestionar-usuarios', { body: cuerpo })
  if (error) {
    // La función responde { error: "mensaje en español" } con su código HTTP.
    let mensaje = 'No se pudo completar. Inténtalo de nuevo.'
    try {
      const ctx = (error as { context?: Response }).context
      const cuerpoError = ctx ? await ctx.json() : null
      if (cuerpoError?.error) mensaje = cuerpoError.error
    } catch {
      /* respuesta sin cuerpo JSON */
    }
    throw Object.assign(new Error(mensaje), { code: 'P0001', message: mensaje })
  }
  return data
}

export function useInvitarUsuario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (d: DatosInvitacion) => llamarFuncion({ accion: 'invitar', ...d }),
    onSuccess: () => qc.invalidateQueries({ queryKey: CLAVES_AJUSTES.perfiles }),
  })
}

export function useReenviarAcceso() {
  return useMutation({ mutationFn: (correo: string) => llamarFuncion({ accion: 'reenviar_acceso', correo }) })
}

/** Catálogos de configuración: estados de pedido, categorías y métodos de pago. */
export function useGuardarCatalogo(tabla: 'estados_pedido' | 'categorias_finanzas' | 'metodos_pago', claveId: 'codigo' | 'id') {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ nuevo, fila }: { nuevo: boolean; fila: Record<string, unknown> }) => {
      // La clave no se envía al actualizar (los id son columnas de identidad).
      const { [claveId]: clave, ...resto } = fila
      const { error } = nuevo
        ? await supabase.from(tabla).insert(claveId === 'id' ? resto : fila)
        : await supabase.from(tabla).update(resto).eq(claveId, clave as string | number)
      if (error) throw error
    },
    onSuccess: () =>
      Promise.all(
        [['estados-pedido'], ['categorias-finanzas'], ['metodos-pago'], ['pedidos']].map((k) => qc.invalidateQueries({ queryKey: k })),
      ),
  })
}
