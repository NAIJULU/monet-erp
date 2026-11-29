import type { Unidad } from './tipos'

export const UNIDADES: Unidad[] = ['g', 'kg', 'ml', 'l', 'und']

export const NOMBRE_UNIDAD: Record<Unidad, string> = {
  g: 'gramos',
  kg: 'kilogramos',
  ml: 'mililitros',
  l: 'litros',
  und: 'unidades',
}

const FACTOR: Record<Unidad, { familia: 'masa' | 'volumen' | 'conteo'; factor: number }> = {
  g: { familia: 'masa', factor: 1 },
  kg: { familia: 'masa', factor: 1000 },
  ml: { familia: 'volumen', factor: 1 },
  l: { familia: 'volumen', factor: 1000 },
  und: { familia: 'conteo', factor: 1 },
}

export function compatibles(a: Unidad, b: Unidad): boolean {
  return FACTOR[a].familia === FACTOR[b].familia
}

/** Convierte entre unidades de la misma familia. Devuelve null si no se puede (p. ej. g → ml). */
export function convertir(cantidad: number, de: Unidad, a: Unidad): number | null {
  if (!compatibles(de, a)) return null
  return (cantidad * FACTOR[de].factor) / FACTOR[a].factor
}
