import { Badge } from '@/components/ui/badge'
import type { EstadoCosto } from '@/lib/costos'
import type { BaseValor, EstadoDato, EstadoRegla } from '@/lib/tipos'

// Lo pendiente va en ámbar (hay que hacer algo, pero no está roto) y lo aproximado en azul (solo informa).
// El rojo queda para errores reales.

export function InsigniaDato({ estado }: { estado: EstadoDato }) {
  const mapa = {
    confirmado: { v: 'success', t: 'Confirmado' },
    aproximado: { v: 'info', t: 'Aproximado' },
    pendiente: { v: 'warning', t: 'Por confirmar' },
  } as const
  return <Badge variant={mapa[estado].v}>{mapa[estado].t}</Badge>
}

export const TEXTO_BASE: Record<BaseValor, string> = {
  por_helado: 'Por helado',
  por_lote: 'Por tanda',
  desde_insumo: 'Cantidad × costo del insumo',
  pendiente: '¿Por helado o por tanda?',
}

export function InsigniaBase({ base }: { base: BaseValor }) {
  return <Badge variant={base === 'pendiente' ? 'warning' : 'neutral'}>{TEXTO_BASE[base]}</Badge>
}

export function InsigniaCosto({ estado }: { estado: EstadoCosto }) {
  const mapa = {
    completo: { v: 'success', t: 'Costo completo' },
    aproximado: { v: 'info', t: 'Costo aproximado' },
    incompleto: { v: 'warning', t: 'Costo incompleto' },
    sin_lineas: { v: 'neutral', t: 'Sin receta' },
  } as const
  return <Badge variant={mapa[estado].v}>{mapa[estado].t}</Badge>
}

export function InsigniaRegla({ estado }: { estado: EstadoRegla }) {
  const mapa = {
    activa: { v: 'success', t: 'Activa' },
    pendiente_confirmar: { v: 'warning', t: 'Por confirmar' },
    inactiva: { v: 'neutral', t: 'Inactiva' },
  } as const
  return <Badge variant={mapa[estado].v}>{mapa[estado].t}</Badge>
}
