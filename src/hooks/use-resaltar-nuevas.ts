import { useEffect, useRef, useState } from 'react'

/**
 * Claves que acaban de aparecer en una lista (no las que ya estaban al montarla).
 * Sirve para resaltar un momento la fila recién guardada: así se ve dónde quedó, sin otro aviso.
 */
export function useResaltarNuevas(claves: string[], ms = 1500): Set<string> {
  const vistas = useRef<Set<string> | null>(null)
  const [nuevas, setNuevas] = useState<Set<string>>(() => new Set())
  const firma = claves.join('|')

  useEffect(() => {
    if (vistas.current === null) {
      vistas.current = new Set(claves)
      return
    }
    const recien = claves.filter((c) => !vistas.current!.has(c))
    for (const c of claves) vistas.current.add(c)
    if (recien.length === 0) return
    setNuevas(new Set(recien))
    const t = setTimeout(() => setNuevas(new Set()), ms)
    return () => clearTimeout(t)
    // La firma resume las claves: el efecto corre solo cuando la lista cambia de verdad.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma, ms])

  return nuevas
}
