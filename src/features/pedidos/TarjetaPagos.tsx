import { Plus } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { usePagosPedido } from '@/lib/queries/finanzas'
import type { Pedido } from '@/lib/tipos'

/** Pagos (ingresos) ligados al pedido. Lo ve quien tiene permiso de finanzas. */
export function TarjetaPagos({ pedido, admin }: { pedido: Pedido; admin: boolean }) {
  const pagos = usePagosPedido(pedido.id, true)
  const navigate = useNavigate()
  const pagado = (pagos.data ?? []).reduce((s, p) => s + p.valor, 0)
  const saldo = Math.max(0, pedido.total - pagado)

  const registrar = () => {
    const q = new URLSearchParams({
      registrar: 'ingreso',
      pedido: String(pedido.id),
      concepto: `Pago pedido #${pedido.id} · ${pedido.cliente}`,
      categoria: 'Ventas a mayoristas',
      ...(saldo > 0 ? { valor: String(saldo) } : {}),
    })
    navigate(`/finanzas?${q}`)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
          Pagos
          {pagos.data && (pagado >= pedido.total && pedido.total > 0 ? <Badge variant="success">Pagado</Badge> : <Badge variant="warning">Saldo {formatoPesos(saldo)}</Badge>)}
        </CardTitle>
        <CardDescription>
          {admin ? 'Ingresos registrados para este pedido.' : 'Solo ves los pagos que tú registraste.'}
        </CardDescription>
        <CardAction>
          <Button size="sm" variant="outline" onClick={registrar}>
            <Plus data-icon="inline-start" />
            Pago
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {pagos.isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : pagos.data && pagos.data.length > 0 ? (
          <ul className="divide-y divide-border text-sm">
            {pagos.data.map((p) => (
              <li key={p.id} className="flex justify-between gap-3 py-2">
                <span>
                  {formatoFecha(p.fecha)} · {p.metodo_pago ?? 'Sin método'}
                </span>
                <span className="font-semibold text-success tabular-nums">{formatoPesos(p.valor)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Aún no hay pagos registrados.</p>
        )}
      </CardContent>
    </Card>
  )
}
