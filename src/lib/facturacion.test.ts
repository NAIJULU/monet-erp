import { describe, expect, it } from 'vitest'
import {
  CONSUMIDOR_FINAL,
  armarSolicitud,
  erroresParaMostrar,
  estadoParaMostrar,
  interpretarRespuesta,
  procesarDocumento,
  puedeFacturar,
  sumarDias,
  tipoDocumentoVenta,
  tocaIntentar,
  totalDe,
  type DatosDocumento,
  type Instapos,
  type RespuestaInstapos,
  type ResultadoDocumento,
  type SolicitudInstapos,
  siglaCodigo,
} from './facturacion'

// Clientes, productos, códigos y valores inventados. Los nombres «… POS» de
// los catálogos no son los de ninguna cuenta real de InstaPOS.
const UUID = '7f6c1d7e-1111-4222-8333-444455556666'

function venta(cambios: Partial<DatosDocumento> = {}, documento: Partial<DatosDocumento['documento']> = {}): DatosDocumento {
  return {
    documento: {
      id: 1,
      client_uuid: UUID,
      origen: 'pedido',
      estado: 'por_solicitar',
      tipo: null,
      referencia: 'Pedido #7',
      fecha_venta: '2027-03-10',
      pago_hasta: null,
      solicitud: null,
      intentos: 0,
      ...documento,
    },
    ajustes: {
      tope_pos_uvt: 5,
      uvt: 50000,
      plazo_credito_dias: 30,
      medio_pago_credito: 'Crédito POS',
      tipos_documento: { NIT: 'NIT', CC: 'CC' },
      hoy: '2027-03-10',
    },
    vigente: true,
    destinatario: 'cliente',
    cliente: {
      nombre: 'Heladería La Esquina',
      tipo_documento: 'NIT',
      numero_documento: '900111222',
      correo: 'compras@laesquina.invalid',
      telefono: null,
      direccion: 'Calle 1 # 2-3',
      municipio_codigo: '05001',
      plazo_dias: null,
    },
    lineas: [
      {
        descripcion: 'Paleta de mora',
        cantidad: 20,
        precio_unitario: 6000,
        valor: 120000,
        impuestos: [{ nombre: 'IVA', tarifa: 19, codigo_instapos: '01', confirmado: true }],
        sin_definir: false,
      },
      { descripcion: 'Envuelto', cantidad: 10, precio_unitario: 3500, valor: 35000, impuestos: [], sin_definir: false },
    ],
    total: 155000,
    retenido: 0,
    pagos: [],
    ...cambios,
  }
}

const armada = (d: DatosDocumento) => {
  const a = armarSolicitud(d)
  if ('falta' in a) throw new Error(`faltó: ${a.falta}`)
  return a
}
const falta = (d: DatosDocumento) => {
  const a = armarSolicitud(d)
  return 'falta' in a ? a.falta : null
}

/**
 * Un InstaPOS de mentira que cumple lo que promete /api/v2/documents: un
 * documento por source_id; repetir lo mismo devuelve el que ya hay; otro
 * contenido para un documento aceptado es un conflicto; un rechazado se
 * reemplaza al corregirlo.
 */
class InstaposSimulado implements Instapos {
  docs = new Map<string, { huella: string; estado: 'accepted' | 'pending' | 'rejected'; numero: string | null; errores: unknown }>()
  emitidos = 0
  recibidas: SolicitudInstapos[] = []
  consultas = 0
  /** Qué hace la DIAN con lo próximo que llegue. */
  dian: 'acepta' | 'no_confirma' | 'rechaza' = 'acepta'
  /** La solicitud llega, se procesa y la respuesta se pierde. */
  perderRespuesta = false
  /** No hay red: ni llega la solicitud ni se puede consultar. */
  sinRed = false
  /** Responde esto en vez de procesar. */
  forzar: RespuestaInstapos | null = null

