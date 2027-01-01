import { ArrowDownToLine, ChevronDown, ChevronRight, ClipboardCheck, ClipboardList, Factory, PackageMinus, ShoppingBasket, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePerfil } from '@/lib/auth'
import { formatoFecha } from '@/lib/formato'
import { formatoCambio, formatoCantidad, NOMBRE_MOVIMIENTO, porProducir } from '@/lib/inventario'
import { esAdmin, tienePermiso } from '@/lib/permisos'
import { useExistencias, useMovimientos, type ItemInventario } from '@/lib/queries/inventario'
import { useEstadosPedido } from '@/lib/queries/clientes'
import { usePedidos } from '@/lib/queries/pedidos'
import { coincide } from '@/lib/texto'
import { cn } from '@/lib/utils'
import { HistorialCosto } from '@/features/productos/HistorialCosto'
import { ContarTodo } from './ContarTodo'
import { FormularioMovimiento, type ModoMovimiento } from './FormularioMovimiento'
import { FichaProduccion } from './FichaProduccion'
import { FormularioProduccion, type ProduccionBase } from './FormularioProduccion'
import { ListaMovimientos } from './ListaMovimientos'

type Accion = { tipo: 'produccion' } | { tipo: ModoMovimiento }

export function Inventario() {
  const { data: perfil } = usePerfil()
  const puedeInventario = tienePermiso(perfil, 'inventario')
  const puedeProduccion = tienePermiso(perfil, 'produccion')
  const puedeComprar = tienePermiso(perfil, 'compras')
  // La entrada suelta queda para la administración: lo comprado entra por Compras.
  const puedeEntrada = esAdmin(perfil)
  const hayOtros = puedeEntrada || puedeInventario
  const existencias = useExistencias()
  const [params, setParams] = useSearchParams()
  const vista = params.get('vista') === 'movimientos' ? 'movimientos' : 'existencias'
  const [accion, setAccion] = useState<(Accion & { clave?: string; base?: ProduccionBase }) | null>(null)
  const [itemAbierto, setItemAbierto] = useState<ItemInventario | null>(null)
  // El número se conserva al cerrar, para que la ficha no se vacíe mientras se esconde.
  const [produccion, setProduccion] = useState<{ id: number; abierta: boolean } | null>(null)
  const abrirProduccion = (id: number) => {
    setItemAbierto(null)
    setProduccion({ id, abierta: true })
  }
  const cerrarProduccion = () => setProduccion((p) => p && { ...p, abierta: false })

  const items = existencias.data ?? { productos: [], insumos: [] }
  // «?contar=todo» abre el conteo completo (lo enlaza la lista de arranque).
  const contandoTodo = puedeInventario && params.get('contar') === 'todo'
  const contarTodo = (v: boolean) =>
    setParams(
      (antes) => {
        const p = new URLSearchParams(antes)
        if (v) p.set('contar', 'todo')
        else p.delete('contar')
        return p
      },
      { replace: true },
    )
  const abrir = (a: Accion, clave?: string) => {
    setItemAbierto(null)
    setAccion({ ...a, clave })
  }

  return (
    <>
      <EncabezadoPagina titulo="Inventario y producción" ayuda="inventario" descripcion="Existencias, producción, mermas y ajustes. Lo comprado entra por Compras." />
      {/* Una acción principal y el resto agrupado, para que el usuario no tenga que escoger entre seis botones iguales. */}
      <div className="mb-5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {puedeProduccion && (
          <Button onClick={() => abrir({ tipo: 'produccion' })} className="col-span-2 sm:col-span-1">
            <Factory data-icon="inline-start" />
            Registrar producción
          </Button>
        )}
        {puedeComprar && (
          <Button asChild variant="outline" className={cn(!hayOtros && 'col-span-2 sm:col-span-1')}>
            <Link to="/compras/nueva">
              <ShoppingBasket data-icon="inline-start" />
              Registrar compra
            </Link>
          </Button>
        )}
        {hayOtros && (
          // No modal: cada opción abre una hoja, y un menú modal que se cierra mientras ella abre puede dejar la pantalla bloqueada.
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className={cn(!puedeComprar && 'col-span-2 sm:col-span-1')}>
                Otro movimiento
                <ChevronDown data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {puedeEntrada && (
                <DropdownMenuItem onSelect={() => abrir({ tipo: 'entrada' })}>
                  <ArrowDownToLine />
                  Entrada
                </DropdownMenuItem>
              )}
              {puedeInventario && (
                <>
                  <DropdownMenuItem onSelect={() => abrir({ tipo: 'merma' })}>
                    <PackageMinus />
                    Merma
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => abrir({ tipo: 'conteo' })}>
                    <ClipboardCheck />
                    Ajustar por conteo
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => contarTodo(true)}>
                    <ClipboardList />
                    Contar todo
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <ContarTodo abierta={contandoTodo && !existencias.isPending} alCambiar={contarTodo} items={items} />

      <Tabs value={vista} onValueChange={(v) => setParams(v === 'movimientos' ? { vista: v } : {}, { replace: true })}>
        <TabsList className="mb-4 w-full sm:w-fit">
          <TabsTrigger value="existencias">
            Existencias
          </TabsTrigger>
          <TabsTrigger value="movimientos">
            Movimientos
          </TabsTrigger>
        </TabsList>
        <TabsContent value="existencias">
          {existencias.isPending ? (
            <ListaCargando />
          ) : existencias.isError ? (
            <ErrorCarga error={existencias.error} alReintentar={() => existencias.refetch()} />
          ) : (
            <Existencias items={items} admin={esAdmin(perfil)} verPedidos={tienePermiso(perfil, 'pedidos')} alAbrir={setItemAbierto} />
          )}
        </TabsContent>
        <TabsContent value="movimientos">
          <ListaMovimientos alAbrirProduccion={abrirProduccion} />
        </TabsContent>
      </Tabs>

      <HojaItem
        item={itemAbierto}
        alCerrar={() => setItemAbierto(null)}
        puedeInventario={puedeInventario}
        puedeProduccion={puedeProduccion}
        puedeEntrada={puedeEntrada}
        puedeComprar={puedeComprar}
        alAccion={(a) => itemAbierto && abrir(a, itemAbierto.clave)}
        alAbrirProduccion={abrirProduccion}
      />
      <FichaProduccion
        id={produccion?.id ?? null}
        abierta={produccion?.abierta ?? false}
        alCerrar={cerrarProduccion}
        alRegistrarDeNuevo={(base) => {
          cerrarProduccion()
          setAccion({ tipo: 'produccion', base })
        }}
      />
      <FormularioProduccion
        abierta={accion?.tipo === 'produccion'}
        alCambiar={(v) => !v && setAccion(null)}
        productos={items.productos}
        claveInicial={accion?.clave}
        base={accion?.base}
      />
      {accion && accion.tipo !== 'produccion' && (
        <FormularioMovimiento
          abierta
          alCambiar={(v) => !v && setAccion(null)}
          modo={accion.tipo}
          items={items}
          claveInicial={accion.clave}
        />
      )}
    </>
  )
}

