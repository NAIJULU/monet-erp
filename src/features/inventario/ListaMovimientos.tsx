import { History } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { FilaPastillas, Pastilla } from '@/components/Pastilla'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { usePerfil } from '@/lib/auth'
import { formatoFecha } from '@/lib/formato'
import { formatoCambio, NOMBRE_MOVIMIENTO, type TipoMovimiento } from '@/lib/inventario'
import { veCompras } from '@/lib/permisos'
import { useMovimientos } from '@/lib/queries/inventario'
import { coincide } from '@/lib/texto'
import { cn } from '@/lib/utils'

const FILTROS: { clave: 'todos' | TipoMovimiento; nombre: string }[] = [
  { clave: 'todos', nombre: 'Todos' },
  { clave: 'entrada', nombre: 'Entradas' },
  { clave: 'produccion', nombre: 'Producción' },
  { clave: 'consumo_produccion', nombre: 'Consumos' },
  { clave: 'venta', nombre: 'Entregas' },
  { clave: 'merma', nombre: 'Mermas' },
  { clave: 'ajuste', nombre: 'Ajustes' },
]

export function ListaMovimientos() {
  const movimientos = useMovimientos()
  const abreCompras = veCompras(usePerfil().data)
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]['clave']>('todos')
  const [busqueda, setBusqueda] = useState('')

  if (movimientos.isPending) return <ListaCargando />
  if (movimientos.isError) return <ErrorCarga error={movimientos.error} alReintentar={() => movimientos.refetch()} />

  const visibles = movimientos.data
    .filter((m) => filtro === 'todos' || m.tipo === filtro)
    .filter((m) => coincide(`${m.nombre} ${m.motivo ?? ''}`, busqueda))

  return (
    <div className="flex flex-col gap-4">
      <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar movimiento" />
      <FilaPastillas etiqueta="Filtrar por tipo">
        {FILTROS.map((f) => (
          <Pastilla key={f.clave} activa={filtro === f.clave} onClick={() => setFiltro(f.clave)}>
            {f.nombre}
          </Pastilla>
        ))}
      </FilaPastillas>
      {movimientos.data.length === 0 ? (
        <EstadoVacio icono={History} titulo="Sin movimientos todavía" descripcion="Aquí quedará cada compra, producción, entrega, merma y ajuste." />
      ) : visibles.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No hay movimientos con este filtro.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {visibles.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">{m.nombre}</p>
                <p className="text-sm text-muted-foreground">
                  {NOMBRE_MOVIMIENTO[m.tipo]} · {formatoFecha(m.fecha)}
                  {m.pedido_id && (
                    <>
                      {' · '}
                      <Link to={`/pedidos/${m.pedido_id}`} className="underline-offset-4 hover:underline">
                        Pedido #{m.pedido_id}
                      </Link>
                    </>
                  )}
                  {m.compra_id &&
                    (abreCompras ? (
                      <>
                        {' · '}
                        <Link to={`/compras/${m.compra_id}`} className="underline-offset-4 hover:underline">
                          Compra #{m.compra_id}
                        </Link>
                      </>
                    ) : (
                      ` · Compra #${m.compra_id}`
                    ))}
                </p>
                {m.motivo && (
                  <p className="text-sm text-muted-foreground">
                    {m.motivo}
                    {m.clase_merma === 'accidente' && ' · Accidente'}
                  </p>
                )}
              </div>
              <span className={cn('shrink-0 font-semibold tabular-nums', m.cantidad < 0 ? 'text-foreground' : 'text-success')}>
                {formatoCambio(m.cantidad, m.unidad)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
