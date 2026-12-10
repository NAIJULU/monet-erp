// Lee la factura electrónica que manda un proveedor (UBL 2.1 de la DIAN): el
// XML suelto, el «contenedor» (AttachedDocument) o el ZIP del correo. No usa
// el navegador para leer el XML: lo usan la app (se carga solo al elegir una
// factura) y la función que recibe facturas por correo.
//
// Lo que no se pudo confirmar contra el anexo técnico de la DIAN no se usa:
// los valores tienen que cuadrar al centavo (sin tolerancia de redondeo), no
// se deduce el régimen del proveedor y una factura con anticipo se registra a
// mano.
import { XMLParser } from 'fast-xml-parser'
import { unzipSync } from 'fflate'
import { claveItem, type EmisorFactura, type FacturaLeida, MAX_ARCHIVO, type RenglonFactura, type TipoDocumento, type Unidad } from './factura-base.ts'

/** Un problema con el archivo, dicho para quien lo cargó. */
export class ErrorFactura extends Error {
  /** El archivo no es una factura (otro XML, un PDF, un ZIP sin factura): no es un error de la factura. */
  noEsFactura = false
}

const noEsFactura = (mensaje: string) => {
  const e = new ErrorFactura(mensaje)
  e.noEsFactura = true
  return e
}

export interface ArchivoFactura {
  factura: FacturaLeida
  /** El XML tal como llegó: es lo que se guarda como soporte. */
  xml: Uint8Array
  /** La representación gráfica, si el ZIP la trae. */
  pdf: { nombre: string; bytes: Uint8Array } | null
}

const A_MANO = 'Regístrala a mano y adjunta la foto.'
const NO_CUADRA = `Los valores de la factura no cuadran entre sí: regístrala a mano y adjunta la foto.`
const NO_ES_FACTURA = 'Ese archivo no es una factura electrónica. Busca el XML o el ZIP que llegó en el correo del proveedor.'

/** Tipo de documento según la DIAN (el atributo schemeName del emisor). */
const TIPO_DOCUMENTO: Record<string, TipoDocumento> = { '31': 'NIT', '13': 'CC', '22': 'CE', '41': 'PAS' }
/** Unidades de peso y volumen (UN/ECE rec. 20). Las demás se preguntan. */
const UNIDAD: Record<string, Unidad> = { KGM: 'kg', GRM: 'g', LTR: 'l', MLT: 'ml' }
/** El IVA entre los tributos de la factura. */
const ESQUEMA_IVA = '01'

type Nodo = Record<string, unknown>

const lista = (x: unknown): unknown[] => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x])
const nodo = (x: unknown): Nodo => {
  const primero = lista(x)[0]
  return primero !== null && typeof primero === 'object' ? (primero as Nodo) : {}
}
const hijo = (x: unknown, ...ruta: string[]): unknown => ruta.reduce<unknown>((n, clave) => nodo(n)[clave], x)
const texto = (x: unknown): string => {
  const primero = lista(x)[0]
  if (typeof primero === 'string') return primero.trim()
  if (typeof primero === 'number') return String(primero)
  if (primero !== null && typeof primero === 'object') return texto((primero as Nodo)['#text'])
  return ''
}
const atributo = (x: unknown, nombre: string): string => {
  const primero = lista(x)[0]
  const v = primero !== null && typeof primero === 'object' ? (primero as Nodo)[`@_${nombre}`] : undefined
  return typeof v === 'string' ? v.trim() : ''
}

/** Un valor en centavos (enteros: las sumas no pierden precisión). */
function centavos(x: unknown, obligatorio = false): number {
  const t = texto(x)
  if (!t) {
    if (obligatorio) throw new ErrorFactura(NO_CUADRA)
    return 0
  }
  const n = Number(t)
  if (!Number.isFinite(n)) throw new ErrorFactura(NO_CUADRA)
  return Math.round(n * 100)
}
const pesos = (c: number) => c / 100

function analizar(xml: string): Nodo {
  // Una factura no trae DOCTYPE; con él se pueden armar archivos tramposos.
  if (/<!DOCTYPE/i.test(xml)) throw noEsFactura(NO_ES_FACTURA)
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      removeNSPrefix: true,
      parseTagValue: false,
      parseAttributeValue: false,
      ignoreDeclaration: true,
      ignorePiTags: true,
      trimValues: true,
    })
    return parser.parse(xml) as Nodo
  } catch {
    throw noEsFactura(NO_ES_FACTURA)
  }
}

