import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { ErrorFactura, leerArchivoFactura } from './ubl'

// Facturas inventadas, con la forma de las que expide la DIAN (UBL 2.1).
const CUFE = 'ab12'.repeat(24)

interface Renglon {
  descripcion: string
  codigo?: string
  cantidad: number
  unidad: string
  base: number
  /** [esquema, valor]: 01 es IVA, 04 es impoconsumo. */
  impuestos?: [string, number][]
}

interface Opciones {
  raiz?: string
  tipo?: string
  moneda?: string
  cufe?: string | null
  ambiente?: string
  emisor?: { tipo: string; numero: string; dv: string; nombre: string; persona: string }
  cliente?: { numero: string; nombre: string }
  renglones?: Renglon[]
  descuento?: number
  cargo?: number
  anticipo?: number
  /** Para dañar el encabezado. */
  conImpuestos?: number
  aPagar?: number
  medio?: string
}

const RENGLONES: Renglon[] = [
  { descripcion: 'LECHE ENTERA BOLSA 1 L', codigo: 'LE-01', cantidad: 24, unidad: 'LTR', base: 72000 },
  { descripcion: 'Crema de leche x 5 kg', codigo: 'CR-5K', cantidad: 3, unidad: 'NIU', base: 150000, impuestos: [['01', 28500]] },
  { descripcion: 'Bebida de la casa', cantidad: 2, unidad: '94', base: 10000, impuestos: [['04', 800]] },
]

const n = (v: number) => v.toFixed(2)

