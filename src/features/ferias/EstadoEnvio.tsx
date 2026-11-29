import { CircleAlert, CircleCheck, Clock, Loader2 } from 'lucide-react'
import type { EstadoLocal } from '@/lib/ferias'
import { cn } from '@/lib/utils'

const MAPA = {
  guardada: { icono: CircleCheck, texto: 'Guardada', clase: 'text-success' },
  pendiente: { icono: Clock, texto: 'Pendiente de sincronizar', clase: 'text-warning' },
  enviando: { icono: Loader2, texto: 'Enviando…', clase: 'text-info' },
  error: { icono: CircleAlert, texto: 'Falló', clase: 'text-destructive' },
} as const

export function EstadoEnvio({ estado, className }: { estado: EstadoLocal; className?: string }) {
  const e = MAPA[estado]
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', e.clase, className)}>
      <e.icono className={cn('size-3.5', estado === 'enviando' && 'animate-spin')} aria-hidden="true" />
      {e.texto}
    </span>
  )
}

/** El peor estado de un grupo (un cobro con varios productos). */
export function estadoGrupo(estados: EstadoLocal[]): EstadoLocal {
  if (estados.includes('error')) return 'error'
  if (estados.includes('enviando')) return 'enviando'
  if (estados.includes('pendiente')) return 'pendiente'
  return 'guardada'
}
