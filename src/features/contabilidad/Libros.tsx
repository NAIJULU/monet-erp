import { Download, Scale } from 'lucide-react'
import { Fragment, useState } from 'react'
import { useSearchParams } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { SelectorPeriodo, type PeriodoExtendido } from '@/components/SelectorPeriodo'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { agruparBalance, csvAuxiliar, csvBalance, saldoNatural } from '@/lib/contabilidad'
import { descargarCSV } from '@/lib/descargas'
import { rangoPeriodo } from '@/lib/finanzas'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { useAuxiliar, useBalancePrueba, useCuentas, useTerceros } from '@/lib/queries/contabilidad'
import { cn } from '@/lib/utils'
import { CajaYBancos } from '@/features/tesoreria/CajaYBancos'
import { Exogena } from './Exogena'
import { InformeImpuestos } from './InformeImpuestos'
import { InventarioValorizado } from './InventarioValorizado'
import { Pastillas } from './Pastillas'
import { SelectorCuenta } from './SelectorCuenta'

const pesos = (n: number | null) => (n ? formatoPesos(n) : '')

/** Balance de prueba, auxiliares (el "mayor" de una cuenta o de un tercero), caja, inventario, impuestos y exógena. */
export function Libros({ edita = false }: { edita?: boolean }) {
  const [periodo, setPeriodo] = useState<PeriodoExtendido>('mes')
  const [rango, setRango] = useState(rangoPeriodo('mes'))
  const [params] = useSearchParams()
  const [libro, setLibro] = useState<'balance' | 'auxiliar' | 'caja' | 'inventario' | 'impuestos' | 'exogena'>(() => {
    const p = params.get('libro')
    return p === 'inventario' || p === 'impuestos' || p === 'exogena' ? p : 'balance'
  })
  const [cuentaId, setCuentaId] = useState<number | null>(null)
  const [terceroId, setTerceroId] = useState<number | null>(null)

  const abrirCuenta = (id: number) => {
    setCuentaId(id)
    setTerceroId(null)
    setLibro('auxiliar')
  }

  return (
    <div className="flex flex-col gap-4">
      <Pastillas
        etiqueta="Libro"
        opciones={[
          ['balance', 'Balance de prueba'],
          ['auxiliar', 'Auxiliar por cuenta o tercero'],
          ['caja', 'Caja y bancos'],
          ['inventario', 'Inventario'],
          ['impuestos', 'Impuestos'],
          ['exogena', 'Exógena'],
        ]}
        valor={libro}
        alCambiar={setLibro}
      />
      {libro !== 'caja' && libro !== 'inventario' && libro !== 'exogena' && (
        <SelectorPeriodo
          opciones={['mes', 'mes_anterior', 'personalizado']}
          periodo={periodo}
          rango={rango}
          alCambiar={(p, r) => {
            setPeriodo(p)
            setRango(r)
          }}
        />
      )}
      {libro === 'caja' ? (
        <CajaYBancos soloLectura />
      ) : libro === 'inventario' ? (
        <InventarioValorizado />
      ) : libro === 'exogena' ? (
        <Exogena edita={edita} />
      ) : libro === 'impuestos' ? (
        <InformeImpuestos desde={rango.desde} hasta={rango.hasta} />
      ) : libro === 'balance' ? (
        <BalancePrueba desde={rango.desde} hasta={rango.hasta} alAbrirCuenta={abrirCuenta} />
      ) : (
        <Auxiliar
          desde={rango.desde}
          hasta={rango.hasta}
          cuentaId={cuentaId}
          terceroId={terceroId}
          alCambiarCuenta={setCuentaId}
          alCambiarTercero={setTerceroId}
        />
      )}
    </div>
  )
}

