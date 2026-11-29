/** Comparación sin tildes ni mayúsculas, para búsquedas ("jeronimo" encuentra "Jerónimo"). */
export function coincide(texto: string | null | undefined, busqueda: string): boolean {
  const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  return norm(texto ?? '').includes(norm(busqueda.trim()))
}

/** "1 pedido", "3 pedidos". El plural por defecto agrega "s". */
export function contar(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`
}

/** null si el texto está vacío; si no, el texto sin espacios sobrantes. */
export const textoONulo = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null)
