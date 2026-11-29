// Costeo de recetas. Regla central: ningún costo se presenta como exacto si
// falta un dato, y los valores con base "pendiente" nunca entran al cálculo.
import type { LineaReceta, Receta } from './tipos'
import { convertir } from './unidades'

export type MotivoFalta =
  | 'base_pendiente'
  | 'sin_valor'
  | 'sin_rendimiento'
  | 'sin_cantidad'
  | 'insumo_sin_unidad'
  | 'unidad_incompatible'
  | 'sin_costo_insumo'

export const TEXTO_FALTA: Record<MotivoFalta, string> = {
  base_pendiente: 'Falta saber si el valor es por helado o por tanda',
  sin_valor: 'Falta el valor',
  sin_rendimiento: 'Falta el rendimiento de la tanda',
  sin_cantidad: 'Falta la cantidad o la unidad',
  insumo_sin_unidad: 'El insumo no tiene unidad definida',
  unidad_incompatible: 'La unidad no se puede convertir a la del insumo',
  sin_costo_insumo: 'El insumo no tiene costo registrado',
}

export interface CostoLinea {
  lineaId: number
  /** Costo por unidad de producto; null si falta algún dato. */
  costoUnidad: number | null
  aproximado: boolean
  falta: MotivoFalta | null
  delegable: boolean
}

export function costoLinea(linea: LineaReceta, rendimiento: number | null): CostoLinea {
  const base = { lineaId: linea.id, delegable: linea.delegable }
  const faltante = (falta: MotivoFalta): CostoLinea => ({ ...base, costoUnidad: null, aproximado: false, falta })
  const aproximadoPorDato = linea.estado_dato !== 'confirmado'

  switch (linea.base_valor) {
    case 'pendiente':
      return faltante('base_pendiente')
    case 'por_helado':
      if (linea.valor_registrado === null) return faltante('sin_valor')
      return { ...base, costoUnidad: linea.valor_registrado, aproximado: aproximadoPorDato, falta: null }
    case 'por_lote':
      if (linea.valor_registrado === null) return faltante('sin_valor')
      if (!rendimiento) return faltante('sin_rendimiento')
      return { ...base, costoUnidad: linea.valor_registrado / rendimiento, aproximado: aproximadoPorDato, falta: null }
    case 'desde_insumo': {
      if (linea.cantidad === null || linea.unidad === null) return faltante('sin_cantidad')
      if (!rendimiento) return faltante('sin_rendimiento')
      const { unidad_base, costo } = linea.insumo
      if (!unidad_base) return faltante('insumo_sin_unidad')
      const cantidadBase = convertir(linea.cantidad, linea.unidad, unidad_base)
      if (cantidadBase === null) return faltante('unidad_incompatible')
      if (costo?.costo_unitario === null || costo?.costo_unitario === undefined) return faltante('sin_costo_insumo')
      return {
        ...base,
        costoUnidad: (cantidadBase * costo.costo_unitario) / rendimiento,
        aproximado: aproximadoPorDato || costo.estado_dato !== 'confirmado',
        falta: null,
      }
    }
  }
}

export type EstadoCosto = 'completo' | 'aproximado' | 'incompleto' | 'sin_lineas'

export interface CostoReceta {
  estado: EstadoCosto
  /** Costo por unidad pagando los procesos delegables. null si está incompleto. */
  costoDelegando: number | null
  /** Costo por unidad cuando la dueña hace los procesos delegables (esos no se pagan). */
  costoPropio: number | null
  /** Lo que suman los procesos delegables por unidad. */
  ahorroPropio: number | null
  lineas: CostoLinea[]
  faltantes: number
  pendientesBase: number
  /**
   * SOLO para mostrar como hipótesis al confirmar: costo si todos los valores
   * pendientes fueran por helado. Nunca se usa en márgenes ni informes.
   */
  hipotesisPorHelado: number | null
}

const suma = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 10000) / 10000

export function costoReceta(receta: Pick<Receta, 'rendimiento_cantidad' | 'lineas'>): CostoReceta {
  const lineas = receta.lineas.map((l) => costoLinea(l, receta.rendimiento_cantidad))
  const faltantes = lineas.filter((l) => l.falta !== null).length
  const pendientesBase = lineas.filter((l) => l.falta === 'base_pendiente').length

  const hipotesis = receta.lineas.map((l, i) =>
    lineas[i].costoUnidad ?? (l.base_valor === 'pendiente' ? l.valor_registrado : null),
  )
  const hipotesisPorHelado =
    pendientesBase > 0 && hipotesis.every((v) => v !== null) ? suma(hipotesis as number[]) : null

  if (lineas.length === 0) {
    return { estado: 'sin_lineas', costoDelegando: null, costoPropio: null, ahorroPropio: null, lineas, faltantes, pendientesBase, hipotesisPorHelado }
  }
  if (faltantes > 0) {
    return { estado: 'incompleto', costoDelegando: null, costoPropio: null, ahorroPropio: null, lineas, faltantes, pendientesBase, hipotesisPorHelado }
  }
  const costos = lineas.map((l) => l.costoUnidad as number)
  const ahorro = suma(lineas.filter((l) => l.delegable).map((l) => l.costoUnidad as number))
  const total = suma(costos)
  return {
    estado: lineas.some((l) => l.aproximado) ? 'aproximado' : 'completo',
    costoDelegando: total,
    costoPropio: suma([total, -ahorro]),
    ahorroPropio: ahorro,
    lineas,
    faltantes,
    pendientesBase,
    hipotesisPorHelado,
  }
}

export interface Margen {
  utilidad: number
  porcentaje: number
}

export function margen(precio: number, costo: number): Margen {
  const utilidad = precio - costo
  return { utilidad, porcentaje: precio > 0 ? utilidad / precio : 0 }
}

/** Costo por unidad de cada presentación (null si la receta está incompleta). */
export function costosPorPresentacion(
  productos: { presentaciones: { id: number; receta: Pick<Receta, 'rendimiento_cantidad' | 'lineas'> | null }[] }[],
): Map<number, { costo: number | null; estado: EstadoCosto }> {
  return new Map(
    productos.flatMap((p) =>
      p.presentaciones.map((pr) => {
        const c = costoReceta(pr.receta ?? { rendimiento_cantidad: null, lineas: [] })
        return [pr.id, { costo: c.costoDelegando, estado: c.estado }] as const
      }),
    ),
  )
}
