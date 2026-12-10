import { Landmark } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  avisosApertura,
  fraseAporte,
  partesIguales,
  repartirPesos,
  sumaPorcentajes,
  textoEstadoApertura,
  totalApertura,
  valorAutomatico,
  type Apertura as DatosApertura,
} from '@/lib/apertura'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import { useApertura, useGuardarApertura } from '@/lib/queries/apertura'
import { FormularioTercero } from './FormularioTercero'

/**
 * La apertura: con qué arranca la empresa (dinero, inventario y equipos), aportado por los socios.
 * `?apertura=AAAA-MM-DD` abre la hoja en ese día (la lista de arranque enlaza así).
 */
export function Apertura({ edita }: { edita: boolean }) {
  const [params, setParams] = useSearchParams()
  const resumen = useApertura(null)
  const pedida = params.get('apertura')
  const abrir = (fecha: string | null) =>
    setParams(
      (antes) => {
        const p = new URLSearchParams(antes)
        if (fecha) p.set('apertura', fecha)
        else p.delete('apertura')
        return p
      },
      { replace: true },
    )

  if (resumen.isPending) return <ListaCargando filas={1} />
  if (resumen.isError) return <ErrorCarga error={resumen.error} alReintentar={() => resumen.refetch()} />
  const a = resumen.data
  const lista = a.estado === 'registrada' || a.estado === 'preparada'

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border p-3" aria-label="Apertura">
      <div className="flex items-start gap-3">
        <Landmark className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">Apertura</h3>
          <p className="text-sm text-muted-foreground">
            Lo que el negocio tiene al empezar —dinero, inventario y equipos—, aportado por los socios. Es el primer comprobante de los libros.
          </p>
          <p className="mt-1 text-sm">
            <Badge variant={lista ? 'secondary' : 'outline'}>{textoEstadoApertura(a)}</Badge>
          </p>
        </div>
      </div>
      <div>
        <Button variant={lista ? 'outline' : 'default'} onClick={() => abrir(a.fecha)}>
          {lista ? 'Ver la apertura' : edita ? 'Preparar la apertura' : 'Ver la apertura'}
        </Button>
      </div>
      <HojaApertura fecha={pedida} edita={edita} alCerrar={() => abrir(null)} alCambiarFecha={abrir} />
    </section>
  )
}

