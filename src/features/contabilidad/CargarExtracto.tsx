import { FileCheck2, FileUp } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ExtractoBancario } from '@/lib/conciliacion'
import type { CuentaTesoreria } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import type { FormatoExtracto, TablaExtracto } from '@/lib/extracto'
import { formatoCosto, formatoFecha, hoyBogota } from '@/lib/formato'
import { useImportarExtracto } from '@/lib/queries/conciliacion'
import { contar } from '@/lib/texto'

type Lector = typeof import('@/lib/extracto')

const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const letra = (i: number) => (i < 26 ? LETRAS[i] : `${LETRAS[Math.floor(i / 26) - 1]}${LETRAS[i % 26]}`)

/** Elegir una columna del archivo (o ninguna). */
function SelectorColumna({
  id,
  etiqueta,
  columnas,
  valor,
  alCambiar,
  opcional = false,
}: {
  id: string
  etiqueta: string
  columnas: string[]
  valor: number | null
  alCambiar: (v: number | null) => void
  opcional?: boolean
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{etiqueta}</FieldLabel>
      <Select value={valor === null ? (opcional ? 'ninguna' : undefined) : String(valor)} onValueChange={(v) => alCambiar(v === 'ninguna' ? null : Number(v))}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Elige la columna" />
        </SelectTrigger>
        <SelectContent>
          {opcional && <SelectItem value="ninguna">No viene</SelectItem>}
          {columnas.map((c, i) => (
            <SelectItem key={i} value={String(i)}>
              {c}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/**
 * Cargar el extracto de una cuenta: el archivo se lee aquí mismo, en el
 * dispositivo; se dice qué es cada columna (una sola vez, queda guardado) y se
 * confirma el periodo y los saldos antes de importar.
 */
export function CargarExtracto({
  cuenta,
  anterior,
  alCerrar,
  alImportar,
}: {
  cuenta: CuentaTesoreria | null
  /** El último extracto de la cuenta: el nuevo sigue donde ese terminó. */
  anterior: ExtractoBancario | null
  alCerrar: () => void
  alImportar: (extractoId: number) => void
}) {
  const id = useId()
  const ref = useRef<HTMLInputElement>(null)
  const hoy = hoyBogota()
  const importar = useImportarExtracto()
  const [lector, setLector] = useState<Lector | null>(null)
  const [leyendo, setLeyendo] = useState(false)
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null)
  const [archivo, setArchivo] = useState<{ nombre: string; tabla: TablaExtracto } | null>(null)
  const [formato, setFormato] = useState<FormatoExtracto | null>(null)
  const [recordado, setRecordado] = useState(false)
  const [verColumnas, setVerColumnas] = useState(true)
  const [dosColumnas, setDosColumnas] = useState(false)
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [saldoInicial, setSaldoInicial] = useState<number | null>(null)
  const [saldoFinal, setSaldoFinal] = useState<number | null>(null)
  const [uuid, setUuid] = useState('')

  useEffect(() => {
    if (!cuenta) return
    setArchivo(null)
    setFormato(null)
    setErrorArchivo(null)
    setDesde('')
    setHasta('')
    setSaldoInicial(anterior ? anterior.saldo_final : null)
    setSaldoFinal(null)
    setUuid(crypto.randomUUID())
    importar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuenta?.id])

  const leido = useMemo(() => (lector && archivo && formato ? lector.aplicarFormato(archivo.tabla, formato) : null), [lector, archivo, formato])
  const falta = lector && formato ? lector.faltaEnFormato(formato) : null

  // Con el archivo leído se proponen el periodo y, si trae columna de saldo, los saldos.
  useEffect(() => {
    if (!lector || !leido) return
    const periodo = lector.periodoSugerido(leido, anterior?.hasta ?? null, hoy)
    if (periodo) {
      setDesde(periodo.desde)
      setHasta(periodo.hasta)
    }
    if (!anterior && leido.saldo_inicial !== null) setSaldoInicial(leido.saldo_inicial)
    if (leido.saldo_final !== null) setSaldoFinal(leido.saldo_final)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leido])

  const leer = async (f: File) => {
    setErrorArchivo(null)
    setLeyendo(true)
    // El lector de extractos se descarga solo cuando hace falta.
    const modulo = lector ?? (await import('@/lib/extracto').catch(() => null))
    try {
      if (!modulo) throw new Error('sin lector')
      const tabla = modulo.leerArchivoExtracto(new Uint8Array(await f.arrayBuffer()))
      const guardado = cuenta?.formato_extracto as FormatoExtracto | null | undefined
      const sirve = modulo.formatoSirve(guardado, tabla) && modulo.faltaEnFormato(guardado) === null && modulo.aplicarFormato(tabla, guardado).lineas.length > 0
      const elegido = sirve ? guardado : modulo.adivinarFormato(tabla)
      setLector(modulo)
      setArchivo({ nombre: f.name, tabla })
      setFormato(elegido)
      setRecordado(sirve)
      setVerColumnas(!sirve)
      setDosColumnas(elegido.valor === null && (elegido.entra !== null || elegido.sale !== null))
      setSaldoFinal(null)
      if (!anterior) setSaldoInicial(null)
    } catch (e) {
      setArchivo(null)
      setFormato(null)
      setErrorArchivo(
        modulo && e instanceof modulo.ErrorExtracto ? e.message : 'No pude leer ese archivo. Revisa la conexión e inténtalo de nuevo.',
      )
    } finally {
      setLeyendo(false)
    }
  }

  const cambiar = (c: Partial<FormatoExtracto>) => setFormato((f) => (f ? { ...f, ...c } : f))

  // Los títulos de las columnas: los del archivo o, si no trae, la letra.
  const columnas = useMemo(() => {
    if (!archivo || !formato) return []
    const ancho = Math.min(40, Math.max(...archivo.tabla.map((f) => f.length)))
    const titulos = formato.encabezado >= 0 ? (archivo.tabla[formato.encabezado] ?? []) : []
    return Array.from({ length: ancho }, (_, i) => {
      const t = String(titulos[i] ?? '').trim()
      return t ? `${letra(i)} · ${t.slice(0, 40)}` : `Columna ${letra(i)}`
    })
  }, [archivo, formato])

  const fueraDeFechas = leido && desde && hasta ? leido.lineas.filter((l) => l.fecha < desde || l.fecha > hasta).length : 0
  const descuadre =
    lector && leido && saldoInicial !== null && saldoFinal !== null ? lector.descuadreExtracto(saldoInicial, saldoFinal, leido.lineas) : null
  const problema = ((): string | null => {
    if (!archivo || !formato || !leido || !lector) return 'Elige el archivo.'
    if (falta) return falta
    if (leido.errores.length > 0) return 'Hay renglones que no se pudieron leer. Revisa qué es cada columna.'
    if (leido.lineas.length > lector.MAX_LINEAS_EXTRACTO) return 'El archivo trae más de 5.000 movimientos. Cárgalo por periodos más cortos.'
    if (!desde || !hasta || hasta < desde) return 'Revisa las fechas del extracto.'
    if (hasta > hoy) return 'El extracto no puede terminar en una fecha futura.'
    if (anterior && desde <= anterior.hasta) return `Ya hay un extracto hasta el ${formatoFecha(anterior.hasta)}. Este debe empezar después.`
    if (fueraDeFechas > 0) return `${contar(fueraDeFechas, 'movimiento está', 'movimientos están')} por fuera de esas fechas.`
    if (saldoInicial === null || saldoFinal === null) return 'Escribe el saldo inicial y el saldo final, como aparecen en el extracto.'
    return null
  })()

  const enviar = () => {
    if (!cuenta || !archivo || !formato || !leido || problema || descuadre !== 0 || saldoInicial === null || saldoFinal === null) return
    importar.mutate(
      {
        cuenta_tesoreria_id: cuenta.id,
        desde,
        hasta,
        saldo_inicial: saldoInicial,
        saldo_final: saldoFinal,
        lineas: leido.lineas,
        archivo_nombre: archivo.nombre,
        formato,
        client_uuid: uuid,
      },
      {
        onSuccess: (r) => {
          const n = r.lineas ?? leido.lineas.length
          toast.success(n === 0 ? 'Extracto cargado.' : `Extracto cargado: se emparejaron ${r.emparejadas ?? 0} de ${contar(n, 'movimiento')}.`)
          alImportar(r.id)
        },
      },
    )
  }

  return (
    <HojaFormulario
      abierta={cuenta !== null}
      alCambiar={(v) => !v && !importar.isPending && alCerrar()}
      titulo={cuenta ? `Cargar extracto de ${cuenta.nombre}` : ''}
      descripcion="Descarga del banco los movimientos del mes en Excel o CSV. El archivo se lee en este dispositivo."
    >
      <div className="flex flex-col gap-4">
        <input
          ref={ref}
          id={id}
          type="file"
          aria-label="Archivo del extracto (Excel o CSV)"
          accept=".csv,.txt,.xlsx,.xls,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          className="sr-only"
          onChange={(ev) => {
            const f = ev.target.files?.[0] ?? null
            ev.target.value = ''
            if (f) void leer(f)
          }}
        />
        {archivo ? (
          <div className="flex items-center gap-3 rounded-lg border border-border p-3">
            <FileCheck2 className="size-5 shrink-0 text-success" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{archivo.nombre}</p>
              {leido && !falta && (
                <p className="text-sm text-muted-foreground">
                  {contar(leido.lineas.length, 'movimiento')}
                  {leido.desde && leido.hasta ? `, del ${formatoFecha(leido.desde)} al ${formatoFecha(leido.hasta)}` : ''}
                </p>
              )}
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => ref.current?.click()} disabled={leyendo}>
              Cambiar
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" className="self-start" onClick={() => ref.current?.click()} disabled={leyendo}>
            <FileUp data-icon="inline-start" />
            {leyendo ? 'Leyendo…' : 'Elegir el archivo'}
          </Button>
        )}
        {errorArchivo && (
          <Alert variant="destructive">
            <AlertDescription>{errorArchivo}</AlertDescription>
          </Alert>
        )}

        {archivo && formato && (
          <>
            {!verColumnas ? (
              <p className="text-sm text-muted-foreground">
                {recordado ? 'Las columnas se leen como la última vez.' : 'Columnas listas.'}{' '}
                <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => setVerColumnas(true)}>
                  Cambiar las columnas
                </button>
              </p>
            ) : (
              <section aria-label="Qué es cada columna" className="flex flex-col gap-3">
                <div>
                  <h3 className="text-sm font-medium">Qué es cada columna</h3>
                  <p className="text-sm text-muted-foreground">Solo se pregunta una vez: queda guardado para esta cuenta.</p>
                </div>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor={`${id}-enc`}>Renglón de los títulos</FieldLabel>
                    <Select value={String(formato.encabezado)} onValueChange={(v) => cambiar({ encabezado: Number(v) })}>
                      <SelectTrigger id={`${id}-enc`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="-1">El archivo no trae títulos</SelectItem>
                        {archivo.tabla.slice(0, 20).map((f, i) => (
                          <SelectItem key={i} value={String(i)}>
                            {i + 1} · {f.filter((c) => String(c).trim() !== '').slice(0, 4).join(' | ').slice(0, 60)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <SelectorColumna id={`${id}-fecha`} etiqueta="Fecha" columnas={columnas} valor={formato.fecha} alCambiar={(v) => cambiar({ fecha: v })} />
                    <SelectorColumna
                      id={`${id}-desc`}
                      etiqueta="Descripción"
                      columnas={columnas}
                      valor={formato.descripcion}
                      alCambiar={(v) => cambiar({ descripcion: v })}
                    />
                  </div>
                  <Field>
                    <FieldLabel htmlFor={`${id}-forma`}>El valor viene</FieldLabel>
                    <Select
                      value={dosColumnas ? 'dos' : 'una'}
                      onValueChange={(v) => {
                        setDosColumnas(v === 'dos')
                        cambiar(v === 'dos' ? { valor: null } : { entra: null, sale: null })
                      }}
                    >
                      <SelectTrigger id={`${id}-forma`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="una">En una columna, con signo menos lo que sale</SelectItem>
                        <SelectItem value="dos">En dos columnas: lo que entra y lo que sale</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  {dosColumnas ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <SelectorColumna id={`${id}-entra`} etiqueta="Lo que entra" columnas={columnas} valor={formato.entra} alCambiar={(v) => cambiar({ entra: v })} />
                      <SelectorColumna id={`${id}-sale`} etiqueta="Lo que sale" columnas={columnas} valor={formato.sale} alCambiar={(v) => cambiar({ sale: v })} />
                    </div>
                  ) : (
                    <SelectorColumna id={`${id}-valor`} etiqueta="Valor" columnas={columnas} valor={formato.valor} alCambiar={(v) => cambiar({ valor: v })} />
                  )}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <SelectorColumna
                      id={`${id}-saldo`}
                      etiqueta="Saldo (opcional)"
                      columnas={columnas}
                      valor={formato.saldo}
                      alCambiar={(v) => cambiar({ saldo: v })}
                      opcional
                    />
                    <SelectorColumna
                      id={`${id}-ref`}
                      etiqueta="Referencia (opcional)"
                      columnas={columnas}
                      valor={formato.referencia}
                      alCambiar={(v) => cambiar({ referencia: v })}
                      opcional
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor={`${id}-orden`}>Las fechas vienen</FieldLabel>
                      <Select value={formato.orden_fecha} onValueChange={(v) => cambiar({ orden_fecha: v as FormatoExtracto['orden_fecha'] })}>
                        <SelectTrigger id={`${id}-orden`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="dma">Día / mes / año</SelectItem>
                          <SelectItem value="mda">Mes / día / año</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`${id}-dec`}>Los decimales van con</FieldLabel>
                      <Select value={formato.decimal} onValueChange={(v) => cambiar({ decimal: v as FormatoExtracto['decimal'] })}>
                        <SelectTrigger id={`${id}-dec`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value=",">Coma (1.234,56)</SelectItem>
                          <SelectItem value=".">Punto (1,234.56)</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                </FieldGroup>
              </section>
            )}

            {falta && <p className="text-sm text-muted-foreground">{falta}</p>}
            {leido && !falta && (
              <section aria-label="Así se leyó el archivo">
                <h3 className="text-sm font-medium">Así se leyó</h3>
                {leido.lineas.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No se leyó ningún movimiento. Si el mes no tuvo movimientos, se puede cargar así.</p>
                ) : (
                  <ul className="divide-y divide-border text-sm">
                    {leido.lineas.slice(0, 4).map((l, i) => (
                      <li key={i} className="flex items-baseline gap-3 py-1.5">
                        <span className="shrink-0 text-muted-foreground">{formatoFecha(l.fecha)}</span>
                        <span className="min-w-0 flex-1 truncate">{l.descripcion}</span>
                        <span className="shrink-0 tabular-nums">{formatoCosto(l.valor)}</span>
                      </li>
                    ))}
                    {leido.lineas.length > 4 && <li className="py-1.5 text-muted-foreground">…y {leido.lineas.length - 4} más.</li>}
                  </ul>
                )}
                {leido.ignorados > 0 && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Se dejaron por fuera {contar(leido.ignorados, 'renglón', 'renglones')} sin fecha o sin valor (títulos, totales).
                  </p>
                )}
                {leido.errores.length > 0 && (
                  <Alert variant="destructive" className="mt-2">
                    <AlertTitle>{contar(leido.errores.length, 'renglón no se pudo leer', 'renglones no se pudieron leer')}</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4">
                        {leido.errores.slice(0, 4).map((e) => (
                          <li key={e}>{e}</li>
                        ))}
                      </ul>
                      Revisa qué es cada columna, cómo vienen las fechas y los decimales.
                    </AlertDescription>
                  </Alert>
                )}
              </section>
            )}

            {leido && !falta && leido.errores.length === 0 && (
              <FieldGroup>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor={`${id}-desde`}>Extracto desde</FieldLabel>
                    <Input id={`${id}-desde`} type="date" value={desde} max={hoy} onChange={(e) => setDesde(e.target.value)} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-hasta`}>Hasta</FieldLabel>
                    <Input id={`${id}-hasta`} type="date" value={hasta} max={hoy} onChange={(e) => setHasta(e.target.value)} />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor={`${id}-inicial`}>Saldo inicial</FieldLabel>
                    <CampoMoneda id={`${id}-inicial`} valor={saldoInicial} alCambiar={setSaldoInicial} disabled={anterior !== null} />
                    {anterior && <FieldDescription>Es el saldo final del extracto anterior.</FieldDescription>}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-final`}>Saldo final</FieldLabel>
                    <CampoMoneda id={`${id}-final`} valor={saldoFinal} alCambiar={setSaldoFinal} />
                  </Field>
                </div>
                <p className="-mt-2 text-sm text-muted-foreground">Los saldos como aparecen en el extracto del banco.</p>
              </FieldGroup>
            )}
          </>
        )}

        {archivo && problema && problema !== falta && problema !== 'Elige el archivo.' && leido?.errores.length === 0 && (
          <p className="text-sm text-muted-foreground">{problema}</p>
        )}
        {descuadre !== null && descuadre !== 0 && !problema && (
          <Alert variant="destructive">
            <AlertTitle>Los saldos no cuadran con los movimientos</AlertTitle>
            <AlertDescription>
              Saldo inicial más movimientos no da el saldo final: {descuadre > 0 ? 'faltan' : 'sobran'} {formatoCosto(Math.abs(descuadre))}. Revisa los
              saldos, o si al archivo le faltan movimientos del periodo.
            </AlertDescription>
          </Alert>
        )}
        {importar.isError && (
          <Alert variant="destructive">
            <AlertDescription>No se cargó. {mensajeError(importar.error)}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={alCerrar} disabled={importar.isPending}>
            Cancelar
          </Button>
          <Button onClick={enviar} disabled={problema !== null || descuadre !== 0 || importar.isPending}>
            {importar.isPending ? 'Cargando…' : 'Cargar y emparejar'}
          </Button>
        </div>
      </div>
    </HojaFormulario>
  )
}
