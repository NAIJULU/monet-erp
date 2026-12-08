import { ArrowLeft, Copy, ExternalLink, HandCoins, SearchX, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { CampoComprobante } from '@/components/CampoComprobante'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { usePerfil } from '@/lib/auth'
import { NOMBRE_SOPORTE, precioEnUnidad, textoPrecio, unidadDePrecio, type PagoCompra } from '@/lib/compras'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoFechaHora, formatoPesos } from '@/lib/formato'
import { formatoCantidad } from '@/lib/inventario'
import { editaContabilidad, tienePermiso, veContabilidad } from '@/lib/permisos'
import { useAdjuntarSoporteCompra, useAnularCompra, useAnularPagoCompra, useCompra } from '@/lib/queries/compras'
import { enlaceComprobante } from '@/lib/queries/finanzas'
import { DialogoAnular } from './DialogoAnular'
import { FormularioPagoCompra } from './FormularioPagoCompra'
import { InsigniaPago } from './InsigniaPago'

/** Una compra: lo comprado, lo pagado, lo que se debe y su soporte. */
export function DetalleCompra() {
  const { compraId } = useParams()
  const id = Number(compraId)
  const perfil = usePerfil()
  const compra = useCompra(Number.isFinite(id) ? id : null)
  const adjuntar = useAdjuntarSoporteCompra()
  const anular = useAnularCompra()
  const anularPago = useAnularPagoCompra()
  const [archivo, setArchivo] = useState<File | null>(null)
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null)
  const [abriendo, setAbriendo] = useState(false)
  const [pagando, setPagando] = useState(false)
  const [anulando, setAnulando] = useState(false)
  const [pagoAAnular, setPagoAAnular] = useState<PagoCompra | null>(null)

  const registra = tienePermiso(perfil.data, 'compras')
  const puedeAnular = editaContabilidad(perfil.data)
  const veLibros = veContabilidad(perfil.data)

  const volver = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
      <Link to="/compras">
        <ArrowLeft data-icon="inline-start" />
        Compras
      </Link>
    </Button>
  )

  if (compra.isPending) return <ListaCargando />
  if (compra.isError) {
    return (
      <>
        {volver}
        <ErrorCarga error={compra.error} alReintentar={() => compra.refetch()} />
      </>
    )
  }
  const c = compra.data
  if (!c) {
    return (
      <>
        {volver}
        <EstadoVacio icono={SearchX} titulo="Esta compra no existe" descripcion="Puede que el enlace esté mal escrito." />
      </>
    )
  }
  const anulada = c.estado === 'anulada'

  const verSoporte = async () => {
    if (!c.soporte_path) return
    // Se abre la pestaña antes de pedir el enlace para que el navegador no la bloquee.
    const ventana = window.open('', '_blank')
    setAbriendo(true)
    try {
      const url = await enlaceComprobante(c.soporte_path)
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
      {volver}
      <EncabezadoPagina
        titulo={`Compra #${c.id}`}
        descripcion={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{c.proveedor}</span>
            <span>· {formatoFecha(c.fecha, 'larga')}</span>
            <InsigniaPago compra={c} />
            {veLibros && c.comprobante && <Badge variant="outline">{c.comprobante}</Badge>}
            {c.por_contabilizar && !anulada && <Badge variant="warning">Por contabilizar</Badge>}
          </span>
        }
      />

      {anulada && (
        <Alert className="mb-4" variant="destructive">
          <AlertDescription>
            Compra anulada{c.anulada_en ? ` el ${formatoFechaHora(c.anulada_en)}` : ''}. Motivo: {c.motivo_anulacion ?? 'sin motivo'}. Lo que
            había entrado al inventario se sacó.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Lo comprado</CardTitle>
              <CardDescription>
                {NOMBRE_SOPORTE[c.tipo_soporte]}
                {c.numero_soporte ? ` · ${c.numero_soporte}` : ''}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-border" aria-label="Lo comprado">
                {c.lineas.map((l) => {
                  const u = l.unidad_base ? unidadDePrecio(l.unidad_base) : null
                  const precio = textoPrecio(precioEnUnidad(l.costo_unitario, l.unidad_base, u), u)
                  return (
                    <li key={l.id} className="flex items-start justify-between gap-3 py-2.5">
                      <span className="min-w-0">
                        <span className="block font-medium">{l.nombre}</span>
                        <span className="block text-sm text-muted-foreground">
                          {l.destino === 'insumo'
                            ? [formatoCantidad(l.cantidad, l.unidad), precio].filter(Boolean).join(' · ')
                            : (l.descripcion ?? 'Gasto')}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums">{formatoPesos(l.valor)}</span>
                    </li>
                  )
                })}
              </ul>
              <p className="mt-2 flex items-baseline justify-between border-t border-border pt-3 text-lg font-semibold">
                <span>Total</span>
                <span className="tabular-nums">{formatoPesos(c.total)}</span>
              </p>
              {c.nota && <p className="mt-2 text-sm text-muted-foreground">Nota: {c.nota}</p>}
              <p className="mt-2 text-sm text-muted-foreground">
                Registrada {formatoFechaHora(c.creado_en)}
                {c.registrada_por ? ` por ${c.registrada_por}` : ''}.
              </p>
            </CardContent>
          </Card>

          {registra && (
            <Button asChild variant="outline" className="self-start">
              <Link to={`/compras/nueva?base=${c.id}`}>
                <Copy data-icon="inline-start" />
                Usar como base de una compra nueva
              </Link>
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Pagos</CardTitle>
              <CardDescription>
                {anulada ? (
                  'La compra está anulada.'
                ) : c.saldo > 0 ? (
                  <span className="font-semibold text-foreground">Por pagar: {formatoPesos(c.saldo)}</span>
                ) : (
                  'Pagada por completo.'
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {c.pagos.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todavía no se ha pagado nada.</p>
              ) : (
                <ul className="divide-y divide-border" aria-label="Pagos">
                  {c.pagos.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                      <span className="min-w-0">
                        <span className={p.estado === 'anulado' ? 'block font-medium line-through' : 'block font-medium'}>
                          {formatoPesos(p.valor)} · {p.metodo}
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          {[
                            formatoFecha(p.fecha),
                            veLibros ? p.comprobante : null,
                            p.nota,
                            p.estado === 'anulado' ? `Anulado: ${p.motivo_anulacion ?? 'sin motivo'}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      {puedeAnular && p.estado === 'registrado' && !anulada && (
                        <Button variant="ghost" size="icon-sm" aria-label={`Anular pago de ${formatoPesos(p.valor)}`} onClick={() => setPagoAAnular(p)}>
                          <Trash2 />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {registra && !anulada && c.saldo > 0 && (
                <Button className="self-start" onClick={() => setPagando(true)}>
                  <HandCoins data-icon="inline-start" />
                  Registrar pago
                </Button>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Soporte</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {c.soporte_path ? (
                <Button variant="outline" className="self-start" onClick={verSoporte} disabled={abriendo}>
                  <ExternalLink data-icon="inline-start" />
                  {abriendo ? 'Abriendo…' : 'Ver soporte'}
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">Sin foto del soporte.</p>
              )}
              {registra && !anulada && (
                <>
                  <CampoComprobante
                    archivo={archivo}
                    alCambiar={setArchivo}
                    alError={setErrorArchivo}
                    etiqueta={c.soporte_path ? 'Reemplazar soporte' : 'Adjuntar foto del soporte'}
                  />
                  {errorArchivo && <p className="text-sm text-destructive">{errorArchivo}</p>}
                  {adjuntar.isError && (
                    <Alert variant="destructive">
                      <AlertDescription>No se subió. {mensajeError(adjuntar.error)}</AlertDescription>
                    </Alert>
                  )}
                  {archivo && (
                    <Button
                      className="self-start"
                      disabled={adjuntar.isPending}
                      onClick={() =>
                        adjuntar.mutate(
                          { id: c.id, archivo },
                          {
                            onSuccess: () => {
                              toast.success('Soporte guardado.')
                              setArchivo(null)
                            },
                          },
                        )
                      }
                    >
                      {adjuntar.isPending ? 'Subiendo…' : 'Subir soporte'}
                    </Button>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {puedeAnular && !anulada && (
            <Button variant="outline" className="self-start text-destructive" onClick={() => setAnulando(true)}>
              <Trash2 data-icon="inline-start" />
              Anular compra
            </Button>
          )}
        </div>
      </div>

      <FormularioPagoCompra abierta={pagando} alCambiar={setPagando} compra={c} />

      <DialogoAnular
        abierta={anulando}
        alCambiar={(v) => {
          if (!v) {
            setAnulando(false)
            anular.reset()
          }
        }}
        titulo="¿Anular esta compra?"
        explicacion={
          <>
            Lo comprado sale del inventario{c.pagado > 0 ? ` y los ${formatoPesos(c.pagado)} pagados vuelven a la caja o al banco` : ''}. Si ya se
            usó parte de lo comprado, la existencia puede quedar en negativo. No se puede deshacer; para corregirla, registra la compra de nuevo.
          </>
        }
        pendiente={anular.isPending}
        error={anular.isError ? mensajeError(anular.error) : null}
        alConfirmar={(motivo) =>
          anular.mutate(
            { id: c.id, motivo },
            {
              onSuccess: (r) => {
                if (r.enNegativo.length > 0) {
                  toast.warning(`Compra anulada. Quedaron en negativo: ${r.enNegativo.join(', ')}. Revisa el inventario.`, { duration: 12000 })
                } else {
                  toast.success('Compra anulada.')
                }
                setAnulando(false)
              },
            },
          )
        }
      />
      <DialogoAnular
        abierta={pagoAAnular !== null}
        alCambiar={(v) => {
          if (!v) {
            setPagoAAnular(null)
            anularPago.reset()
          }
        }}
        titulo="¿Anular este pago?"
        explicacion={
          pagoAAnular
            ? `${formatoPesos(pagoAAnular.valor)} vuelven a aparecer como por pagar a ${c.proveedor} y regresan a la caja o al banco.`
            : ''
        }
        pendiente={anularPago.isPending}
        error={anularPago.isError ? mensajeError(anularPago.error) : null}
        alConfirmar={(motivo) =>
          pagoAAnular &&
          anularPago.mutate(
            { pagoId: pagoAAnular.id, motivo },
            {
              onSuccess: () => {
                toast.success('Pago anulado.')
                setPagoAAnular(null)
              },
            },
          )
        }
      />
    </>
  )
}
