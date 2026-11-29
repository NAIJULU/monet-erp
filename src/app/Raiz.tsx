import { Outlet } from 'react-router'
import { AuthProvider, useAuth } from '@/lib/auth'
import { useSincronizacionFeria } from '@/lib/offline/useSincronizacion'
import { AvisoActualizacion } from './AvisoActualizacion'

function Sincronizacion() {
  const { sesion } = useAuth()
  useSincronizacionFeria(sesion?.user.id)
  return null
}

export function Raiz() {
  return (
    <AuthProvider>
      <Outlet />
      <Sincronizacion />
      <AvisoActualizacion />
    </AuthProvider>
  )
}
