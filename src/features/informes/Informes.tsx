import { ChartColumn, Download } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { EstadoVacio } from '@/components/EstadoVacio'
import { contar } from '@/lib/texto'
import { BarrasRanking } from '@/components/graficas/BarrasRanking'
import { ColumnasApiladas, type PuntoColumnas } from '@/components/graficas/ColumnasApiladas'
import { InsigniaCosto } from '@/components/Insignias'
import { SelectorPeriodo, rangoDe, type PeriodoExtendido } from '@/components/SelectorPeriodo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { costoPorUnidad, csvInventarioValorizado, resumenValorizado } from '@/lib/costeo'
import { descargarCSV } from '@/lib/descargas'
import { costosPorPresentacion } from '@/lib/costos'
import { formatoCosto, formatoFecha, formatoFechaHora, formatoNumero, formatoPesos, hoyBogota } from '@/lib/formato'
import { margenPorProducto, ranking, resumenVentas, ventasPorPeriodo, type FilaVenta } from '@/lib/informes'
import { formatoCantidad } from '@/lib/inventario'
import { useCatalogo } from '@/lib/queries/catalogo'
import { usePerfiles } from '@/lib/queries/ajustes'
import { useBitacora, useInformeVentas, type RegistroBitacora } from '@/lib/queries/informes'
import { useInventarioValorizado } from '@/lib/queries/inventario'
import { cn } from '@/lib/utils'
import { MARCA } from '@/lib/marca'

const SERIES = [
  { clave: 'mayorista', nombre: 'Pedidos', color: 'var(--serie-pedidos)' },
  { clave: 'feria', nombre: 'Ferias', color: 'var(--serie-ferias)' },
]

const porcentaje = (p: number | null) =>
  p === null ? '—' : new Intl.NumberFormat('es-CO', { style: 'percent', maximumFractionDigits: 0 }).format(p)

export function Informes() {
  const [params, setParams] = useSearchParams()
  const vista = ['ventas', 'margen', 'inventario', 'actividad'].includes(params.get('vista') ?? '') ? params.get('vista')! : 'ventas'
  const [periodo, setPeriodo] = useState<PeriodoExtendido>('mes')
  const [rango, setRango] = useState(rangoDe('mes'))
  const ventas = useInformeVentas(rango.desde, rango.hasta)
  const catalogo = useCatalogo()

  return (
    <>
      <EncabezadoPagina titulo="Informes" descripcion="Ventas, margen estimado, inventario y actividad." />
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
        <Tabs value={vista} onValueChange={(v) => setParams(v === 'ventas' ? {} : { vista: v }, { replace: true })}>
          <TabsList className="mb-4 w-full sm:w-auto">
            <TabsTrigger value="ventas" className="flex-1 sm:flex-none">
              Ventas
            </TabsTrigger>
            <TabsTrigger value="margen" className="flex-1 sm:flex-none">
              Margen
            </TabsTrigger>
            <TabsTrigger value="inventario" className="flex-1 sm:flex-none">
              Inventario
            </TabsTrigger>
            <TabsTrigger value="actividad" className="flex-1 sm:flex-none">
              Actividad
            </TabsTrigger>
          </TabsList>
          <TabsContent value="ventas">
            {ventas.isPending ? (
              <ListaCargando />
            ) : ventas.isError ? (
              <ErrorCarga error={ventas.error} alReintentar={() => ventas.refetch()} />
            ) : (
              <InformeVentas filas={ventas.data} desde={rango.desde} hasta={rango.hasta} />
            )}
          </TabsContent>
          <TabsContent value="margen">
            {ventas.isPending || catalogo.isPending ? (
              <ListaCargando />
            ) : ventas.isError ? (
              <ErrorCarga error={ventas.error} alReintentar={() => ventas.refetch()} />
            ) : (
              <InformeMargen filas={ventas.data} catalogo={catalogo.data ?? []} />
            )}
          </TabsContent>
          <TabsContent value="inventario">
            <InformeInventario />
          </TabsContent>
          <TabsContent value="actividad">
            <InformeActividad />
          </TabsContent>
        </Tabs>
      </div>
    </>
  )
}

/* ------------------------------------------------------------------------- */