function Existencias({
  items,
  admin,
  verPedidos,
  alAbrir,
}: {
  items: { productos: ItemInventario[]; insumos: ItemInventario[] }
  admin: boolean
  verPedidos: boolean
  alAbrir: (i: ItemInventario) => void
}) {
  const [busqueda, setBusqueda] = useState('')
  const pedidos = usePedidos({ habilitado: verPedidos })
  const estados = useEstadosPedido()
  const finales = new Set((estados.data ?? []).filter((e) => e.es_final).map((e) => e.codigo))
  const faltantes = porProducir(
    (pedidos.data ?? []).filter((p) => !finales.has(p.estado)),
    new Map(items.productos.map((p) => [p.id, p.existencia])),
  )

  const alertas = [...items.productos, ...items.insumos].filter((i) => i.bajoMinimo || i.existencia < 0)
  const sinUnidad = items.insumos.filter((i) => i.unidad === null)
  const filtrar = (lista: ItemInventario[]) => lista.filter((i) => coincide(`${i.nombre} ${i.detalle}`, busqueda))

  return (
    <div className="flex flex-col gap-4">
      {alertas.length > 0 && (
        <Card className="border-destructive/30 bg-danger-soft/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TriangleAlert className="size-5 text-destructive" aria-hidden="true" />
              {alertas.length} {alertas.length === 1 ? 'alerta' : 'alertas'} de inventario
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {alertas.map((a) => (
                <li key={a.clave}>
                  <strong>{a.nombre}</strong>:{' '}
                  {a.existencia < 0
                    ? `existencia negativa (${formatoCantidad(a.existencia, a.unidad)}). Falta registrar producción o compras.`
                    : `${formatoCantidad(a.existencia, a.unidad)}, por debajo del mínimo (${formatoCantidad(a.minimo, a.unidad)}).`}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar en el inventario" />

      <Card>
        <CardHeader>
          <CardTitle>Producto terminado</CardTitle>
          {verPedidos && <CardDescription>“Por producir” compara los pedidos activos con la existencia.</CardDescription>}
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {filtrar(items.productos).map((p) => (
              <FilaItem key={p.clave} item={p} alAbrir={alAbrir} porProducir={verPedidos ? (faltantes.get(p.id)?.faltante ?? 0) : null} />
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ingredientes y empaques</CardTitle>
          {sinUnidad.length > 0 && (
            <CardDescription>
              {sinUnidad.length} sin unidad de inventario: no se pueden registrar ni descontar.
              {admin && (
                <>
                  {' '}
                  <Link to="/productos?vista=insumos" className="font-medium text-primary underline">
                    Configurar
                  </Link>
                </>
              )}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {filtrar(items.insumos.filter((i) => i.unidad !== null)).length > 0 ? (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {filtrar(items.insumos.filter((i) => i.unidad !== null)).map((i) => (
                <FilaItem key={i.clave} item={i} alAbrir={alAbrir} porProducir={null} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Ningún insumo con unidad de inventario todavía.</p>
          )}
          {filtrar(sinUnidad).length > 0 && (
            <details className="group rounded-xl border border-dashed border-border">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between px-3 text-sm font-medium">
                Sin unidad de inventario ({filtrar(sinUnidad).length})
                <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
              </summary>
              <ul className="divide-y divide-border border-t border-border">
                {filtrar(sinUnidad).map((i) => (
                  <FilaItem key={i.clave} item={i} alAbrir={alAbrir} porProducir={null} />
                ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function FilaItem({ item, alAbrir, porProducir }: { item: ItemInventario; alAbrir: (i: ItemInventario) => void; porProducir: number | null }) {
  const sinUnidad = item.unidad === null
  return (
    <li>
      <button
        type="button"
        onClick={() => alAbrir(item)}
        disabled={sinUnidad}
        className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent"
      >
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {item.nombre}
            {item.tipo === 'producto' && <span className="font-normal text-muted-foreground"> · {item.detalle}</span>}
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {item.bajoMinimo && <Badge variant="danger">Bajo el mínimo</Badge>}
            {item.existencia < 0 && <Badge variant="danger">Negativa</Badge>}
            {porProducir !== null && porProducir > 0 && <Badge variant="warning">Por producir: {porProducir}</Badge>}
            {sinUnidad && <Badge variant="neutral">Sin unidad</Badge>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn('font-semibold tabular-nums', item.existencia < 0 && 'text-destructive')}>
            {sinUnidad ? '—' : formatoCantidad(item.existencia, item.unidad)}
          </p>
          {item.minimo !== null && <p className="text-xs text-muted-foreground">Mín. {formatoCantidad(item.minimo, item.unidad)}</p>}
        </div>
        {!sinUnidad && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
      </button>
    </li>
  )
}

function HojaItem({
  item,
  alCerrar,
  puedeInventario,
  puedeProduccion,
  puedeEntrada,
  puedeComprar,
  alAccion,
  alAbrirProduccion,
}: {
  item: ItemInventario | null
  alCerrar: () => void
  puedeInventario: boolean
  puedeProduccion: boolean
  puedeEntrada: boolean
  puedeComprar: boolean
  alAccion: (a: Accion) => void
  alAbrirProduccion: (id: number) => void
}) {
  const movimientos = useMovimientos()
  const recientes = (movimientos.data ?? []).filter((m) => m.clave === item?.clave).slice(0, 8)
  return (
    <HojaFormulario
      abierta={item !== null}
      alCambiar={(v) => !v && alCerrar()}
      titulo={item ? `${item.nombre}${item.tipo === 'producto' ? ` · ${item.detalle}` : ''}` : ''}
      descripcion={item ? `Existencia: ${formatoCantidad(item.existencia, item.unidad)}` : undefined}
    >
      {item && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2">
            {puedeProduccion && item.tipo === 'producto' && (
              <Button className="col-span-2" onClick={() => alAccion({ tipo: 'produccion' })}>
                <Factory data-icon="inline-start" />
                Registrar producción
              </Button>
            )}
            {puedeComprar && item.tipo === 'insumo' && (
              <Button asChild variant="outline" className="col-span-2">
                <Link to="/compras/nueva">
                  <ShoppingBasket data-icon="inline-start" />
                  Registrar compra
                </Link>
              </Button>
            )}
            {puedeEntrada && (
              <Button variant="outline" className="col-span-2" onClick={() => alAccion({ tipo: 'entrada' })}>
                Entrada sin compra
              </Button>
            )}
            {puedeInventario && (
              <>
                <Button variant="outline" onClick={() => alAccion({ tipo: 'merma' })}>
                  Merma
                </Button>
                <Button variant="outline" onClick={() => alAccion({ tipo: 'conteo' })}>
                  Ajustar por conteo
                </Button>
              </>
            )}
          </div>
          <HistorialCosto item={{ tipo: item.tipo, id: item.id }} unidad={item.unidad} />
          <div>
            <h3 className="mb-2 text-sm font-semibold">Últimos movimientos</h3>
            {recientes.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {recientes.map((m) => (
                  <li key={m.id} className="flex justify-between gap-3 py-2">
                    <span>
                      {m.produccion_id ? (
                        <button
                          type="button"
                          onClick={() => alAbrirProduccion(m.produccion_id!)}
                          className="text-left font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                        >
                          {NOMBRE_MOVIMIENTO[m.tipo]} · {formatoFecha(m.fecha)}
                        </button>
                      ) : (
                        <>
                          {NOMBRE_MOVIMIENTO[m.tipo]} · {formatoFecha(m.fecha)}
                        </>
                      )}
                      {m.produccion_anulada && m.tipo !== 'ajuste' && (
                        <Badge variant="neutral" className="ml-1.5">
                          Anulada
                        </Badge>
                      )}
                      {m.motivo && <span className="block text-muted-foreground">{m.motivo}</span>}
                    </span>
                    <span className={cn('shrink-0 font-semibold tabular-nums', m.cantidad < 0 ? 'text-destructive' : 'text-success')}>
                      {formatoCambio(m.cantidad, m.unidad)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </HojaFormulario>
  )
}
