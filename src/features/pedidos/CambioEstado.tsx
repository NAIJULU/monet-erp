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
import { documentoVigente, facturacionAplica, useAjustesFacturacion, useDocumentosDe, useElegirDestinatario } from '@/lib/queries/facturacion'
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

  // Con la facturación encendida, al entregar se elige a nombre de quién va la factura.
  const ajustesFactura = useAjustesFacturacion()
  const documentos = useDocumentosDe('pedido', pedido.id, Boolean(ajustesFactura.data?.activa))
  const elegir = useElegirDestinatario()
  const [facturarA, setFacturarA] = useState<'cliente' | 'consumidor_final' | null>(null)
  const yaEnviada = ['pendiente', 'aceptado'].includes(documentoVigente(documentos.data)?.estado ?? '')
  const pideFactura =
    Boolean(destino?.descuenta_inventario) && pedido.total > 0 && !yaEnviada && fecha !== '' && facturacionAplica(ajustesFactura.data, fecha)

  const abrir = (e: EstadoPedido) => {
    setNota('')
    setFecha(hoy)
    setFacturarA(pedido.facturar_a ?? null)
    cambiar.reset()
    elegir.reset()
    setDestino(e)
  }

  return (
    <div className="flex flex-wrap gap-2">
      {/* Botón dividido: el paso siguiente es la acción principal y la flecha pegada abre los demás estados. */}
      <div className="inline-flex" role="group" aria-label="Estado del pedido">
        {siguiente && (
          <Button className="rounded-r-none" onClick={() => abrir(siguiente)}>
            Marcar como {siguiente.nombre.toLowerCase()}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {siguiente ? (
              <Button size="icon" className="w-11 rounded-l-none border-l border-primary-foreground/25" aria-label="Otro estado">
                <ChevronDown />
              </Button>
            ) : (
              <Button variant="outline">
                Cambiar estado
                <ChevronDown data-icon="inline-end" />
              </Button>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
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
      </div>

      <ConfirmarAccion
        abierta={destino !== null}
        alCambiar={(v) => !v && setDestino(null)}
        titulo={esCancelacion ? `¿Cancelar el pedido #${pedido.id}?` : `¿Pasar a ${destino?.nombre.toLowerCase()}?`}
        textoConfirmar={esCancelacion ? 'Cancelar pedido' : `Marcar como ${destino?.nombre.toLowerCase()}`}
        peligrosa={esCancelacion}
        pendiente={cambiar.isPending || elegir.isPending}
        error={elegir.isError ? mensajeError(elegir.error) : cambiar.isError ? mensajeError(cambiar.error) : null}
        alConfirmar={async () => {
          if (!destino) return
          if (esCancelacion && !nota.trim()) return toast.error('Escribe el motivo de la cancelación.')
          if (!fecha) return toast.error('Elige la fecha del cambio.')
          if (fecha > hoy) return toast.error('La fecha del cambio no puede ser futura.')
          if (fecha < fechaPedido) return toast.error(`La fecha no puede ser anterior a la del pedido (${formatoFecha(fechaPedido)}).`)
          if (pideFactura) {
            if (!facturarA) return toast.error('Elige a nombre de quién va la factura.')
            try {
              await elegir.mutateAsync({ pedidoId: pedido.id, facturarA })
            } catch {
              return
            }
          }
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
            {pideFactura && (
              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1.5 text-sm font-medium text-foreground">¿A nombre de quién va la factura?</legend>
                {(
                  [
                    ['cliente', pedido.cliente],
                    ['consumidor_final', 'Consumidor final'],
                  ] as const
                ).map(([valor, texto]) => (
                  <label
                    key={valor}
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-foreground has-checked:border-primary has-checked:bg-primary/5"
                  >
                    <input
                      type="radio"
                      name="facturar-a"
                      className="size-4 accent-primary"
                      checked={facturarA === valor}
                      onChange={() => setFacturarA(valor)}
                    />
                    {texto}
                  </label>
                ))}
                <p className="text-xs">La factura se pide sola al entregar. Si falla, el pedido queda entregado igual y se vuelve a intentar.</p>
              </fieldset>
            )}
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