  private cuerpo(sourceId: string) {
    const d = this.docs.get(sourceId)!
    return {
      id: 500 + [...this.docs.keys()].indexOf(sourceId),
      source_id: sourceId,
      status: d.estado,
      number: d.numero,
      cufe: d.estado === 'accepted' ? `cufe-${d.numero}` : null,
      qr: d.estado === 'accepted' ? `https://dian.invalid/${d.numero}` : null,
      errors: d.errores,
    }
  }

  private procesar(solicitud: SolicitudInstapos): RespuestaInstapos {
    const huella = JSON.stringify(solicitud)
    const previo = this.docs.get(solicitud.source_id)
    if (previo && previo.estado === 'accepted') {
      return previo.huella === huella
        ? { status: 200, cuerpo: { status: 'success', code: 'already_issued', data: this.cuerpo(solicitud.source_id) } }
        : { status: 409, cuerpo: { status: 'error', code: 'conflict', message: 'Otro contenido para ese source_id.' } }
    }
    if (previo && previo.estado === 'pending' && previo.huella !== huella) {
      return { status: 409, cuerpo: { status: 'error', code: 'conflict', message: 'Otro contenido para ese source_id.' } }
    }
    if (this.dian === 'rechaza') {
      this.docs.set(solicitud.source_id, { huella, estado: 'rejected', numero: null, errores: ['Regla FAK24: dato inválido'] })
      return {
        status: 422,
        cuerpo: { status: 'error', code: 'rejected', errors: ['Regla FAK24: dato inválido'], data: this.cuerpo(solicitud.source_id) },
      }
    }
    if (this.dian === 'no_confirma') {
      this.docs.set(solicitud.source_id, { huella, estado: 'pending', numero: null, errores: null })
      return { status: 202, cuerpo: { status: 'success', code: 'pending', data: this.cuerpo(solicitud.source_id) } }
    }
    this.emitidos += 1
    this.docs.set(solicitud.source_id, { huella, estado: 'accepted', numero: `FE-${this.emitidos}`, errores: null })
    return { status: 201, cuerpo: { status: 'success', code: 'issued', data: this.cuerpo(solicitud.source_id) } }
  }

  /** El reintento de cada hora de InstaPOS confirma lo que estaba sin confirmar. */
  confirmarPendientes() {
    for (const d of this.docs.values()) {
      if (d.estado === 'pending') {
        this.emitidos += 1
        d.estado = 'accepted'
        d.numero = `FE-${this.emitidos}`
      }
    }
  }

  enviar(solicitud: SolicitudInstapos): Promise<RespuestaInstapos> {
    if (this.sinRed) return Promise.reject(new Error('sin red'))
    this.recibidas.push(structuredClone(solicitud))
    if (this.forzar) return Promise.resolve(this.forzar)
    const respuesta = this.procesar(solicitud)
    return this.perderRespuesta ? Promise.reject(new Error('tiempo agotado')) : Promise.resolve(respuesta)
  }

  consultar(sourceId: string): Promise<RespuestaInstapos> {
    if (this.sinRed) return Promise.reject(new Error('sin red'))
    this.consultas += 1
    return Promise.resolve({
      status: 200,
      cuerpo: { status: 'success', data: this.docs.has(sourceId) ? [this.cuerpo(sourceId)] : [], meta: {} },
    })
  }
}

/** Lo que la base guarda después de un intento (privado.guardar_resultado_documento). */
function guardar(datos: DatosDocumento, r: ResultadoDocumento): DatosDocumento {
  if (datos.documento.estado === 'aceptado' || r.estado === 'por_solicitar') return datos
  return {
    ...datos,
    documento: {
      ...datos.documento,
      estado: r.estado,
      tipo: r.tipo ?? datos.documento.tipo,
      solicitud: r.solicitud ?? datos.documento.solicitud,
      intentos: datos.documento.intentos + (r.enviado ? 1 : 0),
    },
  }
}

