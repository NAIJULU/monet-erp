import { ExternalLink, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { CampoComprobante } from '@/components/CampoComprobante'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { mensajeError } from '@/lib/errores'
import type { MovimientoFinanciero } from '@/lib/finanzas'
import { formatoFecha, formatoFechaHora, formatoPesos } from '@/lib/formato'
import { enlaceComprobante, useAdjuntarComprobante, useEliminarMovimientoFinanciero } from '@/lib/queries/finanzas'
import { cn } from '@/lib/utils'

export function DetalleMovimiento({
  movimiento,
  alCerrar,
  alEditar,
  puedeEditar,
  puedeEliminar,
}: {
  movimiento: MovimientoFinanciero | null
  alCerrar: () => void
  alEditar: (m: MovimientoFinanciero) => void
  puedeEditar: boolean
  puedeEliminar: boolean
}) {
  const adjuntar = useAdjuntarComprobante()
  const eliminar = useEliminarMovimientoFinanciero()
  const [archivo, setArchivo] = useState<File | null>(null)
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null)
  const [borrando, setBorrando] = useState(false)
  const [abriendo, setAbriendo] = useState(false)
  const m = movimiento

  const verComprobante = async () => {
    if (!m?.comprobante_path) return
    // Se abre la pestaña antes de pedir el enlace para que el navegador no la bloquee.
    const ventana = window.open('', '_blank')
    setAbriendo(true)
    try {
      const url = await enlaceComprobante(m.comprobante_path)
      if (ventana) ventana.location.href = url
      else window.location.href = url
    } catch (e) {
      ventana?.close()
      toast.error(`No se pudo abrir el comprobante. ${mensajeError(e)}`)
    } finally {
      setAbriendo(false)
    }
  }

  return (
    <>
      <HojaFormulario
        abierta={m !== null}
        alCambiar={(v) => {
          if (!v) {
            setArchivo(null)
            setErrorArchivo(null)
            adjuntar.reset()
            alCerrar()
          }
        }}
        titulo={m ? m.concepto : ''}
        descripcion={m ? `${m.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'} del ${formatoFecha(m.fecha, 'larga')}` : undefined}
      >
        {m && (
          <div className="flex flex-col gap-4">
            <p className={cn('font-heading text-3xl font-semibold tabular-nums', m.tipo === 'ingreso' ? 'text-success' : 'text-destructive')}>
              {m.tipo === 'ingreso' ? '+' : '−'}
              {formatoPesos(m.valor)}
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Categoría</dt>
              <dd>{m.categoria ?? 'Sin categoría'}</dd>
              <dt className="text-muted-foreground">Método de pago</dt>
              <dd>{m.metodo_pago ?? 'Sin definir'}</dd>
              {m.pedido_id && (
                <>
                  <dt className="text-muted-foreground">Pedido</dt>
                  <dd>
                    <Link to={`/pedidos/${m.pedido_id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                      Pedido #{m.pedido_id}
                    </Link>
                  </dd>
                </>
              )}
              {m.evento_id && (
                <>
                  <dt className="text-muted-foreground">Evento</dt>
                  <dd>Evento #{m.evento_id}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Registrado</dt>
              <dd>{formatoFechaHora(m.creado_en)}</dd>
            </dl>

            <div className="rounded-xl border border-border p-3">
              <p className="mb-2 text-sm font-semibold">Comprobante</p>
              {m.comprobante_path ? (
                <Button variant="outline" onClick={verComprobante} disabled={abriendo}>
                  <ExternalLink data-icon="inline-start" />
                  {abriendo ? 'Abriendo…' : 'Ver comprobante'}
                </Button>
              ) : (
                <p className="mb-2 text-sm text-muted-foreground">Sin comprobante.</p>
              )}
              {puedeEditar && (
                <div className="mt-3 flex flex-col gap-2">
                  <CampoComprobante
                    archivo={archivo}
                    alCambiar={setArchivo}
                    alError={setErrorArchivo}
                    etiqueta={m.comprobante_path ? 'Reemplazar comprobante' : 'Adjuntar comprobante'}
                  />
                  {errorArchivo && <p className="text-sm text-destructive">{errorArchivo}</p>}
                  {adjuntar.isError && (
                    <Alert variant="destructive">
                      <AlertDescription>No se subió. {mensajeError(adjuntar.error)}</AlertDescription>
                    </Alert>
                  )}
                  {archivo && (
                    <Button
                      disabled={adjuntar.isPending}
                      onClick={() =>
                        adjuntar.mutate(
                          { id: m.id, archivo },
                          {
                            onSuccess: () => {
                              toast.success('Comprobante guardado.')
                              setArchivo(null)
                              alCerrar()
                            },
                          },
                        )
                      }
                    >
                      {adjuntar.isPending ? 'Subiendo…' : 'Subir comprobante'}
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {puedeEditar && (
                <Button variant="outline" onClick={() => alEditar(m)}>
                  <Pencil data-icon="inline-start" />
                  Editar
                </Button>
              )}
              {puedeEliminar && (
                <Button variant="ghost" className="text-destructive" onClick={() => setBorrando(true)}>
                  <Trash2 data-icon="inline-start" />
                  Eliminar
                </Button>
              )}
            </div>
          </div>
        )}
      </HojaFormulario>
      {m && (
        <ConfirmarAccion
          abierta={borrando}
          alCambiar={(v) => {
            setBorrando(v)
            if (!v) eliminar.reset()
          }}
          titulo={`¿Eliminar este ${m.tipo}?`}
          descripcion={
            <>
              <strong>{m.concepto}</strong> por {formatoPesos(m.valor)} del {formatoFecha(m.fecha)} dejará de contar en los
              totales e informes. Esta acción no se puede deshacer.
            </>
          }
          textoConfirmar="Eliminar"
          peligrosa
          pendiente={eliminar.isPending}
          error={eliminar.isError ? mensajeError(eliminar.error) : null}
          alConfirmar={() =>
            eliminar.mutate(m.id, {
              onSuccess: () => {
                toast.success('Registro eliminado.')
                setBorrando(false)
                alCerrar()
              },
            })
          }
        />
      )}
    </>
  )
}
