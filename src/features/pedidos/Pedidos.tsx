import { ClipboardList, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { TarjetaPedido } from '@/components/pedidos/TarjetaPedido'
import { Button } from '@/components/ui/button'
import { useEstadosPedido } from '@/lib/queries/clientes'
import { usePedidos } from '@/lib/queries/pedidos'
import { coincide } from '@/lib/texto'
import { cn } from '@/lib/utils'

const ACTIVOS = 'activos'
const TODOS = 'todos'

export function Pedidos() {
  const pedidos = usePedidos()
  const estados = useEstadosPedido()
  const [filtro, setFiltro] = useState<string>(ACTIVOS)
  const [busqueda, setBusqueda] = useState('')

  const finales = new Set((estados.data ?? []).filter((e) => e.es_final).map((e) => e.codigo))
  const datos = pedidos.data ?? []
  const conteo = (codigo: string) => datos.filter((p) => p.estado === codigo).length
  const activos = datos.filter((p) => !finales.has(p.estado))
  // Sin ningún pedido, el buscador y ocho filtros en cero solo estorban.
  const sinPedidos = pedidos.isSuccess && datos.length === 0

  const filtrados = datos
    .filter((p) => (filtro === TODOS ? true : filtro === ACTIVOS ? !finales.has(p.estado) : p.estado === filtro))
    .filter((p) => coincide(`#${p.id} ${p.cliente}`, busqueda))
  // Activos: primero lo que hay que entregar antes; sin fecha al final.
  if (filtro === ACTIVOS) {
    filtrados.sort((a, b) => (a.fecha_solicitada ?? '9999').localeCompare(b.fecha_solicitada ?? '9999') || a.id - b.id)
  }

  const chips = [
    { codigo: ACTIVOS, nombre: 'Activos', n: activos.length },
    ...(estados.data ?? []).filter((e) => e.activo).map((e) => ({ codigo: e.codigo, nombre: e.nombre, n: conteo(e.codigo) })),
    { codigo: TODOS, nombre: 'Todos', n: datos.length },
  ]

  return (
    <>
      <EncabezadoPagina
        titulo="Pedidos"
        descripcion="Pedidos de clientes y del portal mayorista."
        acciones={
          <Button asChild>
            <Link to="/pedidos/nuevo">
              <Plus data-icon="inline-start" />
              Nuevo pedido
            </Link>
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        {!sinPedidos && <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar por cliente o número" />}
        {!sinPedidos && (
          <div className="-mx-4 flex gap-2 overflow-x-auto scrollbar-none px-4 pb-1 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label="Filtrar por estado">
            {chips.map((c) => (
              <button
                key={c.codigo}
                type="button"
                aria-pressed={filtro === c.codigo}
                onClick={() => setFiltro(c.codigo)}
                className={cn(
                  'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors',
                  filtro === c.codigo ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
                )}
              >
                {c.nombre}
                <span className={cn('tabular-nums', filtro === c.codigo ? 'opacity-80' : 'text-muted-foreground')}>{c.n}</span>
              </button>
            ))}
          </div>
        )}

        {pedidos.isPending ? (
          <ListaCargando />
        ) : pedidos.isError ? (
          <ErrorCarga error={pedidos.error} alReintentar={() => pedidos.refetch()} />
        ) : datos.length === 0 ? (
          <EstadoVacio
            icono={ClipboardList}
            titulo="Aún no hay pedidos"
            descripcion="Registra el primero con «Nuevo pedido» o espera los que lleguen por el portal mayorista."
          />
        ) : filtrados.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No hay pedidos con este filtro.</p>
        ) : (
          <ul className="grid gap-3">
            {filtrados.map((p) => (
              <li key={p.id}>
                <TarjetaPedido pedido={p} enlace={`/pedidos/${p.id}`} cerrado={finales.has(p.estado)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
