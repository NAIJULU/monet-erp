import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { CampoComprobante } from '@/components/CampoComprobante'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { SelectorBuscable } from '@/components/SelectorBuscable'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Pastillas } from '@/features/contabilidad/Pastillas'
import { usePerfil } from '@/lib/auth'
import {
  NOMBRE_SOPORTE,
  TIPOS_SOPORTE,
  cambioDePrecio,
  lineaDesdeItem,
  precioEnUnidad,
  precioPorUnidad,
  textoPrecio,
  totalLineas,
  unidadDePrecio,
  validarCompra,
  type ComoPago,
  type ItemProveedor,
  type LineaBorrador,
  type TipoSoporte,
} from '@/lib/compras'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoPesos, hoyBogota } from '@/lib/formato'
import { aPagarProveedor, avisosProveedor, textoAviso, textoAvisoProveedor, type ImpuestosCompra } from '@/lib/impuestos'
import { unidadesCompatibles } from '@/lib/inventario'
import { tienePermiso } from '@/lib/permisos'
import {
  opcionesImpuestosCompra,
  useCompra,
  useImpuestosCompra,
  useInsumosCompra,
  useItemsProveedor,
  useProveedores,
  useRegistrarCompra,
  useUltimosPrecios,
  type InsumoCompra,
} from '@/lib/queries/compras'
import { useCategorias, useMetodosPago } from '@/lib/queries/finanzas'
import { useAjustesTributarios } from '@/lib/queries/impuestos'
import type { Unidad } from '@/lib/tipos'
import { NOMBRE_UNIDAD, UNIDADES, convertir } from '@/lib/unidades'
import { useQuieto } from '@/lib/useQuieto'
import { AvisoSaldoPago } from '@/features/tesoreria/AvisoSaldoPago'
import { AvisosCompra } from './AvisosCompra'
import { FormularioInsumoRapido } from './FormularioInsumoRapido'
import { FormularioProveedor } from './FormularioProveedor'
import { TarjetaRetencion } from './TarjetaRetencion'

const TITULO_LINEA = { insumo: 'Ingrediente o empaque', gasto: 'Otro gasto', activo: 'Equipo' } as const

const nuevaLinea = (destino: LineaBorrador['destino']): LineaBorrador => ({
  clave: crypto.randomUUID(),
  destino,
  insumo_id: null,
  categoria_id: null,
  descripcion: '',
  cantidad: null,
  unidad: null,
  valor: null,
})

/** La unidad en la que se muestra el precio de una línea: por kilo, por litro o por unidad. */
function unidadPrecioDe(insumo: InsumoCompra | undefined, unidad: Unidad | null): Unidad | null {
  const base = insumo?.unidad_base ?? unidad
  return base ? unidadDePrecio(base) : null
}

