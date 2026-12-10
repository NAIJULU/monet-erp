// Facturas de prueba (solo para las pruebas: no entran a la app).
// Facturas inventadas, con la forma de las que expide la DIAN (UBL 2.1).
export const CUFE = 'ab12'.repeat(24)

export interface Renglon {
  descripcion: string
  codigo?: string
  cantidad: number
  unidad: string
  base: number
  /** [esquema, valor]: 01 es IVA, 04 es impoconsumo. */
  impuestos?: [string, number][]
}

export interface Opciones {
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

export const RENGLONES: Renglon[] = [
  { descripcion: 'LECHE ENTERA BOLSA 1 L', codigo: 'LE-01', cantidad: 24, unidad: 'LTR', base: 72000 },
  { descripcion: 'Crema de leche x 5 kg', codigo: 'CR-5K', cantidad: 3, unidad: 'NIU', base: 150000, impuestos: [['01', 28500]] },
  { descripcion: 'Bebida de la casa', cantidad: 2, unidad: '94', base: 10000, impuestos: [['04', 800]] },
]

const n = (v: number) => v.toFixed(2)

export function xmlFactura(o: Opciones = {}): string {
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
export const contenedor = (dentro: string) => `<?xml version="1.0" encoding="UTF-8"?>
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
