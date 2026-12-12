import { useQuery } from '@tanstack/react-query'
import { Banknote, CalendarDays, ChevronRight, CircleCheck, ClipboardList, Factory, Inbox, ReceiptText, ShoppingBasket, Tag, Tent, TriangleAlert } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { SelectorPeriodo, rangoDe, type PeriodoExtendido } from '@/components/SelectorPeriodo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth, usePerfil } from '@/lib/auth'
import { contar as plural } from '@/lib/texto'
import { costosPorPresentacion } from '@/lib/costos'
import { formatoCantidad, porProducir } from '@/lib/inventario'
import { formatoCosto, formatoFecha, formatoNumero, formatoPesos, hoyBogota } from '@/lib/formato'
import { margenPorProducto, resumenVentas } from '@/lib/informes'
import { useEstadoCola } from '@/lib/offline/hooks'
import { etiquetaEntrega } from '@/lib/pedidos'
import { estadoParaMostrar } from '@/lib/facturacion'
import { esAdmin, tienePermiso, veContabilidad } from '@/lib/permisos'
import { useCatalogo } from '@/lib/queries/catalogo'
import { usePagosCompras, useSaldosProveedores } from '@/lib/queries/compras'
import { useAjustesContables } from '@/lib/queries/contabilidad'
import { useBandeja } from '@/lib/queries/correo'
import { useEstadosPedido } from '@/lib/queries/clientes'
import { useDocumentosAbiertos } from '@/lib/queries/facturacion'
import { useEventos } from '@/lib/queries/ferias'
import { useMovimientosFinancieros } from '@/lib/queries/finanzas'
import { useInformeVentas } from '@/lib/queries/informes'
import { useExistencias } from '@/lib/queries/inventario'
import { usePedidos } from '@/lib/queries/pedidos'
import { useSeguimiento } from '@/lib/queries/seguimiento'
import { useSaldosTesoreria } from '@/lib/queries/tesoreria'
import { estadoDia, NOMBRE_ESTADO_DIA, pideRevision, rangoSeguimiento, registrosDelDia, sumarDias } from '@/lib/seguimiento'
import { efectivoPorConsignar } from '@/lib/tesoreria'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

function saludo() {
  const hora = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', hour: 'numeric', hourCycle: 'h23' }).format(new Date()),
  )
  if (hora < 12) return 'Buenos días'
  if (hora < 19) return 'Buenas tardes'
  return 'Buenas noches'
}

const primeraMayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/** Tarjetas que, sin nada que mostrar, se esconden y pasan a la línea «Todo al día». */
const AL_DIA = {
  pedidos: 'sin pedidos pendientes',
  producir: 'nada por producir',
  alertas: 'nada bajo el mínimo',
  proveedores: 'nada por pagar a proveedores',
  ferias: 'sin ferias próximas',
} as const
type Clave = keyof typeof AL_DIA

const ReportarVacia = createContext<(clave: Clave, vacia: boolean) => void>(() => {})

/** Avisa a Inicio si la tarjeta quedó sin contenido, para esconderla y nombrarla en el resumen. */
function useReportarVacia(clave: Clave, vacia: boolean) {
  const reportar = useContext(ReportarVacia)
  useEffect(() => {
    reportar(clave, vacia)
    return () => reportar(clave, false)
  }, [reportar, clave, vacia])
}

function TodoAlDia({ vacias }: { vacias: Clave[] }) {
  if (vacias.length === 0) return null
  const orden = (Object.keys(AL_DIA) as Clave[]).filter((c) => vacias.includes(c))
  const lista = new Intl.ListFormat('es', { type: 'conjunction' }).format(orden.map((c) => AL_DIA[c]))
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground" data-resumen="al-dia">
      <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
      <span>Todo al día: {lista}.</span>
    </p>
  )
}

