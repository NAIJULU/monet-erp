// Facturas electrónicas inventadas para las pruebas de interfaz, con la forma
// de las que expide la DIAN (UBL 2.1). Ningún dato es de un proveedor real.
import { strToU8, zipSync } from 'fflate'

const n = (v) => v.toFixed(2)

/** Un CUFE inventado (96 caracteres hexadecimales) distinto por cada número. */
export const cufeDePrueba = (k) => k.toString(16).padStart(4, '0').repeat(24)

/**
 * El XML de una factura. Cada renglón: { descripcion, codigo?, cantidad, unidad, base, iva? }.
 * `aPagar` deja dañar el total, para probar que una factura que no cuadra no se carga.
 */
export function xmlFactura({ cufe, numero, fecha, renglones, cliente = { numero: '901234567', nombre: 'Alimentos de Prueba S.A.S.' }, aPagar = null }) {
  const bruto = renglones.reduce((s, r) => s + r.base, 0)
  const conImpuestos = bruto + renglones.reduce((s, r) => s + (r.iva ?? 0), 0)
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:ProfileExecutionID>1</cbc:ProfileExecutionID>
  <cbc:ID>${numero}</cbc:ID>
  <cbc:UUID schemeID="1" schemeName="CUFE-SHA384">${cufe}</cbc:UUID>
  <cbc:IssueDate>${fecha}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>01</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>COP</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cbc:AdditionalAccountID>1</cbc:AdditionalAccountID>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>Lácteos La Pradera S.A.S.</cbc:RegistrationName>
        <cbc:CompanyID schemeAgencyID="195" schemeID="7" schemeName="31">900123456</cbc:CompanyID>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cbc:AdditionalAccountID>1</cbc:AdditionalAccountID>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>${cliente.nombre}</cbc:RegistrationName>
        <cbc:CompanyID schemeAgencyID="195" schemeName="${cliente.numero === '222222222222' ? '13' : '31'}">${cliente.numero}</cbc:CompanyID>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:ID>1</cbc:ID><cbc:PaymentMeansCode>10</cbc:PaymentMeansCode></cac:PaymentMeans>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="COP">${n(bruto)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="COP">${n(bruto)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="COP">${n(conImpuestos)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="COP">${n(aPagar ?? conImpuestos)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  ${renglones
    .map(
      (r, i) => `<cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${r.unidad}">${r.cantidad.toFixed(6)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="COP">${n(r.base)}</cbc:LineExtensionAmount>
    ${
      r.iva
        ? `<cac:TaxTotal>
      <cbc:TaxAmount currencyID="COP">${n(r.iva)}</cbc:TaxAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="COP">${n(r.base)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="COP">${n(r.iva)}</cbc:TaxAmount>
        <cac:TaxCategory><cac:TaxScheme><cbc:ID>01</cbc:ID></cac:TaxScheme></cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>`
        : ''
    }
    <cac:Item>
      <cbc:Description>${r.descripcion}</cbc:Description>
      ${r.codigo ? `<cac:SellersItemIdentification><cbc:ID>${r.codigo}</cbc:ID></cac:SellersItemIdentification>` : ''}
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="COP">${n(r.base / r.cantidad)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`,
    )
    .join('\n  ')}
</Invoice>`
}

/** El archivo como lo recibe el selector: { name, mimeType, buffer }. */
export const archivoXml = (nombre, xml) => ({ name: nombre, mimeType: 'text/xml', buffer: Buffer.from(xml, 'utf8') })

/** El ZIP del correo: la factura y su PDF. */
export const archivoZip = (nombre, xml, pdf) => ({
  name: nombre,
  mimeType: 'application/zip',
  buffer: Buffer.from(zipSync({ [nombre.replace(/\.zip$/, '.xml')]: strToU8(xml), [nombre.replace(/\.zip$/, '.pdf')]: new Uint8Array(pdf) })),
})
