import { Badge } from '@/components/ui/badge'
import { useEstadosPedido } from '@/lib/queries/clientes'
import type { EstadoPedido } from '@/lib/tipos'

const VARIANTE: Record<EstadoPedido['color'], 'info' | 'warning' | 'success' | 'danger' | 'neutral' | 'default'> = {
  info: 'info',
  warning: 'warning',
  success: 'success',
  danger: 'danger',
  neutral: 'neutral',
  primary: 'default',
}

export function InsigniaEstadoPedido({ codigo }: { codigo: string }) {
  const estados = useEstadosPedido()
  const e = estados.data?.find((x) => x.codigo === codigo)
  return <Badge variant={VARIANTE[e?.color ?? 'neutral']}>{e?.nombre ?? codigo}</Badge>
}
