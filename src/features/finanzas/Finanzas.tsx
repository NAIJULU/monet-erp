import { ArrowDownLeft, ArrowUpRight, Download, Paperclip, ShoppingBasket, Tent, Wallet } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { SelectorPeriodo, type PeriodoExtendido } from '@/components/SelectorPeriodo'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CajaYBancos } from '@/features/tesoreria/CajaYBancos'
import { usePerfil } from '@/lib/auth'
import type { PagoPeriodo } from '@/lib/compras'
import { agruparVentasFeria, type IngresoFeria } from '@/lib/ferias'
import { aCSV, rangoPeriodo, resumenFinanciero, type MovimientoFinanciero, type TipoFinanciero } from '@/lib/finanzas'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { esAdmin, tienePermiso, veCompras } from '@/lib/permisos'
import { usePagosCompras } from '@/lib/queries/compras'
import { useVentasFeriaPeriodo } from '@/lib/queries/ferias'
import { useCategorias, useMovimientosFinancieros, USOS } from '@/lib/queries/finanzas'
import { coincide } from '@/lib/texto'
import { cn } from '@/lib/utils'
import { DetalleMovimiento } from './DetalleMovimiento'
import { FormularioFinanciero, type ValoresIniciales } from './FormularioFinanciero'
import { MARCA } from '@/lib/marca'


