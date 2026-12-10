import { useQueryClient } from '@tanstack/react-query'
import { strToU8, zipSync } from 'fflate'
import { Download, FileSpreadsheet, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { SelectorBuscable } from '@/components/SelectorBuscable'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { documentoTercero } from '@/lib/contabilidad'
import { descargarBytes, descargarCSV } from '@/lib/descargas'
import { mensajeError } from '@/lib/errores'
import {
  avisosExogena,
  cruceDescuadrado,
  csvExogena,
  faltantesExogena,
  FORMATOS_EXOGENA,
  NOMBRE_COLUMNA,
  NOMBRE_FORMATO,
  totalExogena,
  type Exogena as ResultadoExogena,
  type FilaExogena,
  type FormatoExogena,
  type SinIdentificar,
} from '@/lib/exogena'
import { formatoFecha, formatoPesos, hoyBogota } from '@/lib/formato'
import { useTerceros } from '@/lib/queries/contabilidad'
import { CLAVES_EXOGENA, useAsignarTerceroGasto, useConfigExogena, useExogena, useProveedoresParaGasto, useTercerosExogena } from '@/lib/queries/exogena'
import { supabase } from '@/lib/supabase'
import { contar } from '@/lib/texto'
import { FormularioTercero } from './FormularioTercero'

const pesos = (n: number) => (n ? formatoPesos(n) : '')

function nombreFila(f: FilaExogena) {
  return f.cuantias_menores ? (f.nombre ?? 'Cuantías menores') : (f.nombre ?? 'Sin nombre')
}

/** Lo que pide la DIAN para la exógena, sacado de los libros: para revisar y pasar al prevalidador. */
export function Exogena({ edita }: { edita: boolean }) {
  const anioActual = Number(hoyBogota().slice(0, 4))
  const [anio, setAnio] = useState(anioActual)
  const [formato, setFormato] = useState<FormatoExogena>('1001')
  const r = useExogena(anio, formato)
  const qc = useQueryClient()
  const [bajando, setBajando] = useState(false)

  const descargarTodos = async () => {
    setBajando(true)
    try {
      const archivos: Record<string, Uint8Array> = {}
      for (const f of FORMATOS_EXOGENA) {
        const datos = await qc.fetchQuery({
          queryKey: CLAVES_EXOGENA.formato(anio, f),
          queryFn: async () => {
            const { data, error } = await supabase.rpc('exogena', { p_anio: anio, p_formato: f })
            if (error) throw error
            return data as ResultadoExogena
          },
        })
        archivos[`exogena-${anio}-formato-${f}.csv`] = strToU8(csvExogena(datos))
      }
      descargarBytes(`exogena-${anio}.zip`, zipSync(archivos))
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setBajando(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <Field>
          <FieldLabel htmlFor="exo-anio">Año</FieldLabel>
          <Select value={String(anio)} onValueChange={(v) => setAnio(Number(v))}>
            <SelectTrigger id="exo-anio" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[0, 1, 2].map((d) => (
                <SelectItem key={d} value={String(anioActual - d)}>
                  {anioActual - d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="exo-formato">Formato</FieldLabel>
          <Select value={formato} onValueChange={(v) => setFormato(v as FormatoExogena)}>
            <SelectTrigger id="exo-formato" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FORMATOS_EXOGENA.map((f) => (
                <SelectItem key={f} value={f}>
                  {f} · {NOMBRE_FORMATO[f]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Button variant="outline" onClick={descargarTodos} disabled={bajando}>
          <Download data-icon="inline-start" />
          {bajando ? 'Preparando…' : 'Descargar todos'}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Sale de los libros: cada pago, ingreso o saldo se le asigna a quien corresponde. Los archivos son para revisar en Excel y pasar al
        prevalidador de la DIAN; la app no presenta nada.
      </p>
      {r.isPending ? (
        <ListaCargando />
      ) : r.isError ? (
        <ErrorCarga error={r.error} alReintentar={() => r.refetch()} />
      ) : (
        <Formato r={r.data} edita={edita} />
      )}
      <TercerosIncompletos anio={anio} edita={edita} />
    </div>
  )
}

function Formato({ r, edita }: { r: ResultadoExogena; edita: boolean }) {
  const avisos = avisosExogena(r)
  const descuadre = cruceDescuadrado(r.cruce)
  const es1001 = r.formato === '1001'
  // Las cuentas sin movimiento en el año solo se cuentan.
  const conMovimiento = r.cruce.filter((c) => c.mayor || c.reportado || c.sin_identificar || c.otros)
  const quietas = r.cruce.length - conMovimiento.length

  return (
    <div className="flex flex-col gap-4">
      {avisos.length > 0 && (
        <Alert>
          <TriangleAlert />
          <AlertTitle>Por confirmar antes de presentar</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
            <p className="mt-1">
              Se revisa en{' '}
              <Link className="font-medium underline underline-offset-4" to="/contabilidad?vista=configuracion&apartado=exogena">
                Configuración › Exógena
              </Link>
              . Revisa también las columnas contra la especificación técnica de la DIAN del año.
            </p>
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Formato {r.formato} · {r.nombre}
          </CardTitle>
          <CardDescription>
            {r.tope !== null
              ? `Quien no llega a ${formatoPesos(r.tope)} (${r.tope_uvt} UVT) se suma en «cuantías menores».`
              : r.formato === '1007' || r.formato === '1005' || r.formato === '1006'
                ? 'Las ventas de feria se suman como consumidor final o cuantías menores.'
                : 'Cada tercero se reporta por separado.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {r.filas.length === 0 ? (
            <EstadoVacio icono={FileSpreadsheet} titulo="Nada que reportar" descripcion="No hay movimientos de las cuentas de este formato en el año." />
          ) : (
            <>
              <div className="flex justify-end">
                <Button variant="outline" onClick={() => descargarCSV(`exogena-${r.anio}-formato-${r.formato}.csv`, csvExogena(r))}>
                  <Download data-icon="inline-start" />
                  Descargar formato {r.formato}
                </Button>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-border">
                <table className="w-full min-w-[40rem] text-sm">
                  <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                    <tr>
                      {r.usa_concepto && <th className="px-3 py-2 font-medium">Concepto</th>}
                      <th className="px-3 py-2 font-medium">Tercero</th>
                      <th className="px-3 py-2 text-right font-medium">{es1001 ? 'Pago deducible' : r.formato === '1010' ? 'Aporte' : 'Valor'}</th>
                      {es1001 && <th className="px-3 py-2 text-right font-medium">No deducible</th>}
                      {es1001 && <th className="px-3 py-2 text-right font-medium">IVA al costo</th>}
                      {es1001 && <th className="px-3 py-2 text-right font-medium">Retención</th>}
                      {r.formato === '1010' && <th className="px-3 py-2 text-right font-medium">Participación</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {r.filas.map((f, i) => (
                      <tr key={i}>
                        {r.usa_concepto && <td className="px-3 py-2 tabular-nums">{f.concepto ?? <Badge variant="warning">Sin concepto</Badge>}</td>}
                        <td className="px-3 py-2">
                          {nombreFila(f)}
                          <span className="block text-xs text-muted-foreground">
                            {f.cuantias_menores
                              ? `${f.tipo_documento ?? ''} ${f.numero_documento ?? ''}`.trim() || 'Varios'
                              : documentoTercero({
                                  tipo_documento: f.tipo_documento_app,
                                  numero_documento: f.numero_documento,
                                  digito_verificacion: f.digito_verificacion,
                                })}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(f.valor)}</td>
                        {es1001 && <td className="px-3 py-2 text-right tabular-nums">{pesos(f.no_deducible)}</td>}
                        {es1001 && <td className="px-3 py-2 text-right tabular-nums">{pesos(f.iva_mayor_valor)}</td>}
                        {es1001 && <td className="px-3 py-2 text-right tabular-nums">{pesos(f.retencion + f.asumida)}</td>}
                        {r.formato === '1010' && (
                          <td className="px-3 py-2 text-right tabular-nums">{f.porcentaje !== undefined ? `${f.porcentaje.toLocaleString('es-CO')} %` : ''}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-border font-semibold">
                    <tr>
                      <td className="px-3 py-2" colSpan={r.usa_concepto ? 2 : 1}>
                        Total
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(totalExogena(r.filas))}</td>
                      {es1001 && <td className="px-3 py-2 text-right tabular-nums">{pesos(totalExogena(r.filas, 'no_deducible'))}</td>}
                      {es1001 && <td className="px-3 py-2 text-right tabular-nums">{pesos(totalExogena(r.filas, 'iva_mayor_valor'))}</td>}
                      {es1001 && (
                        <td className="px-3 py-2 text-right tabular-nums">{pesos(totalExogena(r.filas, 'retencion') + totalExogena(r.filas, 'asumida'))}</td>
                      )}
                      {r.formato === '1010' && <td />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {r.sin_identificar.length > 0 && <SinIdentificarLista items={r.sin_identificar} edita={edita} />}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Cruce con los libros
            {descuadre.length === 0 ? <Badge variant="success">Cuadra</Badge> : <Badge variant="danger">No cuadra</Badge>}
          </CardTitle>
          <CardDescription>
            Por cuenta: lo reportado, más lo que está sin identificar, más los otros movimientos (producción, ajustes, depreciación…) da lo que dicen
            los libros.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {r.cruce.length === 0 ? (
            <p className="text-sm text-muted-foreground">Este formato no tiene cuentas asignadas.</p>
          ) : conMovimiento.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ninguna de sus {contar(r.cruce.length, 'cuenta', 'cuentas')} tuvo movimiento en el año.</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Cuenta</th>
                    <th className="px-3 py-2 text-right font-medium">Libros</th>
                    <th className="px-3 py-2 text-right font-medium">Reportado</th>
                    <th className="px-3 py-2 text-right font-medium">Sin identificar</th>
                    <th className="px-3 py-2 text-right font-medium">Otros</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {conMovimiento.map((c) => (
                    <tr key={`${c.cuenta_id}-${c.columna}`}>
                      <td className="px-3 py-2">
                        {c.cuenta_codigo} {c.cuenta}
                        {c.columna !== 'valor' && <span className="block text-xs text-muted-foreground">{NOMBRE_COLUMNA[c.columna]}</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatoPesos(c.mayor)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{pesos(c.reportado)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{pesos(c.sin_identificar)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{pesos(c.otros)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {quietas > 0 && conMovimiento.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">Y {contar(quietas, 'cuenta', 'cuentas')} sin movimiento en el año.</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function SinIdentificarLista({ items, edita }: { items: SinIdentificar[]; edita: boolean }) {
  const proveedores = useProveedoresParaGasto(edita)
  const asignar = useAsignarTerceroGasto()
  const [elegidos, setElegidos] = useState<Record<number, string>>({})

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Sin identificar <Badge variant="warning">{items.length}</Badge>
        </CardTitle>
        <CardDescription>Movimientos sin un tercero a quien reportarlos. En los gastos, di a quién se le pagó; los libros no cambian.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {items.map((s) => (
            <li key={s.comprobante_id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.descripcion}</p>
                <p className="text-sm text-muted-foreground">
                  {formatoFecha(s.fecha)} · {formatoPesos(s.valor)}
                </p>
              </div>
              {edita && s.puede_asignarse && s.origen_id !== null && (
                <div className="flex gap-2 sm:w-96">
                  <div className="min-w-0 flex-1">
                    <label htmlFor={`exo-asignar-${s.comprobante_id}`} className="sr-only">
                      ¿A quién se le pagó «{s.descripcion}»?
                    </label>
                    <SelectorBuscable
                      id={`exo-asignar-${s.comprobante_id}`}
                      opciones={(proveedores.data ?? []).map((p) => ({ valor: String(p.id), texto: p.nombre }))}
                      valor={elegidos[s.comprobante_id] ?? null}
                      alCambiar={(v) => setElegidos((e) => ({ ...e, [s.comprobante_id]: v }))}
                      marcador="Asignar a…"
                      etiquetaBuscar="Buscar proveedor"
                    />
                  </div>
                  <Button
                    disabled={!elegidos[s.comprobante_id] || asignar.isPending}
                    onClick={() =>
                      // Al quedar asignado, esta lista se va: el aviso no puede depender de ella.
                      asignar
                        .mutateAsync({ movimientoId: s.origen_id!, terceroId: Number(elegidos[s.comprobante_id]) })
                        .then(() => toast.success('Asignado.'), (e) => toast.error(mensajeError(e)))
                    }
                  >
                    Asignar
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** CA 10.2: a quién le falta algún dato de los que pide la DIAN. */
function TercerosIncompletos({ anio, edita }: { anio: number; edita: boolean }) {
  const lista = useTercerosExogena(anio)
  const config = useConfigExogena()
  const terceros = useTerceros()
  const [editando, setEditando] = useState<number | null>(null)

  if (lista.isPending) return <ListaCargando filas={1} />
  if (lista.isError) return <ErrorCarga error={lista.error} alReintentar={() => lista.refetch()} />
  const paisColombia = config.data?.ajustes.pais_colombia ?? null
  const incompletos = lista.data.map((t) => ({ t, falta: faltantesExogena(t, paisColombia) })).filter((x) => x.falta.length > 0)
  const tercero = terceros.data?.find((t) => t.id === editando)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Terceros con datos incompletos
          {incompletos.length === 0 ? <Badge variant="success">Ninguno</Badge> : <Badge variant="warning">{incompletos.length}</Badge>}
        </CardTitle>
        <CardDescription>De {contar(lista.data.length, 'tercero que aparece', 'terceros que aparecen')} en la exógena del año.</CardDescription>
      </CardHeader>
      {incompletos.length > 0 && (
        <CardContent>
          <ul className="divide-y divide-border">
            {incompletos.map(({ t, falta }) => (
              <li key={t.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t.nombre}</p>
                  <p className="text-sm text-muted-foreground">
                    Falta {falta.join(', ')} · formatos {t.formatos.join(', ')}
                  </p>
                </div>
                {edita && (
                  <Button variant="outline" onClick={() => setEditando(t.id)} disabled={!terceros.data}>
                    Completar datos
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      )}
      <FormularioTercero abierta={tercero !== undefined} alCambiar={(v) => !v && setEditando(null)} tercero={tercero} />
    </Card>
  )
}
