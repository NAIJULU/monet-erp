import type { TipoInsumo, Unidad } from './tipos'

export const NOMBRE_TIPO: Record<TipoInsumo, string> = {
  ingrediente: 'Ingrediente',
  empaque: 'Empaque',
  proceso: 'Proceso',
  otro: 'Otro',
}

export const UNIDAD_SINGULAR: Record<Unidad, string> = {
  g: 'gramo',
  kg: 'kilo',
  ml: 'mililitro',
  l: 'litro',
  und: 'unidad',
}

export const NOMBRE_TIPO_CLIENTE = { mayorista: 'Mayorista', minorista: 'Minorista', otro: 'Otro' } as const

export const NOMBRE_ESTADO_EVENTO = { planeado: 'Planeado', en_curso: 'En curso', cerrado: 'Cerrado' } as const