function BalancePrueba({ desde, hasta, alAbrirCuenta }: { desde: string; hasta: string; alAbrirCuenta: (id: number) => void }) {
  const balance = useBalancePrueba(desde, hasta)
  if (balance.isPending) return <ListaCargando />
  if (balance.isError) return <ErrorCarga error={balance.error} alReintentar={() => balance.refetch()} />
  if (balance.data.length === 0) {
    return <EstadoVacio icono={Scale} titulo="Sin movimientos" descripcion="No hay saldos ni movimientos hasta estas fechas." />
  }
  const { grupos, debitos, creditos, cuadra } = agruparBalance(balance.data)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Saldos según la naturaleza de cada cuenta. Toca una cuenta para ver sus movimientos.
        </p>
        <Button variant="outline" onClick={() => descargarCSV(`balance-de-prueba-${desde}-a-${hasta}.csv`, csvBalance(balance.data))}>
          <Download data-icon="inline-start" />
          Descargar balance
        </Button>
      </div>
      {!cuadra && (
        <Alert variant="destructive">
          <AlertDescription>Los débitos y los créditos del periodo no suman lo mismo. Avisa a soporte: no debería pasar.</AlertDescription>
        </Alert>
      )}
      <div className="overflow-x-auto rounded-2xl border border-border bg-card">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Cuenta</th>
              <th className="px-3 py-2 text-right font-medium">Saldo anterior</th>
              <th className="px-3 py-2 text-right font-medium">Débitos</th>
              <th className="px-3 py-2 text-right font-medium">Créditos</th>
              <th className="px-3 py-2 text-right font-medium">Saldo final</th>
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <Fragment key={g.clase}>
                <tr className="border-t border-border bg-muted/30 font-medium">
                  <td className="px-3 py-2" colSpan={2}>
                    {g.clase} · {g.nombre}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{pesos(g.debitos)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pesos(g.creditos)}</td>
                  <td className="px-3 py-2" />
                </tr>
                {g.filas.map((f) => (
                  <tr key={f.cuenta_id} className="border-t border-border">
                    <td className="px-3 py-2">
                      <button type="button" className="text-left underline-offset-4 hover:underline" onClick={() => alAbrirCuenta(f.cuenta_id)}>
                        {f.codigo} {f.nombre}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(saldoNatural(f.saldo_inicial, f.naturaleza))}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pesos(f.debitos)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pesos(f.creditos)}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">{formatoPesos(saldoNatural(f.saldo_final, f.naturaleza))}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-border font-semibold">
            <tr>
              <td className="px-3 py-2" colSpan={2}>
                Sumas iguales
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(debitos)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(creditos)}</td>
              <td className="px-3 py-2" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

function Auxiliar({
  desde,
  hasta,
  cuentaId,
  terceroId,
  alCambiarCuenta,
  alCambiarTercero,
}: {
  desde: string
  hasta: string
  cuentaId: number | null
  terceroId: number | null
  alCambiarCuenta: (id: number | null) => void
  alCambiarTercero: (id: number | null) => void
}) {
  const cuentas = useCuentas()
  const terceros = useTerceros()
  const auxiliar = useAuxiliar(desde, hasta, cuentaId, terceroId)
  const elegido = cuentaId !== null || terceroId !== null
  const cuenta = cuentas.data?.find((c) => c.id === cuentaId)
  const nombreArchivo = [cuenta?.codigo, terceros.data?.find((t) => t.id === terceroId)?.nombre.replace(/\s+/g, '-').toLowerCase()]
    .filter(Boolean)
    .join('-')

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="aux-cuenta">Cuenta</FieldLabel>
          <SelectorCuenta id="aux-cuenta" cuentas={cuentas.data ?? []} valor={cuentaId} alCambiar={alCambiarCuenta} permitirVacio etiqueta="Todas las cuentas" />
        </Field>
        <Field>
          <FieldLabel htmlFor="aux-tercero">Tercero</FieldLabel>
          <Select value={terceroId === null ? 'todos' : String(terceroId)} onValueChange={(v) => alCambiarTercero(v === 'todos' ? null : Number(v))}>
            <SelectTrigger id="aux-tercero" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos los terceros</SelectItem>
              {(terceros.data ?? []).map((t) => (
                <SelectItem key={t.id} value={String(t.id)}>
                  {t.nombre}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      {!elegido ? (
        <EstadoVacio icono={Scale} titulo="Elige una cuenta o un tercero" descripcion="Verás cada movimiento con su comprobante y el saldo que va quedando." />
      ) : auxiliar.isPending ? (
        <ListaCargando />
      ) : auxiliar.isError ? (
        <ErrorCarga error={auxiliar.error} alReintentar={() => auxiliar.refetch()} />
      ) : (
        <>
          <div className="flex justify-end">
            <Button variant="outline" onClick={() => descargarCSV(`auxiliar-${nombreArchivo}-${desde}-a-${hasta}.csv`, csvAuxiliar(auxiliar.data))}>
              <Download data-icon="inline-start" />
              Descargar auxiliar
            </Button>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Fecha</th>
                  <th className="px-3 py-2 font-medium">Detalle</th>
                  <th className="px-3 py-2 text-right font-medium">Débito</th>
                  <th className="px-3 py-2 text-right font-medium">Crédito</th>
                  <th className="px-3 py-2 text-right font-medium">Saldo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {auxiliar.data.map((f, i) => (
                  <tr key={i} className={cn(f.comprobante_id === null && 'bg-muted/30 font-medium')}>
                    <td className="px-3 py-2 whitespace-nowrap">{f.fecha ? formatoFecha(f.fecha) : ''}</td>
                    <td className="px-3 py-2">
                      {f.descripcion}
                      {f.comprobante && (
                        <span className="block text-xs text-muted-foreground">
                          {[f.comprobante, cuentaId === null ? f.cuenta : null, terceroId === null ? f.tercero : null].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{pesos(f.debito)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pesos(f.credito)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatoPesos(cuenta ? saldoNatural(f.saldo, cuenta.naturaleza) : f.saldo)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!cuenta && <p className="text-xs text-muted-foreground">Saldo positivo = el tercero le debe al negocio; negativo = el negocio le debe.</p>}
        </>
      )}
    </div>
  )
}
