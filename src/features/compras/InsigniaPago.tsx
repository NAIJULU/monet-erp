import { Badge } from '@/components/ui/badge'
import { NOMBRE_ESTADO_PAGO, estadoPago } from '@/lib/compras'

const VARIANTE = { pagada: 'success', parcial: 'warning', por_pagar: 'warning', anulada: 'neutral' } as const

/** Pagada, pagada en parte, por pagar o anulada. */
export function InsigniaPago({ compra }: { compra: { total: number; pagado: number; estado: 'registrada' | 'anulada' } }) {
  const estado = estadoPago(compra)
  return <Badge variant={VARIANTE[estado]}>{NOMBRE_ESTADO_PAGO[estado]}</Badge>
}
