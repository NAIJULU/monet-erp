import { useEffect } from 'react'
import { toast } from 'sonner'
import { useRegisterSW } from 'virtual:pwa-register/react'

/** Avisa cuando hay una versión nueva; no recarga sola para no perder lo que se está escribiendo. */
export function AvisoActualizacion() {
  const {
    needRefresh: [hayVersionNueva],
    updateServiceWorker,
  } = useRegisterSW()

  useEffect(() => {
    if (!hayVersionNueva) return
    toast('Hay una versión nueva de Monet', {
      description: 'Actualiza cuando termines lo que estás haciendo.',
      duration: Infinity,
      action: { label: 'Actualizar', onClick: () => updateServiceWorker(true) },
    })
  }, [hayVersionNueva, updateServiceWorker])

  return null
}
