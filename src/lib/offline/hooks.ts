import { liveQuery } from 'dexie'
import { useEffect, useState } from 'react'
import { baseLocal, clavePaquete, type ItemCola, type PaqueteEvento } from './db'

/** Suscripción a una consulta de IndexedDB que se actualiza sola. */
function useConsultaLocal<T>(consulta: () => Promise<T>, deps: unknown[]): T | undefined {
  const [valor, setValor] = useState<T>()
  useEffect(() => {
    const sub = liveQuery(consulta).subscribe({ next: setValor, error: () => setValor(undefined) })
    return () => sub.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return valor
}

export function useCola(usuarioId: string | undefined, eventoId?: number): ItemCola[] {
  return (
    useConsultaLocal(
      async () => {
        if (!usuarioId) return []
        const todos = await baseLocal.cola.where('usuarioId').equals(usuarioId).toArray()
        return eventoId === undefined ? todos : todos.filter((i) => i.eventoId === eventoId)
      },
      [usuarioId, eventoId],
    ) ?? []
  )
}

export function usePaquete(usuarioId: string | undefined, eventoId: number): PaqueteEvento | null | undefined {
  return useConsultaLocal(
    async () => (usuarioId ? ((await baseLocal.paquetes.get(clavePaquete(usuarioId, eventoId))) ?? null) : null),
    [usuarioId, eventoId],
  )
}

export function usePaquetes(usuarioId: string | undefined): PaqueteEvento[] {
  return useConsultaLocal(async () => (usuarioId ? baseLocal.paquetes.where('usuarioId').equals(usuarioId).toArray() : []), [usuarioId]) ?? []
}

export function useEstadoCola(usuarioId: string | undefined) {
  const cola = useCola(usuarioId)
  return {
    pendientes: cola.filter((i) => i.estado !== 'error').length,
    errores: cola.filter((i) => i.estado === 'error').length,
    eventoConProblemas: cola.find((i) => i.estado === 'error')?.eventoId ?? cola[0]?.eventoId ?? null,
  }
}