/** Una compra completa en una sola captura: proveedor, lo comprado, soporte y pago. */
export function NuevaCompra() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const perfil = usePerfil()
  const baseId = params.get('base') ? Number(params.get('base')) : null

  const proveedores = useProveedores()
  const insumos = useInsumosCompra()
  const categorias = useCategorias()
  const metodos = useMetodosPago()
  const precios = useUltimosPrecios()
  const base = useCompra(baseId)
  const registrar = useRegistrarCompra()
  const ajustesTributarios = useAjustesTributarios()
  const qc = useQueryClient()

  const [terceroId, setTerceroId] = useState<number | null>(null)
  const [fecha, setFecha] = useState(hoyBogota())
  const [tipoSoporte, setTipoSoporte] = useState<TipoSoporte>('factura_electronica')
  const [numeroSoporte, setNumeroSoporte] = useState('')
  const [nota, setNota] = useState('')
  const [lineas, setLineas] = useState<LineaBorrador[]>(() => [nuevaLinea('insumo')])
  const [comoPago, setComoPago] = useState<ComoPago>('toda')
  const [valorPagado, setValorPagado] = useState<number | null>(null)
  const [metodoId, setMetodoId] = useState<number | null>(null)
  const [archivo, setArchivo] = useState<File | null>(null)
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null)
  const [falta, setFalta] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [uuid] = useState(() => crypto.randomUUID())
  const [proveedorNuevo, setProveedorNuevo] = useState<string | null>(null)
  const [insumoNuevo, setInsumoNuevo] = useState<{ clave: string; nombre: string } | null>(null)
  const [iva, setIva] = useState<number | null>(null)
  const [descontada, setDescontada] = useState<boolean | null>(null)
  const [completandoProveedor, setCompletandoProveedor] = useState(false)
  // Lo que la base calculó en el último «Revisar»: con eso se confirma y se guarda.
  const [revisados, setRevisados] = useState<ImpuestosCompra | null>(null)
  const [revisando, setRevisando] = useState(false)

  const itemsProveedor = useItemsProveedor(terceroId)

  // "Usar como base": se copian el proveedor y lo comprado; los valores se escriben de nuevo.
  const copiada = useRef(false)
  useEffect(() => {
    if (copiada.current || !base.data) return
    copiada.current = true
    setTerceroId(base.data.tercero_id)
    setTipoSoporte(base.data.tipo_soporte)
    setLineas(
      base.data.lineas.map((l) => ({
        clave: crypto.randomUUID(),
        destino: l.destino,
        insumo_id: l.insumo_id,
        categoria_id: l.categoria_id,
        descripcion: l.descripcion ?? '',
        cantidad: l.cantidad,
        unidad: l.unidad,
        valor: null,
      })),
    )
  }, [base.data])

  const metodosActivos = useMemo(() => (metodos.data ?? []).filter((m) => m.activo), [metodos.data])
  useEffect(() => {
    if (metodoId === null && metodosActivos.length > 0) setMetodoId(metodosActivos[0].id)
  }, [metodoId, metodosActivos])

  const categoriasGasto = useMemo(
    () => (categorias.data ?? []).filter((c) => c.tipo === 'gasto' && c.activo && c.uso === 'libre'),
    [categorias.data],
  )
  const insumoDe = (id: number | null) => insumos.data?.find((i) => i.id === id)
  const proveedor = proveedores.data?.find((p) => p.id === terceroId)
  const total = totalLineas(lineas)

  // La retención y los avisos los calcula la base con lo que se lleva escrito.
  const datosImpuestos = useMemo(() => {
    const conValor = lineas
      .filter((l) => (l.valor ?? 0) > 0)
      .map((l) => ({ destino: l.destino, categoria_id: l.categoria_id, valor: l.valor }))
    if (terceroId === null || conValor.length === 0) return null
    return { tercero_id: terceroId, fecha, tipo_soporte: tipoSoporte, iva: iva ?? 0, lineas: conValor }
  }, [terceroId, fecha, tipoSoporte, iva, lineas])
  const datosQuietos = useQuieto(datosImpuestos, 500)
  const impuestosAhora = useImpuestosCompra(datosQuietos)
  // Se conserva el último cálculo mientras llega el siguiente, para que el aviso no parpadee.
  const [impuestos, setImpuestos] = useState<ImpuestosCompra | null>(null)
  useEffect(() => {
    if (datosQuietos === null || impuestosAhora.isError) setImpuestos(null)
    else if (impuestosAhora.data) setImpuestos(impuestosAhora.data)
  }, [datosQuietos, impuestosAhora.data, impuestosAhora.isError])
  const retencion = impuestos?.retencion ?? 0
  const aPagar = aPagarProveedor(total, retencion, descontada === true)

  const cambiarLinea = (clave: string, cambio: Partial<LineaBorrador>) =>
    setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)))

  const elegirInsumo = (clave: string, id: number, lista = insumos.data) => {
    const insumo = lista?.find((i) => i.id === id)
    cambiarLinea(clave, { insumo_id: id, unidad: insumo?.unidad_base ? unidadDePrecio(insumo.unidad_base) : null })
  }

  const agregarItem = (item: ItemProveedor) =>
    setLineas((ls) => {
      const linea = lineaDesdeItem(item, crypto.randomUUID())
      // Si solo está la línea vacía del principio, se reemplaza.
      const vacia = ls.length === 1 && ls[0].insumo_id === null && ls[0].categoria_id === null && ls[0].valor === null
      return vacia ? [linea] : [...ls, linea]
    })

  const borrador = (retencionSugerida: number) => ({
    iva,
    retencion: retencionSugerida,
    retencionDescontada: descontada,
    tercero_id: terceroId,
    fecha,
    tipo_soporte: tipoSoporte,
    numero_soporte: numeroSoporte.trim(),
    nota: nota.trim(),
    lineas,
    comoPago,
    valorPagado,
    metodo_pago_id: metodoId,
  })

  const revisar = async (ev: React.FormEvent) => {
    ev.preventDefault()
    const previa = validarCompra(borrador(0))
    if (!previa.ok) return setFalta(previa.mensaje)
    // Se le pregunta a la base con lo que hay escrito ahora mismo. Si no responde,
    // la compra se puede guardar igual: al registrarla la base vuelve a calcular.
    let calculo: ImpuestosCompra | null = null
    if (datosImpuestos) {
      setRevisando(true)
      try {
        calculo = await qc.fetchQuery(opcionesImpuestosCompra(datosImpuestos))
      } catch {
        calculo = null
      } finally {
        setRevisando(false)
      }
    }
    setImpuestos(calculo)
    setRevisados(calculo)
    const r = validarCompra(borrador(calculo?.retencion ?? 0))
    if (!r.ok) return setFalta(r.mensaje)
    setFalta(null)
    registrar.reset()
    setConfirmando(true)
  }

  const guardar = () => {
    const r = validarCompra(borrador(revisados?.retencion ?? 0))
    if (!r.ok) return
    registrar.mutate(
      { datos: r.datos, pago: r.pago, clientUuid: uuid, archivo },
      {
        onSuccess: (res) => {
          const texto =
            res.saldo > 0
              ? `Compra guardada. Quedan por pagar ${formatoPesos(res.saldo)} a ${proveedor?.nombre ?? 'el proveedor'}.`
              : `Compra guardada y pagada: ${formatoPesos(res.total)}.`
          if (res.soporteFallido) {
            toast.warning(`${texto} La foto del soporte NO se pudo subir: adjúntala de nuevo desde la compra.`, { duration: 12000 })
          } else {
            toast.success(texto)
          }
          setConfirmando(false)
          navigate(`/compras/${res.compra_id}`, { replace: true })
        },
      },
    )
  }

  if (!tienePermiso(perfil.data, 'compras')) {
    return (
      <Alert>
        <AlertDescription>
          Puedes consultar las compras, pero no registrarlas. <Link to="/compras" className="font-medium underline">Volver a Compras</Link>
        </AlertDescription>
      </Alert>
    )
  }
  if (proveedores.isPending || insumos.isPending || categorias.isPending || metodos.isPending || (baseId !== null && base.isPending)) {
    return <ListaCargando />
  }
  const fallo = [proveedores, insumos, categorias, metodos].find((q) => q.isError)
  if (fallo) return <ErrorCarga error={fallo.error} alReintentar={() => fallo.refetch()} />

  const sugeridos = (itemsProveedor.data ?? []).filter(
    (it) => !lineas.some((l) => l.destino === it.destino && l.insumo_id === it.insumo_id && l.categoria_id === it.categoria_id),
  )
  const pagoRevisado = validarCompra(borrador(revisados?.retencion ?? 0))
  const retencionRevisada = revisados?.retencion ?? 0
  const mesesRut = ajustesTributarios.data?.rut_vigencia_meses ?? 12
  const avisosDelProveedor = proveedor ? avisosProveedor(proveedor, mesesRut) : []

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link to="/compras">
          <ArrowLeft data-icon="inline-start" />
          Compras
        </Link>
      </Button>
      <EncabezadoPagina titulo="Registrar compra" descripcion="Lo comprado entra al inventario y queda anotado lo que se pagó o se debe." />

      <form onSubmit={revisar} noValidate className="flex max-w-3xl flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">¿A quién le compraste?</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="compra-proveedor">Proveedor</FieldLabel>
                <SelectorBuscable
                  id="compra-proveedor"
                  opciones={(proveedores.data ?? []).map((p) => ({ valor: String(p.id), texto: p.nombre, detalle: p.numero_documento }))}
                  valor={terceroId === null ? null : String(terceroId)}
                  alCambiar={(v) => setTerceroId(Number(v))}
                  marcador="Elige o escribe el nombre"
                  etiquetaBuscar="Buscar proveedor"
                  alCrear={setProveedorNuevo}
                />
              </Field>
              {proveedor && avisosDelProveedor.length > 0 && (
                <Alert>
                  <AlertDescription>
                    <ul className="flex list-disc flex-col gap-1 pl-4" aria-label="Avisos del proveedor">
                      {avisosDelProveedor.map((a) => (
                        <li key={a}>{textoAvisoProveedor(a, proveedor, mesesRut)}</li>
                      ))}
                    </ul>
                    <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setCompletandoProveedor(true)}>
                      Completar datos de {proveedor.nombre}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              <div className="grid gap-4 sm:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="compra-fecha">Fecha</FieldLabel>
                  <Input id="compra-fecha" type="date" max={hoyBogota()} value={fecha} onChange={(ev) => setFecha(ev.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="compra-soporte">¿Qué te dieron?</FieldLabel>
                  <Select value={tipoSoporte} onValueChange={(v) => setTipoSoporte(v as TipoSoporte)}>
                    <SelectTrigger id="compra-soporte" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TIPOS_SOPORTE.map((t) => (
                        <SelectItem key={t} value={t}>
                          {NOMBRE_SOPORTE[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="compra-numero">Número (opcional)</FieldLabel>
                  <Input id="compra-numero" value={numeroSoporte} maxLength={60} onChange={(ev) => setNumeroSoporte(ev.target.value)} />
                </Field>
              </div>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">¿Qué compraste?</CardTitle>
            <CardDescription>Escribe lo que pagaste por cada cosa, con el IVA incluido.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {sugeridos.length > 0 && (
              <div className="rounded-xl border border-border bg-secondary/40 p-3">
                <p className="mb-2 text-sm font-medium">Lo que le has comprado a {proveedor?.nombre}</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Comprado antes a este proveedor">
                  {sugeridos.map((it) => {
                    const u = it.unidad_base ? unidadDePrecio(it.unidad_base) : null
                    const precio = textoPrecio(precioEnUnidad(it.costo_unitario, it.unidad_base, u), u)
                    return (
                      <Button
                        key={`${it.destino}-${it.insumo_id ?? it.categoria_id}`}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-auto py-1.5"
                        onClick={() => agregarItem(it)}
                      >
                        <Plus data-icon="inline-start" />
                        <span className="text-left">
                          {it.nombre}
                          <span className="block text-xs font-normal text-muted-foreground">
                            {precio ?? formatoPesos(it.valor)} · {formatoFecha(it.fecha)}
                          </span>
                        </span>
                      </Button>
                    )
                  })}
                </div>
              </div>
            )}

            <ol className="flex flex-col gap-3" aria-label="Lo comprado">
              {lineas.map((l, i) => {
                const insumo = insumoDe(l.insumo_id)
                const unidades = insumo?.unidad_base ? unidadesCompatibles(insumo.unidad_base) : UNIDADES
                const u = unidadPrecioDe(insumo, l.unidad)
                const enU = l.cantidad !== null && l.unidad && u ? convertir(l.cantidad, l.unidad, u) : null
                const ahora = precioPorUnidad(l.valor, enU)
                const ultimo = precios.data?.find((p) => p.insumo_id === l.insumo_id)
                const antes = ultimo ? precioEnUnidad(ultimo.costo_unitario, ultimo.unidad_base, u) : null
                const cambio = cambioDePrecio(ahora, antes)
                return (
                  <li key={l.clave} className="rounded-xl border border-border p-3" aria-label={`Ítem ${i + 1}`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-muted-foreground">
                        {i + 1}. {TITULO_LINEA[l.destino]}
                      </p>
                      {lineas.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Quitar ítem ${i + 1}`}
                          onClick={() => setLineas((ls) => ls.filter((x) => x.clave !== l.clave))}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                    {l.destino === 'insumo' ? (
                      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
                        <Field>
                          <FieldLabel htmlFor={`linea-insumo-${l.clave}`}>Qué</FieldLabel>
                          <SelectorBuscable
                            id={`linea-insumo-${l.clave}`}
                            opciones={(insumos.data ?? []).map((x) => ({
                              valor: String(x.id),
                              texto: x.nombre,
                              detalle: x.tipo === 'empaque' ? 'Empaque' : null,
                            }))}
                            valor={l.insumo_id === null ? null : String(l.insumo_id)}
                            alCambiar={(v) => elegirInsumo(l.clave, Number(v))}
                            marcador="Elige o escribe"
                            etiquetaBuscar="Buscar ingrediente o empaque"
                            alCrear={(nombre) => setInsumoNuevo({ clave: l.clave, nombre })}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`linea-cantidad-${l.clave}`}>Cantidad</FieldLabel>
                          <CampoCantidad id={`linea-cantidad-${l.clave}`} valor={l.cantidad} alCambiar={(v) => cambiarLinea(l.clave, { cantidad: v })} />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`linea-unidad-${l.clave}`}>Unidad</FieldLabel>
                          <Select value={l.unidad ?? undefined} onValueChange={(v) => cambiarLinea(l.clave, { unidad: v as Unidad })}>
                            <SelectTrigger id={`linea-unidad-${l.clave}`} className="w-full">
                              <SelectValue placeholder="Elige" />
                            </SelectTrigger>
                            <SelectContent>
                              {unidades.map((x) => (
                                <SelectItem key={x} value={x}>
                                  {NOMBRE_UNIDAD[x]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`linea-valor-${l.clave}`}>Valor pagado (con IVA)</FieldLabel>
                          <CampoMoneda id={`linea-valor-${l.clave}`} valor={l.valor} alCambiar={(v) => cambiarLinea(l.clave, { valor: v })} decimales={0} />
                        </Field>
                        {(ahora !== null || antes !== null) && (
                          <p className="text-sm text-muted-foreground sm:col-span-4">
                            {ahora !== null && <span className="font-medium text-foreground">Sale a {textoPrecio(ahora, u)}. </span>}
                            {antes !== null && ultimo && (
                              <span>
                                La última vez: {textoPrecio(antes, u)} · {formatoFecha(ultimo.fecha)}
                                {ultimo.proveedor !== proveedor?.nombre ? ` · ${ultimo.proveedor}` : ''}
                                {cambio === 'subio' ? ' (ahora más caro)' : cambio === 'bajo' ? ' (ahora más barato)' : ''}
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                    ) : l.destino === 'activo' ? (
                      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                        <Field>
                          <FieldLabel htmlFor={`linea-descripcion-${l.clave}`}>Qué equipo</FieldLabel>
                          <Input
                            id={`linea-descripcion-${l.clave}`}
                            value={l.descripcion}
                            maxLength={120}
                            placeholder="Congelador, batidora, vitrina…"
                            onChange={(ev) => cambiarLinea(l.clave, { descripcion: ev.target.value })}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`linea-valor-${l.clave}`}>Valor pagado (con IVA)</FieldLabel>
                          <CampoMoneda id={`linea-valor-${l.clave}`} valor={l.valor} alCambiar={(v) => cambiarLinea(l.clave, { valor: v })} decimales={0} />
                        </Field>
                        <p className="text-sm text-muted-foreground sm:col-span-2">
                          Queda anotado como un equipo de la empresa: no entra al inventario ni cuenta como gasto del mes.
                        </p>
                      </div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_minmax(0,1.3fr)]">
                        <Field>
                          <FieldLabel htmlFor={`linea-categoria-${l.clave}`}>En qué</FieldLabel>
                          <Select
                            value={l.categoria_id === null ? undefined : String(l.categoria_id)}
                            onValueChange={(v) => cambiarLinea(l.clave, { categoria_id: Number(v) })}
                          >
                            <SelectTrigger id={`linea-categoria-${l.clave}`} className="w-full">
                              <SelectValue placeholder="Elige" />
                            </SelectTrigger>
                            <SelectContent>
                              {categoriasGasto.map((c) => (
                                <SelectItem key={c.id} value={String(c.id)}>
                                  {c.nombre}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`linea-descripcion-${l.clave}`}>Detalle (opcional)</FieldLabel>
                          <Input
                            id={`linea-descripcion-${l.clave}`}
                            value={l.descripcion}
                            maxLength={120}
                            onChange={(ev) => cambiarLinea(l.clave, { descripcion: ev.target.value })}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`linea-valor-${l.clave}`}>Valor pagado (con IVA)</FieldLabel>
                          <CampoMoneda id={`linea-valor-${l.clave}`} valor={l.valor} alCambiar={(v) => cambiarLinea(l.clave, { valor: v })} decimales={0} />
                        </Field>
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setLineas((ls) => [...ls, nuevaLinea('insumo')])}>
                <Plus data-icon="inline-start" />
                Agregar ingrediente o empaque
              </Button>
              <Button type="button" variant="ghost" onClick={() => setLineas((ls) => [...ls, nuevaLinea('gasto')])}>
                <Plus data-icon="inline-start" />
                Agregar otro gasto de la misma factura
              </Button>
              <Button type="button" variant="ghost" onClick={() => setLineas((ls) => [...ls, nuevaLinea('activo')])}>
                <Plus data-icon="inline-start" />
                Agregar un equipo
              </Button>
            </div>

            <p className="flex items-baseline justify-between border-t border-border pt-3 text-lg font-semibold">
              <span>Total de la compra</span>
              <span className="tabular-nums" aria-label="Total de la compra">
                {formatoPesos(total)}
              </span>
            </p>
            <Field className="sm:max-w-xs">
              <FieldLabel htmlFor="compra-iva">IVA de la factura (opcional)</FieldLabel>
              <CampoMoneda id="compra-iva" valor={iva} alCambiar={setIva} decimales={0} />
              <FieldDescription>Solo si la factura lo trae aparte. Ya está incluido en los valores de arriba: no se suma al total.</FieldDescription>
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">¿Ya la pagaste?</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              {impuestos && <TarjetaRetencion impuestos={impuestos} total={total} descontada={descontada} alCambiar={setDescontada} />}
              <Pastillas
                etiqueta="Ya la pagaste"
                opciones={[
                  ['toda', 'Sí, toda'],
                  ['parte', 'Una parte'],
                  ['nada', 'Todavía no'],
                ]}
                valor={comoPago}
                alCambiar={setComoPago}
              />
              {comoPago !== 'nada' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {comoPago === 'parte' && (
                    <Field>
                      <FieldLabel htmlFor="compra-pagado">¿Cuánto pagaste?</FieldLabel>
                      <CampoMoneda id="compra-pagado" valor={valorPagado} alCambiar={setValorPagado} decimales={0} />
                    </Field>
                  )}
                  <Field>
                    <FieldLabel htmlFor="compra-metodo">¿Con qué pagaste?</FieldLabel>
                    <Select value={metodoId === null ? undefined : String(metodoId)} onValueChange={(v) => setMetodoId(Number(v))}>
                      <SelectTrigger id="compra-metodo" className="w-full">
                        <SelectValue placeholder="Elige" />
                      </SelectTrigger>
                      <SelectContent>
                        {metodosActivos.map((m) => (
                          <SelectItem key={m.id} value={String(m.id)}>
                            {m.nombre}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              )}
              <AvisoSaldoPago
                metodoId={metodoId}
                valor={comoPago === 'toda' ? aPagar : valorPagado}
                habilitado={comoPago !== 'nada'}
                fecha={fecha}
              />
              {comoPago === 'nada' ? (
                <FieldDescription>
                  Queda por pagar {formatoPesos(aPagar)}. Cuando la pagues, abre la compra y toca «Registrar pago».
                </FieldDescription>
              ) : comoPago === 'parte' && valorPagado !== null && valorPagado < aPagar ? (
                <FieldDescription>Quedan por pagar {formatoPesos(aPagar - valorPagado)}.</FieldDescription>
              ) : comoPago === 'toda' && aPagar < total ? (
                <FieldDescription>Le pagas {formatoPesos(aPagar)}: el total menos la retención.</FieldDescription>
              ) : null}
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Soporte</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-invalid={Boolean(errorArchivo)}>
                <FieldLabel>Foto de la factura o el recibo (opcional)</FieldLabel>
                <CampoComprobante archivo={archivo} alCambiar={setArchivo} alError={setErrorArchivo} etiqueta="Adjuntar foto del soporte" />
                {errorArchivo ? <FieldError>{errorArchivo}</FieldError> : <FieldDescription>La puedes adjuntar después desde la compra.</FieldDescription>}
              </Field>
              <Field>
                <FieldLabel htmlFor="compra-nota">Nota (opcional)</FieldLabel>
                <Input id="compra-nota" value={nota} maxLength={300} onChange={(ev) => setNota(ev.target.value)} />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        {impuestos && impuestos.avisos.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Para tener en cuenta</CardTitle>
              <CardDescription>La compra se puede guardar así; esto queda anotado para resolverlo después.</CardDescription>
            </CardHeader>
            <CardContent>
              <AvisosCompra avisos={impuestos.avisos} />
            </CardContent>
          </Card>
        )}

        {falta && (
          <Alert variant="destructive">
            <AlertDescription>{falta}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button asChild type="button" variant="outline">
            <Link to="/compras">Cancelar</Link>
          </Button>
          <Button type="submit" disabled={revisando}>
            {revisando ? 'Revisando…' : 'Revisar'}
          </Button>
        </div>
      </form>

      <ConfirmarAccion
        abierta={confirmando}
        alCambiar={(v) => !v && setConfirmando(false)}
        titulo="¿Registrar esta compra?"
        textoConfirmar={archivo ? 'Guardar y subir soporte' : 'Guardar compra'}
        pendiente={registrar.isPending}
        error={registrar.isError ? mensajeError(registrar.error) : null}
        alConfirmar={guardar}
        descripcion={
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-foreground">
            <dt className="text-muted-foreground">Proveedor</dt>
            <dd className="font-medium">{proveedor?.nombre}</dd>
            <dt className="text-muted-foreground">Fecha</dt>
            <dd>{formatoFecha(fecha, 'larga')}</dd>
            <dt className="text-muted-foreground">Compraste</dt>
            <dd>
              {lineas
                .map((l) =>
                  l.destino === 'insumo'
                    ? insumoDe(l.insumo_id)?.nombre
                    : l.destino === 'activo'
                      ? l.descripcion.trim()
                      : categoriasGasto.find((c) => c.id === l.categoria_id)?.nombre,
                )
                .filter(Boolean)
                .join(', ')}
            </dd>
            <dt className="text-muted-foreground">Total</dt>
            <dd className="font-semibold">{formatoPesos(total)}</dd>
            {iva !== null && iva > 0 && (
              <>
                <dt className="text-muted-foreground">IVA incluido</dt>
                <dd>{formatoPesos(iva)}</dd>
              </>
            )}
            {retencionRevisada > 0 && (
              <>
                <dt className="text-muted-foreground">Retención</dt>
                <dd>
                  {formatoPesos(retencionRevisada)} · {descontada ? 'se la descontaste' : 'no se la descontaste'}
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">Pago</dt>
            <dd>
              {pagoRevisado.ok && pagoRevisado.pago
                ? `${formatoPesos(pagoRevisado.pago.valor)} · ${metodosActivos.find((m) => m.id === pagoRevisado.pago!.metodo_pago_id)?.nombre ?? ''}`
                : 'Todavía no'}
            </dd>
            {pagoRevisado.ok && pagoRevisado.aPagar - (pagoRevisado.pago?.valor ?? 0) > 0 && (
              <>
                <dt className="text-muted-foreground">Por pagar</dt>
                <dd className="font-semibold">{formatoPesos(pagoRevisado.aPagar - (pagoRevisado.pago?.valor ?? 0))}</dd>
              </>
            )}
            {revisados && revisados.avisos.length > 0 && (
              <>
                <dt className="text-muted-foreground">Queda pendiente</dt>
                <dd>{revisados.avisos.map((a) => textoAviso(a).titulo).join(' · ')}</dd>
              </>
            )}
            {archivo && (
              <>
                <dt className="text-muted-foreground">Soporte</dt>
                <dd className="truncate">{archivo.name}</dd>
              </>
            )}
          </dl>
        }
      />

      <FormularioProveedor
        abierta={proveedorNuevo !== null}
        alCambiar={(v) => !v && setProveedorNuevo(null)}
        nombreInicial={proveedorNuevo ?? ''}
        alCrear={setTerceroId}
      />
      <FormularioProveedor abierta={completandoProveedor} alCambiar={setCompletandoProveedor} proveedor={proveedor} />
      <FormularioInsumoRapido
        abierta={insumoNuevo !== null}
        alCambiar={(v) => !v && setInsumoNuevo(null)}
        nombreInicial={insumoNuevo?.nombre ?? ''}
        alCrear={(id) => {
          const clave = insumoNuevo?.clave
          if (!clave) return
          // La lista se vuelve a leer; mientras llega se deja elegido y la unidad se pone al verlo.
          cambiarLinea(clave, { insumo_id: id, unidad: null })
          void insumos.refetch().then((r) => elegirInsumo(clave, id, r.data))
        }}
      />
    </>
  )
}
