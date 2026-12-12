import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { CampoComprobante } from '@/components/CampoComprobante'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { useVolver } from '@/components/layout/useEncabezado'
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
  type PasoCompra,
  type LineaBorrador,
  type TipoSoporte,
} from '@/lib/compras'
import { borrarBorrador, guardarBorrador, leerBorrador, type BorradorCompra } from '@/lib/borradorCompra'
import { mensajeError } from '@/lib/errores'
import { buscarProveedor, emparejar, emparejeCompleto, emparejeConInsumo, emparejeVacio, lineasDeFactura, type Empareje } from '@/lib/factura'
import { formatoCosto, formatoFecha, formatoFechaHora, formatoPesos, hoyBogota } from '@/lib/formato'
import { aPagarProveedor, avisosProveedor, textoAviso, textoAvisoProveedor, type ImpuestosCompra } from '@/lib/impuestos'
import { unidadesCompatibles } from '@/lib/inventario'
import { tienePermiso } from '@/lib/permisos'
import {
  opcionesImpuestosCompra,
  useCompra,
  useCompraPorCufe,
  useEquivalencias,
  useImpuestosCompra,
  useInsumosCompra,
  useItemsProveedor,
  useProveedores,
  useRegistrarCompra,
  useUltimosPrecios,
  type InsumoCompra,
} from '@/lib/queries/compras'
import { useFacturaRecibida } from '@/lib/queries/correo'
import { useCategorias, useMetodosPago } from '@/lib/queries/finanzas'
import { useAjustesTributarios } from '@/lib/queries/impuestos'
import type { Unidad } from '@/lib/tipos'
import { NOMBRE_UNIDAD, UNIDADES, convertir } from '@/lib/unidades'
import { useQuieto } from '@/lib/useQuieto'
import { cn } from '@/lib/utils'
import { AvisoSaldoPago } from '@/features/tesoreria/AvisoSaldoPago'
import { AvisosCompra } from './AvisosCompra'
import { CargarXml, textoDocumento, type FacturaCargada } from './CargarXml'
import { FormularioInsumoRapido } from './FormularioInsumoRapido'
import { FormularioProveedor } from './FormularioProveedor'
import { RenglonesFactura } from './RenglonesFactura'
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

/**
 * Una compra completa en una sola captura: proveedor, lo comprado, soporte y
 * pago. Con la factura electrónica del proveedor cargada, llega llena: solo se
 * responde qué es cada renglón la primera vez.
 */
/** Los tres pasos de la compra, como se ven arriba del formulario. */
const PASOS: readonly [PasoCompra, string, string][] = [
  [1, 'Proveedor', 'Proveedor y soporte'],
  [2, 'Lo comprado', 'Lo comprado'],
  [3, 'Pago', 'El pago'],
]