/** El XML como texto, respetando la codificación que declara. */
function decodificar(bytes: Uint8Array): string {
  const inicio = new TextDecoder('latin1').decode(bytes.subarray(0, 200))
  const declarada = /^﻿?(?:ï»¿)?\s*<\?xml[^>]*encoding=["']([^"']+)["']/i.exec(inicio)?.[1] ?? 'utf-8'
  let t: string
  try {
    t = new TextDecoder(declarada).decode(bytes)
  } catch {
    t = new TextDecoder('utf-8').decode(bytes)
  }
  return t.replace(/^﻿/, '')
}

/** La factura dentro del archivo: viene suelta o envuelta en un contenedor. */
function raizFactura(xml: string): Nodo | null {
  const doc = analizar(xml)
  if (doc.Invoice) return nodo(doc.Invoice)
  if (doc.AttachedDocument) {
    const dentro = texto(hijo(doc.AttachedDocument, 'Attachment', 'ExternalReference', 'Description'))
    if (!dentro) throw noEsFactura(NO_ES_FACTURA)
    const interior = analizar(dentro)
    if (interior.Invoice) return nodo(interior.Invoice)
    if (interior.CreditNote || interior.DebitNote) throw new ErrorFactura(`Eso es una nota crédito o débito, no una factura. ${A_MANO}`)
    throw noEsFactura(NO_ES_FACTURA)
  }
  if (doc.CreditNote || doc.DebitNote) throw new ErrorFactura(`Eso es una nota crédito o débito, no una factura. ${A_MANO}`)
  return null
}

function leerEmisor(factura: Nodo): EmisorFactura {
  const parte = hijo(factura, 'AccountingSupplierParty')
  const fiscal = hijo(parte, 'Party', 'PartyTaxScheme')
  const documento = hijo(fiscal, 'CompanyID')
  const numero = texto(documento).replace(/[^0-9A-Za-z]/g, '')
  const nombre = texto(hijo(fiscal, 'RegistrationName')) || texto(hijo(parte, 'Party', 'PartyLegalEntity', 'RegistrationName')) || texto(hijo(parte, 'Party', 'PartyName', 'Name'))
  if (!numero || !nombre) throw new ErrorFactura(`La factura no dice quién la expidió. ${A_MANO}`)
  const dv = atributo(documento, 'schemeID')
  const persona = texto(hijo(parte, 'AdditionalAccountID'))
  return {
    tipo_documento: TIPO_DOCUMENTO[atributo(documento, 'schemeName')] ?? 'OTRO',
    numero_documento: numero,
    dv: /^\d$/.test(dv) ? Number(dv) : null,
    nombre: nombre.slice(0, 120),
    tipo_persona: persona === '1' ? 'juridica' : persona === '2' ? 'natural' : null,
  }
}

interface RenglonCrudo {
  orden: number
  codigo: string | null
  descripcion: string
  cantidad: number
  unidadFactura: string | null
  /** En centavos. */
  base: number
  iva: number
  otros: number
}

function leerRenglon(linea: unknown, i: number): RenglonCrudo {
  const base = centavos(hijo(linea, 'LineExtensionAmount'), true)
  let iva = 0
  let otros = 0
  for (const total of lista(nodo(linea).TaxTotal)) {
    const delTotal = centavos(hijo(total, 'TaxAmount'), true)
    let suma = 0
    for (const sub of lista(nodo(total).TaxSubtotal)) {
      const valor = centavos(hijo(sub, 'TaxAmount'), true)
      suma += valor
      if (texto(hijo(sub, 'TaxCategory', 'TaxScheme', 'ID')) === ESQUEMA_IVA) iva += valor
      else otros += valor
    }
    if (suma !== delTotal) throw new ErrorFactura(NO_CUADRA)
  }
  const item = hijo(linea, 'Item')
  const propio = lista(nodo(item).StandardItemIdentification)
    .map((s) => hijo(s, 'ID'))
    .find((id) => atributo(id, 'schemeID') === '999')
  const codigo = texto(hijo(item, 'SellersItemIdentification', 'ID')) || texto(propio)
  const cantidad = Number(texto(hijo(linea, 'InvoicedQuantity')))
  const unidad = atributo(hijo(linea, 'InvoicedQuantity'), 'unitCode')
  return {
    orden: i + 1,
    codigo: codigo ? codigo.slice(0, 120) : null,
    descripcion: (texto(hijo(item, 'Description')) || `Ítem ${i + 1}`).slice(0, 200),
    cantidad: Number.isFinite(cantidad) ? cantidad : 0,
    unidadFactura: unidad || null,
    base,
    iva,
    otros,
  }
}

