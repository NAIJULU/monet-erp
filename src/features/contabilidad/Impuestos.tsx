import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { CuentaContable } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoPesos, hoyBogota } from '@/lib/formato'
import {
  NOMBRE_CONCEPTO,
  NOMBRE_CONDICION,
  NOMBRE_REGIMEN,
  textoPorcentaje,
  topeEfectivoEnPesos,
  type AjustesTributarios,
  type IvaDescontable,
  type RegimenEmpresa,
  type TarifaRetencion,
  type Uvt,
} from '@/lib/impuestos'
import { useCuentas } from '@/lib/queries/contabilidad'
import {
  useAjustesTributarios,
  useGuardarAjustesTributarios,
  useGuardarTarifaRetencion,
  useGuardarUvt,
  useTarifasRetencion,
  useUvt,
} from '@/lib/queries/impuestos'
import { IcaMunicipios, ImpuestosDeVenta } from './ImpuestosVenta'
import { Pastillas } from './Pastillas'
import { SelectorCuenta } from './SelectorCuenta'

const NOMBRE_IVA: Record<IvaDescontable, string> = { por_definir: 'Por definir', si: 'Sí, se descuenta', no: 'No, queda en el costo' }

const Estado = ({ confirmado }: { confirmado: boolean }) => (
  <Badge variant={confirmado ? 'success' : 'warning'}>{confirmado ? 'Confirmada' : 'Por confirmar'}</Badge>
)

const PARTES = [
  ['compras', 'En las compras'],
  ['ventas', 'En las ventas'],
  ['ica', 'ICA'],
] as const
type Parte = (typeof PARTES)[number][0]

/** Los parámetros de impuestos, por partes. La parte abierta va en la dirección (`?de=ventas`) para poder enlazarla. */
export function Impuestos({ edita }: { edita: boolean }) {
  const [params, setParams] = useSearchParams()
  const parte: Parte = PARTES.find(([p]) => p === params.get('de'))?.[0] ?? 'compras'
  return (
    <div className="flex flex-col gap-4">
      <Pastillas
        etiqueta="Parte de los impuestos"
        opciones={PARTES}
        valor={parte}
        alCambiar={(v) =>
          setParams(
            (antes) => {
              const p = new URLSearchParams(antes)
              if (v === 'compras') p.delete('de')
              else p.set('de', v)
              return p
            },
            { replace: true },
          )
        }
      />
      {parte === 'compras' && <ImpuestosDeCompra edita={edita} />}
      {parte === 'ventas' && <ImpuestosDeVenta edita={edita} />}
      {parte === 'ica' && <IcaMunicipios edita={edita} />}
    </div>
  )
}

/**
 * Los parámetros de impuestos que usan las compras. Vienen cargados "por
 * confirmar": la app solo propone retenciones o revisa topes con lo que la
 * administración o la contadora ya confirmó.
 */
