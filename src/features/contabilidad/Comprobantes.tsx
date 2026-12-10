import { BookOpenText, Download, HandCoins, PenLine, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { BotonArchivo } from '@/components/BotonArchivo'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { SelectorPeriodo, type PeriodoExtendido } from '@/components/SelectorPeriodo'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { csvDiario, nombreOrigen, numeroComprobante, rutaOrigen, totalComprobante, type Comprobante } from '@/lib/contabilidad'
import { descargarCSV } from '@/lib/descargas'
import { mensajeError } from '@/lib/errores'
import { rangoPeriodo } from '@/lib/finanzas'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { useSoportesComprobante } from '@/lib/queries/compras'
import { useComprobantes, useReversarComprobante } from '@/lib/queries/contabilidad'
import { coincide, contar } from '@/lib/texto'
import { nombreDocumento, siglaCodigo } from '@/lib/facturacion'
import { useDocumentoDeComprobante } from '@/lib/queries/facturacion'
import { FormularioAporte, FormularioNota } from './AsientoGuiado'
import { FormularioTercero } from './FormularioTercero'

export function Comprobantes({ edita }: { edita: boolean }) {
  const [periodo, setPeriodo] = useState<PeriodoExtendido>('mes')
  const [rango, setRango] = useState(rangoPeriodo('mes'))
  const [busqueda, setBusqueda] = useState('')
  const [detalle, setDetalle] = useState<Comprobante | null>(null)
  const [hoja, setHoja] = useState<'aporte' | 'nota' | 'socio' | null>(null)
  const [socioNuevo, setSocioNuevo] = useState<number | null>(null)
  const comprobantes = useComprobantes(rango.desde, rango.hasta)

  const lista = comprobantes.data ?? []
  const reversados = new Set(lista.map((c) => c.reversa_de).filter((id): id is number => id !== null))
  const visibles = lista.filter((c) =>
    coincide(`${numeroComprobante(c)} ${c.descripcion} ${c.lineas.map((l) => `${l.cuenta} ${l.tercero ?? ''}`).join(' ')}`, busqueda),
  )

  return (
    <div className="flex flex-col gap-4">
      <SelectorPeriodo
        opciones={['mes', 'mes_anterior', 'personalizado']}
        periodo={periodo}
        rango={rango}
        alCambiar={(p, r) => {
          setPeriodo(p)
          setRango(r)
        }}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <div className="min-w-48 flex-1">
          <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar por número, descripción, cuenta o tercero" />
        </div>
        {edita && (
          <>
            <Button variant="outline" onClick={() => setHoja('aporte')}>
              <HandCoins data-icon="inline-start" />
              Aporte de capital
            </Button>
            <Button variant="outline" onClick={() => setHoja('nota')}>
              <PenLine data-icon="inline-start" />
              Asiento a mano
            </Button>
          </>
        )}
        <Button
          variant="outline"
          disabled={lista.length === 0}
          onClick={() => descargarCSV(`libro-diario-${rango.desde}-a-${rango.hasta}.csv`, csvDiario([...lista].reverse()))}
        >
          <Download data-icon="inline-start" />
          Descargar libro diario
        </Button>
      </div>

      {comprobantes.isPending ? (
        <ListaCargando />
      ) : comprobantes.isError ? (
        <ErrorCarga error={comprobantes.error} alReintentar={() => comprobantes.refetch()} />
      ) : lista.length === 0 ? (
        <EstadoVacio
          icono={BookOpenText}
          titulo="Sin comprobantes en estas fechas"
          descripcion="Aparecen solos cuando se registra un gasto, un pago, una entrega o una venta de feria."
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{contar(visibles.length, 'comprobante')}</p>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {visibles.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setDetalle(c)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{c.descripcion}</p>
                    <p className="text-sm text-muted-foreground">
                      {numeroComprobante(c)} · {formatoFecha(c.fecha)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="font-medium tabular-nums">{formatoPesos(totalComprobante(c))}</span>
                    {c.reversa_de !== null && <Badge variant="neutral">Reversa</Badge>}
                    {reversados.has(c.id) && <Badge variant="warning">Reversado</Badge>}
                  </div>
                </button>
              </li>
            ))}
            {visibles.length === 0 && (
              <li className="py-8 text-center text-sm text-muted-foreground">Ningún comprobante coincide con “{busqueda}”.</li>
            )}
          </ul>
        </>
      )}

      <DetalleComprobante
        comprobante={detalle}
        alCerrar={() => setDetalle(null)}
        puedeReversar={edita && detalle !== null && detalle.origen_tabla === null && detalle.reversa_de === null && !reversados.has(detalle.id)}
      />
      <FormularioAporte
        abierta={hoja === 'aporte'}
        alCambiar={(v) => !v && setHoja((h) => (h === 'aporte' ? null : h))}
        socioId={socioNuevo}
        alCrearSocio={() => setHoja('socio')}
      />
      <FormularioTercero
        abierta={hoja === 'socio'}
        alCambiar={(v) => !v && setHoja('aporte')}
        iniciales={{ es_socio: true }}
        alGuardar={setSocioNuevo}
      />
      <FormularioNota abierta={hoja === 'nota'} alCambiar={(v) => !v && setHoja(null)} />
    </div>
  )
}