export function Inicio() {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const verPedidos = tienePermiso(perfil, 'pedidos')
  const verInventario = tienePermiso(perfil, 'inventario') || tienePermiso(perfil, 'produccion')
  const verFerias = tienePermiso(perfil, 'ferias')
  const verFinanzas = tienePermiso(perfil, 'finanzas')
  const verCompras = tienePermiso(perfil, 'compras')
  const nombre = perfil?.nombre?.split(' ')[0]
  const [vacias, setVacias] = useState<Clave[]>([])
  const reportar = useCallback(
    (clave: Clave, vacia: boolean) =>
      setVacias((antes) => (vacia ? (antes.includes(clave) ? antes : [...antes, clave]) : antes.filter((c) => c !== clave))),
    [],
  )

  return (
    <>
      <EncabezadoPagina
        titulo={`${saludo()}${nombre ? `, ${nombre}` : ''}`}
        descripcion={primeraMayuscula(formatoFecha(hoyBogota(), 'larga'))}
      />
      <div className="flex flex-col gap-6">
        {verFerias && <AtajoFeria />}
        {admin && <ResumenNegocio />}
        {/* Primero lo que pide una acción; lo que está en orden se resume en una sola línea. */}
        <ReportarVacia.Provider value={reportar}>
          <div className="grid gap-4 md:grid-cols-2">
            <TarjetaFacturas verContabilidad={veContabilidad(perfil)} />
            {admin && <TarjetaPorConfirmar />}
            {verCompras && <TarjetaCorreo />}
            {admin && <TarjetaSeguimiento />}
            {verPedidos && <TarjetaPedidosPendientes />}
            {verPedidos && verInventario && <TarjetaPorProducir />}
            {verInventario && <TarjetaAlertas />}
            {verFinanzas && <TarjetaEfectivo />}
            {verCompras && <TarjetaPorPagar />}
            {verFerias && <TarjetaFerias />}
          </div>
        </ReportarVacia.Provider>
        <TodoAlDia vacias={vacias} />
        {!admin && !verPedidos && !verInventario && !verFerias && !verFinanzas && !verCompras && (
          <p className="text-sm text-muted-foreground">Aún no tienes secciones habilitadas. Pídele a la administración los permisos que necesitas.</p>
        )}
      </div>
    </>
  )
}

/* ------------------------------------------------------------------------- */

/**
 * Con una feria en curso, vender es lo que más se hace: un botón grande arriba
 * evita los dos toques de Ferias → evento. Con varias en curso, va a la lista.
 */
function AtajoFeria() {
  const eventos = useEventos()
  const enCurso = (eventos.data ?? []).filter((e) => e.estado === 'en_curso')
  if (enCurso.length === 0) return null
  const unica = enCurso.length === 1 ? enCurso[0] : null
  return (
    <Button asChild size="lg" className="h-14 w-full text-base sm:w-auto sm:self-start">
      <Link to={unica ? `/ferias/${unica.id}` : '/ferias'}>
        <Tent data-icon="inline-start" />
        <span className="truncate">{unica ? `Vender en ${unica.nombre}` : `Vender en una feria (${enCurso.length} en curso)`}</span>
      </Link>
    </Button>
  )
}

