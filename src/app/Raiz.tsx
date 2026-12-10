import { Suspense } from 'react'
import { Outlet } from 'react-router'
import { AuthProvider, useAuth } from '@/lib/auth'
import { useSincronizacionFeria } from '@/lib/offline/useSincronizacion'
import { useReintentoDeFacturas } from '@/lib/queries/facturacion'
import { AvisoActualizacion } from './AvisoActualizacion'

function Sincronizacion() {
  const { sesion } = useAuth()
  useSincronizacionFeria(sesion?.user.id)
  useReintentoDeFacturas()
  return null
}

export function Raiz() {
  return (
    <AuthProvider>
      <Suspense fallback={null}>
        <Outlet />
      </Suspense>
      <Sincronizacion />
      <AvisoActualizacion />
    </AuthProvider>
  )
}
