import { Badge } from '@/components/ui/badge'
import { usePerfil } from '@/lib/auth'
import { capaEnUso, textoCapa } from '@/lib/costeo'
import { veContabilidad } from '@/lib/permisos'
import { useCapasDeItem } from '@/lib/queries/inventario'
import type { Unidad } from '@/lib/tipos'

/**
 * Cada entrada de un insumo o producto con lo que costó, cuánto queda y cuándo
 * se acabó. Sale primero lo más antiguo: así se ve desde cuándo cuesta más.
 */
export function HistorialCosto({ item, unidad }: { item: { tipo: 'insumo' | 'producto'; id: number }; unidad: Unidad | null }) {
  // Los costos los ven la administración y quien lleva la contabilidad: a los demás ni se les consulta.
  const veCostos = veContabilidad(usePerfil().data)
  const capas = useCapasDeItem(item, veCostos)
  if (!veCostos || capas.isPending || capas.isError) return null
  const enUso = capaEnUso(capas.data)
  const filas = [...capas.data].reverse()
  const recientes = filas.slice(0, 5)
  const anteriores = filas.slice(5)

  const renglon = (c: (typeof filas)[number]) => {
    const t = textoCapa(c, unidad, c.id === enUso?.id)
    return (
      <li key={c.id} className="py-2">
        <p className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
          {t.costo}
          {c.id === enUso?.id && <Badge variant="success">En uso</Badge>}
          {c.origen === 'descubierto' && <Badge variant="warning">Sin existencias</Badge>}
        </p>
        <p className="text-muted-foreground">{t.detalle}</p>
        {t.aviso && <p className="text-warning">{t.aviso}</p>}
      </li>
    )
  }

  return (
    <section aria-labelledby={`historial-costo-${item.tipo}-${item.id}`} className="rounded-xl border border-border px-3 py-2 text-sm">
      <h3 id={`historial-costo-${item.tipo}-${item.id}`} className="font-semibold">
        Historial de costo
      </h3>
      {filas.length === 0 ? (
        <p className="py-1 text-muted-foreground">
          Todavía no hay entradas con costo. Aparecen solas al registrar {item.tipo === 'insumo' ? 'una compra' : 'una producción'}.
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">Se gasta primero lo más antiguo.</p>
          <ul className="divide-y divide-border">{recientes.map(renglon)}</ul>
          {anteriores.length > 0 && (
            <details className="border-t border-border pt-2">
              <summary className="cursor-pointer font-medium">Ver las {anteriores.length} anteriores</summary>
              <ul className="divide-y divide-border">{anteriores.map(renglon)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}
