import { ArrowLeft, CloudOff, Pencil, Tags } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useEnLinea } from '@/hooks/use-en-linea'
import { useAuth, usePerfil } from '@/lib/auth'
import { costoReceta } from '@/lib/costos'
import { mensajeError } from '@/lib/errores'
import { NOMBRE_ESTADO_EVENTO } from '@/lib/etiquetas'
import { combinar, masReciente, resumenEvento, type GastoEvento } from '@/lib/ferias'
import { formatoFecha, formatoFechaHora, formatoNumero, formatoPesos, hoyBogota } from '@/lib/formato'
import { encolarVentas, itemAGasto, itemAVenta } from '@/lib/offline/cola'
import { useCola, usePaquete } from '@/lib/offline/hooks'
import { avisarCola } from '@/lib/offline/useSincronizacion'
import { DocumentosEvento } from './DocumentosEvento'
import { esAdmin, tienePermiso } from '@/lib/permisos'
import { useCatalogo } from '@/lib/queries/catalogo'
import { useActualizarEvento, useActualizarPaquete } from '@/lib/queries/ferias'
import { cn } from '@/lib/utils'
import { ResultadoConteo } from '@/features/tesoreria/FormularioArqueo'
import { CerrarEvento } from './CerrarEvento'
import { FormularioEvento } from './FormularioEvento'
import { GastosEvento } from './GastosEvento'
import { PreciosEvento } from './PreciosEvento'
import { VentaRapida } from './VentaRapida'
import { VentasEvento } from './VentasEvento'

