import { Download, Printer, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { MESES } from '@/lib/contabilidad'
import { descargarCSV } from '@/lib/descargas'
import {
  csvEstado,
  estadosDelMarco,
  NOMBRE_ESTADO,
  NOMBRE_MARCO,
  nombreArchivoEstado,
  notasEstados,
  renglonesFlujo,
  renglonesResultados,
  renglonesSituacion,
  textoNotas,
  tituloPeriodo,
  type EstadoFinanciero,
  type InformeEstados,
  type PeriodoEstados,
  type RenglonComparado,
} from '@/lib/estados'
import { formatoCosto, hoyBogota } from '@/lib/formato'
import { useAjustesNegocio } from '@/lib/queries/ajustes'
import { useAjustesContables } from '@/lib/queries/contabilidad'
import { useEstadosFinancieros } from '@/lib/queries/estados'
import { cn } from '@/lib/utils'
import { Notas } from './Notas'
import { Pastillas } from './Pastillas'
import { MARCA } from '@/lib/marca'

const TITULO: Record<EstadoFinanciero, string> = {
  situacion: 'Estado de situación financiera',
  resultados: 'Estado de resultados',
  patrimonio: 'Estado de cambios en el patrimonio',
  flujo: 'Estado de flujos de efectivo',
  notas: 'Notas a los estados financieros',
}

/**
 * Los estados financieros de un año hasta un mes, con el año anterior al lado.
 * Salen de los libros; se descargan o se imprimen (el navegador los guarda como PDF).
 */
export function EstadosFinancieros() {
  const hoy = hoyBogota()
  const anioActual = Number(hoy.slice(0, 4))
  const ajustes = useAjustesContables()
  const [anio, setAnio] = useState(anioActual)
  const [mes, setMes] = useState(Number(hoy.slice(5, 7)))
  const [elegido, setElegido] = useState<EstadoFinanciero>('situacion')
  const informe = useEstadosFinancieros(anio, mes)
  const negocio = useAjustesNegocio()

  const primerAnio = Math.min(anioActual, Number((ajustes.data?.fecha_inicio_contable ?? hoy).slice(0, 4)))
  const anios = Array.from({ length: anioActual - primerAnio + 1 }, (_, n) => anioActual - n)
  const disponibles = estadosDelMarco(informe.data?.marco ?? ajustes.data?.marco_contable ?? 'por_definir')
  const estado = disponibles.includes(elegido) ? elegido : 'situacion'
  const i = informe.data

  const descargar = () => {
    if (!i) return
    if (estado === 'notas') descargarCSV(nombreArchivoEstado('notas', i), textoNotas(notasEstados(i, negocio.data ?? null)), 'text/plain')
    else descargarCSV(nombreArchivoEstado(estado, i), csvEstado(estado, i))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 print:hidden">
        <div className="flex flex-wrap items-end gap-3">
          <Field className="w-28">
            <FieldLabel htmlFor="ef-anio">Año</FieldLabel>
            <Select
              value={String(anio)}
              onValueChange={(v) => {
                setAnio(Number(v))
                setMes(Number(v) === anioActual ? Number(hoy.slice(5, 7)) : 12)
              }}
            >
              <SelectTrigger id="ef-anio" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {anios.map((a) => (
                  <SelectItem key={a} value={String(a)}>
                    {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="w-40">
            <FieldLabel htmlFor="ef-mes">Hasta el mes</FieldLabel>
            <Select value={String(mes)} onValueChange={(v) => setMes(Number(v))}>
              <SelectTrigger id="ef-mes" className="w-full capitalize">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MESES.map((m, n) => (
                  <SelectItem key={m} value={String(n + 1)} className="capitalize">
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" onClick={descargar} disabled={!i}>
              <Download data-icon="inline-start" />
              Descargar
            </Button>
            <Button variant="outline" onClick={() => window.print()} disabled={!i}>
              <Printer data-icon="inline-start" />
              Imprimir o PDF
            </Button>
          </div>
        </div>
        <Pastillas etiqueta="Estado financiero" opciones={disponibles.map((e) => [e, NOMBRE_ESTADO[e]] as const)} valor={estado} alCambiar={setElegido} />
        {i && <Avisos informe={i} />}
      </div>

      {informe.isPending ? (
        <ListaCargando />
      ) : informe.isError ? (
        <ErrorCarga error={informe.error} alReintentar={() => informe.refetch()} />
      ) : (
        <Card className="print:border-0 print:shadow-none">
          <CardHeader className="text-center">
            <p className="text-sm font-medium">
              {negocio.data?.nombre ?? MARCA.nombre}
              {negocio.data?.nit ? ` · NIT ${negocio.data.nit}` : ''}
            </p>
            <h2 className="font-heading text-xl font-semibold">{TITULO[estado]}</h2>
            <p className="text-sm text-muted-foreground">
              {tituloPeriodo(estado === 'notas' ? 'resultados' : estado, informe.data.actual)} · Pesos colombianos
            </p>
            {informe.data.estado_contabilidad === 'practica' && (
              <p>
                <Badge variant="warning">Borrador · contabilidad en práctica</Badge>
              </p>
            )}
          </CardHeader>
          <CardContent>
            {estado === 'situacion' && <TablaComparada informe={informe.data} renglones={renglonesSituacion(informe.data)} />}
            {estado === 'resultados' && <TablaComparada informe={informe.data} renglones={renglonesResultados(informe.data)} />}
            {estado === 'flujo' && <TablaComparada informe={informe.data} renglones={renglonesFlujo(informe.data)} />}
            {estado === 'patrimonio' && (
              <div className="flex flex-col gap-6">
                <TablaPatrimonio anio={informe.data.anio} periodo={informe.data.actual} />
                {informe.data.anterior && <TablaPatrimonio anio={informe.data.anio - 1} periodo={informe.data.anterior} />}
              </div>
            )}
            {estado === 'notas' && <Notas secciones={notasEstados(informe.data, negocio.data ?? null)} />}
            {estado !== 'notas' && informe.data.nota_anterior && <p className="mt-3 text-sm text-muted-foreground">{informe.data.nota_anterior}</p>}
            <Firmas />
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function Avisos({ informe: i }: { informe: InformeEstados }) {
  return (
    <>
      {!i.actual.situacion.cuadra && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>El activo no es igual al pasivo más el patrimonio</AlertTitle>
          <AlertDescription>Revisa los libros con quien lleva la contabilidad antes de usar estos estados.</AlertDescription>
        </Alert>
      )}
      {i.marco === 'por_definir' && (
        <Alert>
          <AlertDescription>
            El marco contable está por definir: se muestran los estados comunes al Grupo 2 y al Grupo 3. Se elige en{' '}
            <Link className="font-medium underline underline-offset-4" to="/contabilidad?vista=configuracion&apartado=estados">
              Configuración › Estados financieros
            </Link>
            .
          </AlertDescription>
        </Alert>
      )}
      {i.sin_clasificar > 0 && (
        <Alert>
          <AlertDescription>
            {i.sin_clasificar === 1 ? 'Hay una cuenta con movimiento' : `Hay ${i.sin_clasificar} cuentas con movimiento`} sin renglón propio: van en
            «Otros». Se les asigna en{' '}
            <Link className="font-medium underline underline-offset-4" to="/contabilidad?vista=configuracion&apartado=estados">
              Configuración › Estados financieros
            </Link>
            .
          </AlertDescription>
        </Alert>
      )}
      {!i.anio_cerrado && i.marco !== 'por_definir' && (
        <p className="text-sm text-muted-foreground">
          {NOMBRE_MARCO[i.marco]}. El año {i.anio} no está cerrado: el resultado del periodo se calcula con lo contabilizado hasta hoy.
        </p>
      )}
    </>
  )
}

const valor = (v: number | null) => (v === null ? '—' : formatoCosto(v))

/** Renglón · año · año anterior. */
function TablaComparada({ informe: i, renglones }: { informe: InformeEstados; renglones: RenglonComparado[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th scope="col" className="py-2 text-left font-medium">
              Renglón
            </th>
            <th scope="col" className="w-36 py-2 text-right font-medium">
              {i.anio}
            </th>
            <th scope="col" className="w-36 py-2 text-right font-medium">
              {i.anio - 1}
            </th>
          </tr>
        </thead>
        <tbody>
          {renglones.map((r, n) =>
            r.tipo === 'titulo' ? (
              <tr key={n}>
                <th scope="colgroup" colSpan={3} className="pt-4 pb-1 text-left font-heading text-base font-semibold">
                  {r.nombre}
                </th>
              </tr>
            ) : (
              <tr
                key={n}
                className={cn(
                  r.tipo === 'subtotal' && 'border-t border-border font-medium',
                  r.tipo === 'total' && 'border-y border-border bg-muted/40 font-semibold',
                  r.tipo === 'cuenta' && 'text-muted-foreground',
                )}
              >
                <th scope="row" className={cn('py-1.5 pr-3 text-left font-[inherit]', r.tipo === 'cuenta' && 'pl-4')}>
                  {r.nombre}
                  {r.aviso && <span className="block text-xs font-normal text-muted-foreground print:hidden">{r.aviso}</span>}
                </th>
                <td className="py-1.5 text-right tabular-nums">{valor(r.actual)}</td>
                <td className="py-1.5 text-right tabular-nums">{valor(r.anterior)}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  )
}

function TablaPatrimonio({ anio, periodo }: { anio: number; periodo: PeriodoEstados }) {
  const p = periodo.patrimonio
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="pb-1 text-left font-heading text-base font-semibold">{anio}</caption>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th scope="col" className="py-2 text-left font-medium">
              Renglón
            </th>
            <th scope="col" className="w-32 py-2 text-right font-medium">
              Saldo inicial
            </th>
            <th scope="col" className="w-32 py-2 text-right font-medium">
              Movimiento
            </th>
            <th scope="col" className="w-32 py-2 text-right font-medium">
              Saldo final
            </th>
          </tr>
        </thead>
        <tbody>
          {p.filas.map((f) => (
            <tr key={f.codigo}>
              <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                {f.nombre}
              </th>
              <td className="py-1.5 text-right tabular-nums">{formatoCosto(f.inicial)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatoCosto(f.movimiento)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatoCosto(f.final)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-y border-border bg-muted/40 font-semibold">
            <th scope="row" className="py-1.5 pr-3 text-left">
              Total patrimonio
            </th>
            <td className="py-1.5 text-right tabular-nums">{formatoCosto(p.inicial)}</td>
            <td className="py-1.5 text-right tabular-nums">{formatoCosto(p.movimiento)}</td>
            <td className="py-1.5 text-right tabular-nums">{formatoCosto(p.final)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

/** Solo al imprimir: dónde firman el representante legal y quien lleva la contabilidad. */
function Firmas() {
  return (
    <div className="mt-16 hidden grid-cols-2 gap-10 text-sm print:grid">
      {['Representante legal', 'Contador(a) público(a)'].map((quien) => (
        <div key={quien} className="border-t border-foreground pt-2">
          <p>{quien}</p>
          <p className="text-muted-foreground">Nombre y documento</p>
        </div>
      ))}
    </div>
  )
}
