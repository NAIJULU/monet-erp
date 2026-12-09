import { ChevronRight, Refrigerator } from 'lucide-react'
import { Link } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { useEquipos } from '@/lib/queries/impuestos'
import { contar } from '@/lib/texto'

/** Los equipos comprados (congeladores, máquinas): lo que costaron y de qué compra vienen. */
export function Equipos() {
  const equipos = useEquipos()
  if (equipos.isPending) return <ListaCargando />
  if (equipos.isError) return <ErrorCarga error={equipos.error} alReintentar={() => equipos.refetch()} />

  const activos = equipos.data.filter((e) => e.estado === 'activo')
  if (equipos.data.length === 0) {
    return (
      <EstadoVacio
        icono={Refrigerator}
        titulo="Todavía no hay equipos"
        descripcion="Cuando se compre un congelador, una máquina o un mueble, se registra en Compras con «Agregar un equipo» y aparece aquí."
      />
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {contar(activos.length, 'equipo', 'equipos')} por {formatoPesos(activos.reduce((t, e) => t + e.costo, 0))}. Son de la empresa: no
        cuentan como gasto del mes en que se compraron. El desgaste (depreciación) se llevará más adelante.
      </p>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card" aria-label="Equipos">
        {equipos.data.map((e) => {
          const contenido = (
            <>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className={e.estado === 'anulado' ? 'truncate font-medium line-through' : 'truncate font-medium'}>{e.descripcion}</span>
                  {e.estado === 'anulado' && <Badge variant="neutral">Compra anulada</Badge>}
                </span>
                <span className="block truncate text-sm text-muted-foreground">
                  {[formatoFecha(e.fecha_compra), e.proveedor, e.compra_id ? `Compra #${e.compra_id}` : null, e.cuenta].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{formatoPesos(e.costo)}</span>
            </>
          )
          return (
            <li key={e.id}>
              {e.compra_id ? (
                <Link
                  to={`/compras/${e.compra_id}`}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
                >
                  {contenido}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              ) : (
                <div className="flex items-center gap-3 px-4 py-3">{contenido}</div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
