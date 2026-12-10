// Lo que decide la función "facturar", sin nada de Deno ni de red: qué
// documento se pide, cómo se arma la solicitud y qué significa cada respuesta
// de InstaPOS. La app lo reexporta en src/lib/facturacion.ts y ahí se prueba.
//
// Contrato: POST /api/v2/documents de InstaPOS (NAIJULU/quick-fe).

export type TipoDocumento = 'pos' | 'factura' | 'documento_soporte'
export type EstadoDocumento = 'por_solicitar' | 'pendiente' | 'aceptado' | 'rechazado' | 'falta_dato' | 'descartado'
export type OrigenDocumento = 'pedido' | 'cobro_feria' | 'compra'

/** El documento con que InstaPOS identifica al consumidor final. */
export const CONSUMIDOR_FINAL = '222222222222'

export interface LineaDocumento {
  descripcion: string
  cantidad: number | null
  unidad?: string | null
  precio_unitario: number | null
  valor: number
  impuestos: { nombre: string; tarifa: number; codigo_instapos: string | null; confirmado: boolean }[]
  sin_definir: boolean
}

export interface PagoDocumento {
  metodo: string | null
  nombre_instapos: string | null
  valor: number
}

/** Los hechos que entrega la base (privado.datos_documento). */
export interface DatosDocumento {
  documento: {
    id: number
    client_uuid: string
    origen: OrigenDocumento
    estado: EstadoDocumento
    tipo: TipoDocumento | null
    referencia: string
    fecha_venta: string
    pago_hasta: string | null
    solicitud: SolicitudInstapos | null
    intentos: number
  }
  ajustes: {
    tope_pos_uvt: number | null
    uvt: number | null
    plazo_credito_dias: number | null
    medio_pago_credito: string | null
    tipos_documento: Record<string, string>
    hoy: string
  }
  vigente: boolean
  destinatario: 'cliente' | 'consumidor_final' | 'proveedor' | null
  cliente: {
    nombre: string
    tipo_documento: string | null
    numero_documento: string | null
    correo: string | null
    telefono: string | null
    direccion: string | null
    municipio_codigo: string | null
    plazo_dias: number | null
  } | null
  lineas: LineaDocumento[]
  total: number
  retenido: number
  pagos: PagoDocumento[]
}

export interface SolicitudInstapos {
  type: 'pos' | 'electronic-invoice' | 'support-document'
  source_id: string
  customer?: {
    document_type: string
    document_number: string
    name: string
    email?: string
    phone?: string
    address?: string
    municipality_code?: string
  }
  items: { description: string; quantity: number; unit_price: number; tax?: { code: string; percentage: number } }[]
  payment: { form: 'cash' | 'credit'; due_date?: string; methods: { name: string; amount: number }[] }
}

/** Lo que se guarda en el documento después de un intento. */
export interface ResultadoDocumento {
  estado: 'aceptado' | 'pendiente' | 'rechazado' | 'falta_dato' | 'por_solicitar'
  /** Si la solicitud salió hacia InstaPOS (cuenta como intento). */
  enviado: boolean
  tipo?: TipoDocumento
  solicitud?: SolicitudInstapos
  motivo?: string
  errores?: unknown
  instapos_id?: number
  numero?: string | null
  cufe?: string | null
  qr?: string | null
  total?: number
  /** Algo general está mal (la llave, la dirección): no tiene sentido seguir con los demás. */
  detener?: boolean
}

export interface RespuestaInstapos {
  status: number
  cuerpo: unknown
}

const centavos = (v: number) => Math.round(v * 100)
const redondear = (v: number, decimales: number) => {
  const f = 10 ** decimales
  return Math.round((v + Number.EPSILON) * f) / f
}
const numero = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const texto = (v: string | null | undefined) => {
  const t = (v ?? '').trim()
  return t === '' ? undefined : t
}

const TIPO_INSTAPOS: Record<TipoDocumento, SolicitudInstapos['type']> = {
  pos: 'pos',
  factura: 'electronic-invoice',
  documento_soporte: 'support-document',
}