function ResumenNegocio() {
  const [periodo, setPeriodo] = useState<PeriodoExtendido>('mes')
  const [rango, setRango] = useState(rangoDe('mes'))
  const ventas = useInformeVentas(rango.desde, rango.hasta)
  const movimientos = useMovimientosFinancieros(rango.desde, rango.hasta)
  const catalogo = useCatalogo()
  const pagosCompras = usePagosCompras(rango.desde, rango.hasta)

  const cargando = ventas.isPending || movimientos.isPending || catalogo.isPending || pagosCompras.isPending
  const r = resumenVentas(ventas.data ?? [])
  // Lo pagado a proveedores también es plata que salió.
  const gastos =
    (movimientos.data ?? []).filter((m) => m.tipo === 'gasto').reduce((s, m) => s + m.valor, 0) +
    (pagosCompras.data ?? []).reduce((s, p) => s + p.valor, 0)
  const margen = margenPorProducto(ventas.data ?? [], costosPorPresentacion(catalogo.data ?? []))

  return (
    <section aria-label="Resumen del negocio" className="flex flex-col gap-3">
      <SelectorPeriodo
        opciones={['hoy', 'semana', 'mes']}
        periodo={periodo}
        rango={rango}
        alCambiar={(p, nr) => {
          setPeriodo(p)
          setRango(nr)
        }}
      />
      {ventas.isError ? (
        <p className="text-sm text-destructive">No se pudo cargar el resumen de ventas.</p>
      ) : (
        // Una sola tarjeta de tres columnas: en celular ocupa unos 120 px en vez de tres tarjetas a lo alto.
        <Card className={cn('py-0', cargando && 'opacity-60')}>
          <div className="grid grid-cols-3 divide-x divide-border">
          <Indicador
            etiqueta="Ventas"
            valor={cargando ? null : formatoPesos(r.total)}
            detalle={cargando ? undefined : `Pedidos ${formatoPesos(r.mayorista)} · Ferias ${formatoPesos(r.feria)} · ${formatoNumero(r.unidades)} und`}
            enlace="/informes"
          />
          <Indicador etiqueta="Gastos" valor={cargando ? null : formatoPesos(gastos)} detalle="Gastos registrados y pagos de compras" enlace="/finanzas" />
          <Indicador
            etiqueta="Margen estimado"
            valor={
              cargando
                ? null
                : margen.ventasConCosto === 0 && r.total > 0
                  ? 'Sin calcular'
                  : `${margen.aproximado || margen.unidadesSinCosto > 0 ? '≈ ' : ''}${formatoPesos(margen.margenConocido)}`
            }
            detalle={
              cargando
                ? undefined
                : r.total === 0
                  ? 'Sin ventas en el periodo'
                  : margen.unidadesSinCosto > 0
                    ? `${formatoNumero(margen.unidadesSinCosto)} und vendidas sin costo confirmado no se incluyen`
                    : 'Ventas menos costo estimado de lo vendido'
            }
            enlace="/informes?vista=margen"
          />
          </div>
        </Card>
      )}
    </section>
  )
}

function Indicador({ etiqueta, valor, detalle, enlace }: { etiqueta: string; valor: string | null; detalle?: string; enlace: string }) {
  return (
    <Link
      to={enlace}
      className="flex min-w-0 flex-col gap-1 px-3 py-3 transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset sm:px-4 sm:py-4"
    >
      <p className="truncate text-xs text-muted-foreground sm:text-sm">{etiqueta}</p>
      {valor === null ? (
        <Skeleton className="h-6 w-full max-w-32 sm:h-8" />
      ) : (
        <p className="truncate text-base font-semibold tracking-tight sm:text-2xl">{valor}</p>
      )}
      {/* El detalle no cabe en tres columnas de celular; el enlace lleva al informe completo. */}
      {detalle && <p className="hidden text-xs text-muted-foreground sm:block">{detalle}</p>}
    </Link>
  )
}

