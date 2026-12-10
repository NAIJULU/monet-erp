import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { recuperarEnvios, sincronizar } from './cola'

/** Mantiene la cola de feria enviándose mientras haya sesión y conexión. */
export function useSincronizacionFeria(usuarioId: string | undefined) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!usuarioId) return
    let activo = true
    const correr = async () => {
      const n = await sincronizar(usuarioId)
      if (n > 0 && activo) {
        await Promise.all(['ferias', 'inventario', 'finanzas', 'inicio', 'tesoreria', 'facturacion'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
      }
    }
    recuperarEnvios(usuarioId).then(correr)
    const desuscribir = onlineManager.subscribe((enLinea) => enLinea && correr())
    const intervalo = window.setInterval(correr, 15_000)
    const alVolver = () => document.visibilityState === 'visible' && correr()
    document.addEventListener('visibilitychange', alVolver)
    window.addEventListener('monet:cola', correr)
    return () => {
      activo = false
      desuscribir()
      window.clearInterval(intervalo)
      document.removeEventListener('visibilitychange', alVolver)
      window.removeEventListener('monet:cola', correr)
    }
  }, [usuarioId, qc])
}

/** Pide enviar ya (por ejemplo, justo después de registrar una venta). */
export function avisarCola() {
  window.dispatchEvent(new Event('monet:cola'))
}
