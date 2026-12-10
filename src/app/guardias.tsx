import { LockKeyhole, RefreshCw, UserRoundX } from 'lucide-react'
import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Marca } from '@/components/Marca'
import { PantallaCargando } from '@/components/PantallaCargando'
import { Button } from '@/components/ui/button'
import { useAuth, usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { puedeVer, rutaInicial, type Seccion } from '@/lib/permisos'
import { MARCA } from '@/lib/marca'

/** Exige sesión iniciada y un perfil activo. */
export function RequiereSesion() {
  const { sesion, cargandoSesion, cerrarSesion } = useAuth()
  const perfil = usePerfil()
  const location = useLocation()

  if (cargandoSesion) return <PantallaCargando />
  if (!sesion) {
    const volver = location.pathname + location.search
    return <Navigate to={`/ingresar${volver !== '/' ? `?volver=${encodeURIComponent(volver)}` : ''}`} replace />
  }
  if (perfil.isPending) return <PantallaCargando mensaje="Cargando tu cuenta…" />

  if (perfil.isError) {
    return (
      <PantallaSimple>
        <EstadoVacio
          icono={RefreshCw}
          titulo="No pudimos cargar tu cuenta"
          descripcion={mensajeError(perfil.error)}
          accion={
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button onClick={() => perfil.refetch()}>Reintentar</Button>
              <Button variant="outline" onClick={cerrarSesion}>
                Cerrar sesión
              </Button>
            </div>
          }
        />
      </PantallaSimple>
    )
  }

  const p = perfil.data
  const sinCliente = p?.activo && p.rol === 'mayorista' && p.cliente_id === null
  if (!p || !p.activo || sinCliente) {
    return (
      <PantallaSimple>
        <EstadoVacio
          icono={UserRoundX}
          titulo={sinCliente ? 'Tu cuenta aún no está vinculada a un cliente' : 'Tu cuenta no está activa'}
          descripcion={
            <>
              Ingresaste como <strong>{sesion.user.email}</strong>. La administración de {MARCA.nombre} debe
              {sinCliente ? ' vincular tu cuenta a tu negocio' : ' activarla y asignarte un rol'} antes de que puedas
              usar la aplicación.
            </>
          }
          accion={
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button onClick={() => perfil.refetch()}>Ya me activaron</Button>
              <Button variant="outline" onClick={cerrarSesion}>
                Cerrar sesión
              </Button>
            </div>
          }
        />
      </PantallaSimple>
    )
  }

  return <Outlet />
}

/** Solo para quien no ha iniciado sesión (p. ej. la pantalla de ingreso). */
export function SoloSinSesion({ children }: { children: ReactNode }) {
  const { sesion, cargandoSesion } = useAuth()
  const location = useLocation()
  if (cargandoSesion) return <PantallaCargando />
  if (sesion) {
    const volver = new URLSearchParams(location.search).get('volver')
    return <Navigate to={volver && volver.startsWith('/') && !volver.startsWith('//') ? volver : '/'} replace />
  }
  return <>{children}</>
}

/** Verifica el permiso de la sección. La RLS protege los datos de todas formas. */
export function Guardia({ seccion, children }: { seccion: Seccion; children: ReactNode }) {
  const { data: perfil } = usePerfil()
  if (puedeVer(perfil, seccion)) return <>{children}</>
  const destino = rutaInicial(perfil)
  if (seccion === 'inicio' && destino !== '/') return <Navigate to={destino} replace />
  return (
    <EstadoVacio
      icono={LockKeyhole}
      titulo="No tienes acceso a esta sección"
      descripcion={`Si la necesitas para tu trabajo, pídele a la administración de ${MARCA.nombre} que te habilite el permiso.`}
    />
  )
}

function PantallaSimple({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background px-4 py-10">
      <Marca />
      <div className="w-full max-w-md">{children}</div>
    </div>
  )
}
