import { MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useResaltarNuevas } from '@/hooks/use-resaltar-nuevas'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { mensajeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import { totalVenta, type VentaEvento } from '@/lib/ferias'
import { formatoFechaHora, formatoPesos } from '@/lib/formato'
import { descartar, reintentar } from '@/lib/offline/cola'
import type { ProductoEvento } from '@/lib/offline/db'
import { avisarCola } from '@/lib/offline/useSincronizacion'
import { useAnularVenta } from '@/lib/queries/ferias'
import { EstadoEnvio, estadoGrupo } from './EstadoEnvio'

interface Cobro {
  clave: string
  ventas: VentaEvento[]
  total: number
  descuento: number
  vendido_en: string
  metodo_pago_id: number | null
}

/** Cobros del evento con su estado de envío y acciones según el estado. */
export function VentasEvento({
  ventas,
  productos,
  metodos,
  admin,
}: {
  ventas: VentaEvento[]
  productos: ProductoEvento[]
  metodos: { id: number; nombre: string }[]
  admin: boolean
}) {
  const anular = useAnularVenta()
  const [confirmar, setConfirmar] = useState<{ tipo: 'descartar' | 'anular'; cobro: Cobro } | null>(null)

  const cobros = Object.values(
    ventas.reduce<Record<string, Cobro>>((acc, v) => {
      const clave = v.grupo ?? v.client_uuid
      const c = (acc[clave] ??= { clave, ventas: [], total: 0, descuento: 0, vendido_en: v.vendido_en, metodo_pago_id: v.metodo_pago_id })
      c.ventas.push(v)
      c.total += totalVenta(v)
      c.descuento += v.descuento ?? 0
      return acc
    }, {}),
  ).sort((a, b) => b.vendido_en.localeCompare(a.vendido_en))

  const nuevas = useResaltarNuevas(cobros.map((c) => c.clave))
  const nombre = (id: number) => productos.find((p) => p.presentacion_id === id)?.producto ?? `Producto ${id}`
  const metodo = (id: number | null) => metodos.find((m) => m.id === id)?.nombre ?? 'Sin método'

  if (cobros.length === 0) return <p className="text-sm text-muted-foreground">Aún no hay ventas en este evento.</p>

  return (
    <>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {cobros.map((c) => {
          const estado = estadoGrupo(c.ventas.map((v) => v.estado))
          const error = c.ventas.find((v) => v.error)?.error
          return (
            <li key={c.clave} className={cn('flex flex-col gap-2 px-3 py-3', nuevas.has(c.clave) && 'fila-nueva')}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {[...c.ventas]
                      .sort((a, b) => a.presentacion_id - b.presentacion_id)
                      .map((v) => `${v.cantidad} ${nombre(v.presentacion_id)}`)
                      .join(' + ')}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {formatoFechaHora(c.vendido_en)} · {metodo(c.metodo_pago_id)}
                    {c.descuento > 0 && ` · descuento ${formatoPesos(c.descuento)}`}
                  </p>
                  <EstadoEnvio estado={estado} />
                </div>
                <div className="flex items-center gap-1">
                  <span className={estado === 'error' ? 'font-semibold text-muted-foreground line-through tabular-nums' : 'font-semibold tabular-nums'}>
                    {formatoPesos(c.total)}
                  </span>
                  {/* Anular es raro y destructivo: va en el menú de la fila, no como botón a la vista. */}
                  {estado === 'guardada' && admin && (
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="-my-2 -mr-2 text-muted-foreground" aria-label={`Opciones de la venta de ${formatoPesos(c.total)}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem variant="destructive" onSelect={() => setConfirmar({ tipo: 'anular', cobro: c })}>
                          Anular venta
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>
              {estado === 'error' && (
                <div className="flex flex-col gap-2 rounded-lg bg-danger-soft/60 p-2 text-sm">
                  <p className="text-destructive">{error}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await Promise.all(c.ventas.map((v) => reintentar(v.client_uuid)))
                        avisarCola()
                      }}
                    >
                      <RotateCcw data-icon="inline-start" />
                      Reintentar
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmar({ tipo: 'descartar', cobro: c })}>
                      <Trash2 data-icon="inline-start" />
                      Descartar
                    </Button>
                  </div>
                </div>
              )}
              {estado === 'pendiente' && (
                <Button size="sm" variant="ghost" className="self-start text-muted-foreground" onClick={() => setConfirmar({ tipo: 'descartar', cobro: c })}>
                  Deshacer esta venta
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      <ConfirmarAccion
        abierta={confirmar !== null}
        alCambiar={(v) => {
          if (!v) {
            setConfirmar(null)
            anular.reset()
          }
        }}
        titulo={confirmar?.tipo === 'anular' ? '¿Anular esta venta?' : '¿Quitar esta venta del dispositivo?'}
        descripcion={
          confirmar?.tipo === 'anular'
            ? `Se borra del registro (${formatoPesos(confirmar.cobro.total)}) y las unidades vuelven al inventario.`
            : `Esta venta (${formatoPesos(confirmar?.cobro.total ?? 0)}) no ha llegado al servidor. Si la quitas, no quedará registrada en ninguna parte.`
        }
        textoConfirmar={confirmar?.tipo === 'anular' ? 'Anular venta' : 'Quitar venta'}
        peligrosa
        pendiente={anular.isPending}
        error={anular.isError ? mensajeError(anular.error) : null}
        alConfirmar={async () => {
          if (!confirmar) return
          if (confirmar.tipo === 'descartar') {
            await Promise.all(confirmar.cobro.ventas.map((v) => descartar(v.client_uuid)))
            toast.success('Venta quitada del dispositivo.')
            setConfirmar(null)
          } else {
            anular.mutate(
              confirmar.cobro.ventas.map((v) => v.id!).filter(Boolean),
              { onSuccess: () => (toast.success('Venta anulada.'), setConfirmar(null)) },
            )
          }
        }}
      />
    </>
  )
}