describe('unit:fe-01 la solicitud a InstaPOS', () => {
  it('factura a nombre del cliente, de contado, con cada renglón y su impuesto', () => {
    const { solicitud, tipo } = armada(
      venta({ pagos: [{ metodo: 'Nequi', nombre_instapos: 'Nequi POS', valor: 155000 }] }),
    )
    expect(tipo).toBe('factura')
    expect(solicitud).toEqual({
      type: 'electronic-invoice',
      source_id: UUID,
      customer: {
        document_type: 'NIT',
        document_number: '900111222',
        name: 'Heladería La Esquina',
        email: 'compras@laesquina.invalid',
        address: 'Calle 1 # 2-3',
        municipality_code: '05001',
      },
      items: [
        { description: 'Paleta de mora', quantity: 20, unit_price: 6000, tax: { code: '01', percentage: 19 } },
        { description: 'Envuelto', quantity: 10, unit_price: 3500 },
      ],
      payment: { form: 'cash', methods: [{ name: 'Nequi POS', amount: 155000 }] },
    })
    expect(totalDe(solicitud)).toBe(155000)
  })

  it('sin cobrar del todo sale a crédito, con el plazo del cliente o el general', () => {
    const general = armada(venta({ pagos: [{ metodo: 'Nequi', nombre_instapos: 'Nequi POS', valor: 50000 }] })).solicitud
    expect(general.payment).toEqual({ form: 'credit', due_date: '2027-04-09', methods: [{ name: 'Crédito POS', amount: 155000 }] })

    const d = venta()
    d.cliente!.plazo_dias = 8
    expect(armada(d).solicitud.payment.due_date).toBe('2027-03-18')
    d.cliente!.plazo_dias = 0
    expect(armada(d).solicitud.payment.due_date).toBe('2027-03-10')
  })

  it('una venta anotada tarde no manda un vencimiento ya pasado', () => {
    const d = venta({}, { fecha_venta: '2027-01-05' })
    d.ajustes.hoy = '2027-03-10'
    expect(armada(d).solicitud.payment.due_date).toBe('2027-03-10')
  })

  it('varios pagos se agrupan por medio y nunca pasan del total', () => {
    const { solicitud } = armada(
      venta({
        pagos: [
          { metodo: 'Efectivo', nombre_instapos: 'Efectivo POS', valor: 100000 },
          { metodo: 'Nequi', nombre_instapos: 'Nequi POS', valor: 30000 },
          { metodo: 'Efectivo', nombre_instapos: 'Efectivo POS', valor: 40000 },
        ],
      }),
    )
    expect(solicitud.payment).toEqual({
      form: 'cash',
      methods: [
        { name: 'Efectivo POS', amount: 125000 },
        { name: 'Nequi POS', amount: 30000 },
      ],
    })
  })

  it('dice qué dato falta, en palabras de quien opera, y no envía nada', () => {
    expect(falta(venta({ destinatario: null }))).toMatch(/a nombre de quién/)
    const sinDocumento = venta()
    sinDocumento.cliente!.numero_documento = null
    sinDocumento.cliente!.tipo_documento = null
    expect(falta(sinDocumento)).toMatch(/Heladería La Esquina le falta el documento.*consumidor final/)
    const tipoRaro = venta()
    tipoRaro.cliente!.tipo_documento = 'PAS'
    expect(falta(tipoRaro)).toMatch(/tipo de documento PAS/)

    const sinImpuestos = venta()
    sinImpuestos.lineas[1].sin_definir = true
    expect(falta(sinImpuestos)).toMatch(/Define los impuestos de «Envuelto»/)
    const dos = venta()
    dos.lineas[0].impuestos.push({ nombre: 'Ultraprocesados', tarifa: 20, codigo_instapos: '35', confirmado: true })
    expect(falta(dos)).toMatch(/dos impuestos/)
    const sinCodigo = venta()
    sinCodigo.lineas[0].impuestos[0].codigo_instapos = ' '
    expect(falta(sinCodigo)).toMatch(/código en InstaPOS del impuesto «IVA»/)
    const sinPrecio = venta()
    sinPrecio.lineas[0].precio_unitario = null
    expect(falta(sinPrecio)).toMatch(/«Paleta de mora» no tiene precio/)

    expect(falta(venta({ pagos: [{ metodo: 'Daviplata', nombre_instapos: null, valor: 155000 }] }))).toMatch(/medio de pago Daviplata/)
    const sinPlazo = venta()
    sinPlazo.ajustes.plazo_credito_dias = null
    expect(falta(sinPlazo)).toMatch(/plazo de las ventas a crédito/)
    const sinMedio = venta()
    sinMedio.ajustes.medio_pago_credito = null
    expect(falta(sinMedio)).toMatch(/ventas a crédito/)

    expect(falta(venta({ vigente: false }))).toMatch(/ya no está vigente/)
    expect(falta(venta({ total: 150000 }))).toMatch(/no suman el total/)
    expect(falta(venta({ lineas: [], total: 0 }))).toMatch(/No hay nada que facturar/)
  })

  it('el documento soporte va al proveedor, sin impuestos, y a crédito con la fecha de pago', () => {
    const compra = venta(
      {
        destinatario: 'proveedor',
        cliente: {
          nombre: 'Doña Mora',
          tipo_documento: 'CC',
          numero_documento: '43555222',
          correo: null,
          telefono: '3000000000',
          direccion: null,
          municipio_codigo: null,
          plazo_dias: null,
        },
        lineas: [
          { descripcion: 'Mora', cantidad: 12, unidad: 'kg', precio_unitario: null, valor: 60000, impuestos: [], sin_definir: false },
          { descripcion: 'Hojas', cantidad: 3, unidad: 'und', precio_unitario: null, valor: 10000, impuestos: [], sin_definir: false },
          { descripcion: 'Flete', cantidad: null, precio_unitario: null, valor: 8000, impuestos: [], sin_definir: false },
        ],
        total: 78000,
      },
      { origen: 'compra', referencia: 'Compra #4', pago_hasta: '2027-03-25' },
    )
    const { solicitud, tipo } = armada(compra)
    expect(tipo).toBe('documento_soporte')
    expect(solicitud.type).toBe('support-document')
    expect(solicitud.customer).toEqual({ document_type: 'CC', document_number: '43555222', name: 'Doña Mora', phone: '3000000000' })
    expect(solicitud.items).toEqual([
      { description: 'Mora', quantity: 12, unit_price: 5000 },
      // 10.000 entre 3 no da exacto: va como un solo renglón por lo pagado.
      { description: 'Hojas (3 und)', quantity: 1, unit_price: 10000 },
      { description: 'Flete', quantity: 1, unit_price: 8000 },
    ])
    expect(solicitud.payment).toEqual({ form: 'credit', due_date: '2027-03-25', methods: [{ name: 'Crédito POS', amount: 78000 }] })
    expect(totalDe(solicitud)).toBe(78000)

    compra.documento.pago_hasta = null
    expect(falta(compra)).toMatch(/hasta cuándo se paga/)

    // Pagada, con retención: lo retenido se informa con el mismo medio.
    const pagada = { ...compra, retenido: 2000, pagos: [{ metodo: 'Efectivo', nombre_instapos: 'Efectivo POS', valor: 76000 }] }
    const contado = armada(pagada).solicitud
    expect(contado.payment).toEqual({ form: 'cash', methods: [{ name: 'Efectivo POS', amount: 78000 }] })
  })
})

