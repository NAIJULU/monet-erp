import { toast } from 'sonner'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { NOMBRE_ORIGEN_CUENTA } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { useCuentas, useGuardarRegla, useMatriz } from '@/lib/queries/contabilidad'
import { SelectorCuenta } from './SelectorCuenta'

/** La matriz de contabilización: qué asiento arma cada hecho de la operación. */
export function Matriz({ edita }: { edita: boolean }) {
  const matriz = useMatriz()
  const cuentas = useCuentas()
  const guardar = useGuardarRegla()

  if (matriz.isPending || cuentas.isPending) return <ListaCargando />
  if (matriz.isError) return <ErrorCarga error={matriz.error} alReintentar={() => matriz.refetch()} />
  if (cuentas.isError) return <ErrorCarga error={cuentas.error} alReintentar={() => cuentas.refetch()} />

  const cambiar = (d: { id: number; cuenta_id?: number; activo?: boolean; por_confirmar?: boolean }) =>
    guardar.mutate(d, { onSuccess: () => toast.success('Regla guardada.'), onError: (e) => toast.error(mensajeError(e)) })

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Para quien lleva la contabilidad. Cada hecho de la operación arma un comprobante con estas reglas; cambiarlas afecta lo
        que se contabilice de aquí en adelante, no lo ya contabilizado.
      </p>
      {matriz.data.eventos.map((e) => (
        <Card key={e.codigo}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {e.nombre}
              <Badge variant="outline">{e.tipo_comprobante}</Badge>
            </CardTitle>
            {e.descripcion && <CardDescription>{e.descripcion}</CardDescription>}
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {matriz.data.reglas
                .filter((r) => r.evento === e.codigo)
                .map((r) => {
                  const cuenta = cuentas.data.find((c) => c.id === r.cuenta_id)
                  return (
                    <li key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
                      <div className="flex w-24 shrink-0 items-center gap-2">
                        <Badge variant={r.lado === 'debito' ? 'info' : 'secondary'}>{r.lado === 'debito' ? 'Débito' : 'Crédito'}</Badge>
                      </div>
                      <div className="min-w-0 flex-1">
                        {r.origen_cuenta === 'fija' ? (
                          edita ? (
                            <SelectorCuenta
                              id={`regla-${r.id}`}
                              cuentas={cuentas.data}
                              valor={r.cuenta_id}
                              alCambiar={(id) => id !== null && cambiar({ id: r.id, cuenta_id: id, ...(r.por_confirmar ? { por_confirmar: false } : {}) })}
                              etiqueta={`Cuenta de la regla ${r.orden} de ${e.nombre}`}
                            />
                          ) : (
                            <p className="text-sm">{cuenta ? `${cuenta.codigo} · ${cuenta.nombre}` : 'Sin cuenta'}</p>
                          )
                        ) : (
                          <p className="text-sm">{NOMBRE_ORIGEN_CUENTA[r.origen_cuenta]}</p>
                        )}
                        {r.con_tercero && <p className="text-xs text-muted-foreground">Lleva el tercero del registro.</p>}
                        {r.por_confirmar && (
                          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <Badge variant="warning">Por confirmar</Badge>
                            La cuenta es provisional y este hecho no se usa hasta confirmarla.
                            {edita && (
                              <Button size="sm" variant="outline" onClick={() => cambiar({ id: r.id, por_confirmar: false })}>
                                Confirmar esta cuenta
                              </Button>
                            )}
                          </p>
                        )}
                      </div>
                      {edita ? (
                        <label className="flex items-center gap-2 text-sm">
                          <Switch
                            checked={r.activo}
                            onCheckedChange={(v) => cambiar({ id: r.id, activo: v })}
                            aria-label={`Regla ${r.orden} de ${e.nombre} activa`}
                          />
                          Activa
                        </label>
                      ) : (
                        !r.activo && <Badge variant="neutral">Inactiva</Badge>
                      )}
                    </li>
                  )
                })}
            </ul>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
