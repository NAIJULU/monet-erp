import { ChevronRight, CloudDownload, CloudOff, Plus, Tent } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useEnLinea } from '@/hooks/use-en-linea'
import { useAuth, usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { NOMBRE_ESTADO_EVENTO } from '@/lib/etiquetas'
import { formatoFecha, formatoFechaHora } from '@/lib/formato'
import type { EventoLocal } from '@/lib/offline/db'
import { useCola, usePaquetes } from '@/lib/offline/hooks'
import { esAdmin } from '@/lib/permisos'
import { prepararPaquete, useEventos } from '@/lib/queries/ferias'
import { FormularioEvento } from './FormularioEvento'

export function Ferias() {
  const { data: perfil } = usePerfil()
  const { sesion } = useAuth()
  const usuarioId = sesion?.user.id
  const enLinea = useEnLinea()
  const eventos = useEventos()
  const paquetes = usePaquetes(usuarioId)
  const cola = useCola(usuarioId)
  const [creando, setCreando] = useState(false)
  const [preparando, setPreparando] = useState<number | null>(null)

  const lista: EventoLocal[] = eventos.data ?? paquetes.map((p) => p.evento)
  const preparado = (id: number) => paquetes.find((p) => p.eventoId === id)
  const preparar = async (id: number) => {
    if (!usuarioId) return
    setPreparando(id)
    try {
      await prepararPaquete(usuarioId, id)
      toast.success('Evento listo para vender sin conexión en este dispositivo.')
    } catch (e) {
      toast.error(`No se pudo preparar. ${mensajeError(e)}`)
    } finally {
      setPreparando(null)
    }
  }

  const grupos = [
    { titulo: 'En curso', items: lista.filter((e) => e.estado === 'en_curso') },
    { titulo: 'Próximos', items: lista.filter((e) => e.estado === 'planeado').reverse() },
    { titulo: 'Cerrados', items: lista.filter((e) => e.estado === 'cerrado') },
  ].filter((g) => g.items.length > 0)

  return (
    <>
      <EncabezadoPagina
        titulo="Ferias y eventos"
        descripcion="Ventas rápidas en eventos, incluso sin señal."
        acciones={
          esAdmin(perfil) ? (
            <Button onClick={() => setCreando(true)} disabled={!enLinea}>
              <Plus data-icon="inline-start" />
              Nuevo evento
            </Button>
          ) : undefined
        }
      />
      {!enLinea && (
        <p className="mb-4 flex items-center gap-2 rounded-xl bg-warning-soft/60 px-3 py-2 text-sm text-warning">
          <CloudOff className="size-4" aria-hidden="true" /> Sin conexión: se muestran los eventos preparados en este dispositivo.
        </p>
      )}
      {eventos.isPending && enLinea ? (
        <ListaCargando />
      ) : eventos.isError && enLinea ? (
        <ErrorCarga error={eventos.error} alReintentar={() => eventos.refetch()} />
      ) : lista.length === 0 ? (
        <EstadoVacio
          icono={Tent}
          titulo={enLinea ? 'Aún no hay eventos' : 'Ningún evento preparado en este dispositivo'}
          descripcion={
            enLinea
              ? esAdmin(perfil)
                ? 'Crea tu primer evento con su lista de precios desde «Nuevo evento».'
                : 'La administración crea los eventos y su lista de precios.'
              : 'Abre el evento con señal antes de la feria para poder vender sin conexión.'
          }
        />
      ) : (
        <div className="flex flex-col gap-6">
          {grupos.map((g) => (
            <section key={g.titulo}>
              <h2 className="mb-3 text-lg font-semibold">{g.titulo}</h2>
              <ul className="grid gap-3 md:grid-cols-2">
                {g.items.map((e) => {
                  const p = preparado(e.id)
                  const pendientes = cola.filter((i) => i.eventoId === e.id).length
                  return (
                    <li key={e.id}>
                      <Card>
                        <CardContent className="flex flex-col gap-3">
                          <Link to={`/ferias/${e.id}`} className="flex items-center gap-3 rounded-lg focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <p className="font-heading text-lg leading-tight">{e.nombre}</p>
                              <p className="text-sm text-muted-foreground">
                                {formatoFecha(e.fecha_inicio)}
                                {e.fecha_fin && e.fecha_fin !== e.fecha_inicio && ` – ${formatoFecha(e.fecha_fin)}`}
                                {e.lugar && ` · ${e.lugar}`}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                <Badge variant={e.estado === 'en_curso' ? 'success' : e.estado === 'cerrado' ? 'neutral' : 'info'}>
                                  {NOMBRE_ESTADO_EVENTO[e.estado]}
                                </Badge>
                                {p && <Badge variant="outline">Listo sin conexión</Badge>}
                                {pendientes > 0 && <Badge variant="warning">{pendientes} sin enviar</Badge>}
                              </div>
                            </div>
                            <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          </Link>
                          {e.estado !== 'cerrado' && enLinea && (
                            <div className="flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
                              <span className="text-muted-foreground">
                                {p ? `Preparado ${formatoFechaHora(p.preparadoEn)}` : 'No preparado en este dispositivo'}
                              </span>
                              <Button size="sm" variant="outline" onClick={() => preparar(e.id)} disabled={preparando === e.id}>
                                <CloudDownload data-icon="inline-start" />
                                {preparando === e.id ? 'Preparando…' : p ? 'Actualizar' : 'Preparar sin conexión'}
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      <FormularioEvento abierta={creando} alCambiar={setCreando} />
    </>
  )
}