function ImpuestosDeCompra({ edita }: { edita: boolean }) {
  const ajustes = useAjustesTributarios()
  const uvt = useUvt()
  const tarifas = useTarifasRetencion()
  const cuentas = useCuentas()
  const guardar = useGuardarAjustesTributarios()

  if (ajustes.isPending || uvt.isPending || tarifas.isPending || cuentas.isPending) return <ListaCargando />
  const fallo = [ajustes, uvt, tarifas, cuentas].find((q) => q.isError)
  if (fallo) return <ErrorCarga error={fallo.error} alReintentar={() => fallo.refetch()} />
  if (!ajustes.data || !uvt.data || !tarifas.data || !cuentas.data) return null
  const a = ajustes.data

  const cambiar = (d: Partial<AjustesTributarios>) =>
    guardar.mutate(d, { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) })

  const anio = Number(hoyBogota().slice(0, 4))
  const uvtDelAnio = uvt.data.find((u) => u.anio === anio)

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Para la administración y quien lleva la contabilidad. Las cifras vienen cargadas del plan «por confirmar»: la app solo las usa cuando
        alguien las confirma aquí. Los cambios aplican a las compras nuevas; las ya registradas no se tocan.
      </p>

      <Card>
        <CardHeader>
          <CardTitle>Régimen de la empresa</CardTitle>
          <CardDescription>
            Mientras esté por definir, la app no propone retenciones en las compras. En el régimen ordinario las propone; en el SIMPLE la empresa
            no retiene.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {edita ? (
            <Pastillas
              etiqueta="Régimen de la empresa"
              opciones={(Object.keys(NOMBRE_REGIMEN) as RegimenEmpresa[]).map((k) => [k, NOMBRE_REGIMEN[k]] as const)}
              valor={a.regimen_empresa}
              alCambiar={(v) => v !== a.regimen_empresa && cambiar({ regimen_empresa: v })}
            />
          ) : (
            <p className="text-sm">{NOMBRE_REGIMEN[a.regimen_empresa]}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>IVA de las compras</CardTitle>
          <CardDescription>
            ¿El IVA que se paga en las compras se descuenta del que la empresa cobra? Si se descuenta, el IVA anotado en cada compra va aparte y no
            hace parte del costo de lo comprado. Mientras no se defina, queda en el costo.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {edita ? (
            <Pastillas
              etiqueta="IVA de las compras"
              opciones={(Object.keys(NOMBRE_IVA) as IvaDescontable[]).map((k) => [k, NOMBRE_IVA[k]] as const)}
              valor={a.iva_descontable}
              alCambiar={(v) => v !== a.iva_descontable && cambiar({ iva_descontable: v })}
            />
          ) : (
            <p className="text-sm">{NOMBRE_IVA[a.iva_descontable]}</p>
          )}
        </CardContent>
      </Card>

      <TarjetaUvt uvt={uvt.data} edita={edita} />

      <TarifaRenta ajustes={a} edita={edita} />

      <Card>
        <CardHeader>
          <CardTitle>Retención en la fuente</CardTitle>
          <CardDescription>
            Cuánto se le descuenta al proveedor y desde qué valor de compra (en UVT, sin IVA). Solo se proponen las tarifas confirmadas, y solo
            con el régimen ordinario y la UVT del año confirmada.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border" aria-label="Tarifas de retención">
            {tarifas.data.map((t) => (
              <FilaTarifa key={t.id} tarifa={t} cuentas={cuentas.data} uvt={uvtDelAnio?.valor ?? null} edita={edita} />
            ))}
          </ul>
        </CardContent>
      </Card>

      <RutYEfectivo ajustes={a} uvt={uvtDelAnio ?? null} edita={edita} />
    </>
  )
}