describe('unit:fe-02 POS electrónico o factura según el tope en UVT', () => {
  it('hasta el tope va con POS; por encima, con factura', () => {
    expect(tipoDocumentoVenta(250000, 5, 50000)).toBe('pos')
    expect(tipoDocumentoVenta(250000.01, 5, 50000)).toBe('factura')
    expect(tipoDocumentoVenta(8000, 5, 50000)).toBe('pos')
    expect(tipoDocumentoVenta(1000000, 5, 50000)).toBe('factura')
    // Con otro tope o con la UVT de otro año cambia el corte.
    expect(tipoDocumentoVenta(250000.01, 6, 50000)).toBe('pos')
    expect(tipoDocumentoVenta(250000, 5, 49999)).toBe('factura')
  })

  it('sin tope o sin la UVT del año no se adivina', () => {
    expect(tipoDocumentoVenta(8000, null, 50000)).toBeNull()
    expect(tipoDocumentoVenta(8000, 5, null)).toBeNull()
    expect(tipoDocumentoVenta(8000, 0, 50000)).toBeNull()
    const d = cobro(24000)
    d.ajustes.tope_pos_uvt = null
    expect(falta(d)).toMatch(/tope del POS electrónico o la UVT/)
  })

  function cobro(total: number): DatosDocumento {
    return venta(
      {
        destinatario: 'consumidor_final',
        cliente: null,
        lineas: [{ descripcion: 'Paleta de mora', cantidad: total / 8000, precio_unitario: 8000, valor: total, impuestos: [], sin_definir: false }],
        total,
        pagos: [{ metodo: 'Efectivo', nombre_instapos: 'Efectivo POS', valor: total }],
      },
      { origen: 'cobro_feria', referencia: 'Venta en Feria del parque' },
    )
  }

  it('un cobro de feria bajo el tope pide POS electrónico, sin cliente', () => {
    const { solicitud, tipo } = armada(cobro(24000))
    expect(tipo).toBe('pos')
    expect(solicitud.type).toBe('pos')
    expect(solicitud.customer).toBeUndefined()
    expect(solicitud.payment).toEqual({ form: 'cash', methods: [{ name: 'Efectivo POS', amount: 24000 }] })
  })

  it('un cobro de feria sobre el tope pide factura a consumidor final', () => {
    const { solicitud, tipo } = armada(cobro(256000))
    expect(tipo).toBe('factura')
    expect(solicitud.type).toBe('electronic-invoice')
    expect(solicitud.customer).toEqual({ document_type: 'CC', document_number: CONSUMIDOR_FINAL, name: 'Consumidor final' })
  })

  it('un pedido a consumidor final sigue la misma regla', () => {
    const d = venta({ destinatario: 'consumidor_final', pagos: [{ metodo: 'Nequi', nombre_instapos: 'Nequi POS', valor: 155000 }] })
    expect(armada(d).tipo).toBe('pos')
    d.ajustes.tope_pos_uvt = 3
    expect(armada(d).tipo).toBe('factura')
  })

  it('un cobro sin medio de pago espera a que se complete', () => {
    const d = cobro(24000)
    d.pagos = [{ metodo: null, nombre_instapos: null, valor: 24000 }]
    expect(falta(d)).toMatch(/no tiene medio de pago/)
  })
})

