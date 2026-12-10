import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  type AdjuntoCorreo,
  avisoProveedorNuevo,
  clasificarAdjuntos,
  datosParaBandeja,
  firmar,
  fragmentoDeTexto,
  guardarSinPisar,
  hayQueDescargar,
  leerAdjuntos,
  leerCorreo,
  motivoParaMostrar,
  yaExisteEnStorage,
  sePuedeRevisar,
  TOLERANCIA_FIRMA_S,
  verificarFirma,
} from './correo'
import { contenedor, CUFE, xmlFactura } from './ubl.fixtures'

const PDF = strToU8('%PDF-1.7 representación gráfica')
const adjunto = (nombre: string, bytes: Uint8Array | null, tipo: string | null = null): AdjuntoCorreo => ({
  id: `id-${nombre}`,
  nombre,
  tipo,
  tamano: bytes?.length ?? null,
  bytes,
})
// El ZIP que llega en el correo del proveedor: el contenedor con la factura y su PDF.
const envuelta = (xml: string) => contenedor(`<![CDATA[${xml}]]>`)
const zipDelProveedor = (dentro = xmlFactura()) =>
  zipSync({ 'ad0901234567.xml': strToU8(envuelta(dentro)), 'ad0901234567.pdf': PDF })

describe('unit:ubl-03 · el correo con la factura deja una fila por confirmar', () => {
  it('un ZIP con el contenedor (AttachedDocument) es una factura, con su PDF', () => {
    const filas = clasificarAdjuntos([adjunto('FE-1042.zip', zipDelProveedor(), 'application/zip')])
    expect(filas).toHaveLength(1)
    const fila = filas[0]
    if (fila.tipo !== 'factura') throw new Error('no la leyó')
    expect(fila.adjunto).toBe('id-FE-1042.zip')
    expect(fila.archivo.factura.cufe).toBe(CUFE)
    expect(fila.archivo.factura.adquirente.numero_documento).toBe('901234567')
    expect(fila.archivo.pdf?.nombre).toBe('ad0901234567.pdf')
  })

  it('un XML suelto con un PDF aparte: el PDF se le pega a la factura', () => {
    const filas = clasificarAdjuntos([adjunto('factura.xml', strToU8(xmlFactura()), 'text/xml'), adjunto('factura.pdf', PDF, 'application/pdf')])
    expect(filas).toHaveLength(1)
    expect(filas[0].tipo === 'factura' && filas[0].archivo.pdf?.nombre).toBe('factura.pdf')
  })

  it('lo que va a la base trae la factura y dónde quedaron sus archivos', () => {
    const fila = clasificarAdjuntos([adjunto('FE-1042.zip', zipDelProveedor())])[0]
    const correo = leerCorreo('c-1', { from: 'Pradera <f@pradera.test>', subject: 'Factura FE-1042', created_at: '2027-03-02T14:00:00Z' })
    const datos = datosParaBandeja(correo, fila, { xml: `correo/${CUFE}.xml`, pdf: `correo/${CUFE}.pdf` })
    expect(datos).toMatchObject({
      correo_id: 'c-1',
      adjunto: 'id-FE-1042.zip',
      tipo: 'factura',
      remitente: 'Pradera <f@pradera.test>',
      xml_path: `correo/${CUFE}.xml`,
      factura: { cufe: CUFE, numero: 'FE-1042', fecha: '2026-12-05', emisor: { numero_documento: '900123456', dv: 7 } },
    })
  })

  it('un PDF suelto no es factura: el correo queda como «otro correo» con sus primeras líneas', () => {
    const filas = clasificarAdjuntos([adjunto('factura.pdf', PDF, 'application/pdf'), adjunto('logo.png', null, 'image/png')])
    expect(filas).toEqual([{ tipo: 'sin_factura', adjunto: '', detalle: 'Adjuntos: factura.pdf, logo.png' }])
    const correo = leerCorreo('c-2', { from: ['forwarding-noreply@google.test'], subject: 'Confirmación', text: 'Hola:\n\n  Código de confirmación: 123456789  \n' })
    expect(datosParaBandeja(correo, filas[0], { xml: null, pdf: null })).toMatchObject({ tipo: 'sin_factura', fragmento: 'Hola:\nCódigo de confirmación: 123456789' })
    expect(clasificarAdjuntos([])).toEqual([{ tipo: 'sin_factura', adjunto: '', detalle: null }])
  })

  it('una nota crédito o una factura que no cuadra se rechaza con lo que dijo el lector', () => {
    const nota = clasificarAdjuntos([adjunto('nc.xml', strToU8(envuelta(xmlFactura({ raiz: 'CreditNote' }))))])
    expect(nota).toEqual([{ tipo: 'ilegible', adjunto: 'id-nc.xml', detalle: expect.stringContaining('nota crédito') }])
    const mala = clasificarAdjuntos([adjunto('fe.xml', strToU8(xmlFactura({ aPagar: 1 })))])
    expect(mala[0]).toMatchObject({ tipo: 'ilegible', detalle: expect.stringContaining('no cuadran') })
  })

  it('otro XML junto a la factura (p. ej. la respuesta de la DIAN) no estorba', () => {
    const otro = strToU8('<?xml version="1.0"?><ApplicationResponse><ID>1</ID></ApplicationResponse>')
    const filas = clasificarAdjuntos([adjunto('respuesta.xml', otro), adjunto('FE-1042.zip', zipDelProveedor())])
    expect(filas.map((f) => f.tipo)).toEqual(['factura'])
  })

  it('un archivo de más de 10 MB no se descarga y queda rechazado', () => {
    const grande = { id: 'g', nombre: 'enorme.zip', tipo: 'application/zip', tamano: 11 * 1024 * 1024, bytes: null }
    expect(hayQueDescargar(grande)).toBe(false)
    expect(clasificarAdjuntos([grande])[0]).toMatchObject({ tipo: 'ilegible', detalle: 'enorme.zip: el archivo pesa más de 10 MB.' })
    expect(hayQueDescargar({ nombre: 'foto.jpg', tipo: 'image/jpeg', tamano: 100 })).toBe(false)
  })
})