/**
 * CA 9.5: una venta a consumidor final va con POS electrónico hasta el tope en
 * UVT; por encima, con factura. Sin tope o sin la UVT del año no se puede saber.
 */
export function tipoDocumentoVenta(total: number, topeUvt: number | null, uvt: number | null): 'pos' | 'factura' | null {
  if (topeUvt === null || uvt === null || !(topeUvt > 0) || !(uvt > 0)) return null
  return centavos(total) > centavos(topeUvt * uvt) ? 'factura' : 'pos'
}

/** Suma días a una fecha AAAA-MM-DD. */
export function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split('-').map(Number)
  const f = new Date(Date.UTC(a, m - 1, d + dias))
  return f.toISOString().slice(0, 10)
}

type Armado = { solicitud: SolicitudInstapos; tipo: TipoDocumento } | { falta: string }

function clienteIdentificado(datos: DatosDocumento, quien: string): SolicitudInstapos['customer'] | { falta: string } {
  const c = datos.cliente
  if (!c || !c.tipo_documento || !c.numero_documento) {
    return {
      falta:
        quien === 'proveedor'
          ? `A ${c?.nombre ?? 'este proveedor'} le falta el documento (cédula o NIT).`
          : `A ${c?.nombre ?? 'este cliente'} le falta el documento (cédula o NIT). Complétalo o elige consumidor final.`,
    }
  }
  const tipo = texto(datos.ajustes.tipos_documento[c.tipo_documento])
  if (!tipo) {
    return { falta: `Falta decir cómo se llama en InstaPOS el tipo de documento ${c.tipo_documento}.` }
  }
  return {
    document_type: tipo,
    document_number: c.numero_documento,
    name: c.nombre,
    ...(texto(c.correo) ? { email: texto(c.correo) } : {}),
    ...(texto(c.telefono) ? { phone: texto(c.telefono) } : {}),
    ...(texto(c.direccion) ? { address: texto(c.direccion) } : {}),
    ...(texto(c.municipio_codigo) ? { municipality_code: texto(c.municipio_codigo) } : {}),
  }
}

/** Los pagos registrados, por medio de pago de InstaPOS, hasta completar el total. */
function mediosDePago(pagos: PagoDocumento[], total: number): SolicitudInstapos['payment']['methods'] | { falta: string } {
  const porNombre = new Map<string, number>()
  let falta = centavos(total)
  for (const p of pagos) {
    if (!p.metodo) return { falta: 'Un pago de esta venta no tiene medio de pago.' }
    const nombre = texto(p.nombre_instapos)
    if (!nombre) return { falta: `Falta decir cómo se llama en InstaPOS el medio de pago ${p.metodo}.` }
    const usa = Math.min(falta, centavos(p.valor))
    if (usa <= 0) continue
    porNombre.set(nombre, (porNombre.get(nombre) ?? 0) + usa)
    falta -= usa
  }
  const medios = [...porNombre].map(([name, c]) => ({ name, amount: c / 100 }))
  // Lo retenido al proveedor no pasa por ningún medio de pago: se informa con el último.
  if (falta > 0 && medios.length > 0) {
    const ultimo = medios[medios.length - 1]
    ultimo.amount = (centavos(ultimo.amount) + falta) / 100
  }
  return medios
}

/**
 * Arma la solicitud a InstaPOS con los hechos de la base, o dice qué dato
 * falta. Nunca inventa un código: si una correspondencia no está, se pide.
 */
