import { formatoFechaHora } from '@/lib/formato'
import { useEstadosPedido } from '@/lib/queries/clientes'
import type { EventoPedido } from '@/lib/tipos'

export function HistorialPedido({ historial }: { historial: EventoPedido[] }) {
  const estados = useEstadosPedido()
  const nombre = (c: string | null) => (c ? (estados.data?.find((e) => e.codigo === c)?.nombre ?? c) : '')
  if (historial.length === 0) return <p className="text-sm text-muted-foreground">Sin movimientos.</p>
  return (
    <ol className="relative ml-2 border-l border-border">
      {[...historial].reverse().map((h) => (
        <li key={h.id} className="mb-4 ml-4 last:mb-0">
          <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full bg-primary" aria-hidden="true" />
          <p className="text-sm font-medium">
            {h.estado_anterior ? `${nombre(h.estado_anterior)} → ${nombre(h.estado_nuevo)}` : `Pedido ${nombre(h.estado_nuevo).toLowerCase()}`}
          </p>
          <p className="text-xs text-muted-foreground">{formatoFechaHora(h.creado_en)}</p>
          {h.nota && <p className="mt-1 rounded-lg bg-secondary/60 px-2 py-1 text-sm">“{h.nota}”</p>}
        </li>
      ))}
    </ol>
  )
}
