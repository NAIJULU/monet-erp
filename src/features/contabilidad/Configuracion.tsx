import { CalendarCheck, CircleCheck, CircleDashed, FlaskConical } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { formatoFecha } from '@/lib/formato'
import { esAdmin } from '@/lib/permisos'
import { useAjustesContables, useReiniciarContabilidad } from '@/lib/queries/contabilidad'
import { useListaArranque, useMarcarArranque } from '@/lib/queries/seguimiento'
import { avisosOficial, PUNTO_ARRANQUE, tituloPunto, type ItemArranque } from '@/lib/seguimiento'
import { CajaYBancos } from './CajaYBancos'
import { Apertura } from './Apertura'
import { Catalogo } from './Catalogo'
import { ConfigExogena } from './ConfigExogena'
import { Facturacion } from './Facturacion'
import { Impuestos } from './Impuestos'
import { Mapeo } from './Mapeo'
import { Matriz } from './Matriz'
import { Pastillas } from './Pastillas'
import { Renglones } from './Renglones'

const APARTADOS = [
  ['arranque', 'Arranque'],
  ['mapeo', 'A qué cuenta va cada cosa'],
  ['tesoreria', 'Caja y bancos'],
  ['impuestos', 'Impuestos'],
  ['facturacion', 'Facturación electrónica'],
  ['exogena', 'Exógena'],
  ['estados', 'Estados financieros'],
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
          <Arranque edita={edita} />
          <p className="text-sm text-muted-foreground">
            Los meses y el año se cierran en{' '}
            <Link className="font-medium underline underline-offset-4" to="/contabilidad?vista=cierre">
              Cierre
            </Link>
            .
          </p>
        </>
      )}
      {apartado === 'mapeo' && <Mapeo edita={edita} />}
      {apartado === 'tesoreria' && <CajaYBancos edita={edita} />}
      {apartado === 'impuestos' && <Impuestos edita={edita} />}
      {apartado === 'facturacion' && <Facturacion />}
      {apartado === 'exogena' && <ConfigExogena edita={edita} />}
      {apartado === 'estados' && <Renglones edita={edita} />}
      {apartado === 'catalogo' && <Catalogo edita={edita} />}
      {apartado === 'matriz' && <Matriz edita={edita} />}
    </div>
  )
}

/** Práctica u oficial, y desde qué fecha se contabiliza. */
function Arranque({ edita }: { edita: boolean }) {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const ajustes = useAjustesContables()
  const reiniciar = useReiniciarContabilidad()
  const [fecha, setFecha] = useState('')
  const [confirmar, setConfirmar] = useState<'practica' | 'oficial' | null>(null)
  const [entiendo, setEntiendo] = useState(false)

  useEffect(() => {
    if (ajustes.data) setFecha(ajustes.data.fecha_inicio_contable)
  }, [ajustes.data])

  const enPractica = ajustes.data?.estado === 'practica'
  const lista = useListaArranque(fecha || null, enPractica && Boolean(fecha))

  if (ajustes.isPending) return <ListaCargando filas={1} />
  if (ajustes.isError) return <ErrorCarga error={ajustes.error} alReintentar={() => ajustes.refetch()} />
  if (!ajustes.data) return null
  const oficial = ajustes.data.estado === 'oficial'
  const avisos = lista.data ? avisosOficial(lista.data) : []

  const ejecutar = () =>
    reiniciar.mutate(
      { fecha, oficial: confirmar === 'oficial' },
      {
        onSuccess: (r) => {
          toast.success(
            `${confirmar === 'oficial' ? 'Contabilidad oficial iniciada' : 'Práctica reiniciada'}: ${r.contabilizados} contabilizados` +
              (r.con_error > 0 ? `, ${r.con_error} por revisar.` : '.'),
            confirmar === 'oficial'
              ? {
                  description: r.apertura
                    ? 'La apertura quedó como AP-1. Los aportes de dinero posteriores se registran en Comprobantes.'
                    : 'Falta la apertura: prepárala en Configuración › Arranque › Apertura.',
                  duration: 15000,
                }
              : r.apertura
                ? { description: 'La apertura quedó como AP-1.' }
                : undefined,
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
      {oficial && (
        <CardContent>
          <Apertura edita={edita} />
        </CardContent>
      )}
      {!oficial && (
        <CardContent className="flex flex-col gap-4">
          {lista.data && <ListaDeArranque items={lista.data.items} admin={admin} fecha={fecha} />}
          <Apertura edita={edita} />
          {lista.isError && <ErrorCarga error={lista.error} alReintentar={() => lista.refetch()} />}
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
                <Button
                  onClick={() => {
                    setEntiendo(false)
                    setConfirmar('oficial')
                  }}
                  disabled={!fecha}
                >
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
              {avisos.length > 0 && (
                <>
                  <ul className="mt-2 list-disc pl-5 text-foreground">
                    {avisos.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                  <label className="mt-3 flex items-start gap-2 text-foreground">
                    <Checkbox checked={entiendo} onCheckedChange={(v) => setEntiendo(v === true)} className="mt-0.5" />
                    <span>Entiendo y quiero iniciar igual.</span>
                  </label>
                </>
              )}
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
        bloqueada={confirmar === 'oficial' && (lista.isPending || (avisos.length > 0 && !entiendo))}
        error={reiniciar.isError ? mensajeError(reiniciar.error) : null}
        alConfirmar={ejecutar}
      />
    </Card>
  )
}

/** Lo que conviene tener listo antes de iniciar la oficial en la fecha elegida. */
function ListaDeArranque({ items, admin, fecha }: { items: ItemArranque[]; admin: boolean; fecha: string }) {
  const marcar = useMarcarArranque()
  const hechos = items.filter((i) => i.hecho).length
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border p-3" aria-label="Lista de arranque">
      <div>
        <h2 className="font-medium">
          Antes de iniciar la oficial: {hechos} de {items.length} listos
        </h2>
        <p className="text-sm text-muted-foreground">Para el {formatoFecha(fecha)}. No es obligatorio, pero evita sorpresas en los primeros libros.</p>
      </div>
      <ul className="divide-y divide-border text-sm">
        {items.map((item) => {
          const punto = PUNTO_ARRANQUE[item.clave]
          return (
            <li key={item.clave} className="flex items-start gap-3 py-2">
              {item.manual && admin ? (
                <Checkbox
                  className="mt-0.5"
                  aria-label={punto.titulo}
                  checked={item.hecho}
                  disabled={marcar.isPending}
                  onCheckedChange={(v) =>
                    marcar.mutate({ clave: item.clave, hecho: v === true }, { onError: (e) => toast.error(mensajeError(e)) })
                  }
                />
              ) : item.hecho ? (
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-label="Listo" />
              ) : (
                <CircleDashed className="mt-0.5 size-4 shrink-0 text-warning" aria-label="Falta" />
              )}
              <div className="min-w-0 flex-1">
                <p className={item.hecho ? 'text-muted-foreground' : 'font-medium'}>{tituloPunto(item)}</p>
                <p className="text-xs text-muted-foreground">{punto.ayuda}</p>
              </div>
              {!item.hecho && (punto.enlace || item.clave === 'apertura') && (
                <Link to={item.clave === 'apertura' ? `/contabilidad?vista=configuracion&apertura=${fecha}` : punto.enlace!} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-primary underline-offset-4 hover:underline">
                  Ir
                </Link>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