export function armarSolicitud(datos: DatosDocumento): Armado {
  const { documento, ajustes } = datos
  const esCompra = documento.origen === 'compra'
  if (!datos.vigente) return { falta: esCompra ? 'La compra ya no está vigente.' : 'La venta ya no está vigente.' }
  if (datos.lineas.length === 0 || !(datos.total > 0)) return { falta: 'No hay nada que facturar.' }

  // A quién.
  let tipo: TipoDocumento
  let customer: SolicitudInstapos['customer']
  if (esCompra) {
    tipo = 'documento_soporte'
    const c = clienteIdentificado(datos, 'proveedor')
    if (c && 'falta' in c) return c
    customer = c
  } else if (datos.destinatario === 'cliente') {
    tipo = 'factura'
    const c = clienteIdentificado(datos, 'cliente')
    if (c && 'falta' in c) return c
    customer = c
  } else if (datos.destinatario === 'consumidor_final') {
    const t = tipoDocumentoVenta(datos.total, ajustes.tope_pos_uvt, ajustes.uvt)
    if (t === null) return { falta: 'Falta el tope del POS electrónico o la UVT del año (Contabilidad › Configuración).' }
    tipo = t
    if (t === 'factura') {
      const abreviatura = texto(ajustes.tipos_documento.CC) ?? texto(Object.values(ajustes.tipos_documento)[0])
      if (!abreviatura) return { falta: 'Falta decir cómo se llaman en InstaPOS los tipos de documento.' }
      customer = { document_type: abreviatura, document_number: CONSUMIDOR_FINAL, name: 'Consumidor final' }
    }
  } else {
    return { falta: 'Elige a nombre de quién va la factura: el cliente o consumidor final.' }
  }

  // Qué.
  const items: SolicitudInstapos['items'] = []
  for (const l of datos.lineas) {
    if (esCompra) {
      // El precio por unidad solo se informa si da exacto al centavo.
      const exacto =
        l.cantidad !== null && l.cantidad > 0 && centavos(redondear(l.valor / l.cantidad, 2) * l.cantidad) === centavos(l.valor)
      items.push(
        exacto
          ? { description: l.descripcion, quantity: l.cantidad as number, unit_price: redondear(l.valor / (l.cantidad as number), 2) }
          : {
              description: l.cantidad !== null ? `${l.descripcion} (${l.cantidad} ${l.unidad ?? ''})`.replace(' )', ')') : l.descripcion,
              quantity: 1,
              unit_price: l.valor,
            },
      )
      continue
    }
    if (l.precio_unitario === null || !(l.precio_unitario > 0) || l.cantidad === null || !(l.cantidad > 0)) {
      return { falta: `«${l.descripcion}» no tiene precio.` }
    }
    if (l.sin_definir) {
      return { falta: `Define los impuestos de «${l.descripcion}» (Contabilidad › Configuración › Impuestos).` }
    }
    if (l.impuestos.length > 1) {
      return { falta: `«${l.descripcion}» lleva dos impuestos e InstaPOS todavía admite uno por producto.` }
    }
    const impuesto = l.impuestos[0]
    if (impuesto && !texto(impuesto.codigo_instapos)) {
      return { falta: `Falta el código en InstaPOS del impuesto «${impuesto.nombre}».` }
    }
    items.push({
      description: l.descripcion,
      quantity: l.cantidad,
      unit_price: l.precio_unitario,
      ...(impuesto ? { tax: { code: texto(impuesto.codigo_instapos) as string, percentage: impuesto.tarifa } } : {}),
    })
  }
  const suma = items.reduce((s, i) => s + centavos(redondear(i.unit_price * i.quantity, 2)), 0)
  if (suma !== centavos(datos.total)) return { falta: 'Los renglones no suman el total. Revisa los precios.' }

  // Cómo se paga.
  const pagado = datos.pagos.reduce((s, p) => s + centavos(p.valor), 0)
  const debe = centavos(datos.total) - centavos(datos.retenido)
  let payment: SolicitudInstapos['payment']
  if (pagado >= debe) {
    const medios = mediosDePago(datos.pagos, datos.total)
    if ('falta' in medios) return medios
    payment = { form: 'cash', methods: medios }
  } else {
    let vence: string
    if (esCompra) {
      if (!documento.pago_hasta) return { falta: 'Indica hasta cuándo se paga la compra.' }
      vence = documento.pago_hasta
    } else {
      const plazo = datos.cliente?.plazo_dias ?? ajustes.plazo_credito_dias
      if (plazo === null || plazo === undefined) {
        return { falta: 'Falta el plazo de las ventas a crédito (en el cliente o en Contabilidad › Configuración).' }
      }
      vence = sumarDias(documento.fecha_venta, plazo)
    }
    const medio = texto(ajustes.medio_pago_credito)
    if (!medio) return { falta: 'Falta decir con qué medio de pago se informan en InstaPOS las ventas a crédito.' }
    // InstaPOS no recibe vencimientos pasados: una venta anotada tarde vence hoy.
    payment = { form: 'credit', due_date: vence < ajustes.hoy ? ajustes.hoy : vence, methods: [{ name: medio, amount: datos.total }] }
  }

  return {
    tipo,
    solicitud: {
      type: TIPO_INSTAPOS[tipo],
      source_id: documento.client_uuid,
      ...(customer ? { customer } : {}),
      items,
      payment,
    },
  }
}

