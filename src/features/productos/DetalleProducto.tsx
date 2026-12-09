import { ArrowLeft, ChevronRight, Pencil, Plus, SearchX } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { InsigniaBase, InsigniaDato } from '@/components/Insignias'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { costoReceta, TEXTO_FALTA, type CostoLinea } from '@/lib/costos'
import { formatoCosto, formatoNumero } from '@/lib/formato'
import { useCatalogo } from '@/lib/queries/catalogo'
import { useClientes, useReglasPrecio } from '@/lib/queries/clientes'
import type { LineaReceta, Receta } from '@/lib/tipos'
import { NOMBRE_UNIDAD } from '@/lib/unidades'
import { ConfirmarBases } from './ConfirmarBases'
import { FormularioLinea } from './FormularioLinea'
import { FormularioProducto } from './FormularioProducto'
import { FormularioRendimiento } from './FormularioRendimiento'
import { HistorialCosto } from './HistorialCosto'
import { ImpuestosProducto } from './ImpuestosProducto'
import { TarjetaCosto } from './TarjetaCosto'

export function DetalleProducto() {
  const { presentacionId } = useParams()
  const catalogo = useCatalogo()
  const reglas = useReglasPrecio()
  const clientes = useClientes()
  const [editandoProducto, setEditandoProducto] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  const [rendimiento, setRendimiento] = useState(false)
  const [linea, setLinea] = useState<LineaReceta | 'nueva' | null>(null)

  if (catalogo.isPending) return <ListaCargando />
  if (catalogo.isError) return <ErrorCarga error={catalogo.error} alReintentar={() => catalogo.refetch()} />

  const producto = catalogo.data.find((p) => p.presentaciones.some((pr) => String(pr.id) === presentacionId))
  const presentacion = producto?.presentaciones.find((pr) => String(pr.id) === presentacionId)
  if (!producto || !presentacion) {
    return (
      <EstadoVacio
        icono={SearchX}
        titulo="No encontramos este producto"
        accion={
          <Button asChild>
            <Link to="/productos">Ver productos</Link>
          </Button>
        }
      />
    )
  }

  const receta: Receta = presentacion.receta ?? {
    id: 0,
    presentacion_id: presentacion.id,
    rendimiento_cantidad: null,
    rendimiento_unidad: 'und',
    nota: null,
    lineas: [],
  }
  const costo = costoReceta(receta)

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/productos">
          <ArrowLeft data-icon="inline-start" />
          Productos
        </Link>
      </Button>
      <EncabezadoPagina
        titulo={producto.nombre}
        descripcion={
          <span className="flex flex-wrap items-center gap-2">
            {presentacion.nombre}
            {!producto.activo && <Badge variant="neutral">Inactivo</Badge>}
            {producto.descripcion && <span>· {producto.descripcion}</span>}
          </span>
        }
        acciones={
          <Button variant="outline" onClick={() => setEditandoProducto(true)}>
            <Pencil data-icon="inline-start" />
            Editar
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="lg:sticky lg:top-20 lg:self-start">
          <TarjetaCosto
            costo={costo}
            presentacionId={presentacion.id}
            reglas={reglas.data ?? []}
            clientes={clientes.data ?? []}
            alConfirmar={() => setConfirmando(true)}
          />
          <div className="mt-4 rounded-2xl bg-card">
            <HistorialCosto item={{ tipo: 'producto', id: presentacion.id }} unidad="und" />
          </div>
          <ImpuestosProducto productoId={producto.id} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Receta</CardTitle>
            <CardDescription>
              Rinde:{' '}
              <strong className="text-foreground">
                {receta.rendimiento_cantidad === null
                  ? 'sin definir'
                  : `${formatoNumero(receta.rendimiento_cantidad, 3)} unidades por tanda`}
              </strong>
            </CardDescription>
            <CardAction>
              <Button variant="outline" size="sm" onClick={() => setRendimiento(true)} disabled={!presentacion.receta}>
                Rendimiento
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {receta.lineas.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">Esta receta aún no tiene insumos.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {receta.lineas.map((l, i) => (
                  <FilaLinea key={l.id} linea={l} costo={costo.lineas[i]} alEditar={() => setLinea(l)} />
                ))}
              </ul>
            )}
            <Button variant="outline" onClick={() => setLinea('nueva')} disabled={!presentacion.receta}>
              <Plus data-icon="inline-start" />
              Agregar insumo
            </Button>
          </CardContent>
        </Card>
      </div>

      <FormularioProducto
        abierta={editandoProducto}
        alCambiar={setEditandoProducto}
        producto={producto}
        presentacion={presentacion}
      />
      {presentacion.receta && (
        <>
          <ConfirmarBases abierta={confirmando} alCambiar={setConfirmando} receta={presentacion.receta} costo={costo} />
          <FormularioRendimiento abierta={rendimiento} alCambiar={setRendimiento} receta={presentacion.receta} />
          <FormularioLinea
            abierta={linea !== null}
            alCambiar={(v) => !v && setLinea(null)}
            receta={presentacion.receta}
            linea={linea === 'nueva' || linea === null ? undefined : linea}
          />
        </>
      )}
    </>
  )
}

function FilaLinea({ linea, costo, alEditar }: { linea: LineaReceta; costo: CostoLinea; alEditar: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={alEditar}
        className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
        aria-label={`Editar ${linea.insumo.nombre}`}
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{linea.insumo.nombre}</span>
            {linea.delegable && <Badge variant="info">Proceso delegable</Badge>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <InsigniaBase base={linea.base_valor} />
            <InsigniaDato estado={linea.estado_dato} />
          </div>
          <p className="text-sm text-muted-foreground">
            {linea.valor_registrado !== null && <>Anotado: {formatoCosto(linea.valor_registrado)}</>}
            {linea.cantidad !== null && linea.unidad && (
              <>
                {linea.valor_registrado !== null && ' · '}
                {formatoNumero(linea.cantidad, 3)} {NOMBRE_UNIDAD[linea.unidad]} por tanda
              </>
            )}
          </p>
        </div>
        <div className="shrink-0 text-right text-sm">
          {costo.costoUnidad !== null ? (
            <>
              <p className="font-semibold tabular-nums">
                {costo.aproximado ? '≈ ' : ''}
                {formatoCosto(costo.costoUnidad)}
              </p>
              <p className="text-muted-foreground">por unidad</p>
            </>
          ) : (
            <p className="max-w-32 text-warning">{costo.falta ? TEXTO_FALTA[costo.falta] : '—'}</p>
          )}
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  )
}