export function Finanzas() {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const puedeRegistrar = tienePermiso(perfil, 'finanzas')
  const [params, setParams] = useSearchParams()
  const [periodo, setPeriodo] = useState<PeriodoExtendido>('mes')
  const [rango, setRango] = useState(rangoPeriodo('mes'))
  const [tipo, setTipo] = useState<'todos' | TipoFinanciero>('todos')
  const [busqueda, setBusqueda] = useState('')
  const [formulario, setFormulario] = useState<{ movimiento?: MovimientoFinanciero; iniciales?: ValoresIniciales } | null>(null)
  const [detalle, setDetalle] = useState<MovimientoFinanciero | null>(null)
  const movimientos = useMovimientosFinancieros(rango.desde, rango.hasta)
  const verFerias = tienePermiso(perfil, 'ferias')
  const ventasFeria = useVentasFeriaPeriodo(rango.desde, rango.hasta, verFerias)
  const ingresosFeria = useMemo(() => agruparVentasFeria(ventasFeria.data ?? []), [ventasFeria.data])
  const verCompras = veCompras(perfil)
  const pagosCompras = usePagosCompras(rango.desde, rango.hasta, verCompras)

  // Abrir el formulario prellenado desde otras pantallas (pago de pedido, procesos delegados).
  useEffect(() => {
    const registrar = params.get('registrar')
    if (registrar !== 'ingreso' && registrar !== 'gasto') return
    setFormulario({
      iniciales: {
        tipo: registrar,
        concepto: params.get('concepto') ?? undefined,
        valor: params.get('valor') ? Number(params.get('valor')) : null,
        categoria_id: params.get('categoria_id') ? Number(params.get('categoria_id')) : null,
        uso: USOS.find((u) => u === params.get('uso')),
        categoria: params.get('categoria') ?? undefined,
        pedido_id: params.get('pedido') ? Number(params.get('pedido')) : null,
      },
    })
    setParams(params.get('vista') === 'caja' ? { vista: 'caja' } : {}, { replace: true })
  }, [params, setParams])
  const vista = params.get('vista') === 'caja' ? 'caja' : 'movimientos'

  const visibles = useMemo(
    () =>
      (movimientos.data ?? [])
        .filter((m) => tipo === 'todos' || m.tipo === tipo)
        .filter((m) => coincide(`${m.concepto} ${m.categoria ?? ''} ${m.metodo_pago ?? ''}`, busqueda)),
    [movimientos.data, tipo, busqueda],
  )
  // Las ventas de ferias son ingresos de caja: se suman como filas de solo lectura, con el nombre de su categoría.
  const categorias = useCategorias()
  const categoriaFeria = categorias.data?.find((c) => c.uso === 'venta_feria')?.nombre ?? 'Ventas en ferias'
  const feriaVisibles = ingresosFeria
    .filter(() => tipo !== 'gasto')
    .filter((g) => coincide(`${g.concepto} ${categoriaFeria} ${g.metodo_pago ?? ''}`, busqueda))
  const comoMovimiento = (g: IngresoFeria): MovimientoFinanciero => ({
    id: -1,
    fecha: g.fecha,
    tipo: 'ingreso',
    categoria_id: null,
    categoria: categoriaFeria,
    concepto: `${g.concepto} (${g.unidades} und)`,
    valor: g.valor,
    metodo_pago_id: null,
    metodo_pago: g.metodo_pago,
    pedido_id: null,
    evento_id: g.evento_id,
    comprobante_path: null,
    creado_por: null,
    creado_en: g.fecha,
  })
  // Lo pagado a proveedores es plata que salió: se suma a los gastos, también de solo lectura.
  const pagosVisibles = (pagosCompras.data ?? [])
    .filter(() => tipo !== 'ingreso')
    .filter((p) => coincide(`Pago de compra ${p.proveedor} ${p.resumen ?? ''} ${p.metodo}`, busqueda))
  const pagoComoMovimiento = (p: PagoPeriodo): MovimientoFinanciero => ({
    id: -1,
    fecha: p.fecha,
    tipo: 'gasto',
    categoria_id: null,
    categoria: 'Compras a proveedores',
    concepto: `Pago de compra · ${p.proveedor}${p.resumen ? ` (${p.resumen})` : ''}`,
    valor: p.valor,
    metodo_pago_id: p.metodo_pago_id,
    metodo_pago: p.metodo,
    pedido_id: null,
    evento_id: null,
    comprobante_path: null,
    creado_por: null,
    creado_en: p.fecha,
  })
  const todoComoMovimientos = [...visibles, ...feriaVisibles.map(comoMovimiento), ...pagosVisibles.map(pagoComoMovimiento)]
  const resumen = resumenFinanciero(todoComoMovimientos)
  const totalFeria = feriaVisibles.reduce((s, g) => s + g.valor, 0)
  const totalCompras = pagosVisibles.reduce((s, p) => s + p.valor, 0)
  const porDia = visibles.reduce<Record<string, (MovimientoFinanciero | IngresoFeria | PagoPeriodo)[]>>((acc, m) => {
    ;(acc[m.fecha] ??= []).push(m)
    return acc
  }, {})
  for (const g of feriaVisibles) (porDia[g.fecha] ??= []).push(g)
  for (const p of pagosVisibles) (porDia[p.fecha] ??= []).push(p)
  const dias = Object.keys(porDia).sort((a, b) => b.localeCompare(a))

  const exportar = () => {
    const filas = [...todoComoMovimientos].sort((a, b) => b.fecha.localeCompare(a.fecha))
    const blob = new Blob([aCSV(filas)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${MARCA.prefijoArchivo}-ingresos-gastos-${rango.desde}_a_${rango.hasta}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Ingresos y gastos"
        descripcion={admin ? 'Todo el dinero que entra y sale.' : 'Los ingresos y gastos que tú registras.'}
      />
      <Tabs value={vista} onValueChange={(v) => setParams(v === 'caja' ? { vista: 'caja' } : {}, { replace: true })}>
        <TabsList className="mb-4 w-full sm:w-auto">
          <TabsTrigger value="movimientos">Movimientos</TabsTrigger>
          <TabsTrigger value="caja">Caja y bancos</TabsTrigger>
        </TabsList>
        <TabsContent value="caja">
          <CajaYBancos />
        </TabsContent>
        <TabsContent value="movimientos">
      {puedeRegistrar && (
        <div className="mb-5 grid grid-cols-2 gap-2 sm:flex">
          <Button onClick={() => setFormulario({ iniciales: { tipo: 'ingreso' } })}>
            <ArrowDownLeft data-icon="inline-start" />
            Ingreso
          </Button>
          <Button variant="outline" onClick={() => setFormulario({ iniciales: { tipo: 'gasto' } })}>
            <ArrowUpRight data-icon="inline-start" />
            Gasto
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-4">
        <SelectorPeriodo
          opciones={['mes', 'mes_anterior', 'semana', 'personalizado']}
          periodo={periodo}
          rango={rango}
          alCambiar={(p, r) => {
            setPeriodo(p)
            setRango(r)
          }}
        />

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Card>
            <CardContent>
              <p className="text-sm text-muted-foreground">Ingresos</p>
              <p className="font-heading text-xl font-semibold text-success tabular-nums">{formatoPesos(resumen.ingresos)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <p className="text-sm text-muted-foreground">Gastos</p>
              <p className="font-heading text-xl font-semibold text-destructive tabular-nums">{formatoPesos(resumen.gastos)}</p>
            </CardContent>
          </Card>
          <Card className="col-span-2 md:col-span-1">
            <CardContent>
              <p className="text-sm text-muted-foreground">Diferencia</p>
              <p className={cn('font-heading text-xl font-semibold tabular-nums', resumen.saldo < 0 && 'text-destructive')}>
                {formatoPesos(resumen.saldo)}
              </p>
            </CardContent>
          </Card>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">
          {formatoFecha(rango.desde)} – {formatoFecha(rango.hasta)}
          {!admin && ' · solo tus registros'}
          {verFerias
            ? `. Incluye ${formatoPesos(totalFeria)} de ventas en ferias (solo las ya sincronizadas).`
            : '.'}
          {verCompras && totalCompras > 0 && ` Los gastos incluyen ${formatoPesos(totalCompras)} pagados a proveedores por compras.`}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="flex-1">
            <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar concepto o categoría" />
          </div>
          <div className="flex gap-2" role="group" aria-label="Tipo">
            {(
              [
                ['todos', 'Todos'],
                ['ingreso', 'Ingresos'],
                ['gasto', 'Gastos'],
              ] as const
            ).map(([valor, texto]) => (
              <Button key={valor} variant={tipo === valor ? 'default' : 'outline'} aria-pressed={tipo === valor} onClick={() => setTipo(valor)}>
                {texto}
              </Button>
            ))}
          </div>
        </div>

        {movimientos.isPending ? (
          <ListaCargando />
        ) : movimientos.isError ? (
          <ErrorCarga error={movimientos.error} alReintentar={() => movimientos.refetch()} />
        ) : visibles.length === 0 && feriaVisibles.length === 0 && pagosVisibles.length === 0 ? (
          <EstadoVacio
            icono={Wallet}
            titulo={movimientos.data.length === 0 ? 'Sin registros en este periodo' : 'Nada coincide con el filtro'}
            descripcion={puedeRegistrar ? 'Registra un ingreso o un gasto con los botones de arriba.' : undefined}
          />
        ) : (
          <>
            <div className="flex flex-col gap-4">
              {dias.map((dia) => [dia, porDia[dia]] as const).map(([dia, lista]) => (
                <section key={dia}>
                  <h2 className="mb-2 text-sm font-semibold text-muted-foreground first-letter:uppercase">{formatoFecha(dia, 'larga')}</h2>
                  <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
                    {lista.map((m) =>
                      'clave' in m ? (
                        <li key={m.clave}>
                          <Link
                            to={`/ferias/${m.evento_id}`}
                            className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
                          >
                            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-success-soft text-success">
                              <Tent className="size-4" aria-hidden="true" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{m.concepto}</span>
                              <span className="block truncate text-sm text-muted-foreground">
                                {m.unidades} und · {m.metodo_pago ?? 'Sin método'} · venta de feria
                              </span>
                            </span>
                            <span className="shrink-0 font-semibold text-success tabular-nums">+{formatoPesos(m.valor)}</span>
                          </Link>
                        </li>
                      ) : 'compra_id' in m ? (
                        <li key={`pago-compra-${m.id}`}>
                          <Link
                            to={`/compras/${m.compra_id}`}
                            className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
                          >
                            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-danger-soft text-destructive">
                              <ShoppingBasket className="size-4" aria-hidden="true" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">Pago de compra · {m.proveedor}</span>
                              <span className="block truncate text-sm text-muted-foreground">
                                {[m.resumen, m.metodo, `Compra #${m.compra_id}`].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                            <span className="shrink-0 font-semibold text-destructive tabular-nums">−{formatoPesos(m.valor)}</span>
                          </Link>
                        </li>
                      ) : (
                      <li key={m.id}>
                        <button
                          type="button"
                          onClick={() => setDetalle(m)}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
                        >
                          <span
                            className={cn(
                              'grid size-9 shrink-0 place-items-center rounded-full',
                              m.tipo === 'ingreso' ? 'bg-success-soft text-success' : 'bg-danger-soft text-destructive',
                            )}
                          >
                            {m.tipo === 'ingreso' ? <ArrowDownLeft className="size-4" aria-hidden="true" /> : <ArrowUpRight className="size-4" aria-hidden="true" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{m.concepto}</span>
                            <span className="block truncate text-sm text-muted-foreground">
                              {[m.categoria, m.metodo_pago, m.pedido_id ? `Pedido #${m.pedido_id}` : null].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          {m.comprobante_path && <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-label="Con comprobante" />}
                          <span className={cn('shrink-0 font-semibold tabular-nums', m.tipo === 'ingreso' ? 'text-success' : 'text-destructive')}>
                            {m.tipo === 'ingreso' ? '+' : '−'}
                            {formatoPesos(m.valor)}
                          </span>
                        </button>
                      </li>
                      ),
                    )}
                  </ul>
                </section>
              ))}
            </div>
            <Button variant="outline" className="self-start" onClick={exportar}>
              <Download data-icon="inline-start" />
              Exportar a Excel (CSV)
            </Button>
          </>
        )}
      </div>
        </TabsContent>
      </Tabs>

      <FormularioFinanciero
        abierta={formulario !== null}
        alCambiar={(v) => !v && setFormulario(null)}
        movimiento={formulario?.movimiento}
        iniciales={formulario?.iniciales}
      />
      <DetalleMovimiento
        movimiento={detalle}
        alCerrar={() => setDetalle(null)}
        puedeEditar={Boolean(detalle && (admin || (puedeRegistrar && detalle.creado_por === perfil?.id)))}
        puedeEliminar={admin}
        alEditar={(m) => {
          setDetalle(null)
          setFormulario({ movimiento: m })
        }}
      />
    </>
  )
}