describe('unit:correo-01 · un archivo guardado no se reemplaza', () => {
  const XML = strToU8('<a/>')
  const existe = { error: { statusCode: '409', message: 'The resource already exists' } }
  it('si no estaba, se guarda; si estaba igual (reintento), sigue; si estaba distinto, se deja el de antes', async () => {
    let bajadas = 0
    const bajar = (b: Uint8Array) => async () => {
      bajadas += 1
      return b
    }
    expect(await guardarSinPisar(XML, async () => ({ error: null }), bajar(XML))).toBe('nuevo')
    expect(bajadas).toBe(0)
    expect(await guardarSinPisar(XML, async () => existe, bajar(strToU8('<a/>')))).toBe('igual')
    expect(await guardarSinPisar(XML, async () => existe, bajar(strToU8('<b/>')))).toBe('distinto')
    expect(await guardarSinPisar(XML, async () => existe, async () => null)).toBe('distinto')
  })
  it('otro error de Storage no se esconde', async () => {
    await expect(guardarSinPisar(XML, async () => ({ error: new Error('sin red') }), async () => null)).rejects.toThrow('sin red')
    expect(yaExisteEnStorage({ message: 'Duplicate' })).toBe(true)
    expect(yaExisteEnStorage({ statusCode: '403', message: 'denied' })).toBe(false)
  })
})