function InformeVentas({ filas, desde, hasta }: { filas: FilaVenta[]; desde: string; hasta: string }) {
  const r = resumenVentas(filas)
  const { porMes, puntos } = ventasPorPeriodo(filas, desde, hasta)
  const datos: PuntoColumnas[] = puntos.map((p) => {
    const [a, m, d] = p.clave.split('-')
    const etiquetaLarga = porMes
      ? new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${p.clave}-15T12:00:00Z`))
      : formatoFecha(p.clave, 'larga')
    return { clave: p.clave, etiqueta: porMes ? `${m}/${a.slice(2)}` : String(Number(d)), etiquetaLarga, valores: { mayorista: p.mayorista, feria: p.feria } }
  })
  const productos = ranking(filas, (f) => ({ clave: String(f.presentacion_id), etiqueta: f.producto }))
  const clientes = ranking(filas, (f) => (f.cliente_id ? { clave: String(f.cliente_id), etiqueta: f.cliente ?? 'Cliente' } : null))
  const eventos = ranking(filas, (f) => (f.evento_id ? { clave: String(f.evento_id), etiqueta: f.evento ?? 'Evento' } : null))

  const exportar = () => {
    const celda = (v: string | number) => (/[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))
    const encabezado = ['Fecha', 'Canal', 'Pedido', 'Cliente', 'Evento', 'Producto', 'Unidades', 'Total', 'Precio por confirmar']
    const lineas = filas.map((f) =>
      [f.fecha, f.canal === 'feria' ? 'Feria' : 'Pedido', f.pedido_id ? `#${f.pedido_id}` : '', f.cliente ?? '', f.evento ?? '', f.producto, f.unidades, f.total, f.sin_precio ? 'Sí' : 'No']
        .map(celda)
        .join(';'),
    )
    const blob = new Blob(['﻿' + [encabezado.join(';'), ...lineas].join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${MARCA.prefijoArchivo}-ventas-${desde}_a_${hasta}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile etiqueta="Ventas" valor={formatoPesos(r.total)} />
        <Tile etiqueta="Pedidos entregados" valor={formatoPesos(r.mayorista)} detalle={contar(r.pedidos, 'pedido')} />
        <Tile etiqueta="Ferias y eventos" valor={formatoPesos(r.feria)} />
        <Tile etiqueta="Unidades" valor={formatoNumero(r.unidades)} />
      </div>
      {r.lineasSinPrecio > 0 && (
        <p className="text-sm text-warning">{r.lineasSinPrecio} productos entregados tienen el precio por confirmar y no suman al total.</p>
      )}
      {filas.length === 0 ? (
        // Una gráfica en cero y dos rankings vacíos no dicen nada: un solo mensaje basta.
        <EstadoVacio
          icono={ChartColumn}
          titulo="Sin ventas en este periodo"
          descripcion="Aquí verás las ventas por día, por producto y por cliente cuando se entreguen pedidos o se vendan en ferias."
        />
      ) : (
        <>
          <Card>
            <CardContent>
              <ColumnasApiladas titulo={porMes ? 'Ventas por mes' : 'Ventas por día'} puntos={datos} series={SERIES} />
            </CardContent>
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardContent>
                <BarrasRanking titulo="Por producto" filas={productos} vacio="Sin ventas en el periodo." color="neutro" />
              </CardContent>
            </Card>
            <Card>
              <CardContent className="flex flex-col gap-6">
                <BarrasRanking titulo="Por cliente" filas={clientes} vacio="Sin pedidos entregados en el periodo." color="pedidos" />
                {eventos.length > 0 && <BarrasRanking titulo="Por evento" filas={eventos} vacio="" color="ferias" />}
              </CardContent>
            </Card>
          </div>
          <Button variant="outline" className="self-start" onClick={exportar}>
            <Download data-icon="inline-start" />
            Exportar detalle a Excel (CSV)
          </Button>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Ventas = pedidos entregados (en la fecha de entrega) + ventas de ferias ya sincronizadas. Un pedido reabierto deja de contar.
      </p>
    </div>
  )
}

function Tile({ etiqueta, valor, detalle }: { etiqueta: string; valor: string; detalle?: string }) {
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">{etiqueta}</p>
        <p className="text-xl font-semibold">{valor}</p>
        {detalle && <p className="text-xs text-muted-foreground">{detalle}</p>}
      </CardContent>
    </Card>
  )
}

function InformeMargen({ filas, catalogo }: { filas: FilaVenta[]; catalogo: Parameters<typeof costosPorPresentacion>[0] }) {
  const m = margenPorProducto(filas, costosPorPresentacion(catalogo))
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Tile etiqueta="Ventas con costo conocido" valor={formatoPesos(m.ventasConCosto)} />
        <Tile etiqueta="Costo estimado" valor={formatoPesos(m.costoConocido)} detalle="Con procesos pagados a terceros" />
        <Tile
          etiqueta="Margen estimado"
          valor={m.ventasConCosto === 0 ? 'Sin calcular' : `${m.aproximado ? '≈ ' : ''}${formatoPesos(m.margenConocido)}`}
        />
      </div>
      {m.unidadesSinCosto > 0 && (
        <p className="rounded-xl bg-warning-soft/60 px-3 py-2 text-sm text-warning">
          {formatoNumero(m.unidadesSinCosto)} unidades ({formatoPesos(m.ventasSinCosto)} en ventas) no tienen costo confirmado y no se incluyen en el
          margen. Confírmalos en Productos y recetas.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Margen por producto</CardTitle>
          <CardDescription>El costo por unidad viene de la receta. No incluye la mano de obra de la dueña.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {m.lineas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin ventas en el periodo.</p>
          ) : (
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 font-medium">Producto</th>
                  <th className="py-2 text-right font-medium">Unidades</th>
                  <th className="py-2 text-right font-medium">Ventas</th>
                  <th className="py-2 text-right font-medium">Costo unitario</th>
                  <th className="py-2 text-right font-medium">Margen</th>
                  <th className="py-2 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {m.lineas.map((l) => (
                  <tr key={l.presentacion_id} className="border-t border-border">
                    <td className="py-2">
                      <span className="block">{l.producto}</span>
                      <InsigniaCosto estado={l.estado} />
                    </td>
                    <td className="py-2 text-right">{formatoNumero(l.unidades)}</td>
                    <td className="py-2 text-right">{formatoPesos(l.ventas)}</td>
                    <td className="py-2 text-right">{l.costoUnitario === null ? 'Sin confirmar' : `${l.estado === 'aproximado' ? '≈ ' : ''}${formatoCosto(l.costoUnitario)}`}</td>
                    <td className={cn('py-2 text-right font-medium', l.margen !== null && l.margen < 0 && 'text-destructive')}>
                      {l.margen === null ? '—' : formatoPesos(l.margen)}
                    </td>
                    <td className="py-2 text-right">{porcentaje(l.porcentaje)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function InformeInventario() {
  const hoy = hoyBogota()
  const [fecha, setFecha] = useState(hoy)
  const inv = useInventarioValorizado(fecha === hoy ? null : fecha)
  if (inv.isPending) return <ListaCargando />
  if (inv.isError) return <ErrorCarga error={inv.error} alReintentar={() => inv.refetch()} />
  const r = resumenValorizado(inv.data)
  const filas = inv.data.items
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field className="w-44">
          <FieldLabel htmlFor="inv-fecha">Inventario al</FieldLabel>
          <Input id="inv-fecha" type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value || hoy)} />
        </Field>
        <Button
          variant="outline"
          disabled={filas.length === 0}
          onClick={() => descargarCSV(`inventario-valorizado-${inv.data.fecha}.csv`, csvInventarioValorizado(inv.data))}
        >
          <Download data-icon="inline-start" />
          Descargar inventario
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Tile etiqueta="Valor del inventario" valor={formatoPesos(r.total)} detalle="Al costo de lo que entró" />
        <Tile etiqueta="Insumos y empaques" valor={formatoPesos(r.insumos)} />
        <Tile etiqueta="Producto terminado" valor={formatoPesos(r.productos)} />
      </div>
      {(r.descubiertos > 0 || r.estimados > 0 || inv.data.sin_valorizar > 0) && (
        <p className="rounded-xl bg-warning-soft/60 px-3 py-2 text-sm">
          {[
            r.descubiertos > 0 ? `${contar(r.descubiertos, 'ítem se gastó', 'ítems se gastaron')} más de lo que había entrado` : null,
            r.estimados > 0 ? `${contar(r.estimados, 'ítem tiene', 'ítems tienen')} costo estimado o incompleto` : null,
            inv.data.sin_valorizar > 0 ? `${contar(inv.data.sin_valorizar, 'movimiento está', 'movimientos están')} sin costear` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
          . El valor es firme cuando todo entra por Compras y Producción.
        </p>
      )}
      <Card>
        <CardContent className="overflow-x-auto">
          {filas.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No había inventario con costo en esa fecha.</p>
          ) : (
            <table className="w-full min-w-[32rem] text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 font-medium">Ítem</th>
                  <th className="py-2 text-right font-medium">Existencia</th>
                  <th className="py-2 text-right font-medium">Costo por unidad</th>
                  <th className="py-2 text-right font-medium">Valor</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {filas.map((f) => {
                  const unitario = costoPorUnidad(f.valor, f.cantidad)
                  return (
                    <tr key={`${f.tipo}-${f.id}`} className="border-t border-border">
                      <td className="py-2">
                        <span className="flex flex-wrap items-center gap-2">
                          {f.nombre}
                          {f.descubierto && <Badge variant="warning">Sin existencias</Badge>}
                          {f.incompleto && <Badge variant="warning">Costo incompleto</Badge>}
                          {f.estimado && !f.incompleto && <Badge variant="neutral">Estimado</Badge>}
                        </span>
                      </td>
                      <td className={cn('py-2 text-right', f.cantidad < 0 && 'text-destructive')}>{formatoCantidad(f.cantidad, f.unidad)}</td>
                      <td className="py-2 text-right">{unitario === null || f.valor === 0 ? 'Sin costo' : formatoCosto(unitario)}</td>
                      <td className="py-2 text-right">{formatoPesos(f.valor)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Sale primero lo más antiguo: cada existencia vale lo que costaron las entradas que aún no se han gastado. No depende del
        periodo elegido arriba.
      </p>
    </div>
  )
}

const TABLA: Record<string, string> = {
  perfiles: 'Cuenta',
  reglas_precio: 'Regla de precio',
  insumo_costos: 'Costo de insumo',
  receta_lineas: 'Línea de receta',
  pedidos: 'Pedido',
  producciones: 'Producción',
  movimientos_inventario: 'Movimiento de inventario',
  movimientos_financieros: 'Ingreso o gasto',
  evento_ventas: 'Venta en feria',
}
const ACCION = { insert: 'creó', update: 'cambió', delete: 'borró' } as const

function describir(r: RegistroBitacora): string {
  const d = r.datos ?? {}
  const extra =
    r.tabla === 'pedidos' && d.estado
      ? ` (estado: ${String(d.estado).replace('_', ' ')})`
      : r.tabla === 'movimientos_financieros' && d.concepto
        ? ` (${String(d.concepto)})`
        : r.tabla === 'movimientos_inventario' && d.tipo
          ? ` (${String(d.tipo).replace('_', ' ')})`
          : ''
  return `${ACCION[r.accion]} ${TABLA[r.tabla] ?? r.tabla}${r.registro_id ? ` #${r.registro_id}` : ''}${extra}`
}

function InformeActividad() {
  const bitacora = useBitacora()
  const perfiles = usePerfiles()
  if (bitacora.isPending) return <ListaCargando />
  if (bitacora.isError) return <ErrorCarga error={bitacora.error} alReintentar={() => bitacora.refetch()} />
  const nombre = (id: string | null) => (id ? (perfiles.data?.find((p) => p.id === id)?.nombre || perfiles.data?.find((p) => p.id === id)?.correo || 'Alguien') : 'El sistema')
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Últimos 100 cambios</CardTitle>
        <CardDescription>Quién hizo qué y cuándo, en pedidos, dinero, inventario, precios, costos y cuentas.</CardDescription>
      </CardHeader>
      <CardContent>
        {bitacora.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin actividad todavía.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {bitacora.data.map((r) => (
              <li key={r.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:justify-between sm:gap-3">
                <span>
                  <strong className="font-medium">{nombre(r.usuario)}</strong> {describir(r)}
                </span>
                <span className="shrink-0 text-muted-foreground">{formatoFechaHora(r.creado_en)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
