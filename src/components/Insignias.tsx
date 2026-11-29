import { Badge } from '@/components/ui/badge'
import type { EstadoCosto } from '@/lib/costos'
import type { BaseValor, EstadoDato, EstadoRegla } from '@/lib/tipos'

export function InsigniaDato({ estado }: { estado: EstadoDato }) {
  const mapa = {
    confirmado: { v: 'success', t: 'Confirmado' },
    aproximado: { v: 'warning', t: 'Aproximado' },
    pendiente: { v: 'danger', t: 'Por confirmar' },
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
  return <Badge variant={base === 'pendiente' ? 'danger' : 'neutral'}>{TEXTO_BASE[base]}</Badge>
}

export function InsigniaCosto({ estado }: { estado: EstadoCosto }) {
  const mapa = {
    completo: { v: 'success', t: 'Costo completo' },
    aproximado: { v: 'warning', t: 'Costo aproximado' },
    incompleto: { v: 'danger', t: 'Costo incompleto' },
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
