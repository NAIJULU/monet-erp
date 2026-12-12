import { ExternalLink, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { CampoComprobante } from '@/components/CampoComprobante'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { CuentaTesoreria } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoFechaHora, formatoPesos } from '@/lib/formato'
import { enlaceComprobante } from '@/lib/queries/finanzas'
import { useAdjuntarSoporteTraslado, useAnularTraslado, useTraslado } from '@/lib/queries/tesoreria'
import { nombreTraslado } from '@/lib/tesoreria'

/** Ficha de una consignación o traslado: soporte y, para la administración, anular. */
export function DetalleTraslado({
  id,
  alCerrar,
  cuentas,
  usuarioId,
  verSoportes,
  puedeAnular,
}: {
  id: number | null
  alCerrar: () => void
  cuentas: CuentaTesoreria[]
  usuarioId: string | undefined
  /** Administración y contabilidad abren cualquier soporte; los demás, solo los suyos. */
  verSoportes: boolean
  puedeAnular: boolean
}) {
  const traslado = useTraslado(id)
  const adjuntar = useAdjuntarSoporteTraslado()
  const anular = useAnularTraslado()
  const [archivo, setArchivo] = useState<File | null>(null)
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null)
  const [abriendo, setAbriendo] = useState(false)
  const [anulando, setAnulando] = useState(false)
  const t = traslado.data
  const origen = cuentas.find((c) => c.id === t?.origen_id)
  const destino = cuentas.find((c) => c.id === t?.destino_id)
  const esPropio = Boolean(t && usuarioId && t.creado_por === usuarioId)

  const cerrar = () => {
    setArchivo(null)
    setErrorArchivo(null)
    adjuntar.reset()
    alCerrar()
  }

  const verSoporte = async () => {
    if (!t?.soporte_path) return
    // Se abre la pestaña antes de pedir el enlace para que el navegador no la bloquee.
    const ventana = window.open('', '_blank')
    setAbriendo(true)
    try {
      const url = await enlaceComprobante(t.soporte_path)
      if (ventana) ventana.location.href = url
      else window.location.href = url
    } catch (e) {
      ventana?.close()
      toast.error(`No se pudo abrir el soporte. ${mensajeError(e)}`)
    } finally {
      setAbriendo(false)
    }
  }

  return (
    <>
      <HojaFormulario
        abierta={id !== null}
        alCambiar={(v) => !v && cerrar()}
        titulo={t ? nombreTraslado(origen?.tipo, destino?.tipo) : 'Movimiento'}
        descripcion={t ? `Del ${formatoFecha(t.fecha, 'larga')}` : undefined}
      >
        {traslado.isPending ? (
          <ListaCargando filas={2} />
        ) : traslado.isError ? (
          <ErrorCarga error={traslado.error} alReintentar={() => traslado.refetch()} />
        ) : !t ? (
          <p className="text-sm text-muted-foreground">Este movimiento ya no existe.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-3xl font-semibold tracking-tight tabular-nums">{formatoPesos(t.valor)}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Sale de</dt>
              <dd>{origen?.nombre ?? '—'}</dd>
              <dt className="text-muted-foreground">Entra a</dt>
              <dd>{destino?.nombre ?? '—'}</dd>
              {t.nota && (
                <>
                  <dt className="text-muted-foreground">Nota</dt>
                  <dd>{t.nota}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Registrado</dt>
              <dd>{formatoFechaHora(t.creado_en)}</dd>
            </dl>

            <div className="rounded-xl border border-border p-3">
              <p className="mb-2 text-sm font-semibold">Soporte</p>
              {!t.soporte_path ? (
                <p className="mb-2 text-sm text-muted-foreground">Sin soporte.</p>
              ) : verSoportes || esPropio ? (
                <Button variant="outline" onClick={verSoporte} disabled={abriendo}>
                  <ExternalLink data-icon="inline-start" />
                  {abriendo ? 'Abriendo…' : 'Ver soporte'}
                </Button>
              ) : (
                <p className="mb-2 text-sm text-muted-foreground">Tiene soporte. Lo ve quien lo subió y la administración.</p>
              )}
              {(esPropio || puedeAnular) && (
                <div className="mt-3 flex flex-col gap-2">
                  <CampoComprobante
                    archivo={archivo}
                    alCambiar={setArchivo}
                    alError={setErrorArchivo}
                    etiqueta={t.soporte_path ? 'Reemplazar soporte' : 'Adjuntar foto del soporte'}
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
                          { id: t.id, archivo },
                          {
                            onSuccess: () => {
                              toast.success('Soporte guardado.')
                              cerrar()
                            },
                          },
                        )
                      }
                    >
                      {adjuntar.isPending ? 'Subiendo…' : 'Subir soporte'}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {puedeAnular && (
              <Button variant="outline" className="self-start text-destructive" onClick={() => setAnulando(true)}>
                <Trash2 data-icon="inline-start" />
                Anular
              </Button>
            )}
          </div>
        )}
      </HojaFormulario>
      <ConfirmarAccion
        abierta={anulando}
        alCambiar={(v) => {
          if (!v) {
            setAnulando(false)
            anular.reset()
          }
        }}
        titulo="¿Anular este movimiento?"
        descripcion={
          t ? `${formatoPesos(t.valor)} vuelven a ${origen?.nombre ?? 'su origen'} y salen de ${destino?.nombre ?? 'su destino'}. Queda el rastro en contabilidad.` : ''
        }
        textoConfirmar="Anular"
        peligrosa
        pendiente={anular.isPending}
        error={anular.isError ? mensajeError(anular.error) : null}
        alConfirmar={() =>
          t &&
          anular.mutate(t.id, {
            onSuccess: () => {
              toast.success('Movimiento anulado.')
              setAnulando(false)
              cerrar()
            },
          })
        }
      />
    </>
  )
}
