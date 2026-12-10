import { CircleAlert, CircleCheck, Download, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { csvConciliacion, resumenConciliacion, type Conciliacion } from '@/lib/conciliacion'
import { descargarCSV } from '@/lib/descargas'
import { formatoCosto, formatoFecha } from '@/lib/formato'
import { contar } from '@/lib/texto'
import { Renglon } from './Renglon'

/**
 * El resumen de una conciliación: del saldo en los libros al saldo del
 * extracto, con las partidas que explican la diferencia.
 */
export function InformeConciliacion({ c }: { c: Conciliacion }) {
  const { renglones, cuadra } = resumenConciliacion(c.resumen)
  const cerrada = c.extracto.estado === 'cerrada'

  return (
    <Card className="print:border-0 print:shadow-none">
      <CardHeader className="max-sm:has-data-[slot=card-action]:grid-cols-1">
        <CardTitle>Resumen al {formatoFecha(c.extracto.hasta)}</CardTitle>
        <CardDescription>
          {cerrada
            ? `Conciliación cerrada${c.extracto.cerrada_en ? ` el ${formatoFecha(c.extracto.cerrada_en)}` : ''}.`
            : 'Se actualiza a medida que explicas los movimientos del banco.'}
        </CardDescription>
        <CardAction className="flex gap-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-self-start print:hidden">
          <Button
            variant="outline"
            size="sm"
            onClick={() => descargarCSV(`conciliacion-${c.extracto.cuenta.toLowerCase().replace(/\s+/g, '-')}-${c.extracto.hasta}.csv`, csvConciliacion(c))}
          >
            <Download data-icon="inline-start" />
            Descargar
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer data-icon="inline-start" />
            Imprimir o PDF
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <p className="mb-2 hidden text-sm print:block">
          {c.extracto.cuenta} · extracto del {formatoFecha(c.extracto.desde)} al {formatoFecha(c.extracto.hasta)}
        </p>
        <div className="divide-y divide-border" role="group" aria-label="Resumen de la conciliación">
          {renglones.map((r) => (
            <div key={r.clave}>
              <Renglon nombre={r.nombre} valor={formatoCosto(r.valor)} fuerte={r.clave === 'conciliado' || r.clave === 'extracto' || r.clave === 'diferencia'} />
              {r.partidas.length > 0 && (
                <ul className="pb-2 pl-4 text-sm text-muted-foreground">
                  {r.partidas.map((p) => (
                    <li key={p.id} className="flex items-baseline justify-between gap-3 py-0.5">
                      <span className="min-w-0">
                        {formatoFecha(p.fecha)} · {p.comprobante} · {p.descripcion}
                      </span>
                      <span className="shrink-0 tabular-nums">{formatoCosto(r.clave === 'no_banco' ? -p.valor : p.valor)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
        {cuadra ? (
          <p className="mt-3 flex items-center gap-2 text-sm font-medium text-success">
            <CircleCheck className="size-5" aria-hidden="true" />
            Cuadra: el saldo del extracto es el de los libros con sus partidas.
          </p>
        ) : (
          <p className="mt-3 flex items-center gap-2 text-sm font-medium text-warning">
            <CircleAlert className="size-5 shrink-0" aria-hidden="true" />
            {c.resumen.lineas_por_explicar > 0
              ? `${contar(c.resumen.lineas_por_explicar, 'movimiento del banco', 'movimientos del banco')} por explicar (${formatoCosto(c.resumen.por_explicar)}).`
              : `No cuadra: hay una diferencia de ${formatoCosto(c.resumen.diferencia)}.`}
          </p>
        )}
        <div className="mt-16 hidden grid-cols-2 gap-10 text-sm print:grid">
          <p className="border-t border-foreground pt-1">Elaboró</p>
          <p className="border-t border-foreground pt-1">Revisó</p>
        </div>
      </CardContent>
    </Card>
  )
}
