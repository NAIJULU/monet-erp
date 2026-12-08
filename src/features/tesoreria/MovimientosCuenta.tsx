import { ArrowDownLeft, ArrowUpRight, ChevronRight, Wallet } from 'lucide-react'
import { Link } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { useMovimientosTesoreria } from '@/lib/queries/tesoreria'
import type { MovimientoTesoreria } from '@/lib/tesoreria'
import { cn } from '@/lib/utils'

/**
 * Lo que entró y salió de una caja o banco, del más reciente al más antiguo,
 * con el saldo después de cada movimiento.
 */
export function MovimientosCuenta({
  cuentaId,
  desde,
  hasta,
  verComprobante,
  alAbrir,
}: {
  cuentaId: number
  desde: string
  hasta: string
  /** Quien lleva la contabilidad ve además el número del comprobante. */
  verComprobante: boolean
  alAbrir: (m: MovimientoTesoreria) => void
}) {
  const movimientos = useMovimientosTesoreria(cuentaId, desde, hasta)
  if (movimientos.isPending) return <ListaCargando />
  if (movimientos.isError) return <ErrorCarga error={movimientos.error} alReintentar={() => movimientos.refetch()} />

  const anterior = movimientos.data.find((m) => m.fecha === null)
  const filas = movimientos.data.filter((m) => m.fecha !== null).reverse()
  if (filas.length === 0) {
    return (
      <EstadoVacio
        icono={Wallet}
        titulo="Sin movimientos en este periodo"
        descripcion={anterior ? `El saldo al empezar el periodo era ${formatoPesos(anterior.saldo)}.` : undefined}
      />
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card" aria-label="Movimientos">
        {filas.map((m, i) => {
          const entra = (m.entra ?? 0) - (m.sale ?? 0) >= 0
          const valor = Math.abs((m.entra ?? 0) - (m.sale ?? 0))
          const contenido = (
            <>
              <span
                className={cn(
                  'grid size-9 shrink-0 place-items-center rounded-full',
                  entra ? 'bg-success-soft text-success' : 'bg-danger-soft text-destructive',
                )}
              >
                {entra ? <ArrowDownLeft className="size-4" aria-hidden="true" /> : <ArrowUpRight className="size-4" aria-hidden="true" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{m.descripcion}</span>
                <span className="block text-sm text-muted-foreground">
                  {[formatoFecha(m.fecha!), verComprobante ? m.comprobante : null, `Saldo ${formatoPesos(m.saldo)}`].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className={cn('shrink-0 font-semibold tabular-nums', entra ? 'text-success' : 'text-destructive')}>
                {entra ? '+' : '−'}
                {formatoPesos(valor)}
              </span>
            </>
          )
          const clases = 'flex w-full items-center gap-3 px-4 py-3 text-left'
          const interactivo = 'hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none'
          const clave = `${m.fecha}-${m.origen_tabla}-${m.origen_id}-${m.comprobante_id ?? i}`
          if (m.puede_abrir && (m.origen_tabla === 'eventos' || m.origen_tabla === 'compras') && m.origen_id) {
            return (
              <li key={clave}>
                <Link to={`/${m.origen_tabla === 'eventos' ? 'ferias' : 'compras'}/${m.origen_id}`} className={cn(clases, interactivo)}>
                  {contenido}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            )
          }
          if (m.puede_abrir && (m.origen_tabla === 'movimientos_financieros' || m.origen_tabla === 'traslados_tesoreria') && m.origen_id) {
            return (
              <li key={clave}>
                <button type="button" className={cn(clases, interactivo)} onClick={() => alAbrir(m)}>
                  {contenido}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            )
          }
          return (
            <li key={clave} className={clases}>
              {contenido}
            </li>
          )
        })}
      </ul>
      {anterior && (
        <p className="px-1 text-sm text-muted-foreground">
          Saldo al empezar el periodo: <span className="font-medium text-foreground tabular-nums">{formatoPesos(anterior.saldo)}</span>
        </p>
      )}
    </div>
  )
}