export function DetalleEvento() {
  const { eventoId: param } = useParams()
  const eventoId = Number(param)
  const { sesion } = useAuth()
  const usuarioId = sesion?.user.id
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const puedeVender = tienePermiso(perfil, 'ferias')
  const enLinea = useEnLinea()

  const actualizacion = useActualizarPaquete(usuarioId, eventoId)
  const paquete = usePaquete(usuarioId, eventoId)
  const cola = useCola(usuarioId, eventoId)
  const catalogo = useCatalogo({ habilitado: admin })
  const cambiarEstado = useActualizarEvento()
  const [editando, setEditando] = useState(false)
  const [editandoPrecios, setEditandoPrecios] = useState(false)
  const [estadoNuevo, setEstadoNuevo] = useState<'en_curso' | 'planeado' | null>(null)
  const [cerrando, setCerrando] = useState(false)
  // Fecha elegida a mano para cargar ventas y gastos de un día anterior; null = hoy.
  const [fechaElegida, setFechaElegida] = useState<string | null>(null)

  const ventas = useMemo(
    () => combinar(paquete?.ventas ?? [], cola.filter((i) => i.tipo === 'venta').map(itemAVenta), masReciente),
    [paquete, cola],
  )
  const gastos = useMemo(
    () =>
      combinar<GastoEvento>(paquete?.gastos ?? [], cola.filter((i) => i.tipo === 'gasto').map(itemAGasto), (a, b) =>
        b.fecha.localeCompare(a.fecha),
      ),
    [paquete, cola],
  )
  // Costos solo para la administración; si un producto no tiene costo confirmado, no se inventa.
  const costos = useMemo(() => {
    if (!admin || !catalogo.data) return undefined
    return new Map(catalogo.data.flatMap((p) => p.presentaciones.map((pr) => [pr.id, pr.receta ? costoReceta(pr.receta).costoDelegando : null] as const)))
  }, [admin, catalogo.data])
  const resumen = resumenEvento(ventas, gastos, costos)

  if (paquete === undefined) return <ListaCargando />
  if (paquete === null) {
    if (enLinea && actualizacion.isPending) return <ListaCargando />
    return (
      <EstadoVacio
        icono={CloudOff}
        titulo={enLinea ? 'No se pudo cargar el evento' : 'Este evento no está preparado en este dispositivo'}
        descripcion={
          enLinea
            ? mensajeError(actualizacion.error)
            : 'Para vender sin señal, abre el evento con conexión antes de la feria (o usa "Preparar sin conexión").'
        }
        accion={
          <Button asChild variant="outline">
            <Link to="/ferias">Ver eventos</Link>
          </Button>
        }
      />
    )
  }

  const { evento, productos, metodos, categorias } = paquete
  const pendientesEvento = cola.length
  const cerrado = evento.estado === 'cerrado'
  // Siempre hoy salvo que alguien elija otro día: en plena feria nada queda con fecha vieja por accidente.
  const hoy = hoyBogota()
  const fechaVenta = fechaElegida && fechaElegida <= hoy ? fechaElegida : hoy
  const eventoYaPaso = (evento.fecha_fin ?? evento.fecha_inicio) < hoy

  const cobrar = async (lineas: { producto: (typeof productos)[number]; cantidad: number }[], metodoId: number | null) => {
    if (!usuarioId) return
    const grupo = crypto.randomUUID()
    // Las ventas de un día anterior quedan al mediodía (hora de Bogotá) de ese día.
    const vendidoEn = (fechaVenta === hoy ? new Date() : new Date(`${fechaVenta}T12:00:00-05:00`)).toISOString()
    await encolarVentas(
      usuarioId,
      lineas.map((l) => ({
        client_uuid: crypto.randomUUID(),
        evento_id: eventoId,
        presentacion_id: l.producto.presentacion_id,
        cantidad: l.cantidad,
        precio_unitario: l.producto.precio_unitario,
        metodo_pago_id: metodoId,
        vendido_en: vendidoEn,
        grupo,
        renglones_grupo: lineas.length,
      })),
    )
    avisarCola()
    const total = lineas.reduce((s, l) => s + l.cantidad * l.producto.precio_unitario, 0)
    const conFecha = fechaVenta === hoy ? '' : ` con fecha ${formatoFecha(fechaVenta)}`
    toast.success(
      navigator.onLine
        ? `Venta de ${formatoPesos(total)} registrada${conFecha}; enviando…`
        : `Venta de ${formatoPesos(total)} guardada${conFecha} en este dispositivo. Se enviará al volver la señal.`,
    )
  }

  const metodo = (id: number | null) => metodos.find((m) => m.id === id)?.nombre ?? 'Sin método'
  const nombre = (id: number) => productos.find((p) => p.presentacion_id === id)?.producto ?? `Producto ${id}`

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/ferias">
          <ArrowLeft data-icon="inline-start" />
          Ferias
        </Link>
      </Button>
      <EncabezadoPagina
        titulo={evento.nombre}
        descripcion={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={evento.estado === 'en_curso' ? 'success' : cerrado ? 'neutral' : 'info'}>{NOMBRE_ESTADO_EVENTO[evento.estado]}</Badge>
            {formatoFecha(evento.fecha_inicio)}
            {evento.lugar && ` · ${evento.lugar}`}
          </span>
        }
        acciones={
          admin && enLinea ? (
            <Button variant="outline" onClick={() => setEditando(true)}>
              <Pencil data-icon="inline-start" />
              Editar
            </Button>
          ) : undefined
        }
      />
      <p className={cn('mb-4 flex items-center gap-2 text-sm', enLinea ? 'text-muted-foreground' : 'text-warning')}>
        {!enLinea && <CloudOff className="size-4" aria-hidden="true" />}
        {enLinea ? `Listo sin conexión · actualizado ${formatoFechaHora(paquete.preparadoEn)}` : 'Sin conexión: puedes seguir vendiendo; se enviará al volver la señal.'}
        {pendientesEvento > 0 && <Badge variant="warning">{pendientesEvento} sin enviar</Badge>}
      </p>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-4">
          {puedeVender && (
            <VentaRapida
              productos={productos}
              metodos={metodos}
              deshabilitada={cerrado}
              motivoDeshabilitada="El evento está cerrado: ya no se registran ventas."
              fecha={fechaVenta}
              hoy={hoy}
              fechaSugerida={eventoYaPaso ? evento.fecha_inicio : undefined}
              alCambiarFecha={(f) => setFechaElegida(f || null)}
              alCobrar={cobrar}
            />
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Resumen</CardTitle>
              <CardDescription>
                {formatoNumero(resumen.unidades)} unidades vendidas
                {resumen.ventasPendientes > 0 && ` · ${formatoPesos(resumen.ventasPendientes)} aún sin enviar`}
                {resumen.fallidas > 0 && ` · ${resumen.fallidas} con error (no cuentan)`}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-sm text-muted-foreground">Ventas</p>
                <p className="font-heading text-2xl font-semibold text-success tabular-nums">{formatoPesos(resumen.ventas)}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Gastos{admin ? '' : ' (tuyos)'}</p>
                <p className="font-heading text-2xl font-semibold text-destructive tabular-nums">{formatoPesos(resumen.gastos)}</p>
              </div>
              {admin && resumen.utilidad !== null && resumen.unidades > 0 && resumen.unidadesSinCosto === resumen.unidades && (
                <div className="col-span-2 rounded-xl bg-secondary/60 p-3 text-sm">
                  <p className="text-muted-foreground">Utilidad estimada</p>
                  <p className="font-medium">Sin calcular: ningún producto vendido tiene costo confirmado en su receta.</p>
                </div>
              )}
              {admin && resumen.utilidad !== null && resumen.unidadesSinCosto < resumen.unidades && (
                <div className="col-span-2 rounded-xl bg-secondary/60 p-3">
                  <p className="text-sm text-muted-foreground">Utilidad estimada</p>
                  <p className={cn('font-heading text-2xl font-semibold tabular-nums', resumen.utilidad < 0 && 'text-destructive')}>
                    {resumen.unidadesSinCosto > 0 ? '≈ ' : ''}
                    {formatoPesos(resumen.utilidad)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Ventas − costo estimado ({formatoPesos(resumen.costoEstimado)}, con procesos pagados) − gastos.
                    {resumen.unidadesSinCosto > 0 &&
                      ` ${formatoNumero(resumen.unidadesSinCosto)} unidades sin costo confirmado no se restaron: la utilidad real es menor.`}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
          <DocumentosEvento eventoId={eventoId} habilitado={enLinea} />
        </div>

        <Card>
          <CardContent>
            <Tabs defaultValue="ventas">
              <TabsList className="mb-4 w-full">
                <TabsTrigger value="ventas" className="flex-1">
                  Ventas
                </TabsTrigger>
                <TabsTrigger value="cuadre" className="flex-1">
                  Cuadre
                </TabsTrigger>
                <TabsTrigger value="gastos" className="flex-1">
                  Gastos
                </TabsTrigger>
              </TabsList>
              <TabsContent value="ventas">
                <VentasEvento ventas={ventas} productos={productos} metodos={metodos} admin={admin && enLinea} />
              </TabsContent>
              <TabsContent value="cuadre" className="flex flex-col gap-4">
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Por método de pago</h3>
                  <ul className="divide-y divide-border rounded-xl border border-border text-sm">
                    {[...resumen.porMetodo].map(([id, total]) => (
                      <li key={String(id)} className="flex justify-between px-3 py-2">
                        <span>{metodo(id)}</span>
                        <span className="font-semibold tabular-nums">{formatoPesos(total)}</span>
                      </li>
                    ))}
                    {resumen.porMetodo.size === 0 && <li className="px-3 py-2 text-muted-foreground">Sin ventas.</li>}
                  </ul>
                  <p className="mt-1 text-xs text-muted-foreground">Úsalo para cuadrar la caja al cerrar el día.</p>
                </div>
                {paquete.arqueo && (
                  <div>
                    <h3 className="mb-2 text-sm font-semibold">Conteo de efectivo al cerrar</h3>
                    <dl className="mb-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-xl border border-border p-3 text-sm">
                      <dt className="text-muted-foreground">Base con la que se empezó</dt>
                      <dd className="text-right tabular-nums">{formatoPesos(paquete.arqueo.base)}</dd>
                      <dt className="text-muted-foreground">La feria debió dejar</dt>
                      <dd className="text-right tabular-nums">{formatoPesos(paquete.arqueo.esperado)}</dd>
                      <dt className="text-muted-foreground">Efectivo contado</dt>
                      <dd className="text-right font-semibold tabular-nums">{formatoPesos(paquete.arqueo.contado)}</dd>
                    </dl>
                    <ResultadoConteo diferencia={paquete.arqueo.diferencia} className="text-sm" />
                    {paquete.arqueo.nota && <p className="mt-1 text-xs text-muted-foreground">{paquete.arqueo.nota}</p>}
                  </div>
                )}
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Por producto</h3>
                  <ul className="divide-y divide-border rounded-xl border border-border text-sm">
                    {[...resumen.porProducto].map(([id, p]) => (
                      <li key={id} className="flex justify-between px-3 py-2">
                        <span>
                          {nombre(id)} · {formatoNumero(p.unidades)} und
                        </span>
                        <span className="font-semibold tabular-nums">{formatoPesos(p.total)}</span>
                      </li>
                    ))}
                    {resumen.porProducto.size === 0 && <li className="px-3 py-2 text-muted-foreground">Sin ventas.</li>}
                  </ul>
                </div>
              </TabsContent>
              <TabsContent value="gastos">
                {usuarioId && (
                  <GastosEvento
                    gastos={gastos}
                    eventoId={eventoId}
                    usuarioId={usuarioId}
                    categorias={categorias}
                    metodos={metodos}
                    puedeRegistrar={puedeVender && !cerrado}
                    fechaPorDefecto={fechaVenta}
                    admin={admin}
                  />
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      {admin && enLinea && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle className="text-lg">Administración del evento</CardTitle>
            <CardDescription>{productos.length} productos en la lista de precios.</CardDescription>
            <CardAction>
              <Button size="sm" variant="outline" onClick={() => setEditandoPrecios(true)}>
                <Tags data-icon="inline-start" />
                Precios
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {evento.estado === 'planeado' && <Button onClick={() => setEstadoNuevo('en_curso')}>Iniciar evento</Button>}
            {evento.estado === 'en_curso' && (
              <Button variant="outline" onClick={() => setCerrando(true)}>
                Cerrar evento
              </Button>
            )}
            {cerrado && (
              <Button variant="outline" onClick={() => setEstadoNuevo('en_curso')}>
                Reabrir evento
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <FormularioEvento abierta={editando} alCambiar={setEditando} evento={evento} />
      <PreciosEvento abierta={editandoPrecios} alCambiar={setEditandoPrecios} eventoId={eventoId} actuales={productos} />
      <CerrarEvento abierta={cerrando} alCambiar={setCerrando} eventoId={eventoId} sinEnviar={pendientesEvento} />
      <ConfirmarAccion
        abierta={estadoNuevo !== null}
        alCambiar={(v) => !v && setEstadoNuevo(null)}
        titulo={cerrado ? '¿Reabrir el evento?' : '¿Iniciar el evento?'}
        descripcion={
          cerrado && paquete.arqueo
            ? 'El evento quedará en curso y se podrán registrar ventas. El conteo de efectivo se borra: al cerrarlo otra vez hay que volver a contar.'
            : 'El evento quedará en curso y se podrán registrar ventas.'
        }
        textoConfirmar="Confirmar"
        pendiente={cambiarEstado.isPending}
        error={cambiarEstado.isError ? mensajeError(cambiarEstado.error) : null}
        alConfirmar={() =>
          estadoNuevo &&
          cambiarEstado.mutate(
            { id: eventoId, estado: estadoNuevo },
            { onSuccess: () => (toast.success(`Evento: ${NOMBRE_ESTADO_EVENTO[estadoNuevo].toLowerCase()}.`), setEstadoNuevo(null)) },
          )
        }
      />
    </>
  )
}
