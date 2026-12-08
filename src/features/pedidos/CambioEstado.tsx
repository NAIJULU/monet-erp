import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { mensajeError } from '@/lib/errores'
import { fechaBogota } from '@/lib/ferias'
import { formatoFecha, hoyBogota } from '@/lib/formato'
import { useEstadosPedido } from '@/lib/queries/clientes'
import { useCambiarEstado } from '@/lib/queries/pedidos'
import type { EstadoPedido, Pedido } from '@/lib/tipos'

export function CambioEstado({ pedido }: { pedido: Pedido }) {
  const estados = useEstadosPedido()
  const cambiar = useCambiarEstado()
  const [destino, setDestino] = useState<EstadoPedido | null>(null)
  const [nota, setNota] = useState('')
  const hoy = hoyBogota()
  const [fecha, setFecha] = useState(hoy)
  const fechaPedido = fechaBogota(pedido.fecha_pedido)
  const otroDia = fecha !== '' && fecha !== hoy

  const activos = (estados.data ?? []).filter((e) => e.activo)
  const actual = activos.find((e) => e.codigo === pedido.estado)
  const siguiente = actual && !actual.es_final ? activos.find((e) => e.orden > actual.orden && !e.es_final) ??
    activos.find((e) => e.orden > actual.orden && e.color !== 'danger') : undefined
  const otros = activos.filter((e) => e.codigo !== pedido.estado && e.codigo !== siguiente?.codigo)
  const esCancelacion = destino?.color === 'danger'

  const abrir = (e: EstadoPedido) => {
    setNota('')
    setFecha(hoy)
    cambiar.reset()
    setDestino(e)
  }

  return (
    <div className="flex flex-wrap gap-2">
      {siguiente && (
        <Button onClick={() => abrir(siguiente)}>Marcar como {siguiente.nombre.toLowerCase()}</Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            {siguiente ? 'Otro estado' : 'Cambiar estado'}
            <ChevronDown data-icon="inline-end" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>Pasar a…</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {otros.map((e) => (
            <DropdownMenuItem
              key={e.codigo}
              className={e.color === 'danger' ? 'text-destructive' : undefined}
              onSelect={() => abrir(e)}
            >
              {e.nombre}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmarAccion
        abierta={destino !== null}
        alCambiar={(v) => !v && setDestino(null)}
        titulo={esCancelacion ? `¿Cancelar el pedido #${pedido.id}?` : `¿Pasar a ${destino?.nombre.toLowerCase()}?`}
        textoConfirmar={esCancelacion ? 'Cancelar pedido' : `Marcar como ${destino?.nombre.toLowerCase()}`}
        peligrosa={esCancelacion}
        pendiente={cambiar.isPending}
        error={cambiar.isError ? mensajeError(cambiar.error) : null}
        alConfirmar={() => {
          if (!destino) return
          if (esCancelacion && !nota.trim()) return toast.error('Escribe el motivo de la cancelación.')
          if (!fecha) return toast.error('Elige la fecha del cambio.')
          if (fecha > hoy) return toast.error('La fecha del cambio no puede ser futura.')
          if (fecha < fechaPedido) return toast.error(`La fecha no puede ser anterior a la del pedido (${formatoFecha(fechaPedido)}).`)
          cambiar.mutate(
            { pedidoId: pedido.id, estado: destino.codigo, nota: nota.trim() || null, fecha: otroDia ? fecha : null },
            {
              onSuccess: () => {
                toast.success(`Pedido #${pedido.id}: ${destino.nombre.toLowerCase()}.`)
                setDestino(null)
              },
            },
          )
        }}
        descripcion={
          <div className="flex flex-col gap-3">
            <p>
              El pedido de <strong>{pedido.cliente}</strong> pasará de <strong>{actual?.nombre ?? pedido.estado}</strong> a{' '}
              <strong>{destino?.nombre}</strong>.
            </p>
            {destino?.es_final && <p>Después ya no se podrán cambiar sus productos ni precios.</p>}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="fecha-estado" className="text-foreground">
                Fecha del cambio
              </Label>
              <Input
                id="fecha-estado"
                type="date"
                className="text-foreground"
                min={fechaPedido}
                max={hoy}
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
              />
              <p className="text-xs">
                {otroDia
                  ? `Quedará registrado el ${formatoFecha(fecha, 'larga')}; los informes y el inventario usan esa fecha.`
                  : 'Cámbiala si pasó un día anterior.'}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="nota-estado" className="text-foreground">
                {esCancelacion ? 'Motivo (obligatorio)' : 'Nota (opcional)'}
              </Label>
              <Textarea id="nota-estado" rows={2} value={nota} onChange={(e) => setNota(e.target.value)} />
              <p className="text-xs">Queda en el historial del pedido; el cliente puede verla en su portal.</p>
            </div>
          </div>
        }
      />
    </div>
  )
}
