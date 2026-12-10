import { CircleCheck, CircleDashed, Lock, LockOpen } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { usePerfil } from '@/lib/auth'
import { nombreMes } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { bloqueoProvision, bloqueosCierreAnio, bloqueosCierreMes, NOMBRE_USO, porDepreciar, provisionRenta, type RevisionAnio } from '@/lib/estados'
import { formatoCosto, formatoFecha, hoyBogota } from '@/lib/formato'
import { textoPorcentaje } from '@/lib/impuestos'
import { esAdmin } from '@/lib/permisos'
import { useAjustesContables, useCambiarPeriodo, usePeriodos } from '@/lib/queries/contabilidad'
import {
  useAnularProvisionRenta,
  useCambiarAnio,
  useRegistrarProvisionRenta,
  useRevisionAnio,
  useRevisionCierre,
} from '@/lib/queries/estados'
import { useEquipos } from '@/lib/queries/impuestos'
import { contar } from '@/lib/texto'
import { Renglon } from './Renglon'

interface MesDelAnio {
  anio: number
  mes: number
  estado: 'abierto' | 'cerrado' | 'sin_movimientos'
  cerrado_en: string | null
  /** Un mes sin movimientos solo se cierra si hay equipos que desgastar. */
  conDesgaste: boolean
}

/**
 * Cierre de cada mes (registra el desgaste de los equipos y bloquea las fechas)
 * y cierre del año (lleva el resultado al patrimonio).
 */
export function Cierre({ edita }: { edita: boolean }) {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const hoy = hoyBogota()
  const anioActual = Number(hoy.slice(0, 4))
  const ajustes = useAjustesContables()
  const periodos = usePeriodos()
  const equipos = useEquipos()
  const [anio, setAnio] = useState(anioActual)

  const inicio = ajustes.data?.fecha_inicio_contable ?? hoy
  const primerAnio = Math.min(anioActual, Number(inicio.slice(0, 4)))
  const anios = Array.from({ length: anioActual - primerAnio + 1 }, (_, n) => anioActual - n)

  // Los meses del año que ya empezaron, desde el arranque de la contabilidad.
  const meses = useMemo((): MesDelAnio[] => {
    const lista: MesDelAnio[] = []
    for (let mes = 1; mes <= 12; mes++) {
      const clave = `${anio}-${String(mes).padStart(2, '0')}`
      if (clave < inicio.slice(0, 7) || clave > hoy.slice(0, 7)) continue
      const p = periodos.data?.find((x) => x.anio === anio && x.mes === mes)
      const conDesgaste = (equipos.data ?? []).some(
        (e) => e.estado === 'activo' && e.vida_util_meses !== null && porDepreciar(e) > 0 && (e.inicio_depreciacion ?? e.fecha_compra).slice(0, 7) <= clave,
      )
      lista.push({ anio, mes, estado: p?.estado ?? 'sin_movimientos', cerrado_en: p?.cerrado_en ?? null, conDesgaste })
    }
    return lista
  }, [anio, inicio, hoy, periodos.data, equipos.data])

  if (ajustes.isPending || periodos.isPending) return <ListaCargando />
  if (periodos.isError) return <ErrorCarga error={periodos.error} alReintentar={() => periodos.refetch()} />

  return (
    <div className="flex flex-col gap-4">
      <Field className="w-28">
        <FieldLabel htmlFor="cierre-anio">Año</FieldLabel>
        <Select value={String(anio)} onValueChange={(v) => setAnio(Number(v))}>
          <SelectTrigger id="cierre-anio" className="w-full">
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
      <Meses meses={meses} edita={edita} admin={admin} />
      <CierreDelAnio anio={anio} edita={edita} admin={admin} />
    </div>
  )
}

