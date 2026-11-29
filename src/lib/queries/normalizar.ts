// PostgREST devuelve relaciones 1:1 como objeto o arreglo según la versión; esto lo unifica.
export function uno<T>(valor: T | T[] | null | undefined): T | null {
  if (Array.isArray(valor)) return valor[0] ?? null
  return valor ?? null
}

export function lista<T>(valor: T | T[] | null | undefined): T[] {
  if (Array.isArray(valor)) return valor
  return valor ? [valor] : []
}

/** numeric de Postgres puede llegar como número o texto. */
export function num(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return null
  const n = Number(valor)
  return Number.isFinite(n) ? n : null
}