function xmlFactura(o: Opciones = {}): string {
  const raiz = o.raiz ?? 'Invoice'
  const renglones = o.renglones ?? RENGLONES
  const emisor = o.emisor ?? { tipo: '31', numero: '900123456', dv: '7', nombre: 'Lácteos La Pradera S.A.S.', persona: '1' }
  const cliente = o.cliente ?? { numero: '901234567', nombre: 'Alimentos de Prueba S.A.S.' }
  const bruto = renglones.reduce((s, r) => s + r.base, 0)
  const impuestos = renglones.reduce((s, r) => s + (r.impuestos ?? []).reduce((t, [, v]) => t + v, 0), 0)
  const conImpuestos = o.conImpuestos ?? bruto + impuestos
  const descuento = o.descuento ?? 0
  const cargo = o.cargo ?? 0
  const aPagar = o.aPagar ?? conImpuestos - descuento + cargo - (o.anticipo ?? 0)
  const cufe = o.cufe === undefined ? CUFE : o.cufe
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<${raiz} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${raiz}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:ProfileExecutionID>${o.ambiente ?? '1'}</cbc:ProfileExecutionID>
  <cbc:ID>FE-1042</cbc:ID>
  ${cufe === null ? '' : `<cbc:UUID schemeID="1" schemeName="CUFE-SHA384">${cufe}</cbc:UUID>`}
  <cbc:IssueDate>2026-12-05</cbc:IssueDate>
  <cbc:IssueTime>10:15:00-05:00</cbc:IssueTime>
  <cbc:InvoiceTypeCode>${o.tipo ?? '01'}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${o.moneda ?? 'COP'}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cbc:AdditionalAccountID>${emisor.persona}</cbc:AdditionalAccountID>
    <cac:Party>
      <cac:PartyName><cbc:Name>${emisor.nombre}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>${emisor.nombre}</cbc:RegistrationName>
        <cbc:CompanyID schemeAgencyID="195" schemeID="${emisor.dv}" schemeName="${emisor.tipo}">${emisor.numero}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cbc:AdditionalAccountID>1</cbc:AdditionalAccountID>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>${cliente.nombre}</cbc:RegistrationName>
        <cbc:CompanyID schemeAgencyID="195" schemeName="31">${cliente.numero}</cbc:CompanyID>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:ID>${o.medio ?? '2'}</cbc:ID><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode></cac:PaymentMeans>
  <cac:WithholdingTaxTotal><cbc:TaxAmount currencyID="COP">1500.00</cbc:TaxAmount></cac:WithholdingTaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="COP">${n(bruto)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="COP">${n(bruto)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="COP">${n(conImpuestos)}</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="COP">${n(descuento)}</cbc:AllowanceTotalAmount>
    <cbc:ChargeTotalAmount currencyID="COP">${n(cargo)}</cbc:ChargeTotalAmount>
    <cbc:PrepaidAmount currencyID="COP">${n(o.anticipo ?? 0)}</cbc:PrepaidAmount>
    <cbc:PayableAmount currencyID="COP">${n(aPagar)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  ${renglones
    .map(
      (r, i) => `<cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${r.unidad}">${r.cantidad.toFixed(6)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="COP">${n(r.base)}</cbc:LineExtensionAmount>
    <cbc:FreeOfChargeIndicator>${r.base === 0}</cbc:FreeOfChargeIndicator>
    ${(r.impuestos ?? [])
      .map(
        ([esquema, valor]) => `<cac:TaxTotal>
      <cbc:TaxAmount currencyID="COP">${n(valor)}</cbc:TaxAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="COP">${n(r.base)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="COP">${n(valor)}</cbc:TaxAmount>
        <cac:TaxCategory><cac:TaxScheme><cbc:ID>${esquema}</cbc:ID></cac:TaxScheme></cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>`,
      )
      .join('\n')}
    <cac:Item>
      <cbc:Description>${r.descripcion}</cbc:Description>
      ${r.codigo ? `<cac:SellersItemIdentification><cbc:ID>${r.codigo}</cbc:ID></cac:SellersItemIdentification>` : ''}
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="COP">${n(r.base / r.cantidad)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`,
    )
    .join('\n  ')}
</${raiz}>`
}

/** El contenedor en el que suele llegar la factura por correo. */
const contenedor = (dentro: string) => `<?xml version="1.0" encoding="UTF-8"?>
<AttachedDocument xmlns="urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>FE-1042</cbc:ID>
  <cac:Attachment><cac:ExternalReference>
    <cbc:MimeCode>text/xml</cbc:MimeCode>
    <cbc:Description>${dentro}</cbc:Description>
  </cac:ExternalReference></cac:Attachment>
  <cac:ParentDocumentLineReference>
    <cbc:LineID>1</cbc:LineID>
    <cac:DocumentReference><cbc:ID>FE-1042</cbc:ID><cac:Attachment><cac:ExternalReference>
      <cbc:Description><![CDATA[<ApplicationResponse><cbc:ID xmlns:cbc="x">1</cbc:ID></ApplicationResponse>]]></cbc:Description>
    </cac:ExternalReference></cac:Attachment></cac:DocumentReference>
  </cac:ParentDocumentLineReference>
</AttachedDocument>`

const leer = (xml: string) => leerArchivoFactura(strToU8(xml))
const motivo = (bytes: Uint8Array | string): string => {
  try {
    leerArchivoFactura(typeof bytes === 'string' ? strToU8(bytes) : bytes)
  } catch (e) {
    if (e instanceof ErrorFactura) return e.message
    throw e
  }
  return ''
}
const PDF = strToU8('%PDF-1.7 representación gráfica')

describe('unit:ubl-01 · la factura llega como compra', () => {
  it('lee proveedor, número, fecha y forma de pago', () => {
    const { factura, pdf } = leer(xmlFactura())
    expect(factura.cufe).toBe(CUFE)
    expect(factura.numero).toBe('FE-1042')
    expect(factura.fecha).toBe('2026-12-05')
    expect(factura.formaPago).toBe('credito')
    expect(factura.emisor).toEqual({ tipo_documento: 'NIT', numero_documento: '900123456', dv: 7, nombre: 'Lácteos La Pradera S.A.S.', tipo_persona: 'juridica' })
    expect(factura.adquirente).toEqual({ numero_documento: '901234567', nombre: 'Alimentos de Prueba S.A.S.' })
    expect(pdf).toBeNull()
  })

  it('cada renglón lleva lo pagado con sus impuestos; el IVA aparte y el impoconsumo al costo', () => {
    const { factura } = leer(xmlFactura())
    expect(factura.renglones.map((r) => [r.valor, r.iva])).toEqual([
      [72000, 0],
      [178500, 28500],
      [10800, 0],
    ])
    expect(factura.iva).toBe(28500)
    expect(factura.total).toBe(261300)
    // La retención que informa el proveedor no cambia lo que se paga.
    expect(factura.renglones.reduce((s, r) => s + r.valor, 0)).toBe(factura.total)
  })

  it('reconoce el ítem por el código del vendedor, o por la descripción si no lo trae', () => {
    const [leche, crema, bebida] = leer(xmlFactura()).factura.renglones
    expect([leche.clave, leche.codigo, leche.cantidad, leche.unidadFactura, leche.unidad]).toEqual(['c:le-01', 'LE-01', 24, 'LTR', 'l'])
    expect([crema.clave, crema.unidadFactura, crema.unidad]).toEqual(['c:cr-5k', 'NIU', null])
    expect([bebida.clave, bebida.codigo]).toEqual(['d:bebida de la casa', null])
  })

  it('reparte el descuento y el flete de toda la factura entre los renglones', () => {
    const { factura } = leer(xmlFactura({ descuento: 5000, cargo: 12000 }))
    expect(factura.total).toBe(268300)
    expect(factura.renglones.map((r) => r.valor)).toEqual([73928.82, 183281.86, 11089.32])
    expect(Math.round(factura.renglones.reduce((s, r) => s + r.valor, 0) * 100)).toBe(26830000)
    // El IVA es el de la factura: el descuento global no lo cambia.
    expect(factura.iva).toBe(28500)
  })

  it('un proveedor persona natural con cédula', () => {
    const { factura } = leer(xmlFactura({ emisor: { tipo: '13', numero: '10203040', dv: '5', nombre: 'Marta Gómez', persona: '2' }, medio: '1' }))
    expect(factura.emisor).toEqual({ tipo_documento: 'CC', numero_documento: '10203040', dv: 5, nombre: 'Marta Gómez', tipo_persona: 'natural' })
    expect(factura.formaPago).toBe('contado')
  })

  it('un obsequio no entra a la compra y se avisa', () => {
    const { factura } = leer(xmlFactura({ renglones: [...RENGLONES, { descripcion: 'Muestra gratis', cantidad: 1, unidad: 'NIU', base: 0 }] }))
    expect(factura.renglones).toHaveLength(3)
    expect(factura.obsequios).toEqual(['Muestra gratis'])
  })

  it('la lee igual dentro del contenedor del correo (con CDATA o escapada)', () => {
    const suelta = leer(xmlFactura()).factura
    expect(leer(contenedor(`<![CDATA[${xmlFactura()}]]>`)).factura).toEqual(suelta)
    const escapada = xmlFactura().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    expect(leer(contenedor(escapada)).factura).toEqual(suelta)
  })

  it('del ZIP toma la factura y el PDF, y guarda el XML tal como llegó', () => {
    const original = strToU8(contenedor(`<![CDATA[${xmlFactura()}]]>`))
    const zip = zipSync({ 'ad0900123456.xml': original, 'fv0900123456.pdf': PDF, 'leeme.txt': strToU8('hola') })
    const r = leerArchivoFactura(zip)
    expect(r.factura.numero).toBe('FE-1042')
    expect(r.xml).toEqual(original)
    expect(r.pdf?.nombre).toBe('fv0900123456.pdf')
    expect(r.pdf?.bytes).toEqual(PDF)
  })

  it('respeta la codificación que declara el archivo', () => {
    const latin = xmlFactura().replace('encoding="UTF-8"', 'encoding="ISO-8859-1"')
    const bytes = Uint8Array.from(latin, (c) => c.charCodeAt(0))
    expect(leerArchivoFactura(bytes).factura.emisor.nombre).toBe('Lácteos La Pradera S.A.S.')
    const conMarca = new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8(xmlFactura())])
    expect(leerArchivoFactura(conMarca).factura.numero).toBe('FE-1042')
  })
})

describe('unit:ubl-02 · si los valores no cuadran, no se confirma desde el XML', () => {
  const NO_CUADRA = 'Los valores de la factura no cuadran entre sí: regístrala a mano y adjunta la foto.'

  it('los renglones no suman el total del encabezado', () => {
    expect(motivo(xmlFactura({ conImpuestos: 261400, aPagar: 261400 }))).toBe(NO_CUADRA)
  })

  it('el encabezado no da el total a pagar', () => {
    expect(motivo(xmlFactura({ aPagar: 261300.01 }))).toBe(NO_CUADRA)
    expect(motivo(xmlFactura({ descuento: 5000, aPagar: 261300 }))).toBe(NO_CUADRA)
  })

  it('un obsequio que trae impuestos', () => {
    expect(motivo(xmlFactura({ renglones: [...RENGLONES, { descripcion: 'Muestra', cantidad: 1, unidad: 'NIU', base: 0, impuestos: [['01', 190]] }] }))).toBe(NO_CUADRA)
  })

  it('una diferencia de un centavo también cuenta', () => {
    const renglones: Renglon[] = [{ descripcion: 'Azúcar', cantidad: 1, unidad: 'KGM', base: 1000.01, impuestos: [['01', 190]] }]
    expect(leer(xmlFactura({ renglones })).factura.total).toBe(1190.01)
    expect(motivo(xmlFactura({ renglones, conImpuestos: 1190, aPagar: 1190 }))).toBe(NO_CUADRA)
  })
})

describe('archivos que no se pueden cargar', () => {
  it('el PDF elegido por error', () => {
    expect(motivo(PDF)).toBe('Ese es el PDF. Necesito el XML o el ZIP del mismo correo.')
  })

  it('una nota crédito, suelta o en su contenedor', () => {
    expect(motivo(xmlFactura({ raiz: 'CreditNote' }))).toMatch(/nota crédito o débito/)
    expect(motivo(contenedor(`<![CDATA[${xmlFactura({ raiz: 'DebitNote' })}]]>`))).toMatch(/nota crédito o débito/)
  })

  it('otro documento, otra moneda, una factura de prueba o con anticipo', () => {
    expect(motivo(xmlFactura({ tipo: '05' }))).toMatch(/no es una factura de venta corriente/)
    expect(motivo(xmlFactura({ moneda: 'USD' }))).toMatch(/otra moneda \(USD\)/)
    expect(motivo(xmlFactura({ ambiente: '2' }))).toMatch(/factura de prueba/)
    expect(motivo(xmlFactura({ anticipo: 50000 }))).toMatch(/anticipo/)
  })

  it('sin el código único de la DIAN', () => {
    expect(motivo(xmlFactura({ cufe: null }))).toMatch(/CUFE/)
    expect(motivo(xmlFactura({ cufe: 'abc123' }))).toMatch(/CUFE/)
  })

  it('un XML con DOCTYPE, otro XML cualquiera o un archivo que no es XML', () => {
    const NO_ES = /no es una factura electrónica/
    expect(motivo(xmlFactura().replace('<Invoice', '<!DOCTYPE Invoice [<!ENTITY a "b">]>\n<Invoice'))).toMatch(NO_ES)
    expect(motivo('<?xml version="1.0"?><ApplicationResponse><ID>1</ID></ApplicationResponse>')).toMatch(NO_ES)
    expect(motivo('hola, esto no es nada')).toMatch(NO_ES)
    expect(motivo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).toMatch(NO_ES)
  })

  it('un ZIP sin factura, con varias o dañado', () => {
    expect(motivo(zipSync({ 'fv.pdf': PDF, 'acuse.xml': strToU8('<ApplicationResponse/>') }))).toMatch(/no trae una factura electrónica/)
    const otra = xmlFactura({ cufe: 'cd34'.repeat(24) })
    expect(motivo(zipSync({ 'a.xml': strToU8(xmlFactura()), 'b.xml': strToU8(otra) }))).toMatch(/varias facturas/)
    expect(motivo(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9]))).toMatch(/No pude abrir ese ZIP/)
  })

  it('un archivo de más de 10 MB', () => {
    expect(motivo(new Uint8Array(10 * 1024 * 1024 + 1))).toBe('El archivo pesa más de 10 MB.')
  })
})
