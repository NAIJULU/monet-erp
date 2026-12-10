import { FileCheck2, Inbox, Mail, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Button } from '@/components/ui/button'
import { avisoProveedorNuevo, motivoParaMostrar, sePuedeRevisar, type FacturaRecibida } from '@/lib/correo'
import { mensajeError } from '@/lib/errores'
import { formatoCosto, formatoFecha, formatoFechaHora } from '@/lib/formato'
import { useBandeja, useDescartarRecibida, type VistaBandeja } from '@/lib/queries/correo'
import { DialogoAnular } from './DialogoAnular'

const VACIA: Record<VistaBandeja, { titulo: string; descripcion: string }> = {
  por_confirmar: {
    titulo: 'No hay facturas por confirmar',
    descripcion: 'Las facturas que los proveedores mandan al correo del RUT llegan aquí solas, ya leídas. Solo hay que revisarlas y guardarlas.',
  },
  rechazadas: {
    titulo: 'Ninguna factura rechazada',
    descripcion: 'Aquí quedan las que llegan repetidas, a nombre de otro o que no se pudieron leer, con el motivo.',
  },
  otros_correos: {
    titulo: 'Ningún otro correo',
    descripcion: 'Los correos que llegan sin factura (por ejemplo, el código para confirmar el reenvío en Gmail) se ven aquí.',
  },
}

/** La bandeja de facturas que llegaron por correo (fase 11). */
export function BandejaCorreo({ vista, registra }: { vista: VistaBandeja; registra: boolean }) {
  const bandeja = useBandeja(vista)
  const descartar = useDescartarRecibida()
  const [porDescartar, setPorDescartar] = useState<FacturaRecibida | null>(null)

  if (bandeja.isPending) return <ListaCargando />
  if (bandeja.isError) return <ErrorCarga error={bandeja.error} alReintentar={() => bandeja.refetch()} />
  if (bandeja.data.length === 0) {
    return <EstadoVacio icono={vista === 'otros_correos' ? Mail : Inbox} titulo={VACIA[vista].titulo} descripcion={VACIA[vista].descripcion} />
  }

  return (
    <>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card" aria-label={vista === 'otros_correos' ? 'Otros correos' : 'Facturas recibidas'}>
        {bandeja.data.map((f) => (
          <li key={f.id} className="flex flex-col gap-2 px-4 py-3">
            {vista === 'otros_correos' ? <Correo f={f} /> : <Factura f={f} />}
            {registra && (
              <div className="flex flex-wrap gap-2">
                {sePuedeRevisar(f) && (
                  <Button asChild size="sm" variant={f.estado === 'por_confirmar' ? 'default' : 'outline'}>
                    <Link to={`/compras/nueva?recibida=${f.id}`}>
                      <FileCheck2 data-icon="inline-start" />
                      {f.estado === 'por_confirmar' ? 'Revisar' : 'Revisar igual'}
                    </Link>
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    descartar.reset()
                    setPorDescartar(f)
                  }}
                >
                  Descartar
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <DialogoAnular
        abierta={porDescartar !== null}
        alCambiar={(v) => !v && setPorDescartar(null)}
        titulo={porDescartar?.numero ? `¿Descartar la factura ${porDescartar.numero}?` : '¿Descartar este correo?'}
        explicacion="Sale de la bandeja y no entra a las compras. Si después la necesitas, pídele al proveedor que la reenvíe o cárgala a mano."
        pregunta="¿Por qué la sacas de la bandeja?"
        textoFalta="Escribe por qué la sacas."
        textoConfirmar="Descartar"
        peligrosa={false}
        pendiente={descartar.isPending}
        error={descartar.isError ? mensajeError(descartar.error) : null}
        alConfirmar={(motivo) => {
          if (!porDescartar) return
          descartar.mutateAsync({ id: porDescartar.id, motivo }).then(
            () => setPorDescartar(null),
            () => {},
          )
        }}
      />
    </>
  )
}

function Factura({ f }: { f: FacturaRecibida }) {
  const motivo = motivoParaMostrar(f)
  const nuevo = avisoProveedorNuevo(f)
  const titulo = f.emisor_nombre ?? f.remitente ?? 'Correo sin remitente'
  return (
    <div className="flex items-start gap-3">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{titulo}</span>
        <span className="block text-sm text-muted-foreground">
          {[f.numero && `Factura ${f.numero}`, f.fecha && formatoFecha(f.fecha), `llegó ${formatoFechaHora(f.recibido_en)}`].filter(Boolean).join(' · ')}
        </span>
        {f.remitente && f.remitente !== titulo && <span className="block truncate text-sm text-muted-foreground">La envió {f.remitente}</span>}
        {nuevo && (
          <span className="flex items-start gap-1 text-sm text-warning">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{nuevo}</span>
          </span>
        )}
        {motivo && (
          <span className={`flex items-start gap-1 text-sm ${f.estado === 'rechazada' ? 'text-destructive' : 'text-warning'}`}>
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {motivo}
              {f.compra_id !== null && (
                <>
                  {' '}
                  <Link to={`/compras/${f.compra_id}`} className="font-medium underline">
                    Ver la compra
                  </Link>
                </>
              )}
            </span>
          </span>
        )}
      </span>
      {f.total !== null && <span className="shrink-0 font-semibold tabular-nums">{formatoCosto(f.total)}</span>}
    </div>
  )
}

function Correo({ f }: { f: FacturaRecibida }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="block truncate font-medium">{f.asunto ?? '(Sin asunto)'}</span>
      <span className="block truncate text-sm text-muted-foreground">
        {[f.remitente, `llegó ${formatoFechaHora(f.recibido_en)}`].filter(Boolean).join(' · ')}
      </span>
      {f.fragmento && <p className="rounded-lg bg-muted/50 p-2 text-sm whitespace-pre-line">{f.fragmento}</p>}
      {f.detalle && <span className="text-sm text-muted-foreground">{f.detalle}</span>}
    </div>
  )
}
