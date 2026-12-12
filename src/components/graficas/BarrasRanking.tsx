import { formatoNumero, formatoPesos } from '@/lib/formato'
import type { FilaRanking } from '@/lib/informes'

const COLORES = { pedidos: 'bg-serie-pedidos', ferias: 'bg-serie-ferias', neutro: 'bg-muted-foreground' } as const

/**
 * Barras horizontales ordenadas (una serie, un color), valor en la punta.
 * Los rankings van en neutro: verde y arequipe quedan solo para la serie
 * Pedidos y Ferias de la gráfica, para que cada color diga una sola cosa.
 */
export function BarrasRanking({ titulo, filas, vacio, limite = 8, color }: {
  titulo: string
  filas: FilaRanking[]
  vacio: string
  limite?: number
  color: keyof typeof COLORES
}) {
  const visibles = filas.slice(0, limite)
  const resto = filas.slice(limite)
  const max = Math.max(1, ...visibles.map((f) => f.total))
  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="font-semibold">{titulo}</figcaption>
      {visibles.length === 0 ? (
        <p className="text-sm text-muted-foreground">{vacio}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {visibles.map((f) => (
            <li key={f.clave} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{f.etiqueta}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{formatoNumero(f.unidades)} und</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-3 min-w-0 flex-1">
                  <div
                    className={`h-3 rounded-r-[4px] ${COLORES[color]}`}
                    style={{ width: `${Math.max(1, (f.total / max) * 100)}%` }}
                    role="img"
                    aria-label={`${f.etiqueta}: ${formatoPesos(f.total)}`}
                  />
                </div>
                <span className="w-24 shrink-0 text-right text-sm font-semibold tabular-nums">{formatoPesos(f.total)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {resto.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Otros {resto.length}: {formatoPesos(resto.reduce((s, f) => s + f.total, 0))}
        </p>
      )}
    </figure>
  )
}
