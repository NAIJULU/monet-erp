import { FilasDescuento } from '@/components/CampoDescuento'
import { desglosePedido } from '@/lib/pedidos'
import { formatoNumero, formatoPesos } from '@/lib/formato'
import type { Pedido } from '@/lib/tipos'
import { Badge } from '@/components/ui/badge'

/** Productos del pedido y total. Lo mismo que ve el cliente. */
export function DetalleLineas({
  pedido,
  alEditar,
  mostrarOrigenPrecio = false,
}: {
  pedido: Pedido
  alEditar?: (lineaId: number) => void
  mostrarOrigenPrecio?: boolean
}) {
  const d = desglosePedido(pedido)
  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {pedido.lineas.map((l) => {
          const contenido = (
            <>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {formatoNumero(l.cantidad)} × {l.producto}
                  <span className="font-normal text-muted-foreground"> · {l.presentacion}</span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {l.precio_unitario === null ? (
                    <span className="font-medium text-warning">Precio por confirmar</span>
                  ) : (
                    <>
                      {formatoPesos(l.precio_unitario)} c/u
                      {mostrarOrigenPrecio && (l.precio_manual ? ' · precio manual' : l.regla ? ` · ${l.regla}` : '')}
                    </>
                  )}
                </p>
              </div>
              <span className="shrink-0 text-right font-semibold tabular-nums">
                {l.precio_unitario === null ? '—' : formatoPesos(l.precio_unitario * l.cantidad)}
              </span>
            </>
          )
          return (
            <li key={l.id}>
              {alEditar ? (
                <button
                  type="button"
                  onClick={() => alEditar(l.id)}
                  aria-label={`Editar ${l.producto} · ${l.presentacion}`}
                  className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
                >
                  {contenido}
                </button>
              ) : (
                <div className="flex items-center gap-3 px-3 py-3">{contenido}</div>
              )}
            </li>
          )
        })}
      </ul>
      {d.descuento > 0 && (
        <div className="px-1">
          <FilasDescuento subtotal={d.subtotal} descuento={d.descuento} etiqueta={d.etiqueta} />
        </div>
      )}
      <div className="flex items-baseline justify-between gap-3 px-1">
        <span className="text-sm text-muted-foreground">Total</span>
        <span className="text-right">
          <span className="text-2xl font-semibold tracking-tight tabular-nums">{formatoPesos(pedido.total)}</span>
          {pedido.precio_pendiente && (
            <Badge variant="warning" className="ml-2">
              + precio por confirmar
            </Badge>
          )}
        </span>
      </div>
    </div>
  )
}