describe('unit:fe-01 una sola emisión aunque se reintente', () => {
  const pagada = () => venta({ pagos: [{ metodo: 'Nequi', nombre_instapos: 'Nequi POS', valor: 155000 }] })

  it('todo bien: se acepta al primer intento', async () => {
    const instapos = new InstaposSimulado()
    const r = await procesarDocumento(pagada(), instapos)
    expect(r).toMatchObject({ estado: 'aceptado', enviado: true, tipo: 'factura', numero: 'FE-1', cufe: 'cufe-FE-1', total: 155000 })
    expect(r.solicitud?.source_id).toBe(UUID)
    expect(instapos.emitidos).toBe(1)
  })

  it('la respuesta se pierde: queda en camino y el reintento no emite otra', async () => {
    const instapos = new InstaposSimulado()
    instapos.perderRespuesta = true
    let datos = pagada()
    let r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'pendiente', enviado: true })
    expect(r.solicitud).toBeDefined()
    expect(instapos.emitidos).toBe(1)
    datos = guardar(datos, r)

    // Mientras tanto el pedido se cobra distinto: la solicitud congelada no cambia.
    datos = { ...datos, pagos: [{ metodo: 'Efectivo', nombre_instapos: 'Efectivo POS', valor: 155000 }] }
    instapos.perderRespuesta = false
    r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'aceptado', numero: 'FE-1', total: 155000 })
    expect(instapos.emitidos).toBe(1)
    expect(instapos.recibidas).toHaveLength(1)
    expect(instapos.consultas).toBe(1)
  })

  it('sin red: nada llega, y al volver se envía exactamente la misma solicitud', async () => {
    const instapos = new InstaposSimulado()
    instapos.sinRed = true
    let datos = pagada()
    let r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'pendiente', enviado: true })
    const congelada = r.solicitud
    datos = guardar(datos, r)

    // Sigue sin red: ni siquiera se puede consultar.
    r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'pendiente', enviado: false })
    datos = guardar(datos, r)
    expect(instapos.emitidos).toBe(0)

    instapos.sinRed = false
    r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'aceptado', numero: 'FE-1' })
    expect(instapos.recibidas).toEqual([congelada])
    expect(instapos.emitidos).toBe(1)
  })

  it('la DIAN no confirma: queda en camino y después solo se consulta', async () => {
    const instapos = new InstaposSimulado()
    instapos.dian = 'no_confirma'
    let datos = pagada()
    let r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'pendiente', enviado: true })
    datos = guardar(datos, r)

    r = await procesarDocumento(datos, instapos)
    expect(r.estado).toBe('pendiente')
    datos = guardar(datos, r)
    expect(instapos.recibidas).toHaveLength(1)

    instapos.confirmarPendientes()
    r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'aceptado', numero: 'FE-1', total: 155000 })
    expect(instapos.recibidas).toHaveLength(1)
    expect(instapos.emitidos).toBe(1)
  })

  it('diez reintentos seguidos, con cortes, emiten un solo documento', async () => {
    const instapos = new InstaposSimulado()
    let datos = pagada()
    for (let i = 0; i < 10; i++) {
      instapos.perderRespuesta = i % 3 === 0
      instapos.sinRed = i % 4 === 1
      const r = await procesarDocumento(datos, instapos)
      datos = guardar(datos, r)
    }
    instapos.perderRespuesta = false
    instapos.sinRed = false
    datos = guardar(datos, await procesarDocumento(datos, instapos))
    expect(datos.documento.estado).toBe('aceptado')
    expect(instapos.emitidos).toBe(1)
    expect(instapos.docs.size).toBe(1)
  })

  it('rechazo de la DIAN: guarda los errores; al corregir reemplaza el mismo documento', async () => {
    const instapos = new InstaposSimulado()
    instapos.dian = 'rechaza'
    let datos = pagada()
    let r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'rechazado', enviado: true, motivo: 'La DIAN rechazó el documento.' })
    expect(erroresParaMostrar(r.errores)).toEqual(['Regla FAK24: dato inválido'])
    datos = guardar(datos, r)

    // «Volver a intentar» deja el documento por solicitar, sin solicitud, con el mismo identificador.
    datos = { ...datos, documento: { ...datos.documento, estado: 'por_solicitar', solicitud: null } }
    datos.cliente!.direccion = 'Carrera 9 # 9-9'
    instapos.dian = 'acepta'
    r = await procesarDocumento(datos, instapos)
    expect(r).toMatchObject({ estado: 'aceptado', numero: 'FE-1' })
    expect(r.solicitud?.customer?.address).toBe('Carrera 9 # 9-9')
    expect(instapos.docs.size).toBe(1)
    expect(instapos.emitidos).toBe(1)
  })

  it('si falta un dato no sale nada hacia InstaPOS', async () => {
    const instapos = new InstaposSimulado()
    const r = await procesarDocumento(venta({ destinatario: null }), instapos)
    expect(r).toEqual({ estado: 'falta_dato', enviado: false, motivo: expect.stringMatching(/a nombre de quién/) })
    expect(instapos.recibidas).toHaveLength(0)
  })

  it('llave inválida: el documento queda como estaba y se detiene el lote', async () => {
    const instapos = new InstaposSimulado()
    instapos.forzar = { status: 401, cuerpo: { status: 'error', message: 'Unauthorized' } }
    const r = await procesarDocumento(pagada(), instapos)
    expect(r).toEqual({ estado: 'por_solicitar', enviado: false, detener: true, motivo: 'La llave de InstaPOS no es válida.' })
  })
})