/** Los comprobantes del cierre y de la conciliación no salen de un registro que se edite: se deshacen donde nacieron. */
const COMO_DESHACER: Record<string, string> = {
  depreciaciones_mes: 'Para deshacerlo, reabre ese mes en Cierre.',
  cierres_anuales: 'Para deshacerlo, la administración reabre el año en Cierre.',
  provisiones_renta: 'Para deshacerlo, anula la provisión en Cierre.',
  extracto_clasificaciones: 'Para deshacerlo, usa «Deshacer» en ese movimiento del banco, en Conciliación.',
}

function DetalleComprobante({
  comprobante: c,
  alCerrar,
  puedeReversar,
}: {
  comprobante: Comprobante | null
  alCerrar: () => void
  puedeReversar: boolean
}) {
  const reversar = useReversarComprobante()
  const [motivo, setMotivo] = useState('')
  const [reversando, setReversando] = useState(false)
  const ruta = c ? rutaOrigen(c.origen_tabla, c.origen_id) : null
  // El comprobante de una compra (o de su pago) lleva a los archivos de esa compra.
  const soportes = useSoportesComprobante(c?.id ?? null, c?.origen_tabla === 'compras' || c?.origen_tabla === 'compra_pagos').data ?? null
  // CA 9.1: la factura (o el documento soporte) de la venta o compra que originó el comprobante.
  const conDocumento = c !== null && ['pedidos', 'evento_ventas', 'compras'].includes(c.origen_tabla ?? '')
  const documento = useDocumentoDeComprobante(c?.id ?? null, conDocumento).data ?? null
  const cerrar = () => {
    setReversando(false)
    setMotivo('')
    reversar.reset()
    alCerrar()
  }

  return (
    <HojaFormulario
      abierta={c !== null}
      alCambiar={(v) => !v && cerrar()}
      titulo={c ? `Comprobante ${numeroComprobante(c)}` : 'Comprobante'}
      descripcion={c ? `${formatoFecha(c.fecha)} · ${c.descripcion}` : undefined}
    >
      {c && (
        <div className="flex flex-col gap-4">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Cuenta</th>
                  <th className="px-3 py-2 text-right font-medium">Débito</th>
                  <th className="px-3 py-2 text-right font-medium">Crédito</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {c.lineas.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2">
                      {l.cuenta}
                      {l.tercero && <span className="block text-xs text-muted-foreground">{l.tercero}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.debito ? formatoPesos(l.debito) : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.credito ? formatoPesos(l.credito) : ''}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border font-medium">
                <tr>
                  <td className="px-3 py-2">Sumas iguales</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(totalComprobante(c))}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(c.lineas.reduce((s, l) => s + l.credito, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            Origen:{' '}
            {ruta ? (
              <Link to={ruta} className="underline underline-offset-4">
                {nombreOrigen(c.origen_tabla, c.origen_id)}
              </Link>
            ) : (
              nombreOrigen(c.origen_tabla, c.origen_id)
            )}
            {c.origen_tabla !== null && `. ${COMO_DESHACER[c.origen_tabla] ?? 'Para corregirlo, cambia o borra ese registro: el comprobante se reversa solo.'}`}
          </p>
          {documento && documento.estado === 'aceptado' && (
            <p className="text-sm text-muted-foreground" data-documento-electronico={documento.id}>
              {nombreDocumento(documento.tipo, c.origen_tabla === 'compras' ? 'compra' : 'pedido')} electrónico:{' '}
              <span className="font-medium text-foreground">{documento.numero ?? 'sin número'}</span>
              {documento.cufe && (
                <span className="block break-all text-xs">
                  {siglaCodigo(documento.tipo, c.origen_tabla === 'compras' ? 'compra' : 'pedido')}: <span className="font-mono">{documento.cufe}</span>
                </span>
              )}
            </p>
          )}
          {soportes && (soportes.xml_path || soportes.soporte_path) && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Soportes del comprobante">
              {soportes.xml_path && (
                <BotonArchivo
                  ruta={soportes.xml_path}
                  bucket="facturas"
                  etiqueta="Ver factura (XML)"
                  descargarComo={`factura-${(soportes.numero_soporte ?? String(soportes.compra_id)).replace(/[^0-9A-Za-z-]/g, '')}.xml`}
                />
              )}
              {soportes.soporte_path && <BotonArchivo ruta={soportes.soporte_path} etiqueta="Ver soporte" />}
            </div>
          )}
          {puedeReversar &&
            (reversando ? (
              <form
                className="flex flex-col gap-3"
                onSubmit={(ev) => {
                  ev.preventDefault()
                  if (!motivo.trim()) return
                  reversar.mutate(
                    { id: c.id, motivo: motivo.trim() },
                    {
                      onSuccess: () => {
                        toast.success('Comprobante reversado.')
                        cerrar()
                      },
                    },
                  )
                }}
              >
                <Field>
                  <FieldLabel htmlFor="rev-motivo">¿Por qué se reversa?</FieldLabel>
                  <Input id="rev-motivo" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} autoFocus />
                </Field>
                {reversar.isError && (
                  <Alert variant="destructive">
                    <AlertDescription>{mensajeError(reversar.error)}</AlertDescription>
                  </Alert>
                )}
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button type="button" variant="outline" onClick={() => setReversando(false)} disabled={reversar.isPending}>
                    Cancelar
                  </Button>
                  <Button type="submit" variant="destructive" disabled={reversar.isPending || !motivo.trim()}>
                    Reversar comprobante
                  </Button>
                </div>
              </form>
            ) : (
              <Button variant="outline" onClick={() => setReversando(true)}>
                <Undo2 data-icon="inline-start" />
                Reversar
              </Button>
            ))}
        </div>
      )}
    </HojaFormulario>
  )
}
