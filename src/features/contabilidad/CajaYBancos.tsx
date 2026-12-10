import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { CuentaTesoreria } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoPesos } from '@/lib/formato'
import {
  useAjustesContables,
  useCuentas,
  useCuentasTesoreria,
  useGuardarAjustesContables,
  useGuardarCuentaTesoreria,
} from '@/lib/queries/contabilidad'
import { SelectorCuenta } from './SelectorCuenta'

const NOMBRE_TIPO: Record<CuentaTesoreria['tipo'], string> = { caja: 'Caja (efectivo)', banco: 'Banco', billetera: 'Billetera digital' }

/** Los lugares donde está la plata del negocio. */
export function CajaYBancos({ edita }: { edita: boolean }) {
  const tesoreria = useCuentasTesoreria()
  const cuentas = useCuentas()
  const ajustes = useAjustesContables()
  const guardarAjustes = useGuardarAjustesContables()
  const [formulario, setFormulario] = useState<{ cuenta?: CuentaTesoreria } | null>(null)

  if (tesoreria.isPending || cuentas.isPending) return <ListaCargando />
  if (tesoreria.isError) return <ErrorCarga error={tesoreria.error} alReintentar={() => tesoreria.refetch()} />
  if (cuentas.isError) return <ErrorCarga error={cuentas.error} alReintentar={() => cuentas.refetch()} />

  const activas = tesoreria.data.filter((t) => t.activo)
  const defecto = ajustes.data?.cuenta_tesoreria_defecto_id ?? null

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Caja y bancos</CardTitle>
          <CardDescription>Cada lugar donde el negocio guarda plata. Los métodos de pago apuntan a uno de estos.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ul className="divide-y divide-border">
            {tesoreria.data.map((t) => {
              const cuenta = cuentas.data.find((c) => c.id === t.cuenta_id)
              return (
                <li key={t.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{t.nombre}</p>
                    <p className="text-sm text-muted-foreground">
                      {NOMBRE_TIPO[t.tipo]}
                      {cuenta && ` · ${cuenta.codigo} ${cuenta.nombre}`}
                    </p>
                  </div>
                  {!t.activo && <Badge variant="neutral">Inactiva</Badge>}
                  {edita && (
                    <Button size="sm" variant="outline" onClick={() => setFormulario({ cuenta: t })}>
                      Editar
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
          {edita && (
            <Button variant="outline" className="self-start" onClick={() => setFormulario({})}>
              <Plus data-icon="inline-start" />
              Agregar caja o banco
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Cuando no se dice el método de pago</CardTitle>
          <CardDescription>
            Las ventas de feria y los registros sin método de pago entran aquí, para que nada se quede sin contabilizar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {edita ? (
            <Select
              value={defecto === null ? 'ninguna' : String(defecto)}
              onValueChange={(v) =>
                guardarAjustes.mutate(
                  { cuenta_tesoreria_defecto_id: v === 'ninguna' ? null : Number(v) },
                  { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) },
                )
              }
            >
              <SelectTrigger className="w-full sm:max-w-sm" aria-label="Caja o banco por defecto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ninguna">Ninguna (quedan por contabilizar)</SelectItem>
                {activas.map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>
                    {t.nombre}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm">{tesoreria.data.find((t) => t.id === defecto)?.nombre ?? 'Ninguna'}</p>
          )}
        </CardContent>
      </Card>
      <AvisoEfectivo edita={edita} />
      <DiasConciliacion edita={edita} />
      <FormularioTesoreria abierta={formulario !== null} alCambiar={(v) => !v && setFormulario(null)} cuenta={formulario?.cuenta} />
    </div>
  )
}

/** Cuándo avisar en Inicio que hay efectivo guardado de más. */
function AvisoEfectivo({ edita }: { edita: boolean }) {
  const ajustes = useAjustesContables()
  const guardar = useGuardarAjustesContables()
  const [dias, setDias] = useState<number | null>(null)
  const [fondo, setFondo] = useState<number | null>(null)
  const actual = ajustes.data

  useEffect(() => {
    if (!actual) return
    setDias(actual.dias_max_efectivo)
    setFondo(actual.fondo_caja)
  }, [actual])

  if (!actual) return null
  const valido = dias !== null && dias >= 1 && dias <= 60 && fondo !== null && fondo >= 0
  const cambio = dias !== actual.dias_max_efectivo || fondo !== actual.fondo_caja

  return (
    <Card>
      <CardHeader>
        <CardTitle>Aviso de efectivo sin consignar</CardTitle>
        <CardDescription>
          En Inicio aparece un aviso cuando hay plata en la caja que lleva más días de los permitidos. El fondo de caja
          (para vueltas y gastos pequeños) no cuenta.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {edita ? (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(ev) => {
              ev.preventDefault()
              if (!valido) return
              guardar.mutate(
                { dias_max_efectivo: dias, fondo_caja: fondo },
                { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) },
              )
            }}
          >
            <div className="grid gap-4 sm:max-w-md sm:grid-cols-2">
              <Field data-invalid={dias === null || dias < 1 || dias > 60}>
                <FieldLabel htmlFor="tes-dias">Días máximos en caja</FieldLabel>
                <CampoCantidad id="tes-dias" valor={dias} alCambiar={setDias} decimales={0} />
                {(dias === null || dias < 1 || dias > 60) && <FieldError>Entre 1 y 60 días.</FieldError>}
              </Field>
              <Field>
                <FieldLabel htmlFor="tes-fondo">Fondo que se deja en caja</FieldLabel>
                <CampoMoneda id="tes-fondo" valor={fondo} alCambiar={setFondo} decimales={0} />
              </Field>
            </div>
            <Button type="submit" className="self-start" disabled={!valido || !cambio || guardar.isPending}>
              {guardar.isPending ? 'Guardando…' : 'Guardar'}
            </Button>
          </form>
        ) : (
          <p className="text-sm">
            Avisa a los {actual.dias_max_efectivo} días. Fondo de caja: {formatoPesos(actual.fondo_caja)}.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/** Con cuántos días de diferencia la conciliación empareja sola un movimiento del banco. */
function DiasConciliacion({ edita }: { edita: boolean }) {
  const ajustes = useAjustesContables()
  const guardar = useGuardarAjustesContables()
  const [dias, setDias] = useState<number | null>(null)
  const actual = ajustes.data

  useEffect(() => {
    if (actual) setDias(actual.dias_conciliacion)
  }, [actual])

  if (!actual) return null
  const valido = dias !== null && Number.isInteger(dias) && dias >= 0 && dias <= 15

  return (
    <Card>
      <CardHeader>
        <CardTitle>Conciliación bancaria</CardTitle>
        <CardDescription>
          Al cargar un extracto, cada movimiento del banco se empareja con el registro del mismo valor si la fecha es la misma o está a
          pocos días. Lo demás se empareja a mano.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {edita ? (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(ev) => {
              ev.preventDefault()
              if (!valido) return
              guardar.mutate({ dias_conciliacion: dias }, { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) })
            }}
          >
            <Field className="sm:max-w-52" data-invalid={!valido}>
              <FieldLabel htmlFor="tes-dias-conciliacion">Días de diferencia</FieldLabel>
              <CampoCantidad id="tes-dias-conciliacion" valor={dias} alCambiar={setDias} decimales={0} />
              {!valido && <FieldError>Entre 0 y 15 días.</FieldError>}
            </Field>
            <Button type="submit" className="self-start" disabled={!valido || dias === actual.dias_conciliacion || guardar.isPending}>
              {guardar.isPending ? 'Guardando…' : 'Guardar los días'}
            </Button>
          </form>
        ) : (
          <p className="text-sm">Empareja con hasta {actual.dias_conciliacion} días de diferencia.</p>
        )}
      </CardContent>
    </Card>
  )
}

function FormularioTesoreria({ abierta, alCambiar, cuenta }: { abierta: boolean; alCambiar: (v: boolean) => void; cuenta?: CuentaTesoreria }) {
  const cuentas = useCuentas()
  const tesoreria = useCuentasTesoreria()
  const guardar = useGuardarCuentaTesoreria()
  const [nombre, setNombre] = useState('')
  const [tipo, setTipo] = useState<CuentaTesoreria['tipo']>('banco')
  const [cuentaId, setCuentaId] = useState<number | null>(null)
  const [activo, setActivo] = useState(true)
  const [intentado, setIntentado] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setNombre(cuenta?.nombre ?? '')
    setTipo(cuenta?.tipo ?? 'banco')
    setCuentaId(cuenta?.cuenta_id ?? null)
    setActivo(cuenta?.activo ?? true)
    setIntentado(false)
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  // Cada caja o banco necesita su propia cuenta: así su saldo sale limpio de los libros.
  const repetida = (tesoreria.data ?? []).find((t) => t.cuenta_id === cuentaId && t.id !== cuenta?.id)

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={cuenta ? 'Editar caja o banco' : 'Nueva caja o banco'}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          setIntentado(true)
          if (!nombre.trim() || cuentaId === null || repetida) return
          guardar.mutate(
            { id: cuenta?.id, nombre: nombre.trim(), tipo, cuenta_id: cuentaId, activo },
            {
              onSuccess: () => {
                toast.success('Guardado.')
                alCambiar(false)
              },
            },
          )
        }}
      >
        <FieldGroup>
          <Field data-invalid={intentado && !nombre.trim()}>
            <FieldLabel htmlFor="tes-nombre">Nombre</FieldLabel>
            <Input id="tes-nombre" value={nombre} maxLength={80} placeholder="Ej. Cuenta de ahorros Bancolombia" onChange={(e) => setNombre(e.target.value)} />
            {intentado && !nombre.trim() && <FieldError>Escribe un nombre.</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="tes-tipo">Tipo</FieldLabel>
            <Select value={tipo} onValueChange={(v) => setTipo(v as CuentaTesoreria['tipo'])}>
              <SelectTrigger id="tes-tipo" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(NOMBRE_TIPO).map(([v, t]) => (
                  <SelectItem key={v} value={v}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field data-invalid={(intentado && cuentaId === null) || Boolean(repetida)}>
            <FieldLabel htmlFor="tes-cuenta">Cuenta contable</FieldLabel>
            <SelectorCuenta id="tes-cuenta" cuentas={cuentas.data ?? []} valor={cuentaId} alCambiar={setCuentaId} clases={[1]} invalido={(intentado && cuentaId === null) || Boolean(repetida)} />
            <FieldDescription>Cada caja o banco debe tener su propia cuenta para que los saldos no se mezclen.</FieldDescription>
            {intentado && cuentaId === null && <FieldError>Elige la cuenta contable.</FieldError>}
            {repetida && <FieldError>Esa cuenta ya la usa «{repetida.nombre}». Elige otra o créala en el catálogo de cuentas.</FieldError>}
          </Field>
          {cuenta && (
            <Field orientation="horizontal">
              <Switch id="tes-activo" checked={activo} onCheckedChange={setActivo} />
              <FieldLabel htmlFor="tes-activo">Activa</FieldLabel>
            </Field>
          )}
          <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => alCambiar(false)} />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