describe('unit:fe-01 qué significa cada respuesta de InstaPOS', () => {
  const doc = (status: string, extra: Record<string, unknown> = {}) => ({ id: 9, source_id: UUID, status, number: 'FE-9', cufe: 'abc', qr: 'https://dian.invalid/9', ...extra })
  const de = (status: number, cuerpo: unknown) => interpretarRespuesta({ status, cuerpo })

  it('201 y 200: aceptado, con número, CUFE y QR', () => {
    for (const s of [201, 200]) {
      expect(de(s, { status: 'success', data: doc('accepted') })).toEqual({
        estado: 'aceptado', enviado: true, instapos_id: 9, numero: 'FE-9', cufe: 'abc', qr: 'https://dian.invalid/9',
      })
    }
  })

  it('202, 409, 429, 5xx: en camino', () => {
    expect(de(202, { status: 'success', code: 'pending', data: doc('pending', { number: null, cufe: null }) }).estado).toBe('pendiente')
    expect(de(409, { status: 'error', code: 'in_progress' })).toMatchObject({ estado: 'pendiente', enviado: true })
    expect(de(409, { status: 'error', code: 'conflict' }).estado).toBe('pendiente')
    expect(de(429, 'Too Many Attempts.').estado).toBe('pendiente')
    expect(de(500, '<html>').estado).toBe('pendiente')
    expect(de(503, null).estado).toBe('pendiente')
    // Un 200 sin documento no se da por aceptado.
    expect(de(200, { status: 'success' }).estado).toBe('pendiente')
  })

  it('422 rechazado por la DIAN: con sus errores', () => {
    expect(de(422, { status: 'error', code: 'rejected', errors: ['Regla 1'], data: doc('rejected') })).toEqual({
      estado: 'rechazado', enviado: true, motivo: 'La DIAN rechazó el documento.', errores: ['Regla 1'],
    })
  })

  it('422 de validación y 403: falta un dato; no cuenta como enviado', () => {
    const r = de(422, {
      status: 'error',
      code: 'validation_failed',
      errors: { 'payment.methods.0.name': ['El medio de pago «Nequi POS» no existe en el catálogo.'], 'customer.document_type': ['No existe.'] },
    })
    expect(r).toMatchObject({ estado: 'falta_dato', enviado: false })
    expect(r.motivo).toBe('El medio de pago «Nequi POS» no existe en el catálogo. No existe.')
    expect(de(403, { status: 'error', code: 'no_resolution' })).toMatchObject({ estado: 'falta_dato', enviado: false, motivo: expect.stringMatching(/resolución/) })
    expect(de(403, { status: 'error', code: 'electronic_invoicing_disabled' }).motivo).toMatch(/habilitada/)
  })

  it('401 y respuestas inesperadas: no se toca el documento y se detiene', () => {
    expect(de(401, {})).toMatchObject({ estado: 'por_solicitar', detener: true })
    expect(de(404, {})).toMatchObject({ estado: 'por_solicitar', detener: true, motivo: expect.stringMatching(/404/) })
  })
})

