import { ArrowLeft, FileUp, Landmark, Lock, LockOpen, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { usePerfil } from '@/lib/auth'
import { NOMBRE_MOTIVO, type Conciliacion as DatosConciliacion, type LineaBanco } from '@/lib/conciliacion'
import { rutaOrigen, type CuentaTesoreria } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoCosto, formatoFecha } from '@/lib/formato'
import { esAdmin } from '@/lib/permisos'
import { useCambiarConciliacion, useConciliacion, useDeshacerLinea, useEmparejarExtracto, useExtractos } from '@/lib/queries/conciliacion'
import { useCuentasTesoreria } from '@/lib/queries/contabilidad'
import { contar } from '@/lib/texto'
import { cn } from '@/lib/utils'
import { CargarExtracto } from './CargarExtracto'
import { ClasificarLinea } from './ClasificarLinea'
import { InformeConciliacion } from './InformeConciliacion'
import { Pastillas } from './Pastillas'

const ESTADO_LINEA = {
  emparejada: ['Explicado', 'success'],
  parcial: ['Falta una parte', 'warning'],
  sin_origen: ['Sin origen', 'warning'],
} as const

/**
 * Conciliación bancaria: se carga el extracto, la app empareja cada movimiento
 * del banco con el de los libros y lo que no cruza se explica aquí mismo.
 */
export function Conciliacion({ edita }: { edita: boolean }) {
  const [params, setParams] = useSearchParams()
  const id = Number(params.get('extracto')) || null
  const abrir = (extracto: number | null) => setParams(extracto ? { vista: 'conciliacion', extracto: String(extracto) } : { vista: 'conciliacion' })
  return id ? <Detalle id={id} edita={edita} alVolver={() => abrir(null)} /> : <Extractos edita={edita} alAbrir={abrir} />
}

