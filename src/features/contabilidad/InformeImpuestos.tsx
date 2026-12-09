import { Download } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { descargarCSV } from '@/lib/descargas'
import { formatoCosto } from '@/lib/formato'
import {
  csvIca,
  csvIva,
  csvRetenciones,
  NOMBRE_CONCEPTO,
  sentidoSaldo,
  textoPorcentaje,
  type ConceptoRetencion,
  type InformeImpuestos as Informe,
} from '@/lib/impuestos'
import { useInformeImpuestos } from '@/lib/queries/impuestos'

const RUTA_IMPUESTOS = '/contabilidad?vista=configuracion&apartado=impuestos'

/** Un renglón «qué es · cuánto». */
function Renglon({ nombre, valor, fuerte = false, nota }: { nombre: string; valor: ReactNode; fuerte?: boolean; nota?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-2 ${fuerte ? 'font-semibold' : ''}`}>
      <span className="min-w-0">
        {nombre}
        {nota && <span className="block text-sm font-normal text-muted-foreground">{nota}</span>}
      </span>
      <span className="shrink-0 tabular-nums">{valor}</span>
    </div>
  )
}

function Descargar({ nombre, alDescargar }: { nombre: string; alDescargar: () => void }) {
  return (
    <CardAction>
      <Button variant="outline" size="sm" onClick={alDescargar}>
        <Download data-icon="inline-start" />
        {nombre}
      </Button>
    </CardAction>
  )
}

/**
 * Lo que se debe por impuestos en un periodo, tal como está en los libros:
 * retenciones que se hicieron, IVA de las ventas contra el de las compras,
 * otros impuestos de la venta e ICA por municipio. Solo informa.
 */
export function InformeImpuestos({ desde, hasta }: { desde: string; hasta: string }) {
  const informe = useInformeImpuestos(desde, hasta)
  if (informe.isPending) return <ListaCargando />
  if (informe.isError) return <ErrorCarga error={informe.error} alReintentar={() => informe.refetch()} />
  const i = informe.data
  const archivo = (que: string) => `${que}-${desde}-a-${hasta}.csv`

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Sale de lo ya contabilizado. Sirve para preparar las declaraciones con quien lleva la contabilidad; la app no las presenta.
      </p>
      <Retenciones informe={i} alDescargar={() => descargarCSV(archivo('retenciones'), csvRetenciones(i))} />
      <IvaYOtros informe={i} alDescargar={() => descargarCSV(archivo('iva-e-impuestos-de-venta'), csvIva(i))} />
      <Ica informe={i} alDescargar={() => descargarCSV(archivo('ica'), csvIca(i))} />
    </div>
  )
}

function Retenciones({ informe, alDescargar }: { informe: Informe; alDescargar: () => void }) {
  const r = informe.retenciones
  return (
    <Card>
      <CardHeader>
        <CardTitle>Retenciones por pagar</CardTitle>
        <CardDescription>Lo que se les descontó a los proveedores en las compras del periodo, por concepto y por proveedor.</CardDescription>
        <Descargar nombre="Descargar retenciones" alDescargar={alDescargar} />
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {r.filas.length === 0 ? (
          <p className="text-sm text-muted-foreground">No se hicieron retenciones en este periodo.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border">
            <table className="w-full min-w-[34rem] text-sm">
              <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Concepto</th>
                  <th className="px-3 py-2 font-medium">Proveedor</th>
                  <th className="px-3 py-2 text-right font-medium">Base</th>
                  <th className="px-3 py-2 text-right font-medium">Tarifa</th>
                  <th className="px-3 py-2 text-right font-medium">Retenido</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {r.filas.map((f, n) => (
                  <tr key={n}>
                    <td className="px-3 py-2">{NOMBRE_CONCEPTO[f.concepto as ConceptoRetencion] ?? f.concepto}</td>
                    <td className="px-3 py-2">
                      {f.tercero}
                      {f.documento && <span className="block text-xs text-muted-foreground">{f.documento}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatoCosto(f.base)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{textoPorcentaje(f.tarifa)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatoCosto(f.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="divide-y divide-border">
          {r.otros_movimientos !== 0 && (
            <Renglon
              nombre="Otros movimientos de las cuentas de retención"
              nota="No vienen de una compra: por ejemplo, el pago de lo retenido."
              valor={formatoCosto(r.otros_movimientos)}
            />
          )}
          <Renglon nombre="Retenido en el periodo" valor={formatoCosto(r.total_periodo)} />
          <Renglon nombre="Venía de antes" valor={formatoCosto(r.saldo_anterior)} />
          <Renglon nombre="Queda por pagar" valor={formatoCosto(r.saldo_final)} fuerte />
        </div>
      </CardContent>
    </Card>
  )
}

function IvaYOtros({ informe, alDescargar }: { informe: Informe; alDescargar: () => void }) {
  const { iva, otros } = informe
  return (
    <Card>
      <CardHeader>
        <CardTitle>IVA y otros impuestos de las ventas</CardTitle>
        <CardDescription>El IVA que se cobró en las ventas menos el que se pagó en las compras, y los demás impuestos que van dentro del precio.</CardDescription>
        <Descargar nombre="Descargar IVA" alDescargar={alDescargar} />
      </CardHeader>
      <CardContent className="divide-y divide-border">
        <Renglon nombre="IVA generado en las ventas" valor={formatoCosto(iva.generado)} />
        <Renglon nombre="IVA descontable de las compras" valor={formatoCosto(iva.descontable)} />
        <Renglon
          nombre={`IVA del periodo: ${sentidoSaldo(iva.diferencia)}`}
          nota={`Acumulado a la fecha: ${formatoCosto(Math.abs(iva.saldo))} ${sentidoSaldo(iva.saldo)}.`}
          valor={formatoCosto(Math.abs(iva.diferencia))}
          fuerte
        />
        {otros.map((o) => (
          <Renglon
            key={o.cuenta_codigo}
            nombre={o.nombre}
            nota={`Acumulado por pagar a la fecha: ${formatoCosto(o.saldo)}.`}
            valor={formatoCosto(o.valor)}
          />
        ))}
      </CardContent>
    </Card>
  )
}

function Ica({ informe, alDescargar }: { informe: Informe; alDescargar: () => void }) {
  const { ica } = informe
  const sinMarcar = ica.cuentas.filter((c) => c.suma_ica === null && c.valor !== 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle>ICA por municipio</CardTitle>
        <CardDescription>
          La base son los ingresos del periodo en las cuentas marcadas, ya sin los impuestos de la venta. Solo se informa: no se contabiliza.
        </CardDescription>
        <Descargar nombre="Descargar ICA" alDescargar={alDescargar} />
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {ica.regimen_empresa === 'simple' && (
          <Alert>
            <AlertDescription>
              La empresa está en el régimen SIMPLE: el ICA se paga dentro del SIMPLE. Revisa con quien lleva la contabilidad cómo usar estas cifras.
            </AlertDescription>
          </Alert>
        )}
        {sinMarcar.length > 0 && (
          <Alert>
            <AlertDescription>
              Hay {formatoCosto(ica.por_definir)} de ingresos en {sinMarcar.length === 1 ? 'una cuenta' : `${sinMarcar.length} cuentas`} que nadie ha dicho si
              entran a la base ({sinMarcar.map((c) => `${c.codigo} ${c.nombre}`).join(', ')}): todavía no suman.{' '}
              <Link className="font-medium underline underline-offset-4" to={`${RUTA_IMPUESTOS}&de=ica`}>
                Marcar las cuentas
              </Link>
            </AlertDescription>
          </Alert>
        )}
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[30rem] text-sm">
            <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Municipio</th>
                <th className="px-3 py-2 text-right font-medium">Base</th>
                <th className="px-3 py-2 text-right font-medium">Tarifa</th>
                <th className="px-3 py-2 text-right font-medium">ICA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ica.municipios.map((m) => (
                <tr key={m.id}>
                  <td className="px-3 py-2">
                    {m.municipio}
                    <span className="block text-xs text-muted-foreground">{m.departamento}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{m.base === 'cero' ? 'En cero' : formatoCosto(m.base_gravable)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {m.base === 'cero' ? '' : m.tarifa_por_mil === null ? '—' : `${String(m.tarifa_por_mil).replace('.', ',')} por mil`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {m.valor === null ? <Badge variant="warning">Tarifa por confirmar</Badge> : formatoCosto(m.valor)}
                    {m.valor !== null && !m.confirmado && <span className="block text-xs text-muted-foreground">Por confirmar</span>}
                  </td>
                </tr>
              ))}
              {ica.municipios.length === 0 && (
                <tr>
                  <td className="px-3 py-3 text-muted-foreground" colSpan={4}>
                    No hay municipios activos.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