describe('lo que ve la operadora', () => {
  const base = { tipo: 'factura' as const, origen: 'pedido' as const, numero: null, anulado_en: null, nota_numero: null }

  it('el código de la DIAN se llama distinto en cada documento', () => {
    expect(siglaCodigo('factura', 'pedido')).toBe('CUFE')
    expect(siglaCodigo('pos', 'cobro_feria')).toBe('CUDE')
    expect(siglaCodigo('documento_soporte', 'compra')).toBe('CUDS')
  })

  it('una frase por estado, sin siglas raras', () => {
    expect(estadoParaMostrar({ ...base, estado: 'aceptado', numero: 'FE-12' })).toEqual({ titulo: 'Factura lista · N.º FE-12', tono: 'listo' })
    expect(estadoParaMostrar({ ...base, estado: 'por_solicitar', tipo: null })).toEqual({ titulo: 'Factura en camino', tono: 'espera' })
    expect(estadoParaMostrar({ ...base, estado: 'pendiente', tipo: 'pos' })).toEqual({ titulo: 'POS electrónico en camino', tono: 'espera' })
    expect(estadoParaMostrar({ ...base, estado: 'rechazado' })).toEqual({ titulo: 'La DIAN la rechazó', tono: 'atencion' })
    expect(estadoParaMostrar({ ...base, estado: 'falta_dato' })).toEqual({ titulo: 'Falta un dato para la factura', tono: 'atencion' })
    expect(estadoParaMostrar({ ...base, estado: 'aceptado', tipo: 'documento_soporte', origen: 'compra', numero: 'DS-3' }).titulo).toBe(
      'Documento soporte listo · N.º DS-3',
    )
    expect(estadoParaMostrar({ ...base, estado: 'falta_dato', tipo: null, origen: 'compra' }).titulo).toBe('Falta un dato para el documento soporte')
    expect(estadoParaMostrar({ ...base, estado: 'aceptado', numero: 'FE-12', anulado_en: '2027-03-11', nota_numero: 'NC-1' })).toEqual({
      titulo: 'Factura FE-12 anulada con la nota NC-1',
      tono: 'apagado',
    })
  })

  it('los errores de la DIAN se muestran como lista, vengan como vengan', () => {
    expect(erroresParaMostrar(null)).toEqual([])
    expect(erroresParaMostrar('Regla 1')).toEqual(['Regla 1'])
    expect(erroresParaMostrar({ a: ['uno', 'dos'], b: 'tres' })).toEqual(['uno', 'dos', 'tres'])
  })

  it('solo se llama a la función cuando toca', () => {
    const ahora = new Date('2027-03-10T15:00:00Z')
    expect(tocaIntentar({ estado: 'por_solicitar', proximo_intento: null }, ahora)).toBe(true)
    expect(tocaIntentar({ estado: 'pendiente', proximo_intento: '2027-03-10T14:59:00Z' }, ahora)).toBe(true)
    expect(tocaIntentar({ estado: 'pendiente', proximo_intento: '2027-03-10T15:30:00Z' }, ahora)).toBe(false)
    expect(tocaIntentar({ estado: 'falta_dato', proximo_intento: null }, ahora)).toBe(false)
    expect(tocaIntentar({ estado: 'aceptado', proximo_intento: null }, ahora)).toBe(false)
  })

  it('sumar días respeta meses y años', () => {
    expect(sumarDias('2027-01-31', 1)).toBe('2027-02-01')
    expect(sumarDias('2027-12-20', 30)).toBe('2028-01-19')
    expect(sumarDias('2028-02-28', 1)).toBe('2028-02-29')
  })
})

describe('unit:fe-03 quién puede mandar a emitir', () => {
  it('la administración y las operadoras con pedidos, compras, contabilidad o ferias; no la contadora', () => {
    const op = { rol: 'operador', activo: true }
    expect(puedeFacturar({ rol: 'admin', activo: true })).toBe(true)
    expect(puedeFacturar({ ...op, perm_pedidos: true })).toBe(true)
    expect(puedeFacturar({ ...op, perm_ferias: true })).toBe(true)
    expect(puedeFacturar({ ...op, perm_compras: true })).toBe(true)
    expect(puedeFacturar({ ...op, perm_contabilidad: true })).toBe(true)
    expect(puedeFacturar(op)).toBe(false)
    expect(puedeFacturar({ rol: 'contador', activo: true })).toBe(false)
    expect(puedeFacturar({ rol: 'mayorista', activo: true })).toBe(false)
    expect(puedeFacturar({ rol: 'admin', activo: false })).toBe(false)
    expect(puedeFacturar(null)).toBe(false)
  })
})
