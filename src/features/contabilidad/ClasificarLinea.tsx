import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { SelectorBuscable } from '@/components/SelectorBuscable'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { candidatos, motivosPara, type Conciliacion, type LineaBanco, type MotivoBanco } from '@/lib/conciliacion'
import { mensajeError } from '@/lib/errores'
import { formatoCosto, formatoFecha, hoyBogota } from '@/lib/formato'
import { useClasificarLinea, useEmparejarLinea, usePedidosPorCobrar, type DatosClasificacion } from '@/lib/queries/conciliacion'
import { useCuentas, useCuentasTesoreria, useGuardarRegla, useMapaContable, useMatriz, useTerceros } from '@/lib/queries/contabilidad'
import { SelectorTercero } from './AsientoGuiado'
import { Pastillas } from './Pastillas'
import { SelectorCuenta } from './SelectorCuenta'

const redondear = (n: number) => Math.round(n * 100) / 100

/**
 * Explicar un movimiento del banco: emparejarlo con lo que ya está en los
 * libros o, si nadie lo registró, registrarlo aquí mismo eligiendo qué fue.
 */
export function ClasificarLinea({ linea, conciliacion, alCerrar }: { linea: LineaBanco | null; conciliacion: Conciliacion; alCerrar: () => void }) {
  const hoy = hoyBogota()
  const cuentas = useCuentas()
  const terceros = useTerceros()
  const tesoreria = useCuentasTesoreria()
  const matriz = useMatriz()
  const mapa = useMapaContable()
  const emparejar = useEmparejarLinea()
  const clasificar = useClasificarLinea()
  const guardarRegla = useGuardarRegla()

  const [modo, setModo] = useState<'libros' | 'registrar'>('registrar')
  const [marcados, setMarcados] = useState<number[]>([])
  const [motivo, setMotivo] = useState<MotivoBanco | null>(null)
  const [valor, setValor] = useState<number | null>(null)
  const [fecha, setFecha] = useState('')
  const [nota, setNota] = useState('')
  const [cuentaId, setCuentaId] = useState<number | null>(null)
  const [terceroId, setTerceroId] = useState<number | null>(null)
  const [otraId, setOtraId] = useState<number | null>(null)
  const [pedidoId, setPedidoId] = useState<number | null>(null)
  const [metodoId, setMetodoId] = useState<number | null>(null)
  const [uuid, setUuid] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const pedidos = usePedidosPorCobrar(linea !== null && motivo === 'cobro_pedido')
  const posibles = useMemo(() => (linea ? candidatos(linea, conciliacion.libros) : []), [linea, conciliacion.libros])
  const motivos = linea ? motivosPara(linea) : []
  const falta = Math.abs(linea?.pendiente ?? 0)

  // Cada vez que cambia lo que falta por explicar, el formulario arranca limpio.
  useEffect(() => {
    if (!linea) return
    const hayIgual = posibles.some((m) => m.valor === linea.pendiente)
    setModo(hayIgual ? 'libros' : 'registrar')
    setMarcados([])
    setMotivo(linea.tipo === 'saldo_inicial' ? 'otro' : null)
    setValor(Math.abs(linea.pendiente))
    setFecha(linea.fecha)
    setNota('')
    setCuentaId(null)
    setTerceroId(null)
    setPedidoId(null)
    setUuid(crypto.randomUUID())
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linea?.id, linea?.pendiente])

  const cuentaBanco = conciliacion.extracto.cuenta_tesoreria_id
  const otras = (tesoreria.data ?? []).filter((t) => t.activo && t.id !== cuentaBanco)
  const cajas = otras.filter((t) => t.tipo === 'caja')
  const metodos = (mapa.data?.metodos_pago ?? []).filter((m) => m.activo && m.cuenta_tesoreria_id === cuentaBanco)
  const evento = motivos.find((m) => m.codigo === motivo)?.evento
  const regla = evento && evento !== 'otro_bancario' ? matriz.data?.reglas.find((r) => r.evento === evento && r.origen_cuenta === 'fija') : undefined
  const cuentaRegla = cuentas.data?.find((c) => c.id === (cuentaId ?? regla?.cuenta_id))
  const pedido = pedidos.data?.find((p) => p.pedido_id === pedidoId)

  // Al elegir el motivo se proponen sus datos.
  useEffect(() => {
    setCuentaId(null)
    setError(null)
    if (motivo === 'consignacion' || motivo === 'retiro') setOtraId(cajas.length === 1 ? cajas[0].id : otras.length === 1 ? otras[0].id : null)
    if (motivo === 'cobro_pedido') setMetodoId(metodos.length === 1 ? metodos[0].id : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motivo, tesoreria.data, mapa.data])

  useEffect(() => {
    if (pedido) setValor(Math.min(falta, pedido.saldo))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidoId])

  if (!linea) return null

  const sumaMarcados = redondear(conciliacion.libros.filter((m) => marcados.includes(m.id)).reduce((s, m) => s + m.valor, 0))
  const quedaria = redondear(linea.pendiente - sumaMarcados)
  const entra = linea.pendiente > 0

  const problema = ((): string | null => {
    if (!motivo) return 'Elige qué fue.'
    if (valor === null || valor <= 0) return 'Escribe el valor.'
    if (valor > falta) return `El valor no puede pasar de ${formatoCosto(falta)}, que es lo que falta por explicar.`
    if (!fecha || fecha < linea.fecha) return 'La fecha no puede ser anterior a la del banco.'
    if (fecha > hoy) return 'La fecha no puede ser futura.'
    if (regla && !cuentaRegla) return 'Elige la cuenta.'
    if (motivo === 'otro' && cuentaId === null) return 'Elige a qué cuenta va.'
    if ((motivo === 'consignacion' || motivo === 'retiro') && otraId === null) return otras.length === 0 ? 'No hay una caja registrada.' : 'Elige la caja.'
    if (motivo === 'cobro_pedido') {
      if (metodos.length === 0) return `Ningún método de pago entra a «${conciliacion.extracto.cuenta}». Asígnalo en Configuración › Caja y bancos.`
      if (pedidoId === null) return 'Elige el pedido que pagó el cliente.'
      if (pedido && valor > pedido.saldo) return `Ese pedido solo debe ${formatoCosto(pedido.saldo)}.`
      if (metodoId === null) return 'Elige con qué método pagó.'
    }
    return null
  })()

  const alEmparejar = () => {
    setError(null)
    emparejar.mutate(
      { lineaId: linea.id, libros: marcados },
      {
        onSuccess: (pendiente) => {
          if (pendiente === 0) {
            toast.success('Emparejado.')
            alCerrar()
          } else toast.success(`Emparejado. Falta explicar ${formatoCosto(pendiente)}.`)
        },
        onError: (e) => setError(mensajeError(e)),
      },
    )
  }

  const alRegistrar = async () => {
    if (problema || !motivo || valor === null) return
    setError(null)
    setGuardando(true)
    try {
      // La primera vez que se usa un motivo se confirma su cuenta en la matriz.
      if (regla?.por_confirmar && cuentaRegla) await guardarRegla.mutateAsync({ id: regla.id, cuenta_id: cuentaRegla.id, por_confirmar: false })
      const datos: DatosClasificacion = { valor, fecha, nota: nota.trim() || null }
      if (motivo === 'otro') Object.assign(datos, { cuenta_id: cuentaId, tercero_id: terceroId })
      if (motivo === 'consignacion' || motivo === 'retiro') datos.cuenta_tesoreria_id = otraId
      if (motivo === 'cobro_pedido') Object.assign(datos, { pedido_id: pedidoId, metodo_pago_id: metodoId })
      const r = await clasificar.mutateAsync({ lineaId: linea.id, motivo, datos, client_uuid: uuid })
      if (Number(r.pendiente) === 0) {
        toast.success('Registrado. El movimiento quedó explicado.')
        alCerrar()
      } else toast.success(`Registrado. Falta explicar ${formatoCosto(Number(r.pendiente))}.`)
    } catch (e) {
      setError(mensajeError(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <HojaFormulario
      abierta
      alCambiar={(v) => !v && !guardando && !emparejar.isPending && alCerrar()}
      titulo="¿Qué fue este movimiento?"
      descripcion={`${formatoFecha(linea.fecha)} · ${linea.descripcion} · ${formatoCosto(linea.valor)}`}
    >
      <div className="flex flex-col gap-4">
        {linea.pendiente !== linea.valor && (
          <p className="text-sm font-medium">Falta por explicar {formatoCosto(linea.pendiente)}.</p>
        )}
        <Pastillas
          etiqueta="Cómo explicarlo"
          envuelve
          opciones={[
            ['libros', `Ya está registrado${posibles.length > 0 ? ` (${posibles.length})` : ''}`],
            ['registrar', 'No está registrado'],
          ]}
          valor={modo}
          alCambiar={(m) => {
            setModo(m)
            setError(null)
          }}
        />

        {modo === 'libros' ? (
          <>
            {posibles.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No hay movimientos de {entra ? 'entrada' : 'salida'} en los libros sin emparejar. Si ya lo registraste en otra pantalla, revisa que
                haya quedado con el método de pago de esta cuenta.
              </p>
            ) : (
              <ul className="divide-y divide-border" aria-label="Movimientos de los libros">
                {posibles.map((m) => (
                  <li key={m.id}>
                    <label className="flex cursor-pointer items-start gap-3 py-2.5">
                      <Checkbox
                        className="mt-0.5"
                        checked={marcados.includes(m.id)}
                        onCheckedChange={(v) => setMarcados((a) => (v ? [...a, m.id] : a.filter((x) => x !== m.id)))}
                        aria-label={`${m.descripcion}, ${formatoCosto(m.valor)}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block">{m.descripcion}</span>
                        <span className="block text-sm text-muted-foreground">
                          {formatoFecha(m.fecha)} · {m.comprobante}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums">{formatoCosto(m.valor)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {marcados.length > 0 && (
              <p className="text-sm" role="status">
                Marcado: {formatoCosto(sumaMarcados)}.{' '}
                {quedaria === 0 ? 'Explica todo el movimiento.' : `Quedarían ${formatoCosto(quedaria)} por explicar.`}
              </p>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={alCerrar} disabled={emparejar.isPending}>
                Cancelar
              </Button>
              <Button onClick={alEmparejar} disabled={marcados.length === 0 || emparejar.isPending}>
                {emparejar.isPending ? 'Emparejando…' : 'Emparejar'}
              </Button>
            </div>
          </>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(ev) => {
              ev.preventDefault()
              void alRegistrar()
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="clas-motivo">Qué fue</FieldLabel>
                <Select value={motivo ?? undefined} onValueChange={(v) => setMotivo(v as MotivoBanco)}>
                  <SelectTrigger id="clas-motivo" className="w-full">
                    <SelectValue placeholder="Elige" />
                  </SelectTrigger>
                  <SelectContent>
                    {motivos.map((m) => (
                      <SelectItem key={m.codigo} value={m.codigo}>
                        {m.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {motivo && <FieldDescription>{motivos.find((m) => m.codigo === motivo)?.ayuda}</FieldDescription>}
              </Field>

              {regla &&
                (regla.por_confirmar ? (
                  <Field>
                    <FieldLabel htmlFor="clas-cuenta-regla">Cuenta contable (por confirmar)</FieldLabel>
                    <SelectorCuenta
                      id="clas-cuenta-regla"
                      cuentas={cuentas.data ?? []}
                      valor={cuentaId ?? regla.cuenta_id}
                      alCambiar={setCuentaId}
                      etiqueta="Cuenta contable de este motivo"
                    />
                    <FieldDescription>
                      Es la primera vez que se usa este motivo. La cuenta propuesta es provisional: confírmala o cámbiala con quien lleva la
                      contabilidad. Queda guardada para las próximas veces.
                    </FieldDescription>
                  </Field>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Va a la cuenta {cuentaRegla ? `${cuentaRegla.codigo} · ${cuentaRegla.nombre}` : '—'}.
                  </p>
                ))}

              {motivo === 'otro' && (
                <>
                  <Field>
                    <FieldLabel htmlFor="clas-cuenta">Cuenta contable</FieldLabel>
                    <SelectorCuenta id="clas-cuenta" cuentas={cuentas.data ?? []} valor={cuentaId} alCambiar={setCuentaId} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="clas-tercero">Tercero (opcional)</FieldLabel>
                    <SelectorTercero id="clas-tercero" terceros={terceros.data ?? []} valor={terceroId} alCambiar={setTerceroId} etiqueta="Tercero" opcional />
                  </Field>
                </>
              )}

              {(motivo === 'consignacion' || motivo === 'retiro') && otras.length > 1 && (
                <Field>
                  <FieldLabel htmlFor="clas-otra">{motivo === 'consignacion' ? 'De dónde salió la plata' : 'A dónde entró la plata'}</FieldLabel>
                  <Select value={otraId === null ? undefined : String(otraId)} onValueChange={(v) => setOtraId(Number(v))}>
                    <SelectTrigger id="clas-otra" className="w-full">
                      <SelectValue placeholder="Elige" />
                    </SelectTrigger>
                    <SelectContent>
                      {otras.map((t) => (
                        <SelectItem key={t.id} value={String(t.id)}>
                          {t.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}

              {motivo === 'cobro_pedido' && (
                <>
                  <Field>
                    <FieldLabel htmlFor="clas-pedido">Pedido</FieldLabel>
                    <SelectorBuscable
                      id="clas-pedido"
                      opciones={(pedidos.data ?? []).map((p) => ({
                        valor: String(p.pedido_id),
                        texto: `#${p.pedido_id} · ${p.cliente}`,
                        detalle: `${formatoFecha(p.fecha)} · debe ${formatoCosto(p.saldo)}`,
                      }))}
                      valor={pedidoId === null ? null : String(pedidoId)}
                      alCambiar={(v) => setPedidoId(Number(v))}
                      marcador={pedidos.isPending ? 'Cargando…' : pedidos.data?.length ? 'Elige el pedido' : 'No hay pedidos con saldo'}
                      etiquetaBuscar="Buscar por cliente o número"
                    />
                    {pedido && <FieldDescription>Debe {formatoCosto(pedido.saldo)}.</FieldDescription>}
                  </Field>
                  {metodos.length > 1 && (
                    <Field>
                      <FieldLabel htmlFor="clas-metodo">Cómo pagó</FieldLabel>
                      <Select value={metodoId === null ? undefined : String(metodoId)} onValueChange={(v) => setMetodoId(Number(v))}>
                        <SelectTrigger id="clas-metodo" className="w-full">
                          <SelectValue placeholder="Elige" />
                        </SelectTrigger>
                        <SelectContent>
                          {metodos.map((m) => (
                            <SelectItem key={m.id} value={String(m.id)}>
                              {m.nombre}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                </>
              )}

              {motivo && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="clas-valor">Valor</FieldLabel>
                      <CampoMoneda id="clas-valor" valor={valor} alCambiar={setValor} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="clas-fecha">Fecha del registro</FieldLabel>
                      <Input id="clas-fecha" type="date" value={fecha} min={linea.fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} />
                    </Field>
                  </div>
                  <p className="-mt-2 text-sm text-muted-foreground">
                    Queda con la fecha del banco. Si ese mes ya está cerrado en contabilidad, usa una fecha del mes abierto.
                  </p>
                  <Field>
                    <FieldLabel htmlFor="clas-nota">Nota (opcional)</FieldLabel>
                    <Input id="clas-nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} />
                  </Field>
                </>
              )}
            </FieldGroup>

            {linea.tipo === 'movimiento' && (
              <p className="text-sm text-muted-foreground">
                ¿Fue el pago a un proveedor o un gasto con factura? Regístralo en{' '}
                <Link className="font-medium underline underline-offset-4" to="/compras">
                  Compras
                </Link>{' '}
                o en{' '}
                <Link className="font-medium underline underline-offset-4" to="/finanzas">
                  Finanzas
                </Link>{' '}
                con la fecha del banco y vuelve: aparecerá en «Ya está registrado».
              </p>
            )}
            {motivo && problema && problema !== 'Elige qué fue.' && <p className="text-sm text-muted-foreground">{problema}</p>}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>No se guardó. {error}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={alCerrar} disabled={guardando}>
                Cancelar
              </Button>
              <Button type="submit" disabled={problema !== null || guardando}>
                {guardando ? 'Guardando…' : regla?.por_confirmar ? 'Confirmar la cuenta y registrar' : 'Registrar'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </HojaFormulario>
  )
}