function HojaApertura({
  fecha,
  edita,
  alCerrar,
  alCambiarFecha,
}: {
  fecha: string | null
  edita: boolean
  alCerrar: () => void
  alCambiarFecha: (f: string) => void
}) {
  const abierta = fecha !== null
  const datos = useApertura(fecha, abierta)
  const guardar = useGuardarApertura()
  const [uuid, setUuid] = useState('')
  const [dinero, setDinero] = useState<Record<number, number | null>>({})
  const [porcentajes, setPorcentajes] = useState<Record<number, number | null>>({})
  const [nota, setNota] = useState('')
  const [crearSocio, setCrearSocio] = useState(false)

  // Al abrir (o cambiar de día) se parte de lo guardado.
  const llave = datos.data ? `${datos.data.fecha}|${datos.data.actualizado_en ?? ''}` : ''
  useEffect(() => {
    if (!datos.data) return
    setUuid(crypto.randomUUID())
    setDinero(Object.fromEntries(datos.data.tesoreria.map((t) => [t.cuenta_tesoreria_id, t.valor])))
    setPorcentajes(Object.fromEntries(datos.data.socios.map((s) => [s.tercero_id, s.porcentaje])))
    setNota(datos.data.nota ?? '')
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [llave])

  const a: DatosApertura | undefined = datos.data
  const socios = a ? sociosOrdenados(a) : []
  const elegidos = socios.filter((s) => (porcentajes[s.id] ?? 0) > 0)
  const suma = sumaPorcentajes(elegidos.map((s) => porcentajes[s.id]))
  const total = a ? totalApertura(a.tesoreria.map((t) => dinero[t.cuenta_tesoreria_id] ?? null), a.valores) : 0
  const automatico = a ? valorAutomatico(a.valores) : { inventario: 0, equipos: 0 }
  const pesos = repartirPesos(total, elegidos.map((s) => porcentajes[s.id]!))
  const listo = elegidos.length > 0 && suma === 100

  const enviar = (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!a) return
    if (!listo) {
      toast.error('Reparte el 100 % entre los socios antes de guardar.')
      return
    }
    guardar.mutate(
      {
        fecha: a.fecha,
        tesoreria: a.tesoreria.map((t) => ({ cuenta_tesoreria_id: t.cuenta_tesoreria_id, valor: dinero[t.cuenta_tesoreria_id] ?? 0 })),
        socios: elegidos.map((s) => ({ tercero_id: s.id, porcentaje: porcentajes[s.id]! })),
        nota: nota.trim() || null,
        clientUuid: uuid,
      },
      {
        onSuccess: (r) => {
          if (r.estado === 'registrada') toast.success(`Apertura registrada como ${r.comprobante!.tipo}-${r.comprobante!.numero}.`)
          else if (r.estado === 'preparada')
            toast.success(`Apertura preparada para el ${formatoFecha(r.fecha)}.`, {
              description: 'Se registra sola cuando se inicie la contabilidad con esa fecha.',
            })
          else toast.success('Apertura guardada.', { description: 'Todavía no hay nada que registrar: todo está en cero.' })
          alCerrar()
        },
      },
    )
  }

  return (
    <>
      <HojaFormulario
        abierta={abierta && !crearSocio}
        alCambiar={(v) => !v && alCerrar()}
        titulo="Apertura"
        descripcion="Con qué arranca la empresa. El inventario y los equipos salen solos; el dinero lo escribes tú."
      >
        {datos.isPending ? (
          <ListaCargando filas={4} />
        ) : datos.isError ? (
          <ErrorCarga error={datos.error} alReintentar={() => datos.refetch()} />
        ) : (
          a && (
            <form onSubmit={enviar} noValidate>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="aper-fecha">Día de apertura</FieldLabel>
                  <Input
                    id="aper-fecha"
                    type="date"
                    value={a.fecha}
                    min={a.inicio}
                    disabled={!edita || a.estado_contabilidad === 'oficial'}
                    onChange={(e) => e.target.value && alCambiarFecha(e.target.value)}
                  />
                  <FieldDescription>
                    {a.fecha === a.inicio
                      ? 'Es el día de inicio de la contabilidad: al guardar se registra de una vez.'
                      : `La contabilidad empieza el ${formatoFecha(a.inicio)}. Para otro día queda preparada y se registra sola cuando se inicie con esa fecha.`}
                  </FieldDescription>
                </Field>

                <fieldset className="flex flex-col gap-2">
                  <legend className="font-medium">Dinero</legend>
                  <p className="text-sm text-muted-foreground">Lo que había en cada caja y banco ese día.</p>
                  {a.tesoreria.map((t) => (
                    <Field key={t.cuenta_tesoreria_id} orientation="horizontal" className="items-center justify-between gap-3">
                      <FieldLabel htmlFor={`aper-caja-${t.cuenta_tesoreria_id}`} className="flex-1">
                        {t.nombre}
                      </FieldLabel>
                      <CampoMoneda
                        id={`aper-caja-${t.cuenta_tesoreria_id}`}
                        className="w-40"
                        decimales={0}
                        valor={dinero[t.cuenta_tesoreria_id] ?? null}
                        alCambiar={(v) => setDinero((d) => ({ ...d, [t.cuenta_tesoreria_id]: v }))}
                        disabled={!edita}
                      />
                    </Field>
                  ))}
                </fieldset>

                <section className="flex flex-col gap-1" aria-label="Inventario de la apertura">
                  <h4 className="font-medium">Inventario: {formatoPesos(automatico.inventario)}</h4>
                  <p className="text-sm text-muted-foreground">
                    Sale del conteo y de lo registrado antes del {formatoFecha(a.fecha)}.{' '}
                    <Link className="font-medium text-primary underline underline-offset-4" to="/inventario?contar=todo">
                      Contar todo
                    </Link>
                  </p>
                  {a.valores.inventario.length > 0 && (
                    <ul className="text-sm">
                      {a.valores.inventario.map((i) => (
                        <li key={i.cuenta_id} className="flex justify-between gap-2">
                          <span>{i.nombre}</span>
                          <span className="tabular-nums">{formatoPesos(i.valor)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {avisosApertura(a.valores).map((t) => (
                    <Alert key={t}>
                      <AlertDescription>{t}</AlertDescription>
                    </Alert>
                  ))}
                </section>

                <section className="flex flex-col gap-1" aria-label="Equipos de la apertura">
                  <h4 className="font-medium">Equipos: {formatoPesos(automatico.equipos)}</h4>
                  {a.valores.equipos.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No hay equipos de antes de ese día.{' '}
                      <Link className="font-medium text-primary underline underline-offset-4" to="/contabilidad?vista=equipos">
                        Agregar un equipo que ya tenías
                      </Link>
                    </p>
                  ) : (
                    <ul className="text-sm">
                      {a.valores.equipos.map((e) => (
                        <li key={e.id} className="flex justify-between gap-2">
                          <span>
                            {e.descripcion}
                            {e.desgaste > 0 && <span className="text-muted-foreground"> · ya desgastado {formatoPesos(e.desgaste)}</span>}
                          </span>
                          <span className="tabular-nums">{formatoPesos(e.costo - e.desgaste)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <fieldset className="flex flex-col gap-2">
                  <legend className="font-medium">Socios</legend>
                  <p className="text-sm text-muted-foreground">
                    Todo entra como aporte de los socios, según el porcentaje de cada uno.{' '}
                    <Badge variant="outline">Por confirmar con la contadora</Badge>
                  </p>
                  {socios.length === 0 && <p className="text-sm">Todavía no hay socios registrados.</p>}
                  {socios.map((s) => (
                    <Field key={s.id} orientation="horizontal" className="items-center justify-between gap-3">
                      <FieldLabel htmlFor={`aper-socio-${s.id}`} className="flex-1">
                        {s.nombre}
                      </FieldLabel>
                      <CampoCantidad
                        id={`aper-socio-${s.id}`}
                        aria-label={`Porcentaje de ${s.nombre}`}
                        className="w-32"
                        decimales={4}
                        sufijo="%"
                        valor={porcentajes[s.id] ?? null}
                        alCambiar={(v) => setPorcentajes((p) => ({ ...p, [s.id]: v }))}
                        disabled={!edita}
                      />
                    </Field>
                  ))}
                  {edita && (
                    <div className="flex flex-wrap gap-2">
                      {socios.length > 1 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const quienes = elegidos.length > 0 ? elegidos : socios
                            const partes = partesIguales(quienes.length)
                            setPorcentajes(Object.fromEntries(quienes.map((s, i) => [s.id, partes[i]])))
                          }}
                        >
                          Repartir en partes iguales
                        </Button>
                      )}
                      <Button type="button" variant="outline" size="sm" onClick={() => setCrearSocio(true)}>
                        Crear socio
                      </Button>
                    </div>
                  )}
                </fieldset>

                <section className="rounded-lg bg-muted p-3 text-sm" aria-label="Resumen de la apertura" aria-live="polite">
                  <p className="font-medium">La empresa arranca con {formatoPesos(total)}.</p>
                  {elegidos.length > 0 && suma !== 100 && (
                    <p className="text-warning">
                      Los porcentajes suman {suma.toLocaleString('es-CO', { maximumFractionDigits: 4 })} %; deben sumar 100 %.
                    </p>
                  )}
                  {listo && (
                    <ul className="mt-1">
                      {elegidos.map((s, i) => (
                        <li key={s.id}>{fraseAporte(s.nombre, pesos[i], porcentajes[s.id]!)}</li>
                      ))}
                    </ul>
                  )}
                  {elegidos.length === 0 && <p>Escribe el porcentaje de cada socio.</p>}
                </section>

                <Field>
                  <FieldLabel htmlFor="aper-nota">Nota (opcional)</FieldLabel>
                  <Input id="aper-nota" value={nota} maxLength={500} onChange={(e) => setNota(e.target.value)} disabled={!edita} />
                </Field>

                {edita ? (
                  <PieFormulario
                    pendiente={guardar.isPending}
                    error={guardar.error}
                    alCancelar={alCerrar}
                    textoGuardar={a.fecha === a.inicio ? (a.estado === 'registrada' ? 'Corregir la apertura' : 'Registrar la apertura') : 'Dejarla preparada'}
                    extra={!listo ? <span className="text-sm text-muted-foreground">Falta repartir entre los socios.</span> : null}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">Solo quien tiene permiso de contabilidad prepara la apertura.</p>
                )}
              </FieldGroup>
            </form>
          )
        )}
      </HojaFormulario>
      <FormularioTercero
        abierta={crearSocio}
        alCambiar={(v) => !v && setCrearSocio(false)}
        iniciales={{ es_socio: true }}
        alGuardar={() => setCrearSocio(false)}
      />
    </>
  )
}

/** Los socios: primero los de la apertura guardada, en su orden; luego los demás. */
function sociosOrdenados(a: DatosApertura) {
  const guardados = a.socios.map((s) => ({ id: s.tercero_id, nombre: s.nombre }))
  const otros = a.socios_disponibles.filter((s) => !a.socios.some((g) => g.tercero_id === s.id))
  return [...guardados, ...otros]
}