/** Reparte `ajuste` (centavos) en proporción a los pesos; el resto lo lleva el mayor. */
function repartir(ajuste: number, valores: number[]): number[] {
  const total = valores.reduce((s, v) => s + v, 0)
  if (ajuste === 0 || total === 0) return valores.map(() => 0)
  const partes = valores.map((v) => Math.round((ajuste * v) / total))
  const mayor = valores.indexOf(Math.max(...valores))
  partes[mayor] += ajuste - partes.reduce((s, p) => s + p, 0)
  return partes
}

/** La factura (el nodo `Invoice`) como la compra que se va a registrar. */
function leerFactura(factura: Nodo): FacturaLeida {
  if (texto(factura.ProfileExecutionID) === '2') throw new ErrorFactura('Esa es una factura de prueba del proveedor, no una factura real.')
  if (texto(factura.InvoiceTypeCode) !== '01') throw new ErrorFactura(`Ese documento no es una factura de venta corriente. ${A_MANO}`)
  const moneda = texto(factura.DocumentCurrencyCode)
  if (moneda && moneda !== 'COP') throw new ErrorFactura(`La factura está en otra moneda (${moneda}). ${A_MANO}`)
  const cufe = texto(factura.UUID).toLowerCase()
  if (!/^[0-9a-f]{96}$/.test(cufe)) throw new ErrorFactura(`La factura no trae el código único de la DIAN (CUFE). ${A_MANO}`)
  const numero = texto(factura.ID)
  const fecha = texto(factura.IssueDate).slice(0, 10)
  if (!numero || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ErrorFactura(NO_ES_FACTURA)

  const totales = hijo(factura, 'LegalMonetaryTotal')
  const bruto = centavos(hijo(totales, 'LineExtensionAmount'), true)
  const conImpuestos = centavos(hijo(totales, 'TaxInclusiveAmount'), true)
  const descuentos = centavos(hijo(totales, 'AllowanceTotalAmount'))
  const cargos = centavos(hijo(totales, 'ChargeTotalAmount'))
  const redondeo = centavos(hijo(totales, 'PayableRoundingAmount'))
  const aPagar = centavos(hijo(totales, 'PayableAmount'), true)
  if (centavos(hijo(totales, 'PrepaidAmount')) !== 0) throw new ErrorFactura(`La factura trae un anticipo. ${A_MANO}`)

  const crudos = lista(factura.InvoiceLine).map(leerRenglon)
  const obsequios: string[] = []
  const cobrados = crudos.filter((r) => {
    if (r.base !== 0) return true
    // Un obsequio con impuestos cambia el total: no se puede confirmar desde aquí.
    if (r.iva + r.otros !== 0) throw new ErrorFactura(NO_CUADRA)
    obsequios.push(r.descripcion)
    return false
  })
  if (cobrados.length === 0) throw new ErrorFactura(NO_CUADRA)
  if (cobrados.some((r) => r.base < 0 || r.iva < 0 || r.otros < 0 || r.cantidad <= 0)) throw new ErrorFactura(NO_CUADRA)

  // CA 5.3: los renglones dan el encabezado, y el encabezado da lo que se paga.
  const conSusImpuestos = cobrados.map((r) => r.base + r.iva + r.otros)
  if (cobrados.reduce((s, r) => s + r.base, 0) !== bruto) throw new ErrorFactura(NO_CUADRA)
  if (conSusImpuestos.reduce((s, v) => s + v, 0) !== conImpuestos) throw new ErrorFactura(NO_CUADRA)
  if (conImpuestos - descuentos + cargos + redondeo !== aPagar) throw new ErrorFactura(NO_CUADRA)

  // Descuentos y cargos de toda la factura (p. ej. el flete) hacen parte del costo.
  const ajustes = repartir(aPagar - conImpuestos, conSusImpuestos)
  const renglones = cobrados.map((r, i): RenglonFactura => {
    const valor = conSusImpuestos[i] + ajustes[i]
    if (valor <= 0 || r.iva >= valor) throw new ErrorFactura(NO_CUADRA)
    return {
      orden: r.orden,
      clave: claveItem(r.codigo, r.descripcion),
      codigo: r.codigo,
      descripcion: r.descripcion,
      cantidad: r.cantidad,
      unidadFactura: r.unidadFactura,
      unidad: r.unidadFactura ? (UNIDAD[r.unidadFactura.toUpperCase()] ?? null) : null,
      valor: pesos(valor),
      iva: pesos(r.iva),
    }
  })

  const medio = texto(hijo(factura, 'PaymentMeans', 'ID'))
  const cliente = hijo(factura, 'AccountingCustomerParty', 'Party')
  const docCliente = texto(hijo(cliente, 'PartyTaxScheme', 'CompanyID')) || texto(hijo(cliente, 'PartyIdentification', 'ID'))
  const nombreCliente = texto(hijo(cliente, 'PartyTaxScheme', 'RegistrationName')) || texto(hijo(cliente, 'PartyLegalEntity', 'RegistrationName')) || texto(hijo(cliente, 'PartyName', 'Name'))
  return {
    cufe,
    numero: numero.slice(0, 60),
    fecha,
    formaPago: medio === '1' ? 'contado' : medio === '2' ? 'credito' : null,
    emisor: leerEmisor(factura),
    adquirente: { numero_documento: docCliente || null, nombre: nombreCliente ? nombreCliente.slice(0, 120) : null },
    renglones,
    obsequios,
    iva: pesos(cobrados.reduce((s, r) => s + r.iva, 0)),
    total: pesos(aPagar),
  }
}

const empiezaCon = (bytes: Uint8Array, firma: number[]) => firma.every((b, i) => bytes[i] === b)
const ES_PDF = [0x25, 0x50, 0x44, 0x46] // %PDF
const ES_ZIP = [0x50, 0x4b, 0x03, 0x04] // PK..

/** Lo máximo que se abre de un ZIP: archivos XML o PDF y su peso ya abierto. */
export const MAX_ARCHIVOS_ZIP = 20
export const MAX_PESO_ZIP = 20 * 1024 * 1024

/**
 * Lee el archivo que eligió la persona. Lo reconoce por su contenido, no por
 * la extensión. Si no se puede usar, lanza `ErrorFactura` con el motivo.
 */
export function leerArchivoFactura(bytes: Uint8Array): ArchivoFactura {
  if (bytes.length > MAX_ARCHIVO) throw new ErrorFactura('El archivo pesa más de 10 MB.')
  if (empiezaCon(bytes, ES_PDF)) throw noEsFactura('Ese es el PDF. Necesito el XML o el ZIP del mismo correo.')
  if (!empiezaCon(bytes, ES_ZIP)) {
    const raiz = raizFactura(decodificar(bytes))
    if (!raiz) throw noEsFactura(NO_ES_FACTURA)
    return { factura: leerFactura(raiz), xml: bytes, pdf: null }
  }

  // Un ZIP pequeño puede abrirse en gigas («bomba»): se cuentan los archivos que
  // se van a abrir y lo que dicen pesar, y se para antes de abrirlos.
  let archivos: Record<string, Uint8Array>
  let abiertos = 0
  let pesoAbierto = 0
  let demasiado = false
  try {
    archivos = unzipSync(bytes, {
      filter: (a) => {
        if (!/\.(xml|pdf)$/i.test(a.name) || a.name.startsWith('__MACOSX/') || a.originalSize > MAX_ARCHIVO) return false
        abiertos += 1
        pesoAbierto += a.originalSize
        if (abiertos > MAX_ARCHIVOS_ZIP || pesoAbierto > MAX_PESO_ZIP) {
          demasiado = true
          throw new Error('ZIP demasiado grande')
        }
        return true
      },
    })
  } catch {
    if (demasiado) throw new ErrorFactura('Ese ZIP trae demasiados archivos o pesa demasiado al abrirlo. Carga solo el ZIP de una factura.')
    throw new ErrorFactura('No pude abrir ese ZIP. Descárgalo otra vez del correo del proveedor.')
  }
  const facturas: { xml: Uint8Array; raiz: Nodo }[] = []
  let pdf: ArchivoFactura['pdf'] = null
  for (const [nombre, contenido] of Object.entries(archivos)) {
    if (/\.pdf$/i.test(nombre)) {
      if (!pdf && empiezaCon(contenido, ES_PDF)) pdf = { nombre: nombre.split('/').pop() ?? 'factura.pdf', bytes: contenido }
      continue
    }
    const raiz = raizFactura(decodificar(contenido))
    if (raiz) facturas.push({ xml: contenido, raiz })
  }
  if (facturas.length === 0) throw noEsFactura('Ese ZIP no trae una factura electrónica. Busca el ZIP que llegó en el correo del proveedor.')
  if (facturas.length > 1) throw new ErrorFactura('Ese ZIP trae varias facturas. Carga una sola a la vez.')
  return { factura: leerFactura(facturas[0].raiz), xml: facturas[0].xml, pdf }
}
