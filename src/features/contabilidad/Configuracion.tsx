import { CalendarCheck, FlaskConical, Lock, LockOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { usePerfil } from '@/lib/auth'
import { nombreMes, type PeriodoContable } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, hoyBogota } from '@/lib/formato'
import { esAdmin } from '@/lib/permisos'
import { useAjustesContables, useCambiarPeriodo, usePeriodos, useReiniciarContabilidad } from '@/lib/queries/contabilidad'
import { CajaYBancos } from './CajaYBancos'
import { Catalogo } from './Catalogo'
import { Impuestos } from './Impuestos'
import { Mapeo } from './Mapeo'
import { Matriz } from './Matriz'
import { Pastillas } from './Pastillas'

const APARTADOS = [
  ['arranque', 'Arranque y meses'],
  ['mapeo', 'A qué cuenta va cada cosa'],
  ['tesoreria', 'Caja y bancos'],
  ['impuestos', 'Impuestos'],
  ['catalogo', 'Catálogo de cuentas'],
  ['matriz', 'Reglas'],
] as const
type Apartado = (typeof APARTADOS)[number][0]

/** El apartado abierto va en la dirección (`?apartado=impuestos`) para poder enlazarlo desde un aviso. */
export function Configuracion({ edita }: { edita: boolean }) {
  const [params, setParams] = useSearchParams()
  const apartado: Apartado = APARTADOS.find(([a]) => a === params.get('apartado'))?.[0] ?? 'arranque'
  return (
    <div className="flex flex-col gap-4">
      <Pastillas
        etiqueta="Apartado de configuración"
        opciones={APARTADOS}
        valor={apartado}
        alCambiar={(v) =>
          setParams(
            (antes) => {
              const p = new URLSearchParams(antes)
              if (v === 'arranque') p.delete('apartado')
              else p.set('apartado', v)
              p.delete('de')
              return p
            },
            { replace: true },
          )
        }
      />
      {apartado === 'arranque' && (
        <>
          <Arranque />
          <Periodos edita={edita} />
        </>
      )}
      {apartado === 'mapeo' && <Mapeo edita={edita} />}
      {apartado === 'tesoreria' && <CajaYBancos edita={edita} />}
      {apartado === 'impuestos' && <Impuestos edita={edita} />}
      {apartado === 'catalogo' && <Catalogo edita={edita} />}
      {apartado === 'matriz' && <Matriz edita={edita} />}
    </div>
  )
}

/** Práctica u oficial, y desde qué fecha se contabiliza. */
function Arranque() {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const ajustes = useAjustesContables()
  const reiniciar = useReiniciarContabilidad()
  const [fecha, setFecha] = useState('')
  const [confirmar, setConfirmar] = useState<'practica' | 'oficial' | null>(null)

  useEffect(() => {
    if (ajustes.data) setFecha(ajustes.data.fecha_inicio_contable)
  }, [ajustes.data])

  if (ajustes.isPending) return <ListaCargando filas={1} />
  if (ajustes.isError) return <ErrorCarga error={ajustes.error} alReintentar={() => ajustes.refetch()} />
  if (!ajustes.data) return null
  const oficial = ajustes.data.estado === 'oficial'

  const ejecutar = () =>
    reiniciar.mutate(
      { fecha, oficial: confirmar === 'oficial' },
      {
        onSuccess: (r) => {
          toast.success(
            `${confirmar === 'oficial' ? 'Contabilidad oficial iniciada' : 'Práctica reiniciada'}: ${r.contabilizados} contabilizados` +
              (r.con_error > 0 ? `, ${r.con_error} por revisar.` : '.'),
          )
          setConfirmar(null)
        },
      },
    )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {oficial ? <CalendarCheck className="size-5 text-success" /> : <FlaskConical className="size-5 text-primary" />}
          {oficial ? 'Contabilidad oficial' : 'Contabilidad en práctica'}
        </CardTitle>
        <CardDescription>
          {oficial
            ? `Los libros son los de la empresa desde el ${formatoFecha(ajustes.data.fecha_inicio_contable)}. Ya no se pueden reiniciar.`
            : `Se contabiliza desde el ${formatoFecha(ajustes.data.fecha_inicio_contable)} para ensayar. Nada de esto es definitivo: al iniciar la oficial se borran los comprobantes de ensayo y se empieza de cero desde la fecha de constitución.`}
        </CardDescription>
      </CardHeader>
      {!oficial && (
        <CardContent className="flex flex-col gap-4">
          {admin ? (
            <>
              <Field className="sm:max-w-xs">
                <FieldLabel htmlFor="arr-fecha">Contabilizar desde</FieldLabel>
                <Input id="arr-fecha" type="date" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} />
                <FieldDescription>
                  Para la oficial, la fecha en que queda constituida la empresa. Lo anterior queda como histórico y no se contabiliza.
                </FieldDescription>
              </Field>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="outline" onClick={() => setConfirmar('practica')} disabled={!fecha}>
                  Reiniciar la práctica desde esta fecha
                </Button>
                <Button onClick={() => setConfirmar('oficial')} disabled={!fecha}>
                  Iniciar la contabilidad oficial
                </Button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Solo la administración puede reiniciar la práctica o iniciar la contabilidad oficial.</p>
          )}
        </CardContent>
      )}
      <ConfirmarAccion
        abierta={confirmar !== null}
        alCambiar={(v) => {
          if (!v) {
            setConfirmar(null)
            reiniciar.reset()
          }
        }}
        titulo={confirmar === 'oficial' ? '¿Iniciar la contabilidad oficial?' : '¿Reiniciar la práctica?'}
        descripcion={
          confirmar === 'oficial' ? (
            <>
              <p>
                Se borran los comprobantes de ensayo y se contabiliza de nuevo todo lo registrado desde el{' '}
                <strong>{fecha && formatoFecha(fecha)}</strong>, con los consecutivos empezando en 1.
              </p>
              <p className="mt-2">
                <strong>No tiene vuelta atrás:</strong> después no se puede volver a práctica ni cambiar la fecha de inicio.
              </p>
            </>
          ) : (
            <p>
              Se borran los comprobantes de ensayo y se contabiliza de nuevo lo registrado desde el{' '}
              <strong>{fecha && formatoFecha(fecha)}</strong>. Los pedidos, gastos y ventas no se tocan.
            </p>
          )
        }
        textoConfirmar={confirmar === 'oficial' ? 'Sí, iniciar la oficial' : 'Reiniciar la práctica'}
        peligrosa={confirmar === 'oficial'}
        pendiente={reiniciar.isPending}
        error={reiniciar.isError ? mensajeError(reiniciar.error) : null}
        alConfirmar={ejecutar}
      />
    </Card>
  )
}