function Extractos({ edita, alAbrir }: { edita: boolean; alAbrir: (id: number) => void }) {
  const tesoreria = useCuentasTesoreria()
  const extractos = useExtractos()
  const [cargar, setCargar] = useState<CuentaTesoreria | null>(null)

  if (tesoreria.isPending || extractos.isPending) return <ListaCargando />
  if (tesoreria.isError) return <ErrorCarga error={tesoreria.error} alReintentar={() => tesoreria.refetch()} />
  if (extractos.isError) return <ErrorCarga error={extractos.error} alReintentar={() => extractos.refetch()} />

  // Se concilian los bancos y las billeteras; la caja se cuenta.
  const bancos = tesoreria.data.filter((t) => t.tipo !== 'caja' && (t.activo || extractos.data.some((e) => e.cuenta_tesoreria_id === t.id)))
  if (bancos.length === 0) {
    return (
      <EstadoVacio
        icono={Landmark}
        titulo="No hay cuentas de banco"
        descripcion="Crea la cuenta del banco en Configuración › Caja y bancos y vuelve para conciliarla con su extracto."
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Conciliar es comprobar que lo que dice el banco es lo que está registrado. Se carga el extracto del mes, la app empareja cada movimiento
        con el suyo y lo que no cruza se explica aquí mismo.
      </p>
      {bancos.map((b) => {
        const suyos = extractos.data.filter((e) => e.cuenta_tesoreria_id === b.id)
        const abierta = suyos.find((e) => e.estado === 'abierta')
        const hasta = suyos.find((e) => e.estado === 'cerrada')?.hasta
        return (
          <Card key={b.id}>
            <CardHeader>
              <CardTitle>{b.nombre}</CardTitle>
              <CardDescription>{hasta ? `Conciliado hasta el ${formatoFecha(hasta)}.` : 'Todavía no se ha conciliado.'}</CardDescription>
              {edita && b.activo && (
                <CardAction>
                  {abierta ? (
                    <Button size="sm" onClick={() => alAbrir(abierta.id)}>
                      Continuar la conciliación
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setCargar(b)}>
                      <FileUp data-icon="inline-start" />
                      Cargar extracto
                    </Button>
                  )}
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {suyos.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {edita ? 'Descarga del banco los movimientos del mes en Excel o CSV y cárgalos aquí.' : 'Aún no se ha cargado ningún extracto.'}
                </p>
              ) : (
                <ul className="divide-y divide-border" aria-label={`Extractos de ${b.nombre}`}>
                  {suyos.map((e) => (
                    <li key={e.id}>
                      <button type="button" className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-muted/50" onClick={() => alAbrir(e.id)}>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">
                            {formatoFecha(e.desde)} a {formatoFecha(e.hasta)}
                          </span>
                          <span className="block text-sm text-muted-foreground">Saldo final {formatoCosto(e.saldo_final)}</span>
                        </span>
                        <Badge variant={e.estado === 'cerrada' ? 'success' : 'warning'}>{e.estado === 'cerrada' ? 'Cerrada' : 'Abierta'}</Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )
      })}
      <CargarExtracto
        cuenta={cargar}
        anterior={cargar ? (extractos.data.find((e) => e.cuenta_tesoreria_id === cargar.id) ?? null) : null}
        alCerrar={() => setCargar(null)}
        alImportar={(id) => {
          setCargar(null)
          alAbrir(id)
        }}
      />
    </div>
  )
}

function Detalle({ id, edita, alVolver }: { id: number; edita: boolean; alVolver: () => void }) {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const q = useConciliacion(id)
  const emparejar = useEmparejarExtracto()
  const cambiar = useCambiarConciliacion()
  const deshacer = useDeshacerLinea()
  const [seccion, setSeccion] = useState<'banco' | 'libros' | 'resumen'>('banco')
  const [filtro, setFiltro] = useState<'falta' | 'todo' | null>(null)
  const [explicar, setExplicar] = useState<number | null>(null)
  const [aDeshacer, setADeshacer] = useState<LineaBanco | null>(null)
  const [confirmar, setConfirmar] = useState<'cerrar' | 'reabrir' | 'eliminar' | null>(null)

  if (q.isPending) return <ListaCargando />
  if (q.isError) {
    return (
      <div className="flex flex-col gap-3">
        <Button variant="ghost" className="self-start" onClick={alVolver}>
          <ArrowLeft data-icon="inline-start" />
          Extractos
        </Button>
        <ErrorCarga error={q.error} alReintentar={() => q.refetch()} />
      </div>
    )
  }
  const c: DatosConciliacion = q.data
  const abierta = c.extracto.estado === 'abierta'
  const puede = abierta && edita
  const porExplicar = c.lineas.filter((l) => l.pendiente !== 0)
  const ver = filtro ?? (abierta && porExplicar.length > 0 ? 'falta' : 'todo')
  const visibles = ver === 'falta' ? porExplicar : c.lineas
  const lineaAExplicar = c.lineas.find((l) => l.id === explicar && l.pendiente !== 0) ?? null

  const TEXTOS = {
    cerrar: {
      titulo: '¿Cerrar la conciliación?',
      descripcion: `Queda el informe al ${formatoFecha(c.extracto.hasta)}. Los registros que se cruzaron con el banco ya no se podrán corregir ni borrar, salvo que la administración la reabra.`,
      boton: 'Cerrar la conciliación',
      listo: 'Conciliación cerrada.',
    },
    reabrir: {
      titulo: '¿Reabrir la conciliación?',
      descripcion: 'Se podrá volver a cambiar lo emparejado y a corregir los registros que se cruzaron con el banco. Vuelve a cerrarla al terminar.',
      boton: 'Reabrir',
      listo: 'Conciliación reabierta.',
    },
    eliminar: {
      titulo: '¿Eliminar este extracto?',
      descripcion: 'Se borran sus movimientos y se deshace lo que se registró desde aquí (gastos del banco, consignaciones, pagos de clientes). Después puedes cargarlo de nuevo.',
      boton: 'Eliminar el extracto',
      listo: 'Extracto eliminado.',
    },
  } as const

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Button variant="ghost" size="sm" onClick={alVolver}>
          <ArrowLeft data-icon="inline-start" />
          Extractos
        </Button>
        <h2 className="w-full min-w-0 text-lg font-semibold sm:w-auto sm:flex-1">
          {c.extracto.cuenta} · {formatoFecha(c.extracto.desde)} a {formatoFecha(c.extracto.hasta)}{' '}
          <Badge variant={abierta ? 'warning' : 'success'}>{abierta ? 'Abierta' : 'Cerrada'}</Badge>
        </h2>
        {puede && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={emparejar.isPending}
              onClick={() =>
                emparejar.mutate(id, {
                  onSuccess: (n) => toast.success(n === 0 ? 'No hay nada nuevo para emparejar.' : `Se ${n === 1 ? 'emparejó 1 movimiento' : `emparejaron ${n} movimientos`}.`),
                  onError: (e) => toast.error(mensajeError(e)),
                })
              }
            >
              <RefreshCw data-icon="inline-start" />
              Volver a emparejar
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmar('eliminar')}>
              <Trash2 data-icon="inline-start" />
              Eliminar
            </Button>
            <Button size="sm" onClick={() => setConfirmar('cerrar')} disabled={c.resumen.lineas_por_explicar > 0 || c.resumen.diferencia !== 0}>
              <Lock data-icon="inline-start" />
              Cerrar la conciliación
            </Button>
          </>
        )}
        {!abierta && admin && c.extracto.es_ultimo && (
          <Button variant="outline" size="sm" onClick={() => setConfirmar('reabrir')}>
            <LockOpen data-icon="inline-start" />
            Reabrir
          </Button>
        )}
      </div>

      <div className="md:hidden print:hidden">
        <Pastillas
          etiqueta="Parte de la conciliación"
          opciones={[
            ['banco', `Banco${porExplicar.length > 0 ? ` (${porExplicar.length})` : ''}`],
            ...(abierta ? ([['libros', `Libros${c.libros.length > 0 ? ` (${c.libros.length})` : ''}`]] as const) : []),
            ['resumen', 'Resumen'],
          ]}
          valor={seccion}
          alCambiar={setSeccion}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={cn('lg:col-span-2 print:block', seccion !== 'resumen' && 'hidden md:block')} aria-label="Resumen">
          <InformeConciliacion c={c} />
        </section>

        <section className={cn('print:block', !abierta && 'lg:col-span-2', seccion !== 'banco' && 'hidden md:block')} aria-label="Movimientos del banco">
          <Card className="print:border-0 print:shadow-none">
            <CardHeader>
              <CardTitle>Lo que dice el banco</CardTitle>
              <CardDescription>
                {porExplicar.length === 0
                  ? `${contar(c.lineas.length, 'movimiento')}, todos explicados.`
                  : `${contar(porExplicar.length, 'movimiento')} por explicar de ${c.lineas.length}.`}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {abierta && porExplicar.length > 0 && (
                <div className="print:hidden">
                  <Pastillas
                    etiqueta="Qué movimientos ver"
                    envuelve
                    opciones={[
                      ['falta', `Por explicar (${porExplicar.length})`],
                      ['todo', `Todos (${c.lineas.length})`],
                    ]}
                    valor={ver}
                    alCambiar={setFiltro}
                  />
                </div>
              )}
              {c.lineas.length === 0 ? (
                <p className="text-sm text-muted-foreground">El extracto no trae movimientos.</p>
              ) : (
                <ul className="divide-y divide-border" aria-label="Movimientos del banco">
                  {visibles.map((l) => (
                    <li key={l.id} className="flex flex-col gap-1.5 py-3">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{l.descripcion}</p>
                          <p className="text-sm text-muted-foreground">
                            {formatoFecha(l.fecha)}
                            {l.referencia ? ` · ${l.referencia}` : ''}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="font-medium tabular-nums">{formatoCosto(l.valor)}</span>
                          <Badge variant={ESTADO_LINEA[l.estado][1]}>{ESTADO_LINEA[l.estado][0]}</Badge>
                        </div>
                      </div>
                      {l.partidas.length > 0 && (
                        <ul className="text-sm text-muted-foreground" aria-label={`Lo que explica ${l.descripcion}`}>
                          {l.partidas.map((p) => {
                            const clas = l.clasificaciones.find((x) => x.id === p.clasificacion_id)
                            return (
                              <li key={p.id} className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0">
                                  {p.comprobante ?? 'Comprobante'} · {clas ? NOMBRE_MOTIVO[clas.motivo] : p.descripcion}
                                  {p.fecha && p.fecha !== l.fecha ? ` · ${formatoFecha(p.fecha)}` : ''}
                                  {p.automatico ? ' · emparejado solo' : ''}
                                </span>
                                <span className="shrink-0 tabular-nums">{formatoCosto(p.valor)}</span>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                      {l.estado === 'parcial' && <p className="text-sm font-medium">Falta por explicar {formatoCosto(l.pendiente)}.</p>}
                      {puede && (l.pendiente !== 0 || l.partidas.length > 0) && (
                        <div className="flex gap-2 print:hidden">
                          {l.pendiente !== 0 && (
                            <Button size="sm" onClick={() => setExplicar(l.id)} aria-label={`Explicar ${l.descripcion}`}>
                              Explicar
                            </Button>
                          )}
                          {l.partidas.length > 0 && (
                            <Button size="sm" variant="outline" onClick={() => setADeshacer(l)} aria-label={`Deshacer ${l.descripcion}`}>
                              Deshacer
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </section>

        {abierta && (
          <section className={cn('print:hidden', seccion !== 'libros' && 'hidden md:block')} aria-label="Movimientos de los libros">
            <Card>
              <CardHeader>
                <CardTitle>Registrado y sin cruzar</CardTitle>
                <CardDescription>
                  Lo que está en la app y el banco todavía no trae. Si queda al cerrar, sale en el informe como partida pendiente.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {c.libros.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Todo lo registrado en esta cuenta ya se cruzó con el banco.</p>
                ) : (
                  <ul className="divide-y divide-border" aria-label="Movimientos de los libros sin cruzar">
                    {c.libros.map((m) => {
                      const ruta = rutaOrigen(m.origen_tabla, m.origen_id)
                      return (
                        <li key={m.id} className="flex items-start gap-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p>{m.descripcion}</p>
                            <p className="text-sm text-muted-foreground">
                              {formatoFecha(m.fecha)} · {m.comprobante}
                              {m.posterior ? ' · después del corte' : ''}
                              {ruta && (
                                <>
                                  {' · '}
                                  <Link className="underline underline-offset-4" to={ruta}>
                                    Ver registro
                                  </Link>
                                </>
                              )}
                            </p>
                          </div>
                          <span className="shrink-0 tabular-nums">{formatoCosto(m.valor)}</span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>
        )}
      </div>

      <ClasificarLinea linea={lineaAExplicar} conciliacion={c} alCerrar={() => setExplicar(null)} />

      <ConfirmarAccion
        abierta={aDeshacer !== null}
        alCambiar={(v) => {
          if (!v) {
            setADeshacer(null)
            deshacer.reset()
          }
        }}
        titulo="¿Deshacer lo que explica este movimiento?"
        descripcion={
          aDeshacer?.clasificaciones.length
            ? 'El movimiento vuelve a quedar sin explicar y se deshace lo que se registró desde aquí.'
            : 'El movimiento vuelve a quedar sin explicar. El registro de los libros no se toca: solo se suelta.'
        }
        textoConfirmar="Deshacer"
        pendiente={deshacer.isPending}
        error={deshacer.isError ? mensajeError(deshacer.error) : null}
        alConfirmar={() =>
          aDeshacer &&
          deshacer.mutate(aDeshacer.id, {
            onSuccess: () => {
              toast.success('Deshecho.')
              setADeshacer(null)
            },
          })
        }
      />

      <ConfirmarAccion
        abierta={confirmar !== null}
        alCambiar={(v) => {
          if (!v) {
            setConfirmar(null)
            cambiar.reset()
          }
        }}
        titulo={confirmar ? TEXTOS[confirmar].titulo : ''}
        descripcion={confirmar ? TEXTOS[confirmar].descripcion : ''}
        textoConfirmar={confirmar ? TEXTOS[confirmar].boton : ''}
        peligrosa={confirmar === 'eliminar'}
        pendiente={cambiar.isPending}
        error={cambiar.isError ? mensajeError(cambiar.error) : null}
        alConfirmar={() =>
          confirmar &&
          cambiar.mutate(
            { extractoId: id, accion: confirmar },
            {
              onSuccess: () => {
                toast.success(TEXTOS[confirmar].listo)
                setConfirmar(null)
                if (confirmar === 'eliminar') alVolver()
              },
            },
          )
        }
      />
    </div>
  )
}
