import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { mensajeError } from '@/lib/errores'
import { NOMBRE_MARCO, SIN_RENGLON_PROPIO, type MarcoContable } from '@/lib/estados'
import { useAjustesContables, useCuentas, useGuardarAjustesContables } from '@/lib/queries/contabilidad'
import { useAsignarRubro, useRubros, useRubrosDeCuentas, type RubroEf } from '@/lib/queries/estados'
import { coincide } from '@/lib/texto'
import { Pastillas } from './Pastillas'

const NOMBRE_SECCION: Record<string, string> = {
  activo_corriente: 'Activo corriente',
  activo_no_corriente: 'Activo no corriente',
  pasivo_corriente: 'Pasivo corriente',
  pasivo_no_corriente: 'Pasivo no corriente',
  patrimonio: 'Patrimonio',
  ingresos: 'Ingresos',
  costos: 'Costos',
  gastos: 'Gastos',
  otros: 'Otros ingresos y gastos',
  impuestos: 'Impuestos',
}

type Filtro = 'sin' | 'a_mano' | 'todas'

/** Con qué norma se presentan los estados y en qué renglón sale cada cuenta. */
export function Renglones({ edita }: { edita: boolean }) {
  return (
    <>
      <Marco edita={edita} />
      <RenglonDeCadaCuenta edita={edita} />
    </>
  )
}

function Marco({ edita }: { edita: boolean }) {
  const ajustes = useAjustesContables()
  const guardar = useGuardarAjustesContables()
  if (ajustes.isPending) return <ListaCargando filas={1} />
  if (ajustes.isError) return <ErrorCarga error={ajustes.error} alReintentar={() => ajustes.refetch()} />
  if (!ajustes.data) return null
  const marco = ajustes.data.marco_contable
  return (
    <Card>
      <CardHeader>
        <CardTitle>Marco contable</CardTitle>
        <CardDescription>
          Con qué norma se presentan los estados. Lo define quien lleva la contabilidad. El Grupo 2 agrega el estado de cambios en el patrimonio y
          el de flujos de efectivo; mientras esté por definir se muestran los estados comunes a los dos grupos.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {edita ? (
          <Pastillas
            etiqueta="Marco contable"
            envuelve
            opciones={(Object.keys(NOMBRE_MARCO) as MarcoContable[]).map((k) => [k, NOMBRE_MARCO[k]] as const)}
            valor={marco}
            alCambiar={(v) =>
              v !== marco &&
              guardar.mutate({ marco_contable: v }, { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) })
            }
          />
        ) : (
          <p className="text-sm">{NOMBRE_MARCO[marco]}</p>
        )}
      </CardContent>
    </Card>
  )
}

function RenglonDeCadaCuenta({ edita }: { edita: boolean }) {
  const cuentas = useCuentas()
  const rubros = useRubros()
  const asignados = useRubrosDeCuentas()
  const asignar = useAsignarRubro()
  const [filtro, setFiltro] = useState<Filtro>('sin')
  const [busqueda, setBusqueda] = useState('')

  const porCuenta = useMemo(() => new Map((asignados.data ?? []).map((a) => [a.cuenta_id, a])), [asignados.data])
  const porId = useMemo(() => new Map((rubros.data ?? []).map((r) => [r.id, r])), [rubros.data])

  if (cuentas.isPending || rubros.isPending || asignados.isPending) return <ListaCargando />
  const fallo = [cuentas, rubros, asignados].find((q) => q.isError)
  if (fallo) return <ErrorCarga error={fallo.error} alReintentar={() => fallo.refetch()} />
  if (!cuentas.data || !rubros.data) return null

  const filas = cuentas.data
    .filter((c) => c.activo && c.acepta_movimiento && c.clase <= 7)
    .map((c) => ({ cuenta: c, asignado: porCuenta.get(c.id), rubro: porId.get(porCuenta.get(c.id)?.rubro_id ?? -1) }))
  const visibles = filas
    .filter((f) =>
      busqueda.trim()
        ? coincide(`${f.cuenta.codigo} ${f.cuenta.nombre}`, busqueda)
        : filtro === 'todas' || (filtro === 'a_mano' ? f.asignado?.manual : !f.rubro || SIN_RENGLON_PROPIO.includes(f.rubro.codigo)),
    )
    .slice(0, 60)
  const opciones = (situacion: boolean) => {
    const delEstado = rubros.data.filter((r) => (r.estado === 'situacion') === situacion)
    return [...new Set(delEstado.map((r) => r.seccion))].map((s) => [s, delEstado.filter((r) => r.seccion === s)] as const)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Renglón de cada cuenta</CardTitle>
        <CardDescription>
          En qué renglón de los estados financieros sale cada cuenta. La app lo propone por el código de la cuenta; quien lleva la contabilidad
          puede cambiarlo. Una cuenta sin renglón propio sale en «Otros».
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar una cuenta" />
        {!busqueda.trim() && (
          <Pastillas
            etiqueta="Qué cuentas mostrar"
            envuelve
            opciones={[
              ['sin', 'Sin renglón propio'],
              ['a_mano', 'Cambiadas a mano'],
              ['todas', 'Todas'],
            ]}
            valor={filtro}
            alCambiar={setFiltro}
          />
        )}
        {visibles.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            {busqueda.trim()
              ? `Ninguna cuenta coincide con “${busqueda}”.`
              : filtro === 'sin'
                ? 'Todas las cuentas tienen renglón propio.'
                : filtro === 'a_mano'
                  ? 'Ninguna cuenta se ha cambiado a mano.'
                  : 'No hay cuentas.'}
          </p>
        ) : (
          <ul className="divide-y divide-border" aria-label="Renglón de cada cuenta">
            {visibles.map(({ cuenta, asignado, rubro }) => (
              <li key={cuenta.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="tabular-nums text-muted-foreground">{cuenta.codigo}</span> {cuenta.nombre}
                </span>
                {edita ? (
                  <Select
                    value={asignado?.manual && rubro ? String(rubro.id) : 'auto'}
                    onValueChange={(v) =>
                      asignar.mutate(
                        { cuentaId: cuenta.id, rubroId: v === 'auto' ? null : Number(v) },
                        { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) },
                      )
                    }
                  >
                    <SelectTrigger className="w-full sm:w-72" aria-label={`Renglón de ${cuenta.codigo} ${cuenta.nombre}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">{asignado?.manual ? 'Por el código de la cuenta' : `Por el código: ${rubro?.nombre ?? 'sin renglón'}`}</SelectItem>
                      {opciones(cuenta.clase <= 3).map(([seccion, lista]) => (
                        <SelectGroup key={seccion}>
                          <SelectLabel>{NOMBRE_SECCION[seccion] ?? seccion}</SelectLabel>
                          {lista.map((r: RubroEf) => (
                            <SelectItem key={r.id} value={String(r.id)}>
                              {r.nombre}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="text-sm text-muted-foreground">{rubro?.nombre ?? 'Sin renglón'}</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {visibles.length === 60 && <p className="text-sm text-muted-foreground">Se muestran las primeras 60. Busca por código o nombre para ver otra.</p>}
      </CardContent>
    </Card>
  )
}
