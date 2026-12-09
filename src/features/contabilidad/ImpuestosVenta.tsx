import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoCantidad } from '@/components/CamposNumericos'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { CuentaContable } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import {
  mismaRespuesta,
  NOMBRE_CANAL,
  nombreImpuesto,
  respuestasDe,
  textoPorcentaje,
  textoRespuesta,
  type CanalVenta,
  type IcaMunicipio,
  type ImpuestoVenta,
  type ProductoImpuestos,
  type RespuestaImpuesto,
  type TipoImpuestoVenta,
} from '@/lib/impuestos'
import { useCuentas } from '@/lib/queries/contabilidad'
import {
  useAjustesTributarios,
  useDefinirImpuestoProducto,
  useGuardarIcaMunicipio,
  useGuardarImpuestoVenta,
  useIcaMunicipios,
  useImpuestosPorProducto,
  useImpuestosVenta,
  useMarcarCuentaIca,
} from '@/lib/queries/impuestos'
import { Pastillas } from './Pastillas'
import { SelectorCuenta } from './SelectorCuenta'

const Estado = ({ confirmado }: { confirmado: boolean }) => (
  <Badge variant={confirmado ? 'success' : 'warning'}>{confirmado ? 'Confirmado' : 'Por confirmar'}</Badge>
)

type SiNo = 'si' | 'no' | ''
const SI_NO: readonly (readonly [SiNo, string])[] = [
  ['si', 'Sí'],
  ['no', 'No'],
]
const aSiNo = (v: boolean | null | undefined): SiNo => (v === true ? 'si' : v === false ? 'no' : '')

/**
 * Los impuestos que van dentro del precio de lo que se vende y qué productos
 * los llevan. Nada cambia en las ventas hasta que alguien confirma un impuesto
 * y responde «Sí» en un producto.
 */
export function ImpuestosDeVenta({ edita }: { edita: boolean }) {
  const impuestos = useImpuestosVenta()
  const porProducto = useImpuestosPorProducto()
  const cuentas = useCuentas()

  if (impuestos.isPending || porProducto.isPending || cuentas.isPending) return <ListaCargando />
  const fallo = [impuestos, porProducto, cuentas].find((q) => q.isError)
  if (fallo) return <ErrorCarga error={fallo.error} alReintentar={() => fallo.refetch()} />
  if (!impuestos.data || !porProducto.data || !cuentas.data) return null

  return (
    <>
      <p className="text-sm text-muted-foreground">
        El precio que cobras ya incluye el impuesto: el cliente paga lo mismo y la contabilidad separa la parte que es del impuesto. Nada cambia
        en las ventas hasta que confirmes un impuesto y digas qué productos lo llevan.
      </p>

      <Card>
        <CardHeader>
          <CardTitle>Impuestos de lo que vendes</CardTitle>
          <CardDescription>
            Vienen cargados «por confirmar». Pregúntale a quien lleva la contabilidad la tarifa de cada uno antes de confirmarlo.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ul className="divide-y divide-border" aria-label="Impuestos de venta">
            {impuestos.data.map((i) => (
              <FilaImpuesto key={i.id} impuesto={i} cuentas={cuentas.data} enUso={porProducto.data.en_uso.includes(i.id)} edita={edita} />
            ))}
          </ul>
          {edita && <ImpuestoNuevo cuentas={cuentas.data} />}
        </CardContent>
      </Card>

      <PorProducto impuestos={impuestos.data.filter((i) => i.activo)} productos={porProducto.data.productos} hoy={porProducto.data.hoy} edita={edita} />
    </>
  )
}

