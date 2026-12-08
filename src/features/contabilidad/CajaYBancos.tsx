import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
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
      <FormularioTesoreria abierta={formulario !== null} alCambiar={(v) => !v && setFormulario(null)} cuenta={formulario?.cuenta} />
    </div>
  )
}

function FormularioTesoreria({ abierta, alCambiar, cuenta }: { abierta: boolean; alCambiar: (v: boolean) => void; cuenta?: CuentaTesoreria }) {
  const cuentas = useCuentas()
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

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={cuenta ? 'Editar caja o banco' : 'Nueva caja o banco'}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          setIntentado(true)
          if (!nombre.trim() || cuentaId === null) return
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
          <Field data-invalid={intentado && cuentaId === null}>
            <FieldLabel htmlFor="tes-cuenta">Cuenta contable</FieldLabel>
            <SelectorCuenta id="tes-cuenta" cuentas={cuentas.data ?? []} valor={cuentaId} alCambiar={setCuentaId} clases={[1]} invalido={intentado && cuentaId === null} />
            <FieldDescription>Cada caja o banco debe tener su propia cuenta para que los saldos no se mezclen.</FieldDescription>
            {intentado && cuentaId === null && <FieldError>Elige la cuenta contable.</FieldError>}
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
