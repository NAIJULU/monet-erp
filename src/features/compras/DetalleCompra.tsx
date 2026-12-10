import { ArrowLeft, Copy, ExternalLink, FileCheck, HandCoins, SearchX, Send, Trash2, UserPen } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { BotonArchivo } from '@/components/BotonArchivo'
import { CampoComprobante } from '@/components/CampoComprobante'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { EstadoDocumento } from '@/components/facturacion/EstadoDocumento'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { usePerfil } from '@/lib/auth'
import { NOMBRE_SOPORTE, precioEnUnidad, textoPrecio, unidadDePrecio, type PagoCompra } from '@/lib/compras'
import { mensajeError } from '@/lib/errores'
import { formatoCosto, formatoFecha, formatoFechaHora, formatoPesos, hoyBogota } from '@/lib/formato'
import { AVISOS_DE_SOPORTE, esPendiente, textoAviso, textoBaseRetencion } from '@/lib/impuestos'
import { formatoCantidad } from '@/lib/inventario'
import { editaContabilidad, tienePermiso, veContabilidad } from '@/lib/permisos'
import {
  useAdjuntarSoporteCompra,
  useAnularCompra,
  useAnularPagoCompra,
  useCompra,
  useMarcarDocumentoSoporte,
  useProveedores,
  useResolverAvisoCompra,
} from '@/lib/queries/compras'
import { documentoVigente, useAjustesFacturacion, useDocumentosDe, usePedirDocumentoSoporte } from '@/lib/queries/facturacion'
import { enlaceComprobante } from '@/lib/queries/finanzas'
import { AvisosCompra } from './AvisosCompra'
import { DialogoAnular } from './DialogoAnular'
import { FormularioPagoCompra } from './FormularioPagoCompra'
import { FormularioProveedor } from './FormularioProveedor'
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
  const marcarSoporte = useMarcarDocumentoSoporte()
  const resolverAviso = useResolverAvisoCompra()
  const [marcando, setMarcando] = useState(false)
  const [numeroSoporte, setNumeroSoporte] = useState('')
  const [avisoARevisar, setAvisoARevisar] = useState<string | null>(null)
  const [completando, setCompletando] = useState(false)
  // Documento soporte electrónico (con la facturación encendida).
  const ajustesFactura = useAjustesFacturacion()
  const documentos = useDocumentosDe('compra', id)
  const pedirSoporte = usePedirDocumentoSoporte()
  const [pidiendo, setPidiendo] = useState(false)
  const [pagoHasta, setPagoHasta] = useState('')

  const registra = tienePermiso(perfil.data, 'compras')
  const proveedores = useProveedores(registra)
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
  const proveedor = proveedores.data?.find((p) => p.id === c.tercero_id)
  const descontadas = c.retenciones.filter((x) => x.descontada)
  const asumidas = c.retenciones.filter((x) => !x.descontada)
  const docSoporte = documentoVigente(documentos.data)
  const soportesAnulados = (documentos.data ?? []).filter((d) => d.anulado_en !== null)
  const puedePedirSoporte =
    puedeAnular && Boolean(ajustesFactura.data?.activa) && (!docSoporte || ['por_solicitar', 'falta_dato', 'rechazado'].includes(docSoporte.estado))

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

      {!anulada && c.avisos.length > 0 && (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle className="text-lg">Para tener en cuenta</CardTitle>
          </CardHeader>
          <CardContent>
            <AvisosCompra
              avisos={c.avisos}
              accion={(a) => {
                const botones = [
                  registra && AVISOS_DE_SOPORTE.includes(a) && a !== 'pendiente_documento_soporte' && proveedor && (
                    <Button key="datos" variant="outline" size="sm" onClick={() => setCompletando(true)}>
                      <UserPen data-icon="inline-start" />
                      Completar datos de {c.proveedor}
                    </Button>
                  ),
                  puedePedirSoporte && a === 'pendiente_documento_soporte' && (
                    <Button
                      key="pedir"
                      size="sm"
                      onClick={() => {
                        setPagoHasta(docSoporte?.pago_hasta ?? '')
                        pedirSoporte.reset()
                        setPidiendo(true)
                      }}
                    >
                      <Send data-icon="inline-start" />
                      {docSoporte ? 'Pedir de nuevo el documento soporte' : 'Pedir documento soporte'}
                    </Button>
                  ),
                  puedeAnular && AVISOS_DE_SOPORTE.includes(a) && (
                    <Button
                      key="soporte"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setNumeroSoporte('')
                        marcarSoporte.reset()
                        setMarcando(true)
                      }}
                    >
                      <FileCheck data-icon="inline-start" />
                      Ya se hizo el documento soporte
                    </Button>
                  ),
                  puedeAnular && esPendiente(a) && !AVISOS_DE_SOPORTE.includes(a) && (
                    <Button key="revisado" variant="outline" size="sm" onClick={() => setAvisoARevisar(a)}>
                      Dar por revisado
                    </Button>
                  ),
                ].filter(Boolean)
                return botones.length > 0 ? <div className="flex flex-wrap gap-2">{botones}</div> : null
              }}
            />
          </CardContent>
        </Card>
      )}

      {(docSoporte || soportesAnulados.length > 0) && (
        <Card className="mb-4" data-tarjeta="documento-soporte">
          <CardHeader>
            <CardTitle className="text-lg">Documento soporte electrónico</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {docSoporte && <EstadoDocumento doc={docSoporte} puedeReintentar={puedeAnular} />}
            {soportesAnulados.map((d) => (
              <EstadoDocumento key={d.id} doc={d} />
            ))}
          </CardContent>
        </Card>
      )}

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
                            : l.destino === 'activo'
                              ? 'Equipo'
                              : (l.descripcion ?? 'Gasto')}
                        </span>
                      </span>
                      <span className="shrink-0 text-right font-semibold tabular-nums">
                        {formatoCosto(l.valor)}
                        {c.cufe && l.iva > 0 && <span className="block text-xs font-normal text-muted-foreground">IVA {formatoCosto(l.iva)}</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
              <p className="mt-2 flex items-baseline justify-between border-t border-border pt-3 text-lg font-semibold">
                <span>Total</span>
                <span className="tabular-nums">{formatoCosto(c.total)}</span>
              </p>
              {(c.iva > 0 || c.retenciones.length > 0 || c.documento_soporte_numero) && (
                <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm" aria-label="Impuestos de la compra">
                  {c.iva > 0 && (
                    <>
                      <dt className="text-muted-foreground">
                        De eso es IVA{veLibros ? (c.iva_descontable ? ' (se descuenta)' : ' (queda en el costo)') : ''}
                      </dt>
                      <dd className="text-right tabular-nums">{formatoCosto(c.iva)}</dd>
                    </>
                  )}
                  {descontadas.length > 0 && (
                    <>
                      <dt className="text-muted-foreground">Retención que se le descontó ({descontadas.map(textoBaseRetencion).join(' · ')})</dt>
                      <dd className="text-right tabular-nums">{formatoPesos(-c.retenido)}</dd>
                      <dt className="font-medium">Para el proveedor</dt>
                      <dd className="text-right font-medium tabular-nums">{formatoPesos(c.total - c.retenido)}</dd>
                    </>
                  )}
                  {asumidas.length > 0 && (
                    <>
                      <dt className="text-muted-foreground">Retención que no se descontó ({asumidas.map(textoBaseRetencion).join(' · ')})</dt>
                      <dd className="text-right tabular-nums">{formatoPesos(asumidas.reduce((t, x) => t + x.valor, 0))}</dd>
                    </>
                  )}
                  {c.documento_soporte_numero && (
                    <>
                      <dt className="text-muted-foreground">Documento soporte</dt>
                      <dd className="text-right">{c.documento_soporte_numero}</dd>
                    </>
                  )}
                </dl>
              )}
              {c.avisos_resueltos.length > 0 && (
                <ul className="mt-2 text-sm text-muted-foreground" aria-label="Avisos revisados">
                  {c.avisos_resueltos.map((x, i) => (
                    <li key={i}>
                      Revisado · {textoAviso(x.aviso).titulo}: {x.nota}
                    </li>
                  ))}
                </ul>
              )}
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
                            p.sobre_tope_efectivo && p.estado === 'registrado' ? 'Efectivo por encima del tope' : null,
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
              {c.xml_path && (
                <>
                  <p className="text-sm">
                    Factura electrónica{c.numero_soporte ? ` ${c.numero_soporte}` : ''}: su archivo quedó guardado con la compra.
                    {c.adquirente_nombre ? ` Salió a nombre de ${c.adquirente_nombre.replace(/\.$/, '')}.` : ''}
                  </p>
                  <BotonArchivo
                    ruta={c.xml_path}
                    bucket="facturas"
                    etiqueta="Ver factura (XML)"
                    descargarComo={`factura-${(c.numero_soporte ?? String(c.id)).replace(/[^0-9A-Za-z-]/g, '')}.xml`}
                  />
                </>
              )}
              {c.soporte_path ? (
                <Button variant="outline" className="self-start" onClick={verSoporte} disabled={abriendo}>
                  <ExternalLink data-icon="inline-start" />
                  {abriendo ? 'Abriendo…' : 'Ver soporte'}
                </Button>
              ) : (
                !c.xml_path && <p className="text-sm text-muted-foreground">Sin foto del soporte.</p>
              )}
              {registra && !anulada && (
                <>
                  <CampoComprobante
                    archivo={archivo}
                    alCambiar={setArchivo}
                    alError={setErrorArchivo}
                    etiqueta={c.soporte_path ? 'Reemplazar soporte' : c.xml_path ? 'Adjuntar el PDF o una foto' : 'Adjuntar foto del soporte'}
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
      <FormularioProveedor abierta={completando} alCambiar={setCompletando} proveedor={proveedor} />

      <ConfirmarAccion
        abierta={pidiendo}
        alCambiar={(v) => !v && setPidiendo(false)}
        titulo="¿Pedir el documento soporte?"
        textoConfirmar="Pedir documento soporte"
        pendiente={pedirSoporte.isPending}
        error={pedirSoporte.isError ? mensajeError(pedirSoporte.error) : null}
        alConfirmar={() => {
          if (c.saldo > 0 && !pagoHasta) return toast.error('Indica hasta cuándo se paga la compra.')
          pedirSoporte.mutate(
            { compraId: c.id, pagoHasta: c.saldo > 0 ? pagoHasta : null },
            {
              onSuccess: () => {
                toast.success('Documento soporte pedido. Aquí verás cuando esté listo.')
                setPidiendo(false)
              },
            },
          )
        }}
        descripcion={
          <div className="flex flex-col gap-3">
            <p>
              Se le pide a la DIAN, por InstaPOS, el documento soporte de esta compra a <strong>{c.proveedor}</strong> por{' '}
              <strong>{formatoPesos(c.total)}</strong>. Revisa antes que los renglones y el proveedor estén bien: una vez aceptado solo se
              corrige con una nota de ajuste.
            </p>
            {c.saldo > 0 && (
              <div className="flex flex-col gap-1.5 text-foreground">
                <Label htmlFor="soporte-pago-hasta">¿Hasta cuándo se paga?</Label>
                <Input
                  id="soporte-pago-hasta"
                  type="date"
                  min={hoyBogota()}
                  value={pagoHasta}
                  onChange={(ev) => setPagoHasta(ev.target.value)}
                />
                <p className="text-xs text-muted-foreground">Aún se deben {formatoPesos(c.saldo)}: el documento sale a crédito con esa fecha.</p>
              </div>
            )}
          </div>
        }
      />
      <ConfirmarAccion
        abierta={marcando}
        alCambiar={(v) => !v && setMarcando(false)}
        titulo="¿Ya se hizo el documento soporte?"
        textoConfirmar="Sí, guardar"
        pendiente={marcarSoporte.isPending}
        error={marcarSoporte.isError ? mensajeError(marcarSoporte.error) : null}
        alConfirmar={() =>
          marcarSoporte.mutate(
            { id: c.id, numero: numeroSoporte },
            {
              onSuccess: () => {
                toast.success('Documento soporte anotado.')
                setMarcando(false)
              },
            },
          )
        }
        descripcion={
          <div className="flex flex-col gap-3">
            <p>
              El documento soporte se hace por fuera de esta app (con el facturador de la empresa). Aquí solo se anota su número para que la compra
              deje de aparecer como pendiente.
            </p>
            <div className="flex flex-col gap-1.5 text-foreground">
              <Label htmlFor="soporte-numero">Número del documento soporte</Label>
              <Input id="soporte-numero" value={numeroSoporte} maxLength={40} onChange={(ev) => setNumeroSoporte(ev.target.value)} />
            </div>
          </div>
        }
      />
      <DialogoAnular
        abierta={avisoARevisar !== null}
        alCambiar={(v) => {
          if (!v) {
            setAvisoARevisar(null)
            resolverAviso.reset()
          }
        }}
        titulo={avisoARevisar ? `¿Dar por revisado «${textoAviso(avisoARevisar).titulo}»?` : ''}
        explicacion="El aviso deja de aparecer como pendiente y queda escrito qué se revisó."
        pregunta="¿Qué se revisó?"
        textoFalta="Escribe qué se revisó."
        textoConfirmar="Dar por revisado"
        peligrosa={false}
        pendiente={resolverAviso.isPending}
        error={resolverAviso.isError ? mensajeError(resolverAviso.error) : null}
        alConfirmar={(nota) =>
          avisoARevisar &&
          resolverAviso.mutate(
            { id: c.id, aviso: avisoARevisar, nota },
            {
              onSuccess: () => {
                toast.success('Aviso revisado.')
                setAvisoARevisar(null)
              },
            },
          )
        }
      />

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
