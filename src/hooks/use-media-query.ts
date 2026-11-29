import { useSyncExternalStore } from 'react'

export function useMediaQuery(consulta: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia(consulta)
      mql.addEventListener('change', cb)
      return () => mql.removeEventListener('change', cb)
    },
    () => window.matchMedia(consulta).matches,
    () => false,
  )
}

export const useEsEscritorio = () => useMediaQuery('(min-width: 768px)')
