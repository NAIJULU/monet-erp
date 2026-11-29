import { ChevronRight, Hand } from 'lucide-react'
import { InsigniaRegla } from '@/components/Insignias'
import { formatoPesos } from '@/lib/formato'
import { describirRango } from '@/lib/precios'
import type { ReglaPrecio } from '@/lib/tipos'

export function FilaRegla({
  regla,
  producto,
  alEditar,
  conflicto,
}: {
  regla: ReglaPrecio
  producto: string
  alEditar?: () => void
  conflicto?: boolean
}) {
  const contenido = (
    <>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{regla.nombre}</p>
        <p className="text-sm text-muted-foreground">
          {producto} · {describirRango(regla.cantidad_min, regla.cantidad_max)}
          {regla.periodo === 'semanal' && ' por semana'}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <InsigniaRegla estado={regla.estado} />
          {regla.estado === 'activa' && !regla.aplica_automaticamente && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Hand className="size-3.5" aria-hidden="true" /> Se aplica a mano
            </span>
          )}
          {conflicto && <span className="text-xs font-medium text-destructive">Se cruza con otro tramo</span>}
        </div>
      </div>
      <p className="shrink-0 text-right font-semibold tabular-nums">
        {regla.precio_unitario !== null ? formatoPesos(regla.precio_unitario) : <span className="text-muted-foreground">Sin precio</span>}
      </p>
      {alEditar && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
    </>
  )
  return (
    <li>
      {alEditar ? (
        <button
          type="button"
          onClick={alEditar}
          className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
        >
          {contenido}
        </button>
      ) : (
        <div className="flex items-center gap-3 px-3 py-3">{contenido}</div>
      )}
    </li>
  )
}