/** Meses con movimiento: cerrarlos impide registrar o corregir con fecha en ellos. */
function Periodos({ edita }: { edita: boolean }) {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const periodos = usePeriodos()
  const cambiar = useCambiarPeriodo()
  const [confirmar, setConfirmar] = useState<{ periodo: PeriodoContable; cerrar: boolean } | null>(null)

  if (periodos.isPending) return <ListaCargando filas={2} />
  if (periodos.isError) return <ErrorCarga error={periodos.error} alReintentar={() => periodos.refetch()} />

  return (
    <Card>
      <CardHeader>
        <CardTitle>Meses</CardTitle>
        <CardDescription>
          Un mes se cierra cuando ya se revisó. Cerrado, nadie puede registrar ni corregir nada con fecha de ese mes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {periodos.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay meses con comprobantes.</p>
        ) : (
          <ul className="divide-y divide-border">
            {periodos.data.map((p) => {
              const cerrado = p.estado === 'cerrado'
              return (
                <li key={p.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium first-letter:uppercase">{nombreMes(p.anio, p.mes)}</p>
                    {cerrado && p.cerrado_en && <p className="text-xs text-muted-foreground">Cerrado el {formatoFecha(p.cerrado_en)}</p>}
                  </div>
                  <Badge variant={cerrado ? 'neutral' : 'success'}>{cerrado ? 'Cerrado' : 'Abierto'}</Badge>
                  {!cerrado && edita && (
                    <Button size="sm" variant="outline" onClick={() => setConfirmar({ periodo: p, cerrar: true })}>
                      <Lock data-icon="inline-start" />
                      Cerrar
                    </Button>
                  )}
                  {cerrado && admin && (
                    <Button size="sm" variant="outline" onClick={() => setConfirmar({ periodo: p, cerrar: false })}>
                      <LockOpen data-icon="inline-start" />
                      Reabrir
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {periodos.data.some((p) => p.estado === 'abierto' && `${p.anio}-${String(p.mes).padStart(2, '0')}` < hoyBogota().slice(0, 7)) && (
          <Alert className="mt-3">
            <AlertTitle>Hay meses pasados sin cerrar</AlertTitle>
            <AlertDescription>Ciérralos cuando la asesora o la contadora los haya revisado.</AlertDescription>
          </Alert>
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
        titulo={confirmar ? `¿${confirmar.cerrar ? 'Cerrar' : 'Reabrir'} ${nombreMes(confirmar.periodo.anio, confirmar.periodo.mes)}?` : ''}
        descripcion={
          confirmar?.cerrar
            ? 'Después de cerrar no se podrá registrar, corregir ni borrar nada con fecha de este mes.'
            : 'Se podrá volver a registrar y corregir con fecha de este mes. Vuelve a cerrarlo al terminar.'
        }
        textoConfirmar={confirmar?.cerrar ? 'Cerrar el mes' : 'Reabrir el mes'}
        pendiente={cambiar.isPending}
        error={cambiar.isError ? mensajeError(cambiar.error) : null}
        alConfirmar={() =>
          confirmar &&
          cambiar.mutate(
            { anio: confirmar.periodo.anio, mes: confirmar.periodo.mes, cerrar: confirmar.cerrar },
            {
              onSuccess: () => {
                toast.success(confirmar.cerrar ? 'Mes cerrado.' : 'Mes reabierto.')
                setConfirmar(null)
              },
            },
          )
        }
      />
    </Card>
  )
}
