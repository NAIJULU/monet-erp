import { ArrowLeft, SearchX } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { DetalleLineas } from '@/components/pedidos/DetalleLineas'
import { HistorialPedido } from '@/components/pedidos/HistorialPedido'
import { InsigniaEstadoPedido } from '@/components/pedidos/InsigniaEstadoPedido'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { mensajeError } from '@/lib/errores'
import { formatoFecha } from '@/lib/formato'
import { useCambiarEstado, usePedido } from '@/lib/queries/pedidos'
import { MARCA } from '@/lib/marca'

export function PortalDetalle() {
  const { pedidoId } = useParams()
  const pedido = usePedido(Number(pedidoId))
  const cancelar = useCambiarEstado()
  const [cancelando, setCancelando] = useState(false)
  const [motivo, setMotivo] = useState('')

  if (pedido.isPending) return <ListaCargando />
  if (pedido.isError) return <ErrorCarga error={pedido.error} alReintentar={() => pedido.refetch()} />
  const p = pedido.data
  if (!p) {
    return (
      <EstadoVacio
        icono={SearchX}
        titulo="No encontramos este pedido"
        accion={
          <Button asChild>
            <Link to="/portal">Mis pedidos</Link>
          </Button>
        }
      />
    )
  }
  const puedeCancelar = p.estado === 'recibido' && p.origen === 'portal'

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/portal">
          <ArrowLeft data-icon="inline-start" />
          Mis pedidos
        </Link>
      </Button>
      <EncabezadoPagina
        titulo={`Pedido #${p.id}`}
        descripcion={
          <span className="flex flex-wrap items-center gap-2">
            <InsigniaEstadoPedido codigo={p.estado} />
            {p.fecha_solicitada ? `Para el ${formatoFecha(p.fecha_solicitada, 'larga')}` : 'Sin fecha de entrega'}
          </span>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Productos</CardTitle>
            </CardHeader>
            <CardContent>
              <DetalleLineas pedido={p} />
              {p.precio_pendiente && (
                <p className="mt-3 text-sm text-muted-foreground">
                  {MARCA.nombre} te confirmará el precio de los productos marcados “por confirmar”.
                </p>
              )}
            </CardContent>
          </Card>
          {p.notas && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Notas</CardTitle>
              </CardHeader>
              <CardContent className="text-sm whitespace-pre-wrap">{p.notas}</CardContent>
            </Card>
          )}
          {puedeCancelar && (
            <Button
              variant="outline"
              className="self-start text-destructive"
              onClick={() => {
                setMotivo('')
                cancelar.reset()
                setCancelando(true)
              }}
            >
              Cancelar pedido
            </Button>
          )}
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Seguimiento</CardTitle>
          </CardHeader>
          <CardContent>
            <HistorialPedido historial={p.historial} />
          </CardContent>
        </Card>
      </div>

      <ConfirmarAccion
        abierta={cancelando}
        alCambiar={setCancelando}
        titulo={`¿Cancelar el pedido #${p.id}?`}
        textoConfirmar="Sí, cancelar"
        peligrosa
        pendiente={cancelar.isPending}
        error={cancelar.isError ? mensajeError(cancelar.error) : null}
        alConfirmar={() =>
          cancelar.mutate(
            { pedidoId: p.id, estado: 'cancelado', nota: motivo.trim() || null },
            {
              onSuccess: () => {
                toast.success(`Pedido #${p.id} cancelado.`)
                setCancelando(false)
              },
            },
          )
        }
        descripcion={
          <div className="flex flex-col gap-3">
            <p>{MARCA.nombre} dejará de prepararlo. Si lo necesitas después, haz un pedido nuevo.</p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="motivo-cancelacion" className="text-foreground">
                Motivo (opcional)
              </Label>
              <Textarea id="motivo-cancelacion" rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </div>
          </div>
        }
      />
    </>
  )
}