function TarjetaLista({
  titulo,
  icono: Icono,
  descripcion,
  enlace,
  accion,
  children,
  tono,
}: {
  titulo: string
  icono: typeof ClipboardList
  descripcion?: ReactNode
  enlace: string
  /** Solo cuando la tarjeta pide hacer algo («Consignar», «Revisar»); para solo ir a ver, basta el título. */
  accion?: string
  children: ReactNode
  tono?: 'alerta'
}) {
  return (
    <Card className={tono === 'alerta' ? 'border-warning/30 bg-warning-soft/30' : undefined}>
      <CardHeader>
        {/* Un solo patrón en todas las tarjetas: el título es el enlace, con chevron a la derecha. */}
        <CardTitle>
          <Link
            to={enlace}
            className="-my-2 flex min-h-11 items-center gap-2 rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <Icono className={cn('size-5 shrink-0', tono === 'alerta' ? 'text-warning' : 'text-primary')} aria-hidden="true" />
            <span className="min-w-0">{titulo}</span>
            {!accion && <ChevronRight className="ml-auto size-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
          </Link>
        </CardTitle>
        {descripcion && <CardDescription>{descripcion}</CardDescription>}
        {accion && (
          <CardAction>
            <Button asChild variant="secondary" size="sm">
              <Link to={enlace}>{accion}</Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

function TarjetaPedidosPendientes() {
  const pedidos = usePedidos()
  const estados = useEstadosPedido()
  const finales = new Set((estados.data ?? []).filter((e) => e.es_final).map((e) => e.codigo))
  const activos = (pedidos.data ?? [])
    .filter((p) => !finales.has(p.estado))
    .sort((a, b) => (a.fecha_solicitada ?? '9999').localeCompare(b.fecha_solicitada ?? '9999'))
  const vencidos = activos.filter((p) => etiquetaEntrega(p.fecha_solicitada).tono === 'danger').length
  const vacia = pedidos.isSuccess && estados.isSuccess && activos.length === 0
  useReportarVacia('pedidos', vacia)
  if (vacia) return null
  return (
    <TarjetaLista
      titulo="Pedidos pendientes"
      icono={ClipboardList}
      descripcion={pedidos.isPending ? 'Cargando…' : `${plural(activos.length, 'activo')}${vencidos ? ` · ${plural(vencidos, 'vencido')}` : ''}`}
      enlace="/pedidos"
    >
      {activos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{pedidos.isPending ? '' : 'No hay pedidos pendientes.'}</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {activos.slice(0, 5).map((p) => {
            const e = etiquetaEntrega(p.fecha_solicitada)
            return (
              <li key={p.id}>
                <Link to={`/pedidos/${p.id}`} className="flex items-center justify-between gap-3 py-2 hover:underline">
                  <span className="min-w-0 truncate">
                    #{p.id} · {p.cliente}
                  </span>
                  <span className={cn('shrink-0', e.tono === 'danger' ? 'text-destructive' : e.tono === 'warning' ? 'text-warning' : 'text-muted-foreground')}>
                    {e.texto}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </TarjetaLista>
  )
}

function TarjetaPorProducir() {
  const pedidos = usePedidos()
  const estados = useEstadosPedido()
  const existencias = useExistencias()
  const finales = new Set((estados.data ?? []).filter((e) => e.es_final).map((e) => e.codigo))
  const productos = existencias.data?.productos ?? []
  const faltantes = porProducir(
    (pedidos.data ?? []).filter((p) => !finales.has(p.estado)),
    new Map(productos.map((p) => [p.id, p.existencia])),
  )
  const lista = productos.map((p) => ({ p, f: faltantes.get(p.id) })).filter((x) => x.f && x.f.faltante > 0)
  const vacia = pedidos.isSuccess && estados.isSuccess && existencias.isSuccess && lista.length === 0
  useReportarVacia('producir', vacia)
  if (vacia) return null
  return (
    <TarjetaLista titulo="Por producir" icono={Factory} descripcion="Pedidos activos frente a la existencia" enlace="/inventario">
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">{existencias.isPending ? '' : 'La existencia cubre los pedidos activos.'}</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {lista.map(({ p, f }) => (
            <li key={p.clave} className="flex items-center justify-between gap-3 py-2">
              <span>
                {p.nombre} · {p.detalle}
              </span>
              <Badge variant="warning">Faltan {formatoNumero(f!.faltante)}</Badge>
            </li>
          ))}
        </ul>
      )}
    </TarjetaLista>
  )
}

function TarjetaAlertas() {
  const existencias = useExistencias()
  const items = [...(existencias.data?.productos ?? []), ...(existencias.data?.insumos ?? [])]
  const alertas = items.filter((i) => i.bajoMinimo || i.existencia < 0)
  const vacia = existencias.isSuccess && alertas.length === 0
  useReportarVacia('alertas', vacia)
  if (vacia) return null
  return (
    <TarjetaLista
      titulo="Alertas de inventario"
      icono={TriangleAlert}
      tono={alertas.length ? 'alerta' : undefined}
      descripcion={existencias.isPending ? 'Cargando…' : alertas.length ? `${alertas.length} por revisar` : undefined}
      enlace="/inventario"
    >
      {alertas.length === 0 ? (
        <p className="text-sm text-muted-foreground">{existencias.isPending ? '' : 'Sin alertas: nada bajo el mínimo.'}</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {alertas.slice(0, 6).map((a) => (
            <li key={a.clave} className="flex items-center justify-between gap-3 py-2">
              <span>{a.nombre}</span>
              <span className="shrink-0 text-destructive tabular-nums">
                {a.existencia < 0 ? 'Negativa: ' : ''}
                {formatoCantidad(a.existencia, a.unidad)}
                {a.minimo !== null && a.existencia >= 0 && <span className="text-muted-foreground"> / mín. {formatoCantidad(a.minimo, a.unidad)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </TarjetaLista>
  )
}

/** La plata que hay en la caja; avisa cuando parte de ella lleva guardada más días de los permitidos. */
function TarjetaEfectivo() {
  const saldos = useSaldosTesoreria()
  const ajustes = useAjustesContables()
  const cajas = (saldos.data ?? []).filter((s) => s.tipo === 'caja' && s.activo)
  if (cajas.length === 0) return null
  const dias = ajustes.data?.dias_max_efectivo ?? 3
  const fondo = ajustes.data?.fondo_caja ?? 0
  const viejo = cajas.reduce(
    (suma, c) => suma + efectivoPorConsignar({ saldoCorte: c.saldo_corte, salidasDespues: c.salidas_despues_corte, fondo }),
    0,
  )
  return (
    <TarjetaLista
      titulo={viejo > 0 ? 'Efectivo sin consignar' : 'Efectivo en caja'}
      icono={Banknote}
      descripcion={viejo > 0 ? `Hay ${formatoPesos(viejo)} que llevan más de ${dias} días en la caja.` : undefined}
      tono={viejo > 0 ? 'alerta' : undefined}
      enlace="/finanzas?vista=caja"
      accion={viejo > 0 ? 'Consignar' : undefined}
    >
      <ul className="divide-y divide-border text-sm">
        {cajas.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 truncate">{c.nombre}</span>
            <span className="font-semibold tabular-nums">{formatoPesos(c.saldo)}</span>
          </li>
        ))}
      </ul>
    </TarjetaLista>
  )
}

/** Lo que se les debe a los proveedores por compras que no se han pagado del todo. */
function TarjetaPorPagar() {
  const saldos = useSaldosProveedores()
  const lista = saldos.data ?? []
  const total = lista.reduce((s, p) => s + p.saldo, 0)
  const vacia = saldos.isSuccess && lista.length === 0
  useReportarVacia('proveedores', vacia)
  if (vacia) return null
  return (
    <TarjetaLista
      titulo="Por pagar a proveedores"
      icono={ShoppingBasket}
      descripcion={saldos.isPending ? 'Cargando…' : lista.length ? `${formatoPesos(total)} en total` : undefined}
      enlace="/compras"
    >
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">{saldos.isPending ? '' : 'No le debes a ningún proveedor.'}</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {lista.slice(0, 5).map((p) => (
            <li key={p.tercero_id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 truncate">{p.nombre}</span>
              <span className="shrink-0 font-semibold tabular-nums">{formatoPesos(p.saldo)}</span>
            </li>
          ))}
        </ul>
      )}
    </TarjetaLista>
  )
}

/** Facturas que llegaron por correo y esperan confirmación. Solo aparece si hay alguna. */
/** Cómo quedó ayer y cuántos días de la última semana faltan por revisar (solo la administración). */
function TarjetaSeguimiento() {
  const ajustes = useAjustesContables()
  const hoy = hoyBogota()
  const ayer = sumarDias(hoy, -1)
  const rango = ajustes.data ? rangoSeguimiento(ajustes.data.fecha_inicio_contable, ayer, 7) : null
  const seguimiento = useSeguimiento(rango, Boolean(ajustes.data))
  const dias = seguimiento.data?.dias ?? []
  const diaAyer = dias.find((d) => d.fecha === ayer)
  if (!rango || !diaAyer) return null
  const porRevisar = dias.filter(pideRevision).length
  const estado = estadoDia(diaAyer)
  const n = registrosDelDia(diaAyer)
  return (
    <TarjetaLista
      titulo="Seguimiento del día"
      icono={CalendarDays}
      descripcion={`Ayer: ${n === 0 ? 'no se registró nada' : plural(n, 'registro')} · ${NOMBRE_ESTADO_DIA[estado].toLowerCase()}`}
      enlace="/contabilidad?vista=seguimiento"
      accion={porRevisar > 0 ? 'Revisar' : undefined}
      tono={porRevisar > 0 ? 'alerta' : undefined}
    >
      <p className="text-sm text-muted-foreground" data-tarjeta="seguimiento">
        {porRevisar === 0
          ? 'Los últimos días están revisados.'
          : porRevisar === 1
            ? 'Hay 1 día de la última semana por revisar.'
            : `Hay ${porRevisar} días de la última semana por revisar.`}
      </p>
    </TarjetaLista>
  )
}

function TarjetaCorreo() {
  const bandeja = useBandeja('por_confirmar')
  const lista = bandeja.data ?? []
  if (lista.length === 0) return null
  return (
    <TarjetaLista
      titulo={lista.length === 1 ? '1 factura por confirmar' : `${lista.length} facturas por confirmar`}
      icono={Inbox}
      descripcion="Llegaron por correo y ya están leídas: solo hay que revisarlas y guardarlas."
      enlace="/compras?ver=por_confirmar"
      accion="Revisarlas"
    >
      <ul className="divide-y divide-border text-sm" data-lista="facturas-por-confirmar">
        {lista.slice(0, 5).map((f) => (
          <li key={f.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 truncate">{f.emisor_nombre ?? f.remitente}</span>
            {f.total !== null && <span className="shrink-0 font-semibold tabular-nums">{formatoCosto(f.total)}</span>}
          </li>
        ))}
      </ul>
    </TarjetaLista>
  )
}

function TarjetaFerias() {
  const eventos = useEventos()
  const { sesion } = useAuth()
  const cola = useEstadoCola(sesion?.user.id)
  const enCurso = (eventos.data ?? []).filter((e) => e.estado === 'en_curso')
  const proximos = (eventos.data ?? []).filter((e) => e.estado === 'planeado').reverse()
  const vacia = eventos.isSuccess && enCurso.length + proximos.length === 0 && cola.errores === 0 && cola.pendientes === 0
  useReportarVacia('ferias', vacia)
  if (vacia) return null
  return (
    <TarjetaLista
      titulo="Ferias y eventos"
      icono={Tent}
      descripcion={
        cola.errores > 0
          ? `${cola.errores} registros con error por revisar`
          : cola.pendientes > 0
            ? `${cola.pendientes} registros sin enviar en este dispositivo`
            : undefined
      }
      tono={cola.errores > 0 ? 'alerta' : undefined}
      enlace="/ferias"
    >
      {[...enCurso, ...proximos].length === 0 ? (
        <p className="text-sm text-muted-foreground">{eventos.isPending ? '' : 'No hay eventos en curso ni próximos.'}</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {[...enCurso, ...proximos].slice(0, 4).map((e) => (
            <li key={e.id}>
              <Link to={`/ferias/${e.id}`} className="flex items-center justify-between gap-3 py-2 hover:underline">
                <span className="min-w-0 truncate">{e.nombre}</span>
                <Badge variant={e.estado === 'en_curso' ? 'success' : 'info'}>{e.estado === 'en_curso' ? 'En curso' : formatoFecha(e.fecha_inicio)}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </TarjetaLista>
  )
}

async function contar(consulta: PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await consulta
  if (error) throw error
  // Sin conteo no se puede afirmar que no haya pendientes: mejor error que "Listo".
  if (count === null) throw new Error('El servidor no devolvió el conteo')
  return count
}

/** Facturas que no salieron: les falta un dato o la DIAN las rechazó. Solo aparece si hay alguna. */
function TarjetaFacturas({ verContabilidad }: { verContabilidad: boolean }) {
  const abiertos = useDocumentosAbiertos()
  const conProblema = (abiertos.data ?? []).filter((d) => d.estado === 'rechazado' || d.estado === 'falta_dato')
  if (conProblema.length === 0) return null
  const ruta = (d: (typeof conProblema)[number]) =>
    d.origen === 'pedido' ? `/pedidos/${d.pedido_id}` : d.origen === 'cobro_feria' ? `/ferias/${d.evento_id}` : `/compras/${d.compra_id}`
  return (
    <TarjetaLista
      titulo="Facturas por revisar"
      icono={ReceiptText}
      tono="alerta"
      descripcion="La venta ya quedó guardada; a la factura le falta algo para salir."
      enlace={verContabilidad ? '/contabilidad#documentos-electronicos' : '/pedidos'}
    >
      <ul className="divide-y divide-border" data-lista="facturas-por-revisar">
        {conProblema.slice(0, 5).map((d) => (
          <li key={d.id} className="py-2.5">
            <Link to={ruta(d)} className="flex flex-col gap-0.5 text-sm">
              <span className="font-medium">
                {d.referencia} · {estadoParaMostrar(d).titulo}
              </span>
              {d.motivo && <span className="text-muted-foreground">{d.motivo}</span>}
            </Link>
          </li>
        ))}
      </ul>
      {conProblema.length > 5 && <p className="mt-2 text-sm text-muted-foreground">Y {conProblema.length - 5} más.</p>}
    </TarjetaLista>
  )
}

/** Datos sin confirmar que impiden calcular costos y márgenes con certeza. */
function TarjetaPorConfirmar() {
  const pendientes = useQuery({
    queryKey: ['inicio', 'pendientes'],
    queryFn: async () => {
      const [valoresReceta, recetasSinRendimiento, reglasPendientes] = await Promise.all([
        contar(supabase.from('receta_lineas').select('id', { count: 'exact', head: true }).eq('base_valor', 'pendiente')),
        contar(supabase.from('recetas').select('id', { count: 'exact', head: true }).is('rendimiento_cantidad', null)),
        contar(supabase.from('reglas_precio').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente_confirmar')),
      ])
      return { valoresReceta, recetasSinRendimiento, reglasPendientes }
    },
  })
  const d = pendientes.data
  if (d && d.valoresReceta + d.recetasSinRendimiento + d.reglasPendientes === 0) return null
  const filas = d
    ? [
        { icono: ClipboardList, texto: 'Valores de receta sin saber si son por helado o por lote', n: d.valoresReceta },
        { icono: ClipboardList, texto: 'Recetas sin rendimiento por tanda', n: d.recetasSinRendimiento },
        { icono: Tag, texto: 'Condiciones comerciales sin confirmar (no se aplican)', n: d.reglasPendientes },
      ]
    : []
  return (
    <TarjetaLista
      titulo="Datos por confirmar"
      icono={TriangleAlert}
      tono="alerta"
      descripcion="Mientras estén pendientes, los costos y márgenes no se calculan como exactos y la producción no descuenta ingredientes."
      enlace="/productos"
    >
      {pendientes.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : pendientes.isError ? (
        <p className="text-sm text-destructive">No se pudo cargar este resumen.</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {filas.map((f) => (
              <li key={f.texto} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex items-center gap-3 text-sm">
                  <f.icono className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {f.texto}
                </span>
                <Badge variant={f.n > 0 ? 'warning' : 'success'}>{f.n > 0 ? f.n : 'Listo'}</Badge>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/productos">Revisar recetas</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/clientes?vista=precios">Revisar precios</Link>
            </Button>
          </div>
        </>
      )}
    </TarjetaLista>
  )
}