export function NuevaCompra() {
  useVolver('/compras', 'Compras')
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const perfil = usePerfil()
  const baseId = params.get('base') ? Number(params.get('base')) : null
  // Una factura que llegó por correo (Compras › Por confirmar › Revisar).
  const recibidaId = Number(params.get('recibida')) > 0 ? Number(params.get('recibida')) : null

  const proveedores = useProveedores()
  const insumos = useInsumosCompra()
  const categorias = useCategorias()
  const metodos = useMetodosPago()
  const precios = useUltimosPrecios()
  const base = useCompra(baseId)
  const recibida = useFacturaRecibida(recibidaId)
  const registrar = useRegistrarCompra()
  const ajustesTributarios = useAjustesTributarios()
  const qc = useQueryClient()

  const [terceroId, setTerceroId] = useState<number | null>(null)
  const [fecha, setFecha] = useState(hoyBogota())
  const [tipoSoporte, setTipoSoporte] = useState<TipoSoporte>('factura_electronica')
  const [numeroSoporte, setNumeroSoporte] = useState('')
  const [nota, setNota] = useState('')
  const [conNota, setConNota] = useState(false)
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
  const [paso, setPaso] = useState<PasoCompra>(1)
  const [completandoProveedor, setCompletandoProveedor] = useState(false)
  // Lo que la base calculó en el último «Revisar»: con eso se confirma y se guarda.
  const [revisados, setRevisados] = useState<ImpuestosCompra | null>(null)
  const [revisando, setRevisando] = useState(false)
  // La factura electrónica cargada y lo que se respondió de cada renglón.
  const [cargada, setCargada] = useState<FacturaCargada | null>(null)
  const [emparejes, setEmparejes] = useState<Empareje[]>([])
  const factura = cargada?.factura ?? null
  // Se llegó a cargar la factura: el formulario espera a que se cargue o se decida ir a mano.
  const soloCargar = params.get('factura') === '1' && !cargada
  // La factura del correo se está abriendo: el formulario espera.
  const abriendoRecibida = recibidaId !== null && !cargada && !recibida.isError

  const itemsProveedor = useItemsProveedor(terceroId)
  const equivalencias = useEquivalencias(factura ? terceroId : null)
  const yaEsta = useCompraPorCufe(factura?.cufe ?? null, terceroId, factura?.numero ?? null)

  // Lo aprendido de este proveedor llena los renglones que nadie ha respondido.
  useEffect(() => {
    if (!factura || !equivalencias.data) return
    const sabidos = emparejar(factura.renglones, equivalencias.data)
    setEmparejes((es) => es.map((e, i) => (e.destino === null && sabidos[i]?.aprendido ? sabidos[i] : e)))
  }, [factura, equivalencias.data])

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

  // Borrador en el dispositivo, solo para la compra a mano: con factura o «usar como base» los datos ya vienen de otro lado.
  const usuarioId = perfil.data?.id ?? null
  const aMano = baseId === null && recibidaId === null && params.get('factura') !== '1' && !cargada
  // Se lee una sola vez por usuario, antes de que el formulario empiece a guardar encima.
  const borradorGuardado = useMemo(() => (usuarioId && aMano ? leerBorrador(usuarioId) : null), [usuarioId, aMano])
  const [borradorResuelto, setBorradorResuelto] = useState(false)
  // undefined: aún no se sabe quién es; null: no hay o ya se decidió qué hacer con él.
  const borradorPendiente: BorradorCompra | null | undefined = !usuarioId ? undefined : borradorResuelto ? null : borradorGuardado
  const seguirBorrador = (b: BorradorCompra) => {
    setTerceroId(b.terceroId)
    setFecha(b.fecha)
    setTipoSoporte(b.tipoSoporte)
    setNumeroSoporte(b.numeroSoporte)
    setNota(b.nota)
    setLineas(b.lineas.length ? b.lineas : [nuevaLinea('insumo')])
    setComoPago(b.comoPago)
    setValorPagado(b.valorPagado)
    if (b.metodoId !== null) setMetodoId(b.metodoId)
    setIva(b.iva)
    setBorradorResuelto(true)
  }
  // Se guarda mientras se escribe, un momento después de la última tecla. Nunca antes de decidir sobre el borrador anterior.
  useEffect(() => {
    if (!usuarioId || !aMano || borradorPendiente !== null) return
    const t = setTimeout(
      () => guardarBorrador(usuarioId, { terceroId, fecha, tipoSoporte, numeroSoporte, nota, lineas, comoPago, valorPagado, metodoId, iva }),
      600,
    )
    return () => clearTimeout(t)
  }, [usuarioId, aMano, borradorPendiente, terceroId, fecha, tipoSoporte, numeroSoporte, nota, lineas, comoPago, valorPagado, metodoId, iva])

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
  // Con factura, las líneas salen de sus renglones y de lo respondido en cada uno.
  const lineasVigentes = useMemo(() => (factura ? lineasDeFactura(factura, emparejes) : lineas), [factura, emparejes, lineas])
  const total = totalLineas(lineasVigentes)
  const enLaFactura = useMemo(() => (factura ? buscarProveedor(proveedores.data ?? [], factura.emisor) : null), [factura, proveedores.data])
  const faltanRenglones = factura ? emparejes.filter((e) => !emparejeCompleto(e)).length : 0

  // La retención y los avisos los calcula la base con lo que se lleva escrito.
  const datosImpuestos = useMemo(() => {
    const conValor = lineasVigentes
      .filter((l) => (l.valor ?? 0) > 0)
      .map((l) => ({ destino: l.destino, categoria_id: l.categoria_id, valor: l.valor, ...(factura ? { iva: l.iva ?? 0 } : {}) }))
    if (terceroId === null || conValor.length === 0) return null
    // Con factura el IVA va en cada renglón; a mano, uno para toda la compra.
    return factura
      ? { tercero_id: terceroId, fecha, tipo_soporte: tipoSoporte, cufe: factura.cufe, adquirente: factura.adquirente, lineas: conValor }
      : { tercero_id: terceroId, fecha, tipo_soporte: tipoSoporte, iva: iva ?? 0, lineas: conValor }
  }, [terceroId, fecha, tipoSoporte, iva, lineasVigentes, factura])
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

  const cargarFactura = (c: FacturaCargada) => {
    const f = c.factura
    setCargada(c)
    setPaso(1)
    setEmparejes(f.renglones.map(emparejeVacio))
    setTerceroId(buscarProveedor(proveedores.data ?? [], f.emisor).exacto?.id ?? null)
    setFecha(f.fecha)
    setTipoSoporte('factura_electronica')
    setNumeroSoporte(f.numero)
    setIva(null)
    setDescontada(null)
    // La forma de pago de la factura se propone; se puede cambiar.
    if (f.formaPago) setComoPago(f.formaPago === 'contado' ? 'toda' : 'nada')
    if (c.pdf) setArchivo(c.pdf)
    setErrorArchivo(null)
    setFalta(null)
  }

  // La factura que llegó por correo se carga igual que si se hubiera elegido el archivo.
  const recibidaAplicada = useRef(false)
  useEffect(() => {
    if (recibidaAplicada.current || !recibida.data || !proveedores.data) return
    recibidaAplicada.current = true
    cargarFactura(recibida.data.cargada)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recibida.data, proveedores.data])

  // Lo cargado queda como una compra a mano, para poder corregirla.
  const quitarFactura = () => {
    if (!factura) return
    setLineas(lineasDeFactura(factura, emparejes).map((l) => ({ ...l, clave: crypto.randomUUID(), iva: undefined, alias: undefined })))
    setIva(factura.iva > 0 ? factura.iva : null)
    setCargada(null)
    setEmparejes([])
    setFalta(null)
    if (params.has('factura') || params.has('recibida')) setParams({}, { replace: true })
  }

  const cambiarEmpareje = (indice: number, e: Empareje) => {
    setEmparejes((es) => es.map((x, i) => (i === indice ? e : x)))
    setFalta(null)
  }

  const borrador = (retencionSugerida: number) => ({
    iva: factura ? null : iva,
    factura: factura
      ? {
          cufe: factura.cufe,
          total: factura.total,
          emisor: { tipo_documento: factura.emisor.tipo_documento, numero_documento: factura.emisor.numero_documento, dv: factura.emisor.dv },
          adquirente: factura.adquirente,
        }
      : null,
    retencion: retencionSugerida,
    retencionDescontada: descontada,
    tercero_id: terceroId,
    fecha,
    tipo_soporte: tipoSoporte,
    numero_soporte: numeroSoporte.trim(),
    nota: nota.trim(),
    lineas: lineasVigentes,
    comoPago,
    valorPagado,
    metodo_pago_id: metodoId,
  })

  // Lleva al paso y deja el foco en su título, para que el lector de pantalla lo anuncie.
  const irAPaso = (p: PasoCompra) => {
    setPaso(p)
    requestAnimationFrame(() => {
      const titulo = document.getElementById(`compra-paso-${p}`)
      titulo?.focus({ preventScroll: true })
      titulo?.closest('form')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
  }

  // Lo primero que falta de aquí hasta el paso indicado, con el paso donde se arregla.
  const problemaHasta = (hasta: PasoCompra): { mensaje: string; paso: PasoCompra } | null => {
    if (factura) {
      if (terceroId === null) return { mensaje: 'Dinos quién es el proveedor de la factura.', paso: 1 }
      const sinResponder = emparejes.findIndex((e) => !emparejeCompleto(e))
      if (hasta >= 2 && sinResponder >= 0) {
        const r = factura.renglones[sinResponder]
        const e = emparejes[sinResponder]
        return {
          mensaje:
            e.destino === 'insumo' && e.insumo_id !== null
              ? `Renglón ${sinResponder + 1} («${r.descripcion}»): escribe cuánto trae cada uno y en qué unidad.`
              : `Renglón ${sinResponder + 1} («${r.descripcion}»): falta decir qué es.`,
          paso: 2,
        }
      }
    }
    const r = validarCompra(borrador(0))
    return !r.ok && r.paso <= hasta ? { mensaje: r.mensaje, paso: r.paso } : null
  }

  const mostrarProblema = (problema: { mensaje: string; paso: PasoCompra }) => {
    setFalta(problema.mensaje)
    if (problema.paso !== paso) irAPaso(problema.paso)
  }

  // Para avanzar, lo de los pasos anteriores tiene que estar completo; para volver, no.
  const avanzar = (destino: PasoCompra) => {
    if (destino > paso) {
      const problema = problemaHasta((destino - 1) as PasoCompra)
      if (problema) return mostrarProblema(problema)
    }
    setFalta(null)
    irAPaso(destino)
  }

  const revisar = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (paso < 3) return avanzar((paso + 1) as PasoCompra)
    const previa = problemaHasta(3)
    if (previa) return mostrarProblema(previa)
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
    if (!r.ok) return mostrarProblema(r)
    setFalta(null)
    registrar.reset()
    setConfirmando(true)
  }

  const guardar = () => {
    const r = validarCompra(borrador(revisados?.retencion ?? 0))
    if (!r.ok) return
    registrar.mutate(
      { datos: r.datos, pago: r.pago, clientUuid: uuid, archivo, xml: cargada?.xml ?? null },
      {
        onSuccess: (res) => {
          const texto =
            res.saldo > 0
              ? `Compra guardada. Quedan por pagar ${formatoCosto(res.saldo)} a ${proveedor?.nombre ?? 'el proveedor'}.`
              : `Compra guardada y pagada: ${formatoCosto(res.total)}.`
          if (res.soporteFallido) {
            toast.warning(`${texto} La foto del soporte NO se pudo subir: adjúntala de nuevo desde la compra.`, { duration: 12000 })
          } else {
            toast.success(texto)
          }
          if (usuarioId) borrarBorrador(usuarioId)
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

  const sugeridos = factura
    ? []
    : (itemsProveedor.data ?? []).filter(
        (it) => !lineas.some((l) => l.destino === it.destino && l.insumo_id === it.insumo_id && l.categoria_id === it.categoria_id),
      )
  const registrada = factura ? (yaEsta.data?.registrada ?? null) : null
  const parecida = factura && !registrada ? (yaEsta.data?.parecida ?? null) : null
  // Los valores de una factura pueden traer centavos.
  const decimales = Number.isInteger(total) ? 0 : 2
  const sinDocumento = (proveedores.data ?? []).filter((p) => !p.numero_documento)
  const pagoRevisado = validarCompra(borrador(revisados?.retencion ?? 0))
  const retencionRevisada = revisados?.retencion ?? 0
  const mesesRut = ajustesTributarios.data?.rut_vigencia_meses ?? 12
  const avisosDelProveedor = proveedor ? avisosProveedor(proveedor, mesesRut) : []

  return (
    <>
      <EncabezadoPagina titulo="Registrar compra" ayuda="flujo-compra" descripcion="Lo comprado entra al inventario y queda anotado lo que se pagó o se debe." />

      <div className="mb-4 flex max-w-3xl flex-col gap-4">
        {borradorPendiente && (
          <Alert>
            <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>
                Tienes una compra a medias{borradorPendiente.terceroId !== null && proveedores.data ? ` a ${proveedores.data.find((p) => p.id === borradorPendiente.terceroId)?.nombre ?? 'un proveedor'}` : ''}, del{' '}
                {formatoFechaHora(borradorPendiente.guardadoEn)}. El soporte, si lo adjuntaste, hay que volver a subirlo.
              </span>
              <span className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (usuarioId) borrarBorrador(usuarioId)
                    setBorradorResuelto(true)
                  }}
                >
                  Empezar de cero
                </Button>
                <Button type="button" onClick={() => seguirBorrador(borradorPendiente)}>
                  Seguir con ella
                </Button>
              </span>
            </AlertDescription>
          </Alert>
        )}
        {abriendoRecibida ? (
          <Card aria-label="Factura del correo">
            <CardHeader>
              <CardTitle>Abriendo la factura que llegó por correo…</CardTitle>
              <CardDescription>En un momento la compra queda llena con sus datos.</CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <CargarXml cargada={cargada} alCargar={cargarFactura} alQuitar={quitarFactura} destacado={soloCargar} />
        )}
        {recibidaId !== null && recibida.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              No pude abrir la factura que llegó por correo: {mensajeError(recibida.error)} Puedes cargar el archivo o registrar la compra a mano.
            </AlertDescription>
          </Alert>
        )}
        {soloCargar && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button asChild type="button" variant="outline">
              <Link to="/compras">Cancelar</Link>
            </Button>
            <Button type="button" variant="ghost" onClick={() => setParams({}, { replace: true })}>
              No tengo el archivo: registrarla a mano
            </Button>
          </div>
        )}
        {registrada && (
          <Alert variant="destructive">
            <AlertDescription>
              Esta factura ya está registrada: compra del {formatoFecha(registrada.fecha)} a {registrada.proveedor}, por {formatoCosto(registrada.total)}.{' '}
              <Link to={`/compras/${registrada.id}`} className="font-medium underline">
                Ver la compra
              </Link>
            </AlertDescription>
          </Alert>
        )}
        {parecida && (
          <Alert>
            <AlertDescription>
              Ya hay una compra a {parecida.proveedor} con el número {factura?.numero}: del {formatoFecha(parecida.fecha)}, por {formatoCosto(parecida.total)}. Si es
              la misma, no la registres otra vez.{' '}
              <Link to={`/compras/${parecida.id}`} className="font-medium underline">
                Ver la compra
              </Link>
            </AlertDescription>
          </Alert>
        )}
      </div>

      <form onSubmit={revisar} noValidate className={soloCargar || abriendoRecibida ? 'hidden' : 'flex max-w-3xl flex-col gap-4'}>
        <nav aria-label="Pasos de la compra">
          <ol className="grid grid-cols-3 gap-2">
            {PASOS.map(([n, corto]) => (
              <li key={n}>
                <button
                  type="button"
                  onClick={() => avanzar(n)}
                  aria-current={paso === n ? 'step' : undefined}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2 rounded-xl border px-2 py-2 text-left text-sm transition-colors sm:px-3',
                    paso === n ? 'border-primary bg-primary/10 font-semibold text-foreground' : 'border-border text-muted-foreground hover:bg-muted',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                      paso === n ? 'bg-primary text-primary-foreground' : n < paso ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {n < paso ? <Check className="size-3.5" aria-hidden /> : n}
                  </span>
                  <span className="min-w-0 truncate">
                    <span className="sr-only">Paso {n}: </span>
                    {corto}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        {paso > 1 && proveedor && (
          <p className="text-sm text-muted-foreground">
            {proveedor.nombre} · {formatoFecha(fecha)}
            {paso === 3 && total > 0 ? ` · ${formatoCosto(total)}` : ''}
          </p>
        )}

        <div className={paso === 1 ? 'flex flex-col gap-4' : 'hidden'}>
          <h2 id="compra-paso-1" tabIndex={-1} className="sr-only">
            Paso 1 de 3: {PASOS[0][2]}
          </h2>
        <Card>
          <CardHeader>
            <CardTitle>¿A quién le compraste?</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              {!factura ? (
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
              ) : proveedor ? (
                <div aria-label="Proveedor de la factura">
                  <p className="text-sm text-muted-foreground">Proveedor</p>
                  <p className="font-medium">{proveedor.nombre}</p>
                  <p className="text-sm text-muted-foreground">
                    {textoDocumento(factura.emisor)}
                    {enLaFactura?.exacto?.id !== proveedor.id && ' · con esta compra queda guardado su documento'}
                  </p>
                  {enLaFactura?.exacto?.id !== proveedor.id && (
                    <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setTerceroId(null)}>
                      No es {proveedor.nombre}
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3" aria-label="Proveedor de la factura">
                  <p>
                    La factura es de <span className="font-medium">{factura.emisor.nombre}</span> ({textoDocumento(factura.emisor)}), que todavía no está entre
                    tus proveedores con ese documento.
                  </p>
                  {(enLaFactura?.parecidos.length ?? 0) > 0 && (
                    <div className="flex flex-col gap-2">
                      <p className="text-sm font-medium">¿Es alguno de estos?</p>
                      <div className="flex flex-wrap gap-2" role="group" aria-label="Proveedores parecidos">
                        {enLaFactura?.parecidos.map((p) => (
                          <Button key={p.id} type="button" variant="outline" size="sm" onClick={() => setTerceroId(p.id)}>
                            Sí, es {p.nombre}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <Button type="button" onClick={() => setProveedorNuevo(factura.emisor.nombre)}>
                      <Plus data-icon="inline-start" />
                      Crear a {factura.emisor.nombre}
                    </Button>
                  </div>
                  {sinDocumento.length > 0 && (
                    <Field>
                      <FieldLabel htmlFor="compra-proveedor">O elige uno que ya tengas sin documento</FieldLabel>
                      <SelectorBuscable
                        id="compra-proveedor"
                        opciones={sinDocumento.map((p) => ({ valor: String(p.id), texto: p.nombre }))}
                        valor={null}
                        alCambiar={(v) => setTerceroId(Number(v))}
                        marcador="Elige o escribe el nombre"
                        etiquetaBuscar="Buscar proveedor"
                      />
                    </Field>
                  )}
                </div>
              )}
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
                  <Input id="compra-fecha" type="date" max={hoyBogota()} value={fecha} disabled={Boolean(factura)} onChange={(ev) => setFecha(ev.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="compra-soporte">¿Qué te dieron?</FieldLabel>
                  <Select value={tipoSoporte} onValueChange={(v) => setTipoSoporte(v as TipoSoporte)} disabled={Boolean(factura)}>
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
                  <FieldLabel htmlFor="compra-numero">{factura ? 'Número' : 'Número (opcional)'}</FieldLabel>
                  <Input id="compra-numero" value={numeroSoporte} maxLength={60} disabled={Boolean(factura)} onChange={(ev) => setNumeroSoporte(ev.target.value)} />
                </Field>
              </div>
            </FieldGroup>
          </CardContent>
        </Card>


        <Card>
          <CardHeader>
            <CardTitle>Soporte</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              {factura && <p className="text-sm">El archivo de la factura (XML) se guarda con la compra: no hay que adjuntarlo.</p>}
              <Field data-invalid={Boolean(errorArchivo)}>
                <FieldLabel>{factura ? 'PDF o foto de la factura (opcional)' : 'Foto de la factura o el recibo (opcional)'}</FieldLabel>
                <CampoComprobante archivo={archivo} alCambiar={setArchivo} alError={setErrorArchivo} etiqueta="Adjuntar foto del soporte" />
                {errorArchivo ? <FieldError>{errorArchivo}</FieldError> : <FieldDescription>La puedes adjuntar después desde la compra.</FieldDescription>}
              </Field>
              {/* La nota casi nunca se usa: queda plegada para que el formulario sea más corto. */}
              {conNota || nota ? (
                <Field>
                  <FieldLabel htmlFor="compra-nota">Nota (opcional)</FieldLabel>
                  <Input id="compra-nota" value={nota} maxLength={300} autoFocus={conNota && !nota} onChange={(ev) => setNota(ev.target.value)} />
                </Field>
              ) : (
                <Button type="button" variant="ghost" className="self-start px-2 text-primary" onClick={() => setConNota(true)}>
                  <Plus data-icon="inline-start" />
                  Añadir una nota
                </Button>
              )}
            </FieldGroup>
          </CardContent>
        </Card>
        </div>

        <div className={paso === 2 ? 'flex flex-col gap-4' : 'hidden'}>
          <h2 id="compra-paso-2" tabIndex={-1} className="sr-only">
            Paso 2 de 3: {PASOS[1][2]}
          </h2>
        <Card>
          <CardHeader>
            <CardTitle>¿Qué compraste?</CardTitle>
            <CardDescription>
              {factura
                ? 'Esto es lo que trae la factura. Dinos qué es cada cosa: la próxima factura de este proveedor ya llega respondida.'
                : 'Escribe lo que pagaste por cada cosa, con el IVA incluido.'}
            </CardDescription>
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

            {factura && (
              <>
                <RenglonesFactura
                  factura={factura}
                  emparejes={emparejes}
                  alCambiar={cambiarEmpareje}
                  insumos={insumos.data ?? []}
                  categorias={categoriasGasto}
                  alCrearInsumo={(indice, nombre) => setInsumoNuevo({ clave: `factura-${indice}`, nombre })}
                />
                <p className="text-sm font-medium" role="status" aria-label="Renglones por responder">
                  {faltanRenglones === 0
                    ? 'Todos los renglones están respondidos.'
                    : faltanRenglones === 1
                      ? 'Falta 1 renglón por responder.'
                      : `Faltan ${faltanRenglones} renglones por responder.`}
                </p>
              </>
            )}

            <ol className={factura ? 'hidden' : 'flex flex-col gap-3'} aria-label="Lo comprado">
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
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
                        <Field className="col-span-2 sm:col-span-1">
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
                        <Field className="col-span-2 sm:col-span-1">
                          <FieldLabel htmlFor={`linea-valor-${l.clave}`}>Valor pagado (con IVA)</FieldLabel>
                          <CampoMoneda id={`linea-valor-${l.clave}`} valor={l.valor} alCambiar={(v) => cambiarLinea(l.clave, { valor: v })} decimales={0} />
                        </Field>
                        {(ahora !== null || antes !== null) && (
                          <p className="text-sm text-muted-foreground col-span-2 sm:col-span-4">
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

            <div className={factura ? 'hidden' : 'flex flex-wrap gap-2'}>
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
                {formatoCosto(total)}
              </span>
            </p>
            {factura ? (
              factura.iva > 0 && (
                <p className="text-sm text-muted-foreground">
                  De ese total, {formatoCosto(factura.iva)} son IVA: lo trae la factura renglón por renglón.
                </p>
              )
            ) : (
              <Field className="sm:max-w-xs">
                <FieldLabel htmlFor="compra-iva">IVA de la factura (opcional)</FieldLabel>
                <CampoMoneda id="compra-iva" valor={iva} alCambiar={setIva} decimales={0} />
                <FieldDescription>Solo si la factura lo trae aparte. Ya está incluido en los valores de arriba: no se suma al total.</FieldDescription>
              </Field>
            )}
          </CardContent>
        </Card>

        </div>

        <div className={paso === 3 ? 'flex flex-col gap-4' : 'hidden'}>
          <h2 id="compra-paso-3" tabIndex={-1} className="sr-only">
            Paso 3 de 3: {PASOS[2][2]}
          </h2>
        <Card>
          <CardHeader>
            <CardTitle>¿Ya la pagaste?</CardTitle>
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
                      <CampoMoneda id="compra-pagado" valor={valorPagado} alCambiar={setValorPagado} decimales={decimales} />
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
                  Queda por pagar {formatoCosto(aPagar)}. Cuando la pagues, abre la compra y toca «Registrar pago».
                </FieldDescription>
              ) : comoPago === 'parte' && valorPagado !== null && valorPagado < aPagar ? (
                <FieldDescription>Quedan por pagar {formatoCosto(aPagar - valorPagado)}.</FieldDescription>
              ) : comoPago === 'toda' && aPagar < total ? (
                <FieldDescription>Le pagas {formatoCosto(aPagar)}: el total menos la retención.</FieldDescription>
              ) : null}
            </FieldGroup>
          </CardContent>
        </Card>

        {impuestos && impuestos.avisos.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Para tener en cuenta</CardTitle>
              <CardDescription>La compra se puede guardar así; esto queda anotado para resolverlo después.</CardDescription>
            </CardHeader>
            <CardContent>
              <AvisosCompra avisos={impuestos.avisos} />
            </CardContent>
          </Card>
        )}

        </div>

        {falta && (
          <Alert variant="destructive">
            <AlertDescription>{falta}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {paso === 1 ? (
            <Button asChild type="button" variant="outline">
              <Link to="/compras">Cancelar</Link>
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => avanzar((paso - 1) as PasoCompra)}>
              <ChevronLeft data-icon="inline-start" />
              Atrás
            </Button>
          )}
          {paso < 3 ? (
            <Button type="submit" disabled={Boolean(registrada)}>
              Siguiente
              <ChevronRight data-icon="inline-end" />
            </Button>
          ) : (
            <Button type="submit" disabled={revisando || Boolean(registrada)}>
              {revisando ? 'Revisando…' : 'Revisar'}
            </Button>
          )}
        </div>
      </form>

      <ConfirmarAccion
        abierta={confirmando}
        alCambiar={(v) => !v && setConfirmando(false)}
        titulo="¿Registrar esta compra?"
        textoConfirmar={factura ? 'Guardar compra y factura' : archivo ? 'Guardar y subir soporte' : 'Guardar compra'}
        pendiente={registrar.isPending}
        error={registrar.isError ? mensajeError(registrar.error) : null}
        alConfirmar={guardar}
        descripcion={
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-foreground">
            <dt className="text-muted-foreground">Proveedor</dt>
            <dd className="font-medium">{proveedor?.nombre}</dd>
            <dt className="text-muted-foreground">Fecha</dt>
            <dd>{formatoFecha(fecha, 'larga')}</dd>
            {factura && (
              <>
                <dt className="text-muted-foreground">Factura</dt>
                <dd>{factura.numero} · electrónica, con su archivo</dd>
              </>
            )}
            <dt className="text-muted-foreground">Compraste</dt>
            <dd>
              {lineasVigentes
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
            <dd className="font-semibold">{formatoCosto(total)}</dd>
            {(factura ? factura.iva : (iva ?? 0)) > 0 && (
              <>
                <dt className="text-muted-foreground">IVA incluido</dt>
                <dd>{formatoCosto(factura ? factura.iva : iva)}</dd>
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
                ? `${formatoCosto(pagoRevisado.pago.valor)} · ${metodosActivos.find((m) => m.id === pagoRevisado.pago!.metodo_pago_id)?.nombre ?? ''}`
                : 'Todavía no'}
            </dd>
            {pagoRevisado.ok && pagoRevisado.aPagar - (pagoRevisado.pago?.valor ?? 0) > 0 && (
              <>
                <dt className="text-muted-foreground">Por pagar</dt>
                <dd className="font-semibold">{formatoCosto(pagoRevisado.aPagar - (pagoRevisado.pago?.valor ?? 0))}</dd>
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
        inicial={
          factura
            ? {
                tipo_documento: factura.emisor.tipo_documento,
                numero_documento: factura.emisor.numero_documento,
                tipo_persona: factura.emisor.tipo_persona,
                facturador_electronico: true,
              }
            : undefined
        }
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
          if (factura && clave.startsWith('factura-')) {
            // El insumo recién creado todavía no tiene unidad: se propone la de la factura.
            const indice = Number(clave.slice('factura-'.length))
            const r = factura.renglones[indice]
            if (r) setEmparejes((es) => es.map((e, i) => (i === indice ? emparejeConInsumo(e, r, id, null, null) : e)))
            void insumos.refetch()
            return
          }
          // La lista se vuelve a leer; mientras llega se deja elegido y la unidad se pone al verlo.
          cambiarLinea(clave, { insumo_id: id, unidad: null })
          void insumos.refetch().then((r) => elegirInsumo(clave, id, r.data))
        }}
      />
    </>
  )
}
