import { CircleCheck, CircleOff, PlugZap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { usePerfil } from '@/lib/auth'
import { NOMBRE_TIPO_DOCUMENTO } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoFecha } from '@/lib/formato'
import { esAdmin } from '@/lib/permisos'
import {
  type CambiosFacturacion,
  useAjustesFacturacion,
  useCorrespondenciasInstapos,
  useGuardarAjustesFacturacion,
  useProbarConexionInstapos,
} from '@/lib/queries/facturacion'
import { MARCA } from '@/lib/marca'

const TIPOS = ['NIT', 'CC', 'CE', 'PAS', 'OTRO'] as const

/**
 * Facturación electrónica con InstaPOS: el interruptor, desde cuándo, el tope
 * del POS electrónico, el plazo de las ventas a crédito y cómo se llama en
 * InstaPOS cada cosa del negocio. Nada viene llenado: cada valor lo pone la empresa.
 */
export function Facturacion() {
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const ajustes = useAjustesFacturacion()
  const correspondencias = useCorrespondenciasInstapos()
  const guardar = useGuardarAjustesFacturacion()
  const probar = useProbarConexionInstapos()

  const [desde, setDesde] = useState('')
  const [tope, setTope] = useState('')
  const [plazo, setPlazo] = useState('')
  const [medioCredito, setMedioCredito] = useState('')
  const [tipos, setTipos] = useState<Record<string, string>>({})
  const [impuestos, setImpuestos] = useState<Record<number, string>>({})
  const [metodos, setMetodos] = useState<Record<number, string>>({})
  const [confirmar, setConfirmar] = useState<'encender' | 'apagar' | null>(null)

  useEffect(() => {
    const a = ajustes.data
    if (!a) return
    setDesde(a.desde ?? '')
    setTope(a.tope_pos_uvt === null ? '' : String(a.tope_pos_uvt))
    setPlazo(a.plazo_credito_dias === null ? '' : String(a.plazo_credito_dias))
    setMedioCredito(a.medio_pago_credito ?? '')
    setTipos(a.tipos_documento)
  }, [ajustes.data])
  useEffect(() => {
    const c = correspondencias.data
    if (!c) return
    setImpuestos(Object.fromEntries(c.impuestos.map((i) => [i.id, i.codigo_instapos ?? ''])))
    setMetodos(Object.fromEntries(c.metodos.map((m) => [m.id, m.nombre_instapos ?? ''])))
  }, [correspondencias.data])

  if (ajustes.isPending || correspondencias.isPending) return <ListaCargando filas={3} />
  if (ajustes.isError) return <ErrorCarga error={ajustes.error} alReintentar={() => ajustes.refetch()} />
  if (correspondencias.isError) return <ErrorCarga error={correspondencias.error} alReintentar={() => correspondencias.refetch()} />
  const a = ajustes.data
  const c = correspondencias.data

  const cambios = (): CambiosFacturacion | null => {
    const nTope = tope.trim() === '' ? null : Number(tope.replace(',', '.'))
    const nPlazo = plazo.trim() === '' ? null : Number(plazo)
    if (nTope !== null && !(nTope > 0)) {
      toast.error('El tope del POS electrónico va en UVT, mayor que cero.')
      return null
    }
    if (nPlazo !== null && !(Number.isInteger(nPlazo) && nPlazo >= 0 && nPlazo <= 365)) {
      toast.error('El plazo va en días, entre 0 y 365.')
      return null
    }
    return {
      desde: desde || null,
      tope_pos_uvt: nTope,
      plazo_credito_dias: nPlazo,
      medio_pago_credito: medioCredito.trim() || null,
      tipos_documento: Object.fromEntries(Object.entries(tipos).filter(([, v]) => v.trim() !== '')),
      impuestos: c.impuestos.map((i) => ({ id: i.id, codigo: impuestos[i.id] ?? '' })),
      metodos: c.metodos.map((m) => ({ id: m.id, nombre: metodos[m.id] ?? '' })),
    }
  }

  const guardarTodo = () => {
    const d = cambios()
    if (!d) return
    guardar.mutate(d, { onSuccess: () => toast.success('Facturación electrónica guardada.'), onError: (e) => toast.error(mensajeError(e)) })
  }

  const confirmarCambio = () => {
    const d = confirmar === 'encender' ? cambios() : {}
    if (!d) return setConfirmar(null)
    guardar.mutate(
      { ...d, activa: confirmar === 'encender' },
      {
        onSuccess: () => {
          toast.success(confirmar === 'encender' ? 'Facturación electrónica encendida.' : 'Facturación electrónica apagada.')
          setConfirmar(null)
        },
      },
    )
  }

  return (
    <div className="flex flex-col gap-4" data-apartado="facturacion">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {a.activa ? <CircleCheck className="size-5 text-success" /> : <CircleOff className="size-5 text-muted-foreground" />}
            {a.activa ? 'Facturación electrónica encendida' : 'Facturación electrónica apagada'}
          </CardTitle>
          <CardDescription>
            {a.activa
              ? `Desde el ${a.desde ? formatoFecha(a.desde) : '—'}, cada pedido entregado y cada cobro de feria pide solo su factura a la DIAN por InstaPOS. Si InstaPOS no responde, la venta se guarda igual y la factura se vuelve a intentar.`
              : 'Mientras esté apagada nada cambia: las ventas se entregan y se contabilizan como siempre, y las facturas se hacen por fuera.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {admin ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              {a.activa ? (
                <Button variant="outline" onClick={() => { guardar.reset(); setConfirmar('apagar') }}>
                  Apagar
                </Button>
              ) : (
                <Button onClick={() => { guardar.reset(); setConfirmar('encender') }}>Encender</Button>
              )}
              <Button
                variant="outline"
                disabled={probar.isPending}
                onClick={() =>
                  probar.mutate(undefined, {
                    onSuccess: (r) => (r.ok ? toast.success(r.mensaje ?? 'InstaPOS responde.') : toast.error(r.mensaje ?? 'InstaPOS no respondió.')),
                    onError: (e) => toast.error(mensajeError(e)),
                  })
                }
              >
                <PlugZap data-icon="inline-start" />
                {probar.isPending ? 'Probando…' : 'Probar la conexión con InstaPOS'}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Solo la administración enciende, apaga o cambia la facturación electrónica.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Reglas</CardTitle>
          <CardDescription>Ningún valor viene puesto: confírmalos con quien lleva la contabilidad.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="fe-desde">Facturar las ventas desde</FieldLabel>
            <Input id="fe-desde" type="date" value={desde} disabled={!admin} onChange={(e) => setDesde(e.target.value)} />
            <FieldDescription>Las ventas anteriores a esta fecha no piden factura ni se revisan al cerrar el mes.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="fe-tope">Tope del POS electrónico (en UVT)</FieldLabel>
            <Input id="fe-tope" inputMode="decimal" value={tope} disabled={!admin} onChange={(e) => setTope(e.target.value)} />
            <FieldDescription>
              Una venta a consumidor final hasta este valor sale como POS electrónico; por encima, como factura. Lo fija la DIAN.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="fe-plazo">Plazo de las ventas a crédito (días)</FieldLabel>
            <Input id="fe-plazo" inputMode="numeric" maxLength={3} value={plazo} disabled={!admin} onChange={(e) => setPlazo(e.target.value)} />
            <FieldDescription>Para lo que se entrega sin cobrar del todo. Cada cliente puede tener su propio plazo.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="fe-medio-credito">Medio de pago de las ventas a crédito, en InstaPOS</FieldLabel>
            <Input id="fe-medio-credito" value={medioCredito} disabled={!admin} maxLength={80} onChange={(e) => setMedioCredito(e.target.value)} />
            <FieldDescription>El nombre exacto de un medio de pago de InstaPOS con que se informan las ventas a crédito.</FieldDescription>
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Cómo se llama cada cosa en InstaPOS</CardTitle>
          <CardDescription>
            Escribe el nombre o el código tal como aparece en InstaPOS. Lo que quede vacío no se envía: el documento espera y te dice qué falta.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-medium">Tipos de documento (la abreviatura de InstaPOS)</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {TIPOS.map((t) => (
                <Field key={t}>
                  <FieldLabel htmlFor={`fe-tipo-${t}`}>{NOMBRE_TIPO_DOCUMENTO[t]}</FieldLabel>
                  <Input
                    id={`fe-tipo-${t}`}
                    value={tipos[t] ?? ''}
                    disabled={!admin}
                    maxLength={20}
                    onChange={(e) => setTipos((v) => ({ ...v, [t]: e.target.value }))}
                  />
                </Field>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-medium">Medios de pago (el nombre en InstaPOS)</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {c.metodos.map((m) => (
                <Field key={m.id}>
                  <FieldLabel htmlFor={`fe-metodo-${m.id}`}>{m.nombre}</FieldLabel>
                  <Input
                    id={`fe-metodo-${m.id}`}
                    value={metodos[m.id] ?? ''}
                    disabled={!admin}
                    maxLength={80}
                    onChange={(e) => setMetodos((v) => ({ ...v, [m.id]: e.target.value }))}
                  />
                </Field>
              ))}
            </div>
          </fieldset>
          {c.impuestos.length > 0 && (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-medium">Impuestos de las ventas (el código en InstaPOS)</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {c.impuestos.map((i) => (
                  <Field key={i.id}>
                    <FieldLabel htmlFor={`fe-impuesto-${i.id}`}>{i.nombre}</FieldLabel>
                    <Input
                      id={`fe-impuesto-${i.id}`}
                      value={impuestos[i.id] ?? ''}
                      disabled={!admin}
                      maxLength={10}
                      onChange={(e) => setImpuestos((v) => ({ ...v, [i.id]: e.target.value }))}
                    />
                  </Field>
                ))}
              </div>
            </fieldset>
          )}
          {admin && (
            <div>
              <Button onClick={guardarTodo} disabled={guardar.isPending}>
                {guardar.isPending && confirmar === null ? 'Guardando…' : 'Guardar'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Alert>
        <AlertDescription>
          La dirección y la llave de InstaPOS no se escriben aquí: se guardan aparte, como secretos del servidor, y nunca llegan al navegador. Las
          notas crédito y de ajuste se hacen en InstaPOS; en {MARCA.nombre} solo se anota su número.
        </AlertDescription>
      </Alert>

      <ConfirmarAccion
        abierta={confirmar !== null}
        alCambiar={(v) => {
          if (!v) {
            setConfirmar(null)
            guardar.reset()
          }
        }}
        titulo={confirmar === 'apagar' ? '¿Apagar la facturación electrónica?' : '¿Encender la facturación electrónica?'}
        textoConfirmar={confirmar === 'apagar' ? 'Apagar' : 'Sí, encender'}
        pendiente={guardar.isPending}
        error={guardar.isError ? mensajeError(guardar.error) : null}
        alConfirmar={confirmarCambio}
        descripcion={
          confirmar === 'apagar' ? (
            <p>
              Las ventas nuevas dejarán de pedir factura. Lo que ya se envió se sigue consultando hasta saber si la DIAN lo aceptó, y el cierre del
              mes deja de revisar las ventas sin factura.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <p>
                Desde el <strong>{desde ? formatoFecha(desde) : '(falta la fecha)'}</strong>, cada pedido entregado y cada cobro de feria pedirá su
                factura a la DIAN: son documentos reales, con validez fiscal.
              </p>
              <p>
                Las ventas de esa fecha en adelante que ya estén entregadas no se piden solas: aparecen en Contabilidad › Por contabilizar para
                pedirlas una por una. El mes no se podrá cerrar con ventas sin factura.
              </p>
            </div>
          )
        }
      />
    </div>
  )
}
