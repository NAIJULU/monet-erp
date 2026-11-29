import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { formatoFecha, formatoNumero, formatoPesos } from '@/lib/formato'
import { etiquetaEntrega } from '@/lib/pedidos'
import type { Pedido } from '@/lib/tipos'
import { InsigniaEstadoPedido } from './InsigniaEstadoPedido'

export function TarjetaPedido({
  pedido,
  enlace,
  cerrado,
  mostrarCliente = true,
}: {
  pedido: Pedido
  enlace: string
  cerrado: boolean
  mostrarCliente?: boolean
}) {
  const entrega = etiquetaEntrega(pedido.fecha_solicitada, { cerrado })
  const productos = pedido.lineas.map((l) => `${formatoNumero(l.cantidad)} ${l.producto}`).join(', ')
  return (
    <Link to={enlace} className="block rounded-2xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
      <Card className="transition-colors hover:bg-muted/40">
        <CardContent className="flex items-center gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-heading text-lg leading-tight">
                #{pedido.id}
                {mostrarCliente && ` · ${pedido.cliente}`}
              </span>
              <InsigniaEstadoPedido codigo={pedido.estado} />
              {pedido.origen === 'portal' && mostrarCliente && <Badge variant="outline">Portal</Badge>}
            </div>
            <p className="truncate text-sm text-muted-foreground">{productos || 'Sin productos'}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span
                className={
                  entrega.tono === 'danger'
                    ? 'font-medium text-destructive'
                    : entrega.tono === 'warning'
                      ? 'font-medium text-warning'
                      : 'text-muted-foreground'
                }
              >
                {entrega.texto}
              </span>
              <span className="text-muted-foreground">Pedido el {formatoFecha(pedido.fecha_pedido)}</span>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="font-semibold tabular-nums">{formatoPesos(pedido.total)}</p>
            {pedido.precio_pendiente && <p className="text-xs text-warning">+ precio por confirmar</p>}
          </div>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </CardContent>
      </Card>
    </Link>
  )
}