describe('unit:ubl-03 · la firma del aviso de Resend', () => {
  const secreto = `whsec_${btoa('secreto-de-prueba-0123456789')}`
  const cuerpo = JSON.stringify({ type: 'email.received', data: { email_id: 'c-1' } })
  const ahora = Date.UTC(2027, 2, 2, 14, 0, 0)
  const ts = String(ahora / 1000)

  it('acepta la firma buena (también entre varias)', async () => {
    const firma = await firmar(secreto, 'msg_1', ts, cuerpo)
    expect(await verificarFirma(secreto, { id: 'msg_1', timestamp: ts, firma: `v1,${firma}` }, cuerpo, ahora)).toBe(true)
    expect(await verificarFirma(secreto, { id: 'msg_1', timestamp: ts, firma: `v1,otra v1,${firma}` }, cuerpo, ahora)).toBe(true)
  })

  it('rechaza un cuerpo alterado, otro secreto, un aviso viejo o sin cabeceras', async () => {
    const firma = `v1,${await firmar(secreto, 'msg_1', ts, cuerpo)}`
    expect(await verificarFirma(secreto, { id: 'msg_1', timestamp: ts, firma }, cuerpo.replace('c-1', 'c-2'), ahora)).toBe(false)
    expect(await verificarFirma(`whsec_${btoa('otro')}`, { id: 'msg_1', timestamp: ts, firma }, cuerpo, ahora)).toBe(false)
    expect(await verificarFirma(secreto, { id: 'msg_2', timestamp: ts, firma }, cuerpo, ahora)).toBe(false)
    const tarde = ahora + (TOLERANCIA_FIRMA_S + 1) * 1000
    expect(await verificarFirma(secreto, { id: 'msg_1', timestamp: ts, firma }, cuerpo, tarde)).toBe(false)
    expect(await verificarFirma(secreto, { id: null, timestamp: ts, firma }, cuerpo, ahora)).toBe(false)
    expect(await verificarFirma('', { id: 'msg_1', timestamp: ts, firma }, cuerpo, ahora)).toBe(false)
  })
})

describe('el correo y sus adjuntos según Resend', () => {
  it('lee la lista de adjuntos y descarta enlaces que no son https', () => {
    expect(
      leerAdjuntos({
        object: 'list',
        data: [
          { id: 'a1', filename: 'FE.zip', content_type: 'application/zip', size: 2048, download_url: 'https://descargas.test/a1' },
          { id: 'a2', filename: 'x.xml', download_url: 'http://inseguro.test/a2' },
        ],
      }),
    ).toEqual([
      { id: 'a1', nombre: 'FE.zip', tipo: 'application/zip', tamano: 2048, url: 'https://descargas.test/a1' },
      { id: 'a2', nombre: 'x.xml', tipo: null, tamano: null, url: null },
    ])
    expect(leerAdjuntos(null)).toEqual([])
  })

  it('el fragmento sale del texto o, si no hay, del HTML sin etiquetas', () => {
    expect(fragmentoDeTexto(null, '<style>p{}</style><p>Código: <b>42</b></p><p>Gracias&nbsp;</p>')).toBe('Código: 42\nGracias')
    expect(fragmentoDeTexto('x'.repeat(2000), null)?.length).toBe(1000)
    expect(fragmentoDeTexto('  ', null)).toBeNull()
  })
})

describe('la bandeja en la pantalla', () => {
  it('dice el motivo en llano', () => {
    const base = { detalle: null, adquirente_nombre: 'La dueña', adquirente_documento: '1020304050' }
    expect(motivoParaMostrar({ ...base, motivo: 'otro_nit' })).toBe('La factura no está a nombre de la empresa (salió a nombre de La dueña).')
    expect(motivoParaMostrar({ ...base, motivo: 'ilegible', detalle: 'nc.xml: Eso es una nota crédito' })).toBe('No se pudo leer: nc.xml: Eso es una nota crédito')
    expect(motivoParaMostrar({ ...base, motivo: null })).toBeNull()
  })

  it('una rechazada a nombre de otro se puede revisar igual; una repetida no', () => {
    expect(sePuedeRevisar({ estado: 'rechazada', motivo: 'otro_nit', xml_path: 'correo/x.xml' })).toBe(true)
    expect(sePuedeRevisar({ estado: 'rechazada', motivo: 'ya_en_bandeja', xml_path: 'correo/x.xml' })).toBe(false)
    expect(sePuedeRevisar({ estado: 'por_confirmar', motivo: null, xml_path: null })).toBe(false)
  })
})

describe('unit:correo-02 · la factura de un proveedor nuevo pide confirmarla', () => {
  it('solo por confirmar y sin proveedor conocido', () => {
    expect(avisoProveedorNuevo({ estado: 'por_confirmar', tercero_id: null })).toMatch(/Proveedor nuevo/)
    expect(avisoProveedorNuevo({ estado: 'por_confirmar', tercero_id: 3 })).toBeNull()
    expect(avisoProveedorNuevo({ estado: 'rechazada', tercero_id: null })).toBeNull()
  })
})