/** La tarifa con la que se estima el impuesto de renta al cerrar el año. Solo se usa confirmada. */
function TarifaRenta({ ajustes: a, edita }: { ajustes: AjustesTributarios; edita: boolean }) {
  const guardar = useGuardarAjustesTributarios()
  const [tarifa, setTarifa] = useState<number | null>(a.tarifa_renta)
  useEffect(() => setTarifa(a.tarifa_renta), [a.tarifa_renta])
  const cambiado = tarifa !== a.tarifa_renta

  const enviar = (confirmada: boolean) => {
    if (!tarifa || tarifa <= 0 || tarifa >= 100) return toast.error('Escribe la tarifa en porcentaje (por ejemplo 35).')
    guardar.mutate(
      { tarifa_renta: tarifa, tarifa_renta_confirmada: confirmada },
      {
        onSuccess: () => toast.success(confirmada ? 'Tarifa de renta confirmada.' : 'Tarifa de renta sin confirmar.'),
        onError: (e) => toast.error(mensajeError(e)),
      },
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Impuesto de renta</CardTitle>
        <CardDescription>
          La tarifa con la que se estima el impuesto de renta al cerrar el año (Contabilidad › Cierre), en el régimen ordinario. Solo se usa
          cuando quien lleva la contabilidad la confirma.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-center gap-3">
          {edita ? (
            <div className="w-32">
              <CampoCantidad valor={tarifa} alCambiar={setTarifa} decimales={2} sufijo="%" aria-label="Tarifa de renta" />
            </div>
          ) : (
            <span className="tabular-nums">{a.tarifa_renta === null ? 'Sin tarifa' : textoPorcentaje(a.tarifa_renta)}</span>
          )}
          <Estado confirmado={a.tarifa_renta_confirmada && !cambiado} />
          {edita && (
            <span className="ml-auto flex gap-2">
              {(cambiado || !a.tarifa_renta_confirmada) && (
                <Button size="sm" disabled={guardar.isPending} onClick={() => enviar(true)} aria-label="Confirmar la tarifa de renta">
                  Confirmar
                </Button>
              )}
              {a.tarifa_renta_confirmada && !cambiado && (
                <Button size="sm" variant="outline" disabled={guardar.isPending} onClick={() => enviar(false)}>
                  Quitar confirmación
                </Button>
              )}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function TarjetaUvt({ uvt, edita }: { uvt: Uvt[]; edita: boolean }) {
  const guardar = useGuardarUvt()
  const anioActual = Number(hoyBogota().slice(0, 4))
  const [nuevoAnio, setNuevoAnio] = useState('')
  const [nuevoValor, setNuevoValor] = useState<number | null>(null)
  const [valores, setValores] = useState<Record<number, number | null>>({})

  const enviar = (d: Uvt, mensaje: string) =>
    guardar.mutate(d, {
      onSuccess: () => {
        toast.success(mensaje)
        setValores((v) => Object.fromEntries(Object.entries(v).filter(([k]) => Number(k) !== d.anio)))
      },
      onError: (e) => toast.error(mensajeError(e)),
    })

  const faltaElAnio = !uvt.some((u) => u.anio === anioActual && u.confirmado)

  return (
    <Card>
      <CardHeader>
        <CardTitle>UVT</CardTitle>
        <CardDescription>
          El valor que la DIAN fija cada año. Con él se sabe desde qué valor una compra lleva retención y cuánto es el tope de pagos en efectivo.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {faltaElAnio && (
          <Alert>
            <AlertDescription>
              La UVT de {anioActual} no está confirmada: mientras tanto la app no propone retenciones ni revisa el tope de efectivo.
            </AlertDescription>
          </Alert>
        )}
        <ul className="divide-y divide-border" aria-label="UVT por año">
          {uvt.map((u) => {
            const valor = u.anio in valores ? valores[u.anio] : u.valor
            const cambiado = valor !== u.valor
            return (
              <li key={u.anio} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="w-14 font-medium">{u.anio}</span>
                {edita ? (
                  <div className="w-36">
                    <CampoMoneda
                      valor={valor}
                      alCambiar={(v) => setValores((x) => ({ ...x, [u.anio]: v }))}
                      decimales={0}
                      aria-label={`Valor de la UVT de ${u.anio}`}
                    />
                  </div>
                ) : (
                  <span className="tabular-nums">{formatoPesos(u.valor)}</span>
                )}
                <Estado confirmado={u.confirmado && !cambiado} />
                {edita && (
                  <span className="ml-auto flex gap-2">
                    {(cambiado || !u.confirmado) && (
                      <Button
                        size="sm"
                        disabled={!valor || guardar.isPending}
                        onClick={() => enviar({ anio: u.anio, valor: valor!, confirmado: true }, `UVT de ${u.anio} confirmada.`)}
                      >
                        Confirmar
                      </Button>
                    )}
                    {u.confirmado && !cambiado && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={guardar.isPending}
                        onClick={() => enviar({ anio: u.anio, valor: u.valor, confirmado: false }, `UVT de ${u.anio} sin confirmar.`)}
                      >
                        Quitar confirmación
                      </Button>
                    )}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
        {edita && (
          <form
            className="flex flex-wrap items-end gap-3 border-t border-border pt-3"
            onSubmit={(ev) => {
              ev.preventDefault()
              const anio = Number(nuevoAnio)
              if (!Number.isInteger(anio) || anio < 2020 || anio > 2100 || !nuevoValor) return toast.error('Escribe el año y el valor de la UVT.')
              guardar.mutate(
                { anio, valor: nuevoValor, confirmado: true },
                {
                  onSuccess: () => {
                    toast.success(`UVT de ${anio} guardada y confirmada.`)
                    setNuevoAnio('')
                    setNuevoValor(null)
                  },
                  onError: (e) => toast.error(mensajeError(e)),
                },
              )
            }}
          >
            <Field className="w-24">
              <FieldLabel htmlFor="uvt-anio">Año</FieldLabel>
              <Input id="uvt-anio" inputMode="numeric" maxLength={4} value={nuevoAnio} onChange={(ev) => setNuevoAnio(ev.target.value)} />
            </Field>
            <Field className="w-40">
              <FieldLabel htmlFor="uvt-valor">Valor de la UVT</FieldLabel>
              <CampoMoneda id="uvt-valor" valor={nuevoValor} alCambiar={setNuevoValor} decimales={0} />
            </Field>
            <Button type="submit" variant="outline" disabled={guardar.isPending}>
              <Plus data-icon="inline-start" />
              Agregar año
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

function FilaTarifa({ tarifa, cuentas, uvt, edita }: { tarifa: TarifaRetencion; cuentas: CuentaContable[]; uvt: number | null; edita: boolean }) {
  const guardar = useGuardarTarifaRetencion()
  const [porcentaje, setPorcentaje] = useState<number | null>(tarifa.tarifa)
  const [base, setBase] = useState<number | null>(tarifa.base_min_uvt)
  const [cuentaId, setCuentaId] = useState<number>(tarifa.cuenta_id)

  useEffect(() => {
    setPorcentaje(tarifa.tarifa)
    setBase(tarifa.base_min_uvt)
    setCuentaId(tarifa.cuenta_id)
  }, [tarifa.tarifa, tarifa.base_min_uvt, tarifa.cuenta_id])

  const nombre = `${NOMBRE_CONCEPTO[tarifa.concepto]} · ${NOMBRE_CONDICION[tarifa.condicion]}`
  const cambiado = porcentaje !== tarifa.tarifa || base !== tarifa.base_min_uvt || cuentaId !== tarifa.cuenta_id
  const cuenta = cuentas.find((c) => c.id === tarifa.cuenta_id)
  const basePesos = base !== null && uvt ? base * uvt : null

  const enviar = (confirmado: boolean) => {
    if (!porcentaje || porcentaje <= 0 || porcentaje >= 100) return toast.error('Escribe la tarifa en porcentaje (por ejemplo 2,5).')
    if (confirmado && base === null) return toast.error('Para confirmar, escribe desde cuántas UVT aplica (0 si aplica siempre).')
    guardar.mutate(
      { id: tarifa.id, tarifa: porcentaje, base_min_uvt: base, cuenta_id: cuentaId, confirmado },
      {
        onSuccess: () => toast.success(confirmado ? `Tarifa confirmada: ${nombre}.` : `Tarifa sin confirmar: ${nombre}.`),
        onError: (e) => toast.error(mensajeError(e)),
      },
    )
  }

  if (!edita) {
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{nombre}</span>
          <span className="block text-sm text-muted-foreground">
            {textoPorcentaje(tarifa.tarifa)} · {tarifa.base_min_uvt === null ? 'falta la base' : `desde ${tarifa.base_min_uvt} UVT`}
            {cuenta ? ` · ${cuenta.codigo} ${cuenta.nombre}` : ''}
          </span>
        </span>
        <Estado confirmado={tarifa.confirmado} />
      </li>
    )
  }
  return (
    <li className="flex flex-col gap-2 py-3" aria-label={nombre}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{nombre}</span>
        <Estado confirmado={tarifa.confirmado && !cambiado} />
      </div>
      <div className="grid gap-3 sm:grid-cols-[7rem_9rem_minmax(0,1fr)_auto] sm:items-end">
        <Field>
          <FieldLabel htmlFor={`tarifa-${tarifa.id}`}>Tarifa</FieldLabel>
          <CampoCantidad id={`tarifa-${tarifa.id}`} valor={porcentaje} alCambiar={setPorcentaje} decimales={3} sufijo="%" />
        </Field>
        <Field>
          <FieldLabel htmlFor={`base-${tarifa.id}`}>Desde</FieldLabel>
          <CampoCantidad id={`base-${tarifa.id}`} valor={base} alCambiar={setBase} decimales={2} sufijo="UVT" />
        </Field>
        <Field>
          <FieldLabel htmlFor={`cuenta-tarifa-${tarifa.id}`}>Cuenta</FieldLabel>
          <SelectorCuenta
            id={`cuenta-tarifa-${tarifa.id}`}
            cuentas={cuentas}
            valor={cuentaId}
            alCambiar={(id) => id !== null && setCuentaId(id)}
            clases={[2]}
            etiqueta={`Cuenta de la retención de ${nombre}`}
          />
        </Field>
        <div className="flex gap-2">
          {(cambiado || !tarifa.confirmado) && (
            <Button size="sm" disabled={guardar.isPending} onClick={() => enviar(true)}>
              Confirmar
            </Button>
          )}
          {tarifa.confirmado && !cambiado && (
            <Button size="sm" variant="outline" disabled={guardar.isPending} onClick={() => enviar(false)}>
              Quitar confirmación
            </Button>
          )}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {base === null
          ? 'Falta la base: pregúntale a la contadora desde qué valor aplica.'
          : basePesos !== null
            ? `Hoy aplica a compras desde ${formatoPesos(basePesos)} (sin IVA).`
            : 'Falta la UVT del año para saber desde qué valor aplica.'}
      </p>
    </li>
  )
}

function RutYEfectivo({ ajustes, uvt, edita }: { ajustes: AjustesTributarios; uvt: Uvt | null; edita: boolean }) {
  const guardar = useGuardarAjustesTributarios()
  const [meses, setMeses] = useState<number | null>(ajustes.rut_vigencia_meses)
  const [tope, setTope] = useState<number | null>(ajustes.tope_efectivo_uvt)

  useEffect(() => {
    setMeses(ajustes.rut_vigencia_meses)
    setTope(ajustes.tope_efectivo_uvt)
  }, [ajustes.rut_vigencia_meses, ajustes.tope_efectivo_uvt])

  const cambiado = meses !== ajustes.rut_vigencia_meses || tope !== ajustes.tope_efectivo_uvt
  const enPesos = topeEfectivoEnPesos(tope, uvt?.valor ?? null)

  return (
    <Card>
      <CardHeader>
        <CardTitle>RUT de los proveedores y pagos en efectivo</CardTitle>
        <CardDescription>Dos avisos que ve quien registra compras. Ninguno impide guardar.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="imp-rut-meses">Pedir un RUT nuevo cada</FieldLabel>
            {edita ? (
              <CampoCantidad id="imp-rut-meses" valor={meses} alCambiar={setMeses} decimales={0} sufijo="meses" />
            ) : (
              <p className="text-sm">{ajustes.rut_vigencia_meses} meses</p>
            )}
            <FieldDescription>Al elegir un proveedor con un RUT más viejo, la app avisa.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="imp-tope">Avisar pagos en efectivo de más de</FieldLabel>
            {edita ? (
              <CampoCantidad id="imp-tope" valor={tope} alCambiar={setTope} decimales={2} sufijo="UVT" />
            ) : (
              <p className="text-sm">{ajustes.tope_efectivo_uvt === null ? 'No se revisa' : `${ajustes.tope_efectivo_uvt} UVT`}</p>
            )}
            <FieldDescription>
              {tope === null
                ? 'Vacío: no se revisa.'
                : enPesos === null
                  ? 'Falta la UVT del año para saber cuánto es en pesos.'
                  : `Hoy son ${formatoPesos(enPesos)}${uvt?.confirmado ? '' : ' (se empieza a revisar cuando se confirme la UVT)'}.`}
            </FieldDescription>
          </Field>
        </div>
        {edita && cambiado && (
          <Button
            className="self-start"
            disabled={guardar.isPending || !meses || meses < 1}
            onClick={() =>
              guardar.mutate(
                { rut_vigencia_meses: meses!, tope_efectivo_uvt: tope },
                { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) },
              )
            }
          >
            Guardar
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
