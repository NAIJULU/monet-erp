import { ChevronRight, IceCreamCone, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { InsigniaCosto } from '@/components/Insignias'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { costoReceta, margen } from '@/lib/costos'
import { formatoPesos } from '@/lib/formato'
import { precioAplicable } from '@/lib/precios'
import { useCatalogo } from '@/lib/queries/catalogo'
import { useReglasPrecio } from '@/lib/queries/clientes'
import { coincide } from '@/lib/texto'
import type { Presentacion, Producto, ReglaPrecio } from '@/lib/tipos'
import { FormularioProducto } from './FormularioProducto'
import { Insumos } from './Insumos'

export function Productos() {
  const [params, setParams] = useSearchParams()
  const vista = params.get('vista') === 'insumos' ? 'insumos' : 'productos'

  return (
    <>
      <EncabezadoPagina titulo="Productos y recetas" descripcion="Catálogo, recetas, costos e insumos." />
      <Tabs value={vista} onValueChange={(v) => setParams(v === 'insumos' ? { vista: v } : {}, { replace: true })}>
        <TabsList className="mb-4 w-full sm:w-fit">
          <TabsTrigger value="productos">
            Productos
          </TabsTrigger>
          <TabsTrigger value="insumos">
            Insumos
          </TabsTrigger>
        </TabsList>
        <TabsContent value="productos">
          <ListaProductos />
        </TabsContent>
        <TabsContent value="insumos">
          <Insumos />
        </TabsContent>
      </Tabs>
    </>
  )
}

function ListaProductos() {
  const catalogo = useCatalogo()
  const reglas = useReglasPrecio()
  const [busqueda, setBusqueda] = useState('')
  const [creando, setCreando] = useState(false)

  if (catalogo.isPending) return <ListaCargando />
  if (catalogo.isError) return <ErrorCarga error={catalogo.error} alReintentar={() => catalogo.refetch()} />

  const filas = catalogo.data.flatMap((p) => p.presentaciones.map((pr) => ({ producto: p, presentacion: pr })))
  const visibles = filas.filter(({ producto, presentacion }) => coincide(`${producto.nombre} ${presentacion.nombre}`, busqueda))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar producto" />
        </div>
        {/* Secundario: en esta pantalla lo principal es encontrar un producto, no crear uno. */}
        <Button variant="secondary" onClick={() => setCreando(true)}>
          <Plus data-icon="inline-start" />
          Nuevo producto
        </Button>
      </div>

      {filas.length === 0 ? (
        <EstadoVacio
          icono={IceCreamCone}
          titulo="Aún no hay productos"
          descripcion="Crea el primero para registrar su receta y sus costos."
          accion={<Button onClick={() => setCreando(true)}>Crear producto</Button>}
        />
      ) : visibles.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Ningún producto coincide con “{busqueda}”.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {visibles.map(({ producto, presentacion }) => (
            <li key={presentacion.id}>
              <TarjetaProducto producto={producto} presentacion={presentacion} reglas={reglas.data ?? []} />
            </li>
          ))}
        </ul>
      )}

      <FormularioProducto abierta={creando} alCambiar={setCreando} />
    </div>
  )
}

function TarjetaProducto({
  producto,
  presentacion,
  reglas,
}: {
  producto: Producto
  presentacion: Presentacion
  reglas: ReglaPrecio[]
}) {
  const costo = costoReceta(presentacion.receta ?? { rendimiento_cantidad: null, lineas: [] })
  const feria = precioAplicable(reglas, { clienteId: null, presentacionId: presentacion.id, cantidad: 1, canal: 'feria' })
  const valorCosto = costo.costoDelegando
  const aprox = costo.estado === 'aproximado' ? '≈ ' : ''

  return (
    <Link to={`/productos/${presentacion.id}`} className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
      <Card className="transition-colors hover:bg-muted/40">
        <CardContent className="flex items-center gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="tipo-encabezado">{producto.nombre}</h2>
              <span className="text-sm text-muted-foreground">· {presentacion.nombre}</span>
              {!producto.activo && <Badge variant="neutral">Inactivo</Badge>}
            </div>
            <InsigniaCosto estado={costo.estado} />
            {valorCosto !== null ? (
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <dt className="text-muted-foreground">Costo por unidad</dt>
                  <dd className="font-semibold tabular-nums">
                    {aprox}
                    {formatoPesos(valorCosto)}
                  </dd>
                </div>
                {feria?.precio_unitario ? (
                  <div>
                    <dt className="text-muted-foreground">Margen en feria</dt>
                    <dd className="font-semibold tabular-nums">
                      {aprox}
                      {formatoPesos(margen(feria.precio_unitario, valorCosto).utilidad)}
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">
                {costo.estado === 'sin_lineas'
                  ? 'Agrega los insumos de la receta.'
                  : `Faltan ${costo.faltantes} ${costo.faltantes === 1 ? 'dato' : 'datos'} para calcular costo y margen.`}
              </p>
            )}
          </div>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </CardContent>
      </Card>
    </Link>
  )
}
