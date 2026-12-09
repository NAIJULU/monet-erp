import { useEffect, useState } from 'react'

/** Devuelve el valor cuando lleva un rato sin cambiar: para no preguntar a la base en cada tecla. */
export function useQuieto<T>(valor: T, ms = 400): T {
  const [quieto, setQuieto] = useState(valor)
  useEffect(() => {
    const espera = setTimeout(() => setQuieto(valor), ms)
    return () => clearTimeout(espera)
  }, [valor, ms])
  return quieto
}