function FilaImpuesto({ impuesto, cuentas, enUso, edita }: { impuesto: ImpuestoVenta; cuentas: CuentaContable[]; enUso: boolean; edita: boolean }) {
  const guardar = useGuardarImpuestoVenta()
  const [tarifa, setTarifa] = useState<number | null>(impuesto.tarifa)
  const [cuentaId, setCuentaId] = useState<number>(impuesto.cuenta_id)
  const [enBase, setEnBase] = useState<boolean | null>(impuesto.suma_a_base_iva)

  useEffect(() => {
    setTarifa(impuesto.tarifa)
    setCuentaId(impuesto.cuenta_id)
    setEnBase(impuesto.suma_a_base_iva)
  }, [impuesto.tarifa, impuesto.cuenta_id, impuesto.suma_a_base_iva])

  const nombre = nombreImpuesto(impuesto)
  const cuenta = cuentas.find((c) => c.id === impuesto.cuenta_id)
  const cambiado = tarifa !== impuesto.tarifa || cuentaId !== impuesto.cuenta_id || enBase !== impuesto.suma_a_base_iva
  // Lo que ya llevan los productos no se cambia; solo se puede completar lo que faltaba.
  const fijo = enUso
  const puedeResponderBase = impuesto.tipo === 'otro' && (!enUso || impuesto.suma_a_base_iva === null)

  const enviar = (datos: Partial<Omit<ImpuestoVenta, 'id'>>, mensaje: string) =>
    guardar.mutate({ id: impuesto.id, datos }, { onSuccess: () => toast.success(mensaje), onError: (e) => toast.error(mensajeError(e)) })

  const confirmar = () => {
    if (!tarifa || tarifa <= 0 || tarifa >= 100) return toast.error('Escribe la tarifa en porcentaje (por ejemplo 19).')
    enviar(
      { tarifa, cuenta_id: cuentaId, ...(impuesto.tipo === 'otro' ? { suma_a_base_iva: enBase } : {}), confirmado: true },
      `Confirmado: ${impuesto.nombre}.`,
    )
  }

  const resumen = (
    <span className="block text-sm text-muted-foreground">
      {textoPorcentaje(impuesto.tarifa)}
      {cuenta ? ` · ${cuenta.codigo} ${cuenta.nombre}` : ''}
      {impuesto.tipo === 'otro' &&
        ` · ${impuesto.suma_a_base_iva === null ? 'falta decir si hace parte de la base del IVA' : impuesto.suma_a_base_iva ? 'hace parte de la base del IVA' : 'no hace parte de la base del IVA'}`}
    </span>
  )

  return (
    <li className="flex flex-col gap-2 py-3" aria-label={impuesto.nombre}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{impuesto.nombre}</span>
        <Estado confirmado={impuesto.confirmado && !cambiado} />
        {!impuesto.activo && <Badge variant="neutral">Desactivado</Badge>}
        {enUso && <Badge variant="neutral">Lo llevan productos</Badge>}
      </div>
      {!edita || fijo ? (
        resumen
      ) : (
        <div className="grid gap-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-end">
          <Field>
            <FieldLabel htmlFor={`imp-tarifa-${impuesto.id}`}>Tarifa</FieldLabel>
            <CampoCantidad id={`imp-tarifa-${impuesto.id}`} valor={tarifa} alCambiar={setTarifa} decimales={3} sufijo="%" />
          </Field>
          <Field>
            <FieldLabel htmlFor={`imp-cuenta-${impuesto.id}`}>Cuenta</FieldLabel>
            <SelectorCuenta
              id={`imp-cuenta-${impuesto.id}`}
              cuentas={cuentas}
              valor={cuentaId}
              alCambiar={(id) => id !== null && setCuentaId(id)}
              clases={[2]}
              etiqueta={`Cuenta de ${impuesto.nombre}`}
            />
          </Field>
        </div>
      )}
      {edita && puedeResponderBase && (
        <Field>
          <FieldLabel>¿Hace parte de la base del IVA?</FieldLabel>
          <Pastillas
            envuelve
            etiqueta={`¿${impuesto.nombre} hace parte de la base del IVA?`}
            opciones={[
              ['si', 'Sí'],
              ['no', 'No'],
              ['', 'No sé todavía'],
            ]}
            valor={aSiNo(enBase)}
            alCambiar={(v) => setEnBase(v === '' ? null : v === 'si')}
          />
          <FieldDescription>
            Solo importa si un producto lleva este impuesto y también IVA: mientras no se sepa, no se pueden juntar los dos en un producto.
          </FieldDescription>
        </Field>
      )}
      {edita && fijo && (
        <p className="text-sm text-muted-foreground">
          Su tarifa y su cuenta ya no se cambian. Si la tarifa cambia, agrega otro impuesto y asígnalo a los productos desde la fecha del cambio.
        </p>
      )}
      {edita && (
        <div className="flex flex-wrap gap-2">
          {(cambiado || !impuesto.confirmado) && (
            <Button size="sm" disabled={guardar.isPending} onClick={confirmar} aria-label={`Confirmar ${nombre}`}>
              {impuesto.confirmado ? 'Guardar' : 'Confirmar'}
            </Button>
          )}
          {impuesto.confirmado && !cambiado && !enUso && (
            <Button size="sm" variant="outline" disabled={guardar.isPending} onClick={() => enviar({ confirmado: false }, `Sin confirmar: ${impuesto.nombre}.`)}>
              Quitar confirmación
            </Button>
          )}
          {!cambiado && (
            <Button
              size="sm"
              variant="outline"
              disabled={guardar.isPending}
              onClick={() => enviar({ activo: !impuesto.activo }, impuesto.activo ? `Desactivado: ${impuesto.nombre}.` : `Activado: ${impuesto.nombre}.`)}
            >
              {impuesto.activo ? 'Desactivar' : 'Activar'}
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

function ImpuestoNuevo({ cuentas }: { cuentas: CuentaContable[] }) {
  const guardar = useGuardarImpuestoVenta()
  const [abierto, setAbierto] = useState(false)
  const [nombre, setNombre] = useState('')
  const [tipo, setTipo] = useState<TipoImpuestoVenta>('otro')
  const [tarifa, setTarifa] = useState<number | null>(null)
  const [cuentaId, setCuentaId] = useState<number | null>(null)

  if (!abierto) {
    return (
      <Button variant="outline" className="self-start" onClick={() => setAbierto(true)}>
        <Plus data-icon="inline-start" />
        Agregar otro impuesto
      </Button>
    )
  }
  return (
    <form
      className="flex flex-col gap-3 border-t border-border pt-3"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (!nombre.trim()) return toast.error('Escribe el nombre del impuesto.')
        if (!tarifa || tarifa <= 0 || tarifa >= 100) return toast.error('Escribe la tarifa en porcentaje (por ejemplo 8).')
        if (cuentaId === null) return toast.error('Elige la cuenta a la que va el impuesto.')
        guardar.mutate(
          { id: null, datos: { nombre: nombre.trim(), tipo, tarifa, cuenta_id: cuentaId } },
          {
            onSuccess: () => {
              toast.success('Impuesto agregado. Confírmalo cuando tengas la tarifa segura.')
              setAbierto(false)
              setNombre('')
              setTarifa(null)
              setCuentaId(null)
            },
            onError: (e) => toast.error(mensajeError(e)),
          },
        )
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <Field>
          <FieldLabel htmlFor="imp-nuevo-nombre">Nombre</FieldLabel>
          <Input id="imp-nuevo-nombre" value={nombre} onChange={(ev) => setNombre(ev.target.value)} placeholder="Impuesto al consumo" />
        </Field>
        <Field>
          <FieldLabel htmlFor="imp-nuevo-tarifa">Tarifa</FieldLabel>
          <CampoCantidad id="imp-nuevo-tarifa" valor={tarifa} alCambiar={setTarifa} decimales={3} sufijo="%" />
        </Field>
      </div>
      <Field>
        <FieldLabel>¿Qué clase de impuesto es?</FieldLabel>
        <Pastillas
          envuelve
          etiqueta="Clase de impuesto"
          opciones={[
            ['iva', 'IVA (otra tarifa)'],
            ['otro', 'Otro impuesto'],
          ]}
          valor={tipo}
          alCambiar={setTipo}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="imp-nuevo-cuenta">Cuenta</FieldLabel>
        <SelectorCuenta id="imp-nuevo-cuenta" cuentas={cuentas} valor={cuentaId} alCambiar={setCuentaId} clases={[2]} etiqueta="Cuenta del impuesto" />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={guardar.isPending}>
          Agregar impuesto
        </Button>
        <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}

function PorProducto({ impuestos, productos, hoy, edita }: { impuestos: ImpuestoVenta[]; productos: ProductoImpuestos[]; hoy: string; edita: boolean }) {
  const definir = useDefinirImpuestoProducto()
  const [desde, setDesde] = useState(hoy)
  // En venta, o que alguna vez respondieron.
  const visibles = productos.filter((p) => p.activo || p.respuestas.length > 0)

  const responder = (productoIds: number[], impuesto: ImpuestoVenta, canales: CanalVenta[], aplica: boolean) => {
    if (!desde) return toast.error('Escribe desde qué fecha.')
    definir.mutate(
      { productoIds, impuestoId: impuesto.id, canales, desde, aplica },
      {
        onSuccess: ({ ventasYaContabilizadas: n }) => {
          toast.success('Guardado.')
          if (n > 0) {
            toast.info(
              n === 1
                ? 'Una venta ya contabilizada desde esa fecha no cambia sola.'
                : `${n} ventas ya contabilizadas desde esa fecha no cambian solas.`,
            )
          }
        },
        onError: (e) => toast.error(mensajeError(e)),
      },
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Qué impuesto lleva cada producto</CardTitle>
        <CardDescription>
          Responde «Sí» o «No» cuando lo sepas. Mientras un producto esté sin definir, sus ventas se contabilizan sin ese impuesto.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {edita && (
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="imp-desde">La respuesta rige desde</FieldLabel>
            <Input id="imp-desde" type="date" value={desde} onChange={(ev) => setDesde(ev.target.value)} />
            <FieldDescription>Las ventas anteriores a esa fecha no cambian.</FieldDescription>
          </Field>
        )}
        {impuestos.length === 0 && <p className="text-sm text-muted-foreground">No hay impuestos de venta activos.</p>}
        {impuestos.map((i) => (
          <section key={i.id} className="flex flex-col gap-2" aria-label={`Productos y ${i.nombre}`}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium">{nombreImpuesto(i)}</h3>
              <Estado confirmado={i.confirmado} />
              {edita && visibles.length > 1 && (
                <span className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={definir.isPending || !i.confirmado}
                    onClick={() => responder(visibles.filter((p) => p.activo).map((p) => p.id), i, ['pedido', 'feria'], true)}
                  >
                    Todos sí
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={definir.isPending}
                    onClick={() => responder(visibles.filter((p) => p.activo).map((p) => p.id), i, ['pedido', 'feria'], false)}
                  >
                    Todos no
                  </Button>
                </span>
              )}
            </div>
            {edita && !i.confirmado && (
              <p className="text-sm text-muted-foreground">Para responder «Sí» confirma primero su tarifa arriba. «No» se puede responder ya.</p>
            )}
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {visibles.map((p) => (
                <FilaProducto
                  key={`${p.id}-${mismaRespuesta(p, i.id)}`}
                  producto={p}
                  impuesto={i}
                  hoy={hoy}
                  edita={edita}
                  ocupado={definir.isPending}
                  alResponder={(canales, aplica) => responder([p.id], i, canales, aplica)}
                />
              ))}
            </ul>
          </section>
        ))}
      </CardContent>
    </Card>
  )
}

function FilaProducto({
  producto,
  impuesto,
  hoy,
  edita,
  ocupado,
  alResponder,
}: {
  producto: ProductoImpuestos
  impuesto: ImpuestoVenta
  hoy: string
  edita: boolean
  ocupado: boolean
  alResponder: (canales: CanalVenta[], aplica: boolean) => void
}) {
  const r = respuestasDe(producto, impuesto.id)
  const igual = mismaRespuesta(producto, impuesto.id)
  const [porCanal, setPorCanal] = useState(!igual)
  const sinDefinir = !r.pedido || !r.feria

  const grupo = (etiqueta: string, respuesta: RespuestaImpuesto | null, canales: CanalVenta[]) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Pastillas
        envuelve
        etiqueta={etiqueta}
        opciones={SI_NO}
        valor={aSiNo(respuesta?.aplica)}
        alCambiar={(v) => {
          if (ocupado || v === '') return
          if (v === 'si' && !impuesto.confirmado) return toast.error(`Antes de responder «Sí», confirma la tarifa de ${impuesto.nombre}.`)
          alResponder(canales, v === 'si')
        }}
      />
      <span className="text-sm text-muted-foreground">{textoRespuesta(respuesta, hoy)}</span>
    </div>
  )

  return (
    <li className="flex flex-col gap-2 px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{producto.nombre}</span>
        {sinDefinir && <Badge variant="warning">Sin definir</Badge>}
        {!producto.activo && <Badge variant="neutral">Ya no se vende</Badge>}
      </div>
      {!edita ? (
        <p className="text-sm text-muted-foreground">
          {igual
            ? textoRespuesta(r.pedido, hoy)
            : `${NOMBRE_CANAL.pedido}: ${textoRespuesta(r.pedido, hoy)} · ${NOMBRE_CANAL.feria}: ${textoRespuesta(r.feria, hoy)}`}
        </p>
      ) : porCanal ? (
        <>
          {(['pedido', 'feria'] as const).map((canal) => (
            <div key={canal} className="flex flex-col gap-1">
              <span className="text-sm">{NOMBRE_CANAL[canal]}</span>
              {grupo(`¿${producto.nombre} lleva ${impuesto.nombre} ${NOMBRE_CANAL[canal].toLowerCase()}?`, r[canal], [canal])}
            </div>
          ))}
          {igual && (
            <Button size="sm" variant="ghost" className="self-start" onClick={() => setPorCanal(false)}>
              Es igual en pedidos y en ferias
            </Button>
          )}
        </>
      ) : (
        <>
          {grupo(`¿${producto.nombre} lleva ${impuesto.nombre}?`, r.pedido, ['pedido', 'feria'])}
          <Button size="sm" variant="ghost" className="self-start" onClick={() => setPorCanal(true)}>
            Es distinto en ferias
          </Button>
        </>
      )}
    </li>
  )
}

/* ------------------------------------ ICA ------------------------------------ */

/** En qué municipios se declara el ICA y qué ingresos entran a su base. Solo alimenta el informe. */
export function IcaMunicipios({ edita }: { edita: boolean }) {
  const municipios = useIcaMunicipios()
  const cuentas = useCuentas()
  const ajustes = useAjustesTributarios()

  if (municipios.isPending || cuentas.isPending) return <ListaCargando />
  const fallo = [municipios, cuentas].find((q) => q.isError)
  if (fallo) return <ErrorCarga error={fallo.error} alReintentar={() => fallo.refetch()} />
  if (!municipios.data || !cuentas.data) return null
  const ingresos = cuentas.data.filter((c) => c.clase === 4 && c.acepta_movimiento && c.activo)

  return (
    <>
      <p className="text-sm text-muted-foreground">
        El ICA (industria y comercio) se le paga a cada municipio. Aquí solo se dice dónde se declara y sobre qué: el valor se ve en Libros ›
        Impuestos y no se contabiliza solo.
      </p>
      {ajustes.data?.regimen_empresa === 'simple' && (
        <Alert>
          <AlertDescription>
            La empresa está en el régimen SIMPLE: el ICA se paga dentro del SIMPLE. Revisa con quien lleva la contabilidad cómo usar estas cifras.
          </AlertDescription>
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>ICA por municipio</CardTitle>
          <CardDescription>
            Los ingresos se declaran en un solo municipio; en los demás se declara sin base. Las tarifas vienen «por confirmar»: revísalas contra
            el acuerdo de cada municipio.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ul className="divide-y divide-border" aria-label="Municipios del ICA">
            {municipios.data.map((m) => (
              <FilaMunicipio key={m.id} municipio={m} edita={edita} />
            ))}
          </ul>
          {edita && <MunicipioNuevo />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Qué ingresos entran a la base del ICA</CardTitle>
          <CardDescription>
            Marca cada cuenta de ingresos. Las que estén «por definir» no suman y el informe avisa cuánto queda por fuera.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border" aria-label="Cuentas de ingresos para el ICA">
            {ingresos.map((c) => (
              <FilaCuentaIca key={c.id} cuenta={c} edita={edita} />
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  )
}

const NOMBRE_BASE: Record<IcaMunicipio['base'], string> = { ingresos: 'Sobre los ingresos', cero: 'Sin base (en cero)' }

function FilaMunicipio({ municipio: m, edita }: { municipio: IcaMunicipio; edita: boolean }) {
  const guardar = useGuardarIcaMunicipio()
  const [base, setBase] = useState(m.base)
  const [tarifa, setTarifa] = useState<number | null>(m.tarifa_por_mil)

  useEffect(() => {
    setBase(m.base)
    setTarifa(m.tarifa_por_mil)
  }, [m.base, m.tarifa_por_mil])

  const nombre = `${m.municipio} (${m.departamento})`
  const cambiado = base !== m.base || (base === 'ingresos' && tarifa !== m.tarifa_por_mil)
  const enviar = (datos: Partial<Omit<IcaMunicipio, 'id'>>, mensaje: string) =>
    guardar.mutate({ id: m.id, datos }, { onSuccess: () => toast.success(mensaje), onError: (e) => toast.error(mensajeError(e)) })

  return (
    <li className="flex flex-col gap-2 py-3" aria-label={nombre}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{nombre}</span>
        <Estado confirmado={m.confirmado && !cambiado} />
        {!m.activo && <Badge variant="neutral">Desactivado</Badge>}
      </div>
      {!edita ? (
        <p className="text-sm text-muted-foreground">
          {NOMBRE_BASE[m.base]}
          {m.base === 'ingresos' && (m.tarifa_por_mil === null ? ' · falta la tarifa' : ` · ${m.tarifa_por_mil} por mil`)}
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <Pastillas
            envuelve
            etiqueta={`Sobre qué se declara en ${m.municipio}`}
            opciones={(Object.keys(NOMBRE_BASE) as IcaMunicipio['base'][]).map((k) => [k, NOMBRE_BASE[k]] as const)}
            valor={base}
            alCambiar={setBase}
          />
          {base === 'ingresos' && (
            <Field className="w-36">
              <FieldLabel htmlFor={`ica-tarifa-${m.id}`}>Tarifa</FieldLabel>
              <CampoCantidad id={`ica-tarifa-${m.id}`} valor={tarifa} alCambiar={setTarifa} decimales={3} sufijo="por mil" />
            </Field>
          )}
        </div>
      )}
      {m.nota && <p className="text-sm text-muted-foreground">{m.nota}</p>}
      {edita && (
        <div className="flex flex-wrap gap-2">
          {(cambiado || !m.confirmado) && (
            <Button
              size="sm"
              disabled={guardar.isPending}
              aria-label={`Confirmar ${m.municipio}`}
              onClick={() => {
                if (base === 'ingresos' && tarifa === null) return toast.error('Para confirmar escribe la tarifa por mil.')
                enviar({ base, tarifa_por_mil: base === 'ingresos' ? tarifa : null, confirmado: true }, `Confirmado: ${m.municipio}.`)
              }}
            >
              Confirmar
            </Button>
          )}
          {m.confirmado && !cambiado && (
            <Button size="sm" variant="outline" disabled={guardar.isPending} onClick={() => enviar({ confirmado: false }, `Sin confirmar: ${m.municipio}.`)}>
              Quitar confirmación
            </Button>
          )}
          {!cambiado && (
            <Button
              size="sm"
              variant="outline"
              disabled={guardar.isPending}
              onClick={() => enviar({ activo: !m.activo }, m.activo ? `Desactivado: ${m.municipio}.` : `Activado: ${m.municipio}.`)}
            >
              {m.activo ? 'Desactivar' : 'Activar'}
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

function MunicipioNuevo() {
  const guardar = useGuardarIcaMunicipio()
  const [abierto, setAbierto] = useState(false)
  const [municipio, setMunicipio] = useState('')
  const [departamento, setDepartamento] = useState('')

  if (!abierto) {
    return (
      <Button variant="outline" className="self-start" onClick={() => setAbierto(true)}>
        <Plus data-icon="inline-start" />
        Agregar municipio
      </Button>
    )
  }
  return (
    <form
      className="flex flex-col gap-3 border-t border-border pt-3"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (!municipio.trim() || !departamento.trim()) return toast.error('Escribe el municipio y el departamento.')
        guardar.mutate(
          { id: null, datos: { municipio: municipio.trim(), departamento: departamento.trim(), base: 'cero' } },
          {
            onSuccess: () => {
              toast.success('Municipio agregado, sin base. Confírmalo cuando lo revises.')
              setAbierto(false)
              setMunicipio('')
              setDepartamento('')
            },
            onError: (e) => toast.error(mensajeError(e)),
          },
        )
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="ica-nuevo-municipio">Municipio</FieldLabel>
          <Input id="ica-nuevo-municipio" value={municipio} onChange={(ev) => setMunicipio(ev.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="ica-nuevo-departamento">Departamento</FieldLabel>
          <Input id="ica-nuevo-departamento" value={departamento} onChange={(ev) => setDepartamento(ev.target.value)} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={guardar.isPending}>
          Agregar municipio
        </Button>
        <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}

function FilaCuentaIca({ cuenta, edita }: { cuenta: CuentaContable; edita: boolean }) {
  const marcar = useMarcarCuentaIca()
  const suma = cuenta.suma_ica ?? null
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          {cuenta.codigo} {cuenta.nombre}
        </span>
        {!edita && <span className="block text-sm text-muted-foreground">{suma === null ? 'Por definir' : suma ? 'Suma' : 'No suma'}</span>}
      </span>
      {suma === null && <Badge variant="warning">Por definir</Badge>}
      {edita && (
        <Pastillas
          envuelve
          etiqueta={`¿${cuenta.nombre} entra a la base del ICA?`}
          opciones={[
            ['si', 'Suma'],
            ['no', 'No suma'],
          ]}
          valor={aSiNo(suma)}
          alCambiar={(v) => {
            if (marcar.isPending || v === '' || v === aSiNo(suma)) return
            marcar.mutate(
              { cuentaId: cuenta.id, suma: v === 'si' },
              { onSuccess: () => toast.success('Guardado.'), onError: (e) => toast.error(mensajeError(e)) },
            )
          }}
        />
      )}
    </li>
  )
}
