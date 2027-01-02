import { formatoFecha, formatoNumero, formatoPesos } from '@/lib/formato'
import { desglosePedido } from '@/lib/pedidos'
import type { Pedido } from '@/lib/tipos'
import { MARCA } from '@/lib/marca'

/**
 * Versión para imprimir o guardar como PDF. Solo datos que puede ver el cliente:
 * nunca notas internas, reglas de precio ni costos.
 */
export function ResumenImprimible({ pedido, nombreEstado }: { pedido: Pedido; nombreEstado: string }) {
  const d = desglosePedido(pedido)
  return (
    <section className="hidden text-[12pt] text-black print:block" aria-hidden="true">
      <header className="mb-6 flex items-center justify-between border-b border-black/20 pb-4">
        <div>
          <p className="font-heading text-2xl tracking-[0.2em] uppercase">{MARCA.nombre}</p>
          {MARCA.lema && <p className="text-sm">{MARCA.lema}</p>}
        </div>
        <div className="text-right">
          <p className="font-heading text-xl">Pedido #{pedido.id}</p>
          <p className="text-sm">{formatoFecha(pedido.fecha_pedido, 'larga')}</p>
        </div>
      </header>
      <dl className="mb-6 grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="font-semibold">Cliente</dt>
          <dd>{pedido.cliente}</dd>
        </div>
        <div>
          <dt className="font-semibold">Entrega</dt>
          <dd>{pedido.fecha_solicitada ? formatoFecha(pedido.fecha_solicitada, 'larga') : 'Por definir'}</dd>
        </div>
        <div>
          <dt className="font-semibold">Estado</dt>
          <dd>{nombreEstado}</dd>
        </div>
      </dl>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-black/30 text-left">
            <th className="py-2">Producto</th>
            <th className="py-2 text-right">Cantidad</th>
            <th className="py-2 text-right">Precio</th>
            <th className="py-2 text-right">Subtotal</th>
          </tr>
        </thead>
        <tbody>
          {pedido.lineas.map((l) => (
            <tr key={l.id} className="border-b border-black/10">
              <td className="py-2">
                {l.producto} · {l.presentacion}
              </td>
              <td className="py-2 text-right">{formatoNumero(l.cantidad)}</td>
              <td className="py-2 text-right">{l.precio_unitario === null ? 'Por confirmar' : formatoPesos(l.precio_unitario)}</td>
              <td className="py-2 text-right">{l.precio_unitario === null ? '—' : formatoPesos(l.precio_unitario * l.cantidad)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {d.descuento > 0 && (
            <>
              <tr>
                <td colSpan={3} className="pt-3 text-right">
                  Subtotal
                </td>
                <td className="pt-3 text-right">{formatoPesos(d.subtotal)}</td>
              </tr>
              <tr>
                <td colSpan={3} className="pt-1 text-right">
                  {d.etiqueta}
                </td>
                <td className="pt-1 text-right">{formatoPesos(-d.descuento)}</td>
              </tr>
            </>
          )}
          <tr>
            <td colSpan={3} className="pt-3 text-right font-semibold">
              Total
            </td>
            <td className="pt-3 text-right font-semibold">{formatoPesos(pedido.total)}</td>
          </tr>
        </tfoot>
      </table>
      {pedido.precio_pendiente && <p className="mt-2 text-sm">Algunos productos tienen el precio por confirmar.</p>}
      {pedido.notas && (
        <p className="mt-6 text-sm">
          <span className="font-semibold">Notas: </span>
          {pedido.notas}
        </p>
      )}
    </section>
  )
}