function Meses({ meses, edita, admin }: { meses: MesDelAnio[]; edita: boolean; admin: boolean }) {
  const cambiar = useCambiarPeriodo()
  const [revisar, setRevisar] = useState<MesDelAnio | null>(null)
  const [reabrir, setReabrir] = useState<MesDelAnio | null>(null)
  const mesActual = hoyBogota().slice(0, 7)
  const pasadosAbiertos = meses.some((m) => m.estado === 'abierto' && `${m.anio}-${String(m.mes).padStart(2, '0')}` < mesActual)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Meses</CardTitle>
        <CardDescription>
          Un mes se cierra cuando ya se revisó. Al cerrarlo se registra el desgaste de los equipos de ese mes y nadie puede registrar ni corregir
          nada con esa fecha.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {meses.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ese año no tiene meses para cerrar todavía.</p>
        ) : (
          <ul className="divide-y divide-border" aria-label="Meses del año">
            {meses.map((m) => (
              <li key={m.mes} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium first-letter:uppercase">{nombreMes(m.anio, m.mes)}</p>
                  {m.estado === 'cerrado' && m.cerrado_en && <p className="text-xs text-muted-foreground">Cerrado el {formatoFecha(m.cerrado_en)}</p>}
                </div>
                <Badge variant={m.estado === 'abierto' ? 'success' : 'neutral'}>
                  {m.estado === 'cerrado' ? 'Cerrado' : m.estado === 'abierto' ? 'Abierto' : 'Sin movimientos'}
                </Badge>
                {(m.estado === 'abierto' || (m.estado === 'sin_movimientos' && m.conDesgaste)) && edita && (
                  <Button size="sm" variant="outline" onClick={() => setRevisar(m)}>
                    <Lock data-icon="inline-start" />
                    Revisar y cerrar
                  </Button>
                )}
                {m.estado === 'cerrado' && admin && (
                  <Button size="sm" variant="outline" onClick={() => setReabrir(m)}>
                    <LockOpen data-icon="inline-start" />
                    Reabrir
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {pasadosAbiertos && (
          <Alert className="mt-3">
            <AlertTitle>Hay meses pasados sin cerrar</AlertTitle>
            <AlertDescription>Ciérralos cuando la asesora o la contadora los haya revisado.</AlertDescription>
          </Alert>
        )}
      </CardContent>
      <RevisarMes mes={revisar} alCerrar={() => setRevisar(null)} />
      <ConfirmarAccion
        abierta={reabrir !== null}
        alCambiar={(v) => {
          if (!v) {
            setReabrir(null)
            cambiar.reset()
          }
        }}
        titulo={reabrir ? `¿Reabrir ${nombreMes(reabrir.anio, reabrir.mes)}?` : ''}
        descripcion="Se podrá volver a registrar y corregir con fecha de este mes, y se deshace el desgaste de los equipos que se registró al cerrarlo. Vuelve a cerrarlo al terminar."
        textoConfirmar="Reabrir el mes"
        pendiente={cambiar.isPending}
        error={cambiar.isError ? mensajeError(cambiar.error) : null}
        alConfirmar={() =>
          reabrir &&
          cambiar.mutate(
            { anio: reabrir.anio, mes: reabrir.mes, cerrar: false },
            {
              onSuccess: () => {
                toast.success('Mes reabierto.')
                setReabrir(null)
              },
            },
          )
        }
      />
    </Card>
  )
}

/** Lo que pasa al cerrar el mes, antes de confirmarlo. */
function RevisarMes({ mes, alCerrar }: { mes: MesDelAnio | null; alCerrar: () => void }) {
  const revision = useRevisionCierre(mes?.anio ?? null, mes?.mes ?? null)
  const cambiar = useCambiarPeriodo()
  const r = revision.data
  const bloqueos = r ? bloqueosCierreMes(r) : []
  const nadaQueCerrar = r?.estado === 'sin_movimientos' && r.depreciacion.total === 0

  useEffect(() => {
    if (mes) cambiar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes?.anio, mes?.mes])

  return (
    <HojaFormulario abierta={mes !== null} alCambiar={(v) => !v && !cambiar.isPending && alCerrar()} titulo={mes ? `Cerrar ${nombreMes(mes.anio, mes.mes)}` : ''}>
      {revision.isPending ? (
        <ListaCargando filas={2} />
      ) : revision.isError ? (
        <ErrorCarga error={revision.error} alReintentar={() => revision.refetch()} />
      ) : r ? (
        <div className="flex flex-col gap-4">
          {bloqueos.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>Todavía no se puede cerrar</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {bloqueos.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
                {r.por_contabilizar > 0 && (
                  <Link className="mt-1 inline-block font-medium underline underline-offset-4" to="/contabilidad">
                    Ver lo que falta por contabilizar
                  </Link>
                )}
                {(r.ventas_sin_factura ?? 0) + (r.facturas_sin_venta ?? 0) > 0 && (
                  <Link className="mt-1 block font-medium underline underline-offset-4" to="/contabilidad#documentos-electronicos">
                    Ver los documentos electrónicos pendientes
                  </Link>
                )}
              </AlertDescription>
            </Alert>
          )}
          {nadaQueCerrar && <p className="text-sm text-muted-foreground">Este mes no tiene movimientos ni desgaste de equipos: no hay nada que cerrar.</p>}
          {r.mes_en_curso && !nadaQueCerrar && (
            <Alert>
              <AlertDescription>Este mes todavía no termina. Si lo cierras ya, no se podrá registrar nada más con fecha de este mes.</AlertDescription>
            </Alert>
          )}
          {r.depreciacion.equipos.length > 0 && (
            <section aria-label="Desgaste de los equipos">
              <h3 className="text-sm font-medium">Desgaste de los equipos este mes</h3>
              <div className="divide-y divide-border">
                {r.depreciacion.equipos.map((e) => (
                  <Renglon key={e.id} nombre={e.descripcion} nota={NOMBRE_USO[e.uso]} valor={formatoCosto(e.valor)} />
                ))}
                <Renglon nombre="Total" valor={formatoCosto(r.depreciacion.total)} fuerte />
              </div>
              <p className="text-sm text-muted-foreground">Se registra solo al cerrar el mes.</p>
            </section>
          )}
          {r.equipos_sin_datos.length > 0 && (
            <Alert>
              <AlertTitle>{contar(r.equipos_sin_datos.length, 'equipo sin vida útil', 'equipos sin vida útil')}</AlertTitle>
              <AlertDescription>
                {r.equipos_sin_datos.map((e) => e.descripcion).join(', ')}. No se les registra desgaste este mes; el mes se puede cerrar igual.{' '}
                <Link className="font-medium underline underline-offset-4" to="/contabilidad?vista=equipos">
                  Definir en Equipos
                </Link>
              </AlertDescription>
            </Alert>
          )}
          {r.bancos_sin_conciliar.length > 0 && !nadaQueCerrar && (
            <Alert>
              <AlertTitle>{r.bancos_sin_conciliar.length === 1 ? 'Falta conciliar el banco' : 'Falta conciliar los bancos'}</AlertTitle>
              <AlertDescription>
                {r.bancos_sin_conciliar
                  .map((b) => (b.conciliado_hasta ? `${b.nombre} está conciliado hasta el ${formatoFecha(b.conciliado_hasta)}` : `${b.nombre} no se ha conciliado`))
                  .join('; ')}
                . Conviene conciliar antes de cerrar, pero el mes se puede cerrar igual.{' '}
                <Link className="font-medium underline underline-offset-4" to="/contabilidad?vista=conciliacion">
                  Ir a Conciliación
                </Link>
              </AlertDescription>
            </Alert>
          )}
          {!nadaQueCerrar && bloqueos.length === 0 && (
            <p className="text-sm text-muted-foreground">Después de cerrar no se podrá registrar, corregir ni borrar nada con fecha de este mes.</p>
          )}
          {cambiar.isError && (
            <Alert variant="destructive">
              <AlertDescription>{mensajeError(cambiar.error)}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={alCerrar} disabled={cambiar.isPending}>
              Cancelar
            </Button>
            <Button
              disabled={bloqueos.length > 0 || nadaQueCerrar || cambiar.isPending}
              onClick={() =>
                cambiar.mutate(
                  { anio: r.anio, mes: r.mes, cerrar: true },
                  {
                    onSuccess: () => {
                      toast.success('Mes cerrado.')
                      alCerrar()
                    },
                  },
                )
              }
            >
              {cambiar.isPending ? 'Cerrando…' : 'Cerrar el mes'}
            </Button>
          </div>
        </div>
      ) : null}
    </HojaFormulario>
  )
}

function Paso({ hecho, titulo, children }: { hecho: boolean; titulo: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 py-3">
      {hecho ? (
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-success" aria-label="Listo" />
      ) : (
        <CircleDashed className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label="Pendiente" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="font-medium">{titulo}</p>
        {children}
      </div>
    </li>
  )
}

function CierreDelAnio({ anio, edita, admin }: { anio: number; edita: boolean; admin: boolean }) {
  const revision = useRevisionAnio(anio)
  const cambiar = useCambiarAnio()
  const [confirmar, setConfirmar] = useState<'cerrar' | 'reabrir' | null>(null)

  if (revision.isPending) return <ListaCargando filas={2} />
  if (revision.isError) return <ErrorCarga error={revision.error} alReintentar={() => revision.refetch()} />
  const r = revision.data
  const bloqueos = bloqueosCierreAnio(r)
  const mesesListos = r.terminado && r.meses_abiertos === 0

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cierre del año {anio}</CardTitle>
        <CardDescription>
          Al cerrar el año, los ingresos, costos y gastos quedan en cero para empezar el siguiente, y la utilidad o la pérdida pasa al patrimonio.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {r.cerrado ? (
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2 font-medium">
              <CircleCheck className="size-5 text-success" aria-hidden="true" />
              Año cerrado{r.cerrado_en ? ` el ${formatoFecha(r.cerrado_en)}` : ''}
            </p>
            <div className="divide-y divide-border">
              <Renglon nombre={r.resultado < 0 ? 'Pérdida del año' : 'Utilidad del año'} valor={formatoCosto(Math.abs(r.resultado))} fuerte />
              {r.provision && <Renglon nombre="Provisión de renta" nota={`${textoPorcentaje(r.provision.tarifa)} de ${formatoCosto(r.provision.base)}`} valor={formatoCosto(r.provision.valor)} />}
            </div>
            {admin ? (
              <Button variant="outline" className="self-start" onClick={() => setConfirmar('reabrir')}>
                <LockOpen data-icon="inline-start" />
                Reabrir el año
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">Solo la administración puede reabrir un año cerrado.</p>
            )}
          </div>
        ) : (
          <ol className="divide-y divide-border" aria-label="Pasos del cierre del año">
            <Paso hecho={mesesListos} titulo="1. Cerrar los doce meses">
              <p className="text-sm text-muted-foreground">
                {!r.terminado
                  ? `El año ${anio} todavía no termina. Se cierra cuando diciembre esté cerrado.`
                  : r.meses_abiertos === 0
                    ? 'Todos los meses están cerrados.'
                    : r.meses_abiertos === 1
                      ? 'Queda un mes sin cerrar.'
                      : `Quedan ${r.meses_abiertos} meses sin cerrar.`}
              </p>
            </Paso>
            <Paso hecho={r.provision !== null} titulo="2. Provisión del impuesto de renta (opcional)">
              <ProvisionRenta revision={r} edita={edita} />
            </Paso>
            <Paso hecho={false} titulo="3. Cerrar el año">
              <div className="divide-y divide-border">
                <Renglon nombre="Resultado antes de impuestos" valor={formatoCosto(r.antes_de_impuestos)} />
                <Renglon nombre="Impuesto de renta" valor={formatoCosto(r.impuestos)} />
                <Renglon nombre={r.resultado < 0 ? 'Pérdida del año' : 'Utilidad del año'} valor={formatoCosto(Math.abs(r.resultado))} fuerte />
              </div>
              {bloqueos.length > 0 && r.terminado && (
                <ul className="list-disc pl-4 text-sm text-muted-foreground">
                  {bloqueos.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}
              {edita && (
                <Button className="self-start" disabled={bloqueos.length > 0} onClick={() => setConfirmar('cerrar')}>
                  <Lock data-icon="inline-start" />
                  Cerrar el año {anio}
                </Button>
              )}
            </Paso>
          </ol>
        )}
      </CardContent>
      <ConfirmarAccion
        abierta={confirmar !== null}
        alCambiar={(v) => {
          if (!v) {
            setConfirmar(null)
            cambiar.reset()
          }
        }}
        titulo={confirmar === 'reabrir' ? `¿Reabrir el año ${anio}?` : `¿Cerrar el año ${anio}?`}
        descripcion={
          confirmar === 'reabrir'
            ? 'Se deshace el comprobante de cierre: el resultado vuelve a las cuentas de ingresos, costos y gastos. Los meses siguen cerrados hasta que los reabras.'
            : `Se registra el comprobante de cierre con fecha 31 de diciembre de ${anio}: ${r.resultado < 0 ? 'la pérdida' : 'la utilidad'} de ${formatoCosto(Math.abs(r.resultado))} pasa al patrimonio. La administración puede reabrirlo después.`
        }
        textoConfirmar={confirmar === 'reabrir' ? 'Reabrir el año' : 'Cerrar el año'}
        pendiente={cambiar.isPending}
        error={cambiar.isError ? mensajeError(cambiar.error) : null}
        alConfirmar={() =>
          confirmar &&
          cambiar.mutate(
            { anio, cerrar: confirmar === 'cerrar' },
            {
              onSuccess: () => {
                toast.success(confirmar === 'cerrar' ? 'Año cerrado.' : 'Año reabierto.')
                setConfirmar(null)
              },
            },
          )
        }
      />
    </Card>
  )
}

/** Paso opcional: estimar el impuesto de renta del año con la tarifa confirmada. */
function ProvisionRenta({ revision: r, edita }: { revision: RevisionAnio; edita: boolean }) {
  const registrar = useRegistrarProvisionRenta()
  const anular = useAnularProvisionRenta()
  const [base, setBase] = useState<number | null>(null)
  const [uuid, setUuid] = useState(() => crypto.randomUUID())
  const sugerida = Math.max(0, r.antes_de_impuestos)

  useEffect(() => {
    setBase(sugerida > 0 ? sugerida : null)
  }, [sugerida, r.anio])

  if (r.provision) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          Registrada: {textoPorcentaje(r.provision.tarifa)} de {formatoCosto(r.provision.base)} = <strong>{formatoCosto(r.provision.valor)}</strong>.
        </p>
        {edita && (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={anular.isPending}
            onClick={() =>
              anular.mutate(r.provision!.id, {
                onSuccess: () => toast.success('Provisión anulada.'),
                onError: (e) => toast.error(mensajeError(e)),
              })
            }
          >
            Anular la provisión
          </Button>
        )}
      </div>
    )
  }
  const bloqueo = bloqueoProvision(r)
  if (bloqueo) return <p className="text-sm text-muted-foreground">{bloqueo}</p>
  if (!edita) return <p className="text-sm text-muted-foreground">Sin registrar.</p>
  const valor = base !== null && r.tarifa_renta !== null ? provisionRenta(base, r.tarifa_renta) : 0
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (!base || base <= 0) return toast.error('Escribe la utilidad sobre la que se calcula el impuesto.')
        registrar.mutate(
          { anio: r.anio, base, clientUuid: uuid },
          {
            onSuccess: () => {
              toast.success('Provisión de renta registrada.')
              setUuid(crypto.randomUUID())
            },
            onError: (e) => toast.error(mensajeError(e)),
          },
        )
      }}
    >
      <Field className="sm:max-w-xs">
        <FieldLabel htmlFor="prov-base">Utilidad sobre la que se calcula</FieldLabel>
        <CampoMoneda id="prov-base" valor={base} alCambiar={setBase} />
        <FieldDescription>
          Se propone la utilidad antes de impuestos; quien lleva la contabilidad la ajusta si hay gastos que no se pueden descontar.
        </FieldDescription>
      </Field>
      <p className="text-sm">
        Impuesto estimado ({textoPorcentaje(r.tarifa_renta ?? 0)}): <strong>{formatoCosto(valor)}</strong>
      </p>
      <Button type="submit" variant="outline" className="self-start" disabled={registrar.isPending}>
        {registrar.isPending ? 'Registrando…' : 'Registrar la provisión'}
      </Button>
    </form>
  )
}