function objeto(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** Los mensajes de un 422 de validación, en una frase. */
function mensajesDeValidacion(errores: unknown): string {
  const lista = Object.values(objeto(errores))
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .filter((v): v is string => typeof v === 'string')
  return lista.slice(0, 3).join(' ')
}

/** El documento tal como lo devuelve InstaPOS (campo data). */
function deDocumento(data: Record<string, unknown>): ResultadoDocumento {
  const estado = data.status
  if (estado === 'accepted') {
    return {
      estado: 'aceptado',
      enviado: true,
      instapos_id: numero(data.id) ?? undefined,
      numero: typeof data.number === 'string' ? data.number : null,
      cufe: typeof data.cufe === 'string' ? data.cufe : null,
      qr: typeof data.qr === 'string' ? data.qr : null,
    }
  }
  if (estado === 'rejected') {
    return { estado: 'rechazado', enviado: true, motivo: 'La DIAN rechazó el documento.', errores: data.errors ?? null }
  }
  return { estado: 'pendiente', enviado: true, motivo: 'InstaPOS lo guardó y la DIAN todavía no lo confirma.' }
}

/** Qué significa la respuesta de InstaPOS a un POST /api/v2/documents. */
export function interpretarRespuesta(respuesta: RespuestaInstapos): ResultadoDocumento {
  const cuerpo = objeto(respuesta.cuerpo)
  const codigo = typeof cuerpo.code === 'string' ? cuerpo.code : ''
  const data = objeto(cuerpo.data)
  const { status } = respuesta

  if (status === 200 || status === 201 || status === 202) {
    return 'status' in data
      ? deDocumento(data)
      : { estado: 'pendiente', enviado: true, motivo: 'InstaPOS respondió sin los datos del documento.' }
  }
  if (status === 422 && codigo === 'rejected') {
    return {
      estado: 'rechazado',
      enviado: true,
      motivo: 'La DIAN rechazó el documento.',
      errores: cuerpo.errors ?? data.errors ?? null,
    }
  }
  if (status === 422) {
    return {
      estado: 'falta_dato',
      enviado: false,
      motivo: mensajesDeValidacion(cuerpo.errors) || 'InstaPOS no aceptó los datos del documento.',
      errores: cuerpo.errors ?? null,
    }
  }
  if (status === 403) {
    return {
      estado: 'falta_dato',
      enviado: false,
      motivo:
        codigo === 'no_resolution'
          ? 'La cuenta de InstaPOS no tiene resolución de numeración para este documento.'
          : 'La cuenta de InstaPOS no tiene habilitada la facturación electrónica.',
    }
  }
  if (status === 401) {
    return { estado: 'por_solicitar', enviado: false, detener: true, motivo: 'La llave de InstaPOS no es válida.' }
  }
  if (status === 409) {
    return { estado: 'pendiente', enviado: true, motivo: 'InstaPOS ya está procesando este documento.' }
  }
  if (status === 429) {
    return { estado: 'pendiente', enviado: true, motivo: 'InstaPOS pidió esperar: hay muchas solicitudes.' }
  }
  if (status >= 500) {
    return { estado: 'pendiente', enviado: true, motivo: 'InstaPOS no pudo responder.' }
  }
  return { estado: 'por_solicitar', enviado: false, detener: true, motivo: `InstaPOS respondió algo inesperado (${status}).` }
}

/** Cómo se habla con InstaPOS. Los dos pueden fallar (sin red, tiempo agotado). */
export interface Instapos {
  enviar(solicitud: SolicitudInstapos): Promise<RespuestaInstapos>
  /** GET /api/v2/documents?source_id= */
  consultar(sourceId: string): Promise<RespuestaInstapos>
}

/**
 * Un intento sobre un documento ya tomado. La solicitud se arma una sola vez y
 * queda congelada: si no se sabe qué pasó con ella, primero se pregunta por su
 * source_id y, solo si InstaPOS no la tiene, se envía de nuevo, idéntica.
 */
export async function procesarDocumento(datos: DatosDocumento, instapos: Instapos): Promise<ResultadoDocumento> {
  const { documento } = datos
  let solicitud = documento.solicitud
  let tipo = documento.tipo ?? undefined

  if (solicitud && documento.estado === 'pendiente') {
    let consulta: RespuestaInstapos
    try {
      consulta = await instapos.consultar(solicitud.source_id)
    } catch {
      return { estado: 'pendiente', enviado: false, motivo: 'InstaPOS no respondió. Se vuelve a intentar solo.' }
    }
    if (consulta.status === 401) return interpretarRespuesta(consulta)
    if (consulta.status !== 200) {
      return { estado: 'pendiente', enviado: false, motivo: 'InstaPOS no pudo responder. Se vuelve a intentar solo.' }
    }
    const lista = objeto(consulta.cuerpo).data
    const encontrado = Array.isArray(lista) ? lista.map(objeto).find((d) => d.source_id === solicitud?.source_id) : undefined
    if (encontrado) {
      const r = deDocumento(encontrado)
      return { ...r, tipo, total: r.estado === 'aceptado' ? totalDe(solicitud) : undefined }
    }
    // InstaPOS no la tiene: la solicitud nunca llegó. Se envía la misma.
  } else {
    const armado = armarSolicitud(datos)
    if ('falta' in armado) return { estado: 'falta_dato', enviado: false, motivo: armado.falta }
    solicitud = armado.solicitud
    tipo = armado.tipo
  }

  let respuesta: RespuestaInstapos
  try {
    respuesta = await instapos.enviar(solicitud)
  } catch {
    // No se sabe si llegó: queda en camino y la próxima vez se pregunta por ella.
    return { estado: 'pendiente', enviado: true, tipo, solicitud, motivo: 'InstaPOS no respondió. Se vuelve a intentar solo.' }
  }
  const resultado = interpretarRespuesta(respuesta)
  if (resultado.estado === 'por_solicitar') return resultado
  return {
    ...resultado,
    tipo,
    solicitud,
    total: resultado.estado === 'aceptado' ? totalDe(solicitud) : undefined,
  }
}

/** El total de una solicitud, como lo calcula InstaPOS. */
export function totalDe(solicitud: SolicitudInstapos): number {
  return solicitud.items.reduce((s, i) => s + centavos(redondear(i.unit_price * i.quantity, 2)), 0) / 100
}

/**
 * Quién puede mandar a emitir o reintentar documentos: la administración y las
 * operadoras con un permiso que los muestra (pedidos, compras, contabilidad o
 * ferias). La contadora solo lee.
 */
export interface PerfilFacturacion {
  rol: string
  activo: boolean
  perm_pedidos?: boolean | null
  perm_compras?: boolean | null
  perm_contabilidad?: boolean | null
  perm_ferias?: boolean | null
}
export function puedeFacturar(p: PerfilFacturacion | null | undefined): boolean {
  if (!p?.activo) return false
  if (p.rol === 'admin') return true
  return p.rol === 'operador' && Boolean(p.perm_pedidos || p.perm_compras || p.perm_contabilidad || p.perm_ferias)
}
