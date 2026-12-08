import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import type { Perfil } from './permisos'
import { esErrorDeConexion } from './errores'
import { supabase } from './supabase'

const PREFIJO_PERFIL = 'monet.perfil.'

interface ContextoAuth {
  sesion: Session | null
  cargandoSesion: boolean
  cerrarSesion: () => Promise<void>
}

const AuthContext = createContext<ContextoAuth | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [sesion, setSesion] = useState<Session | null>(null)
  const [cargandoSesion, setCargandoSesion] = useState(true)
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  useEffect(() => {
    let activo = true
    supabase.auth.getSession().then(({ data }) => {
      if (!activo) return
      setSesion(data.session)
      setCargandoSesion(false)
    })

    // No llamar métodos de supabase dentro de este callback: solo actualizar estado.
    const { data } = supabase.auth.onAuthStateChange((evento, nuevaSesion) => {
      setSesion(nuevaSesion)
      setCargandoSesion(false)
      if (evento === 'SIGNED_OUT') {
        queryClient.clear()
      }
      if (evento === 'PASSWORD_RECOVERY') {
        navigate('/restablecer', { replace: true })
      }
    })

    return () => {
      activo = false
      data.subscription.unsubscribe()
    }
  }, [navigate, queryClient])

  const cerrarSesion = useCallback(async () => {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIJO_PERFIL))
      .forEach((k) => localStorage.removeItem(k))
    await supabase.auth.signOut({ scope: 'local' })
    queryClient.clear()
    navigate('/ingresar', { replace: true })
  }, [navigate, queryClient])

  const valor = useMemo(() => ({ sesion, cargandoSesion, cerrarSesion }), [sesion, cargandoSesion, cerrarSesion])
  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>
}

export function useAuth(): ContextoAuth {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return ctx
}

export const clavePerfil = (userId: string | undefined) => ['perfil', userId] as const

/** Perfil del usuario actual. La autorización real la hace la RLS con esta misma tabla. */
export function usePerfil() {
  const { sesion } = useAuth()
  const userId = sesion?.user.id
  return useQuery({
    queryKey: clavePerfil(userId),
    enabled: Boolean(userId),
    // Sin señal (por ejemplo, en una feria) se usa el último perfil guardado en
    // este dispositivo; los permisos reales los sigue aplicando el servidor.
    networkMode: 'offlineFirst',
    queryFn: async (): Promise<Perfil | null> => {
      const clave = `${PREFIJO_PERFIL}${userId}`
      try {
        const { data, error } = await supabase
          .from('perfiles')
          .select(
            'id, nombre, correo, rol, activo, cliente_id, perm_produccion, perm_inventario, perm_pedidos, perm_finanzas, perm_ferias, perm_contabilidad, perm_compras',
          )
          .eq('id', userId!)
          .maybeSingle()
        if (error) throw error
        if (data) localStorage.setItem(clave, JSON.stringify(data))
        else localStorage.removeItem(clave)
        return data as Perfil | null
      } catch (e) {
        const guardado = localStorage.getItem(clave)
        if (esErrorDeConexion(e) && guardado) return JSON.parse(guardado) as Perfil
        throw e
      }
    },
    staleTime: 60_000,
  })
}
