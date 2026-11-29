import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAncho } from '@/hooks/use-ancho'
import { marcasEje, pesosCompactos } from '@/lib/informes'
import { formatoPesos } from '@/lib/formato'

export interface SerieColumnas {
  clave: string
  nombre: string
  color: string
}

export interface PuntoColumnas {
  clave: string
  etiqueta: string
  etiquetaLarga: string
  valores: Record<string, number>
}

const ALTO = 220
const MARGEN = { arriba: 12, derecha: 8, abajo: 28, izquierda: 64 }
const GAP = 2

/** Camino de una barra con la punta redondeada (4 px) y la base recta. */
function barra(x: number, y: number, w: number, h: number, redondear: boolean) {
  if (h <= 0) return ''
  const r = redondear ? Math.min(4, w / 2, h) : 0
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`
}

/**
 * Columnas apiladas (dos series como máximo en este uso): leyenda arriba,
 * tooltip por columna con mouse y teclado, y vista de tabla equivalente.
 */
export function ColumnasApiladas({ titulo, puntos, series }: { titulo: string; puntos: PuntoColumnas[]; series: SerieColumnas[] }) {
  const { ref, ancho } = useAncho<HTMLDivElement>()
  const [activo, setActivo] = useState<number | null>(null)
  const [tabla, setTabla] = useState(false)
  const totales = puntos.map((p) => series.reduce((s, se) => s + (p.valores[se.clave] ?? 0), 0))
  const marcas = marcasEje(Math.max(0, ...totales))
  const maximo = marcas[marcas.length - 1] || 1
  const anchoPlot = Math.max(0, ancho - MARGEN.izquierda - MARGEN.derecha)
  const altoPlot = ALTO - MARGEN.arriba - MARGEN.abajo
  const banda = puntos.length ? anchoPlot / puntos.length : 0
  const anchoBarra = Math.max(2, Math.min(24, banda * 0.6))
  const cadaCuanto = Math.max(1, Math.ceil(puntos.length / Math.max(1, Math.floor(anchoPlot / 56))))
  const y = (v: number) => MARGEN.arriba + altoPlot - (v / maximo) * altoPlot

  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{titulo}</span>
        <span className="flex items-center gap-3">
          {series.length > 1 && (
            <span className="flex items-center gap-3 text-sm text-muted-foreground" aria-hidden="true">
              {series.map((s) => (
                <span key={s.clave} className="inline-flex items-center gap-1.5">
                  <span className="inline-block size-3 rounded-[3px]" style={{ background: s.color }} />
                  {s.nombre}
                </span>
              ))}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={() => setTabla((t) => !t)} aria-pressed={tabla}>
            {tabla ? 'Ver gráfica' : 'Ver tabla'}
          </Button>
        </span>
      </figcaption>

      {tabla ? (
        <div className="max-h-80 overflow-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Fecha</th>
                {series.map((s) => (
                  <th key={s.clave} className="px-3 py-2 text-right font-medium">
                    {s.nombre}
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {puntos.map((p, i) => (
                <tr key={p.clave} className="border-t border-border">
                  <td className="px-3 py-1.5">{p.etiquetaLarga}</td>
                  {series.map((s) => (
                    <td key={s.clave} className="px-3 py-1.5 text-right">
                      {formatoPesos(p.valores[s.clave] ?? 0)}
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right font-medium">{formatoPesos(totales[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative w-full" onPointerLeave={() => setActivo(null)}>
          {ancho > 0 && (
            <svg width={ancho} height={ALTO} role="group" aria-label={titulo} className="block overflow-visible">
              {marcas.map((m) => (
                <g key={m}>
                  <line x1={MARGEN.izquierda} x2={ancho - MARGEN.derecha} y1={y(m)} y2={y(m)} stroke="var(--border)" strokeWidth={1} />
                  <text x={MARGEN.izquierda - 8} y={y(m)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                    {pesosCompactos(m)}
                  </text>
                </g>
              ))}
              {puntos.map((p, i) => {
                const x0 = MARGEN.izquierda + i * banda
                const x = x0 + (banda - anchoBarra) / 2
                let base = y(0)
                const visibles = series.filter((s) => (p.valores[s.clave] ?? 0) > 0)
                const descripcion = `${p.etiquetaLarga}: ${series.map((s) => `${s.nombre} ${formatoPesos(p.valores[s.clave] ?? 0)}`).join(', ')}`
                return (
                  <g
                    key={p.clave}
                    tabIndex={0}
                    role="img"
                    aria-label={descripcion}
                    onPointerEnter={() => setActivo(i)}
                    onFocus={() => setActivo(i)}
                    onBlur={() => setActivo(null)}
                    className="outline-none focus-visible:[&>rect:first-child]:fill-muted"
                  >
                    <rect x={x0} y={MARGEN.arriba} width={banda} height={altoPlot} fill={activo === i ? 'var(--muted)' : 'transparent'} />
                    {visibles.map((s, k) => {
                      const v = p.valores[s.clave] ?? 0
                      const alto = (v / maximo) * altoPlot
                      const gap = k > 0 ? GAP : 0
                      const yTop = base - alto
                      const d = barra(x, yTop, anchoBarra, Math.max(0, alto - gap), k === visibles.length - 1)
                      base = yTop
                      return <path key={s.clave} d={d} fill={s.color} />
                    })}
                    {i % cadaCuanto === 0 && (
                      <text x={x0 + banda / 2} y={ALTO - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                        {p.etiqueta}
                      </text>
                    )}
                  </g>
                )
              })}
              <line x1={MARGEN.izquierda} x2={ancho - MARGEN.derecha} y1={y(0)} y2={y(0)} stroke="var(--input)" strokeWidth={1} />
            </svg>
          )}
          {activo !== null && puntos[activo] && (
            <div
              role="tooltip"
              className="pointer-events-none absolute top-0 z-10 min-w-40 rounded-xl border border-border bg-popover px-3 py-2 text-sm shadow-md"
              style={{
                left: Math.min(Math.max(0, MARGEN.izquierda + activo * banda + banda / 2 - 80), Math.max(0, ancho - 168)),
              }}
            >
              <p className="mb-1 text-xs text-muted-foreground">{puntos[activo].etiquetaLarga}</p>
              {series.map((s) => (
                <p key={s.clave} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />
                    {s.nombre}
                  </span>
                  <strong className="tabular-nums">{formatoPesos(puntos[activo].valores[s.clave] ?? 0)}</strong>
                </p>
              ))}
              {series.length > 1 && (
                <p className="mt-1 flex justify-between border-t border-border pt-1">
                  <span className="text-muted-foreground">Total</span>
                  <strong className="tabular-nums">{formatoPesos(totales[activo])}</strong>
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </figure>
  )
}
