// El archivo que entrega el banco (CSV, texto o Excel .xlsx): leerlo y decir qué
// columna es cada cosa. Todo corre en el dispositivo y sin pantalla, para
// poderlo probar. Este archivo se carga solo cuando alguien elige un extracto.
//
// Aquí no hay ningún formato de banco: se lee una tabla y quien concilia dice
// (una sola vez por cuenta) cuál columna es la fecha, la descripción y el valor.
import { XMLParser } from 'fast-xml-parser'
import { unzipSync } from 'fflate'

/** Un problema con el archivo, dicho para quien lo cargó. */
export class ErrorExtracto extends Error {}

export const MAX_EXTRACTO = 10 * 1024 * 1024
/** El mismo tope que pone la base. */
export const MAX_LINEAS_EXTRACTO = 5000

/** Una celda: texto tal como viene, o un número de verdad (Excel). */
export type Celda = string | number
export type TablaExtracto = Celda[][]

/** Qué es cada columna del archivo. Se guarda por cuenta. */
export interface FormatoExtracto {
  /** Renglón de los títulos (desde 0); −1 si el archivo no trae títulos. */
  encabezado: number
  fecha: number | null
  descripcion: number | null
  referencia: number | null
  /** Una sola columna con signo… */
  valor: number | null
  /** …o dos: lo que entra y lo que sale. */
  entra: number | null
  sale: number | null
  saldo: number | null
  /** Día/mes/año (lo usual) o mes/día/año. Las fechas año-mes-día se reconocen solas. */
  orden_fecha: 'dma' | 'mda'
  decimal: ',' | '.'
}

export interface LineaExtracto {
  fecha: string
  descripcion: string
  referencia: string | null
  valor: number
}

export interface ExtractoLeido {
  lineas: LineaExtracto[]
  /** Renglones sin fecha o sin valor que se dejaron por fuera (títulos, totales). */
  ignorados: number
  /** Renglones con fecha que no se pudieron leer: hay que corregir el formato. */
  errores: string[]
  desde: string | null
  hasta: string | null
  /** Si el archivo trae columna de saldo, lo que se deduce de ella. */
  saldo_inicial: number | null
  saldo_final: number | null
}

// -----------------------------------------------------------------------------
// Leer el archivo
// -----------------------------------------------------------------------------
const empiezaCon = (bytes: Uint8Array, firma: number[]) => firma.every((b, i) => bytes[i] === b)
const ES_ZIP = [0x50, 0x4b, 0x03, 0x04]
const ES_PDF = [0x25, 0x50, 0x44, 0x46]
const ES_XLS_ANTIGUO = [0xd0, 0xcf, 0x11, 0xe0]

/**
 * La tabla que trae el archivo del banco. Se decide por el contenido, no por
 * la extensión: muchos bancos entregan como «.xls» lo que en realidad es texto.
 */
export function leerArchivoExtracto(bytes: Uint8Array): TablaExtracto {
  if (bytes.length === 0) throw new ErrorExtracto('El archivo está vacío.')
  if (bytes.length > MAX_EXTRACTO) throw new ErrorExtracto('El archivo pesa más de 10 MB.')
  if (empiezaCon(bytes, ES_PDF)) {
    throw new ErrorExtracto('Un PDF no se puede leer. En la página del banco descarga los movimientos en Excel o en CSV.')
  }
  if (empiezaCon(bytes, ES_XLS_ANTIGUO)) {
    throw new ErrorExtracto('Ese es un Excel antiguo (.xls). Ábrelo y guárdalo como «Libro de Excel (.xlsx)» o como CSV.')
  }
  const tabla = empiezaCon(bytes, ES_ZIP) ? leerXlsx(bytes) : leerTexto(decodificar(bytes))
  const limpia = tabla.filter((f) => f.some((c) => String(c).trim() !== ''))
  if (limpia.length === 0) throw new ErrorExtracto('El archivo no trae movimientos.')
  return limpia
}

/** UTF-8 si el archivo lo es; si no, el Windows-1252 de Excel en español. */
function decodificar(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes).replace(/^﻿/, '')
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes).replace(/^﻿/, '')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '')
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const SEPARADORES = [';', ',', '\t', '|']

function leerTexto(texto: string): TablaExtracto {
  if (/^\s*<(!doctype|html|table|\?xml)/i.test(texto)) {
    throw new ErrorExtracto('Ese archivo es una página web guardada como Excel. Ábrelo en Excel y guárdalo como «Libro de Excel (.xlsx)» o como CSV.')
  }
  if (texto.includes('\u0000')) {
    throw new ErrorExtracto('No pude leer ese archivo. Descarga los movimientos del banco en Excel (.xlsx) o en CSV.')
  }
  return partirCSV(texto, separadorDe(texto))
}

/** El separador que más columnas da de forma pareja en los primeros renglones. */
function separadorDe(texto: string): string {
  const muestra = texto.split(/\r?\n/).filter((r) => r.trim() !== '').slice(0, 40)
  let mejor = ';'
  let puntaje = 0
  for (const s of SEPARADORES) {
    const columnas = muestra.map((r) => partirCSV(r, s)[0]?.length ?? 1)
    // Cuántos renglones tienen el número de columnas más común (y más de una).
    const cuenta = new Map<number, number>()
    for (const c of columnas) cuenta.set(c, (cuenta.get(c) ?? 0) + 1)
    let p = 0
    for (const [c, n] of cuenta) if (c > 1) p = Math.max(p, n * Math.min(c, 12))
    if (p > puntaje) {
      puntaje = p
      mejor = s
    }
  }
  return mejor
}

/** CSV con comillas de verdad: campos entre comillas, comillas dobladas y saltos dentro. */
export function partirCSV(texto: string, separador: string): string[][] {
  const filas: string[][] = []
  let fila: string[] = []
  let campo = ''
  let entre = false
  let i = 0
  const cerrarCampo = () => {
    fila.push(campo)
    campo = ''
  }
  while (i < texto.length) {
    const c = texto[i]
    if (entre) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"'
          i += 2
          continue
        }
        entre = false
      } else {
        campo += c
      }
    } else if (c === '"' && campo.trim() === '') {
      campo = ''
      entre = true
    } else if (c === separador) {
      cerrarCampo()
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++
      cerrarCampo()
      filas.push(fila)
      fila = []
    } else {
      campo += c
    }
    i++
  }
  if (campo !== '' || fila.length > 0) {
    cerrarCampo()
    filas.push(fila)
  }
  return filas.map((f) => f.map((x) => x.trim()))
}

// --- Excel (.xlsx): un ZIP con XML adentro -----------------------------------
type Nodo = Record<string, unknown>
const lista = (x: unknown): unknown[] => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x])
const nodo = (x: unknown): Nodo => {
  const primero = lista(x)[0]
  return primero !== null && typeof primero === 'object' ? (primero as Nodo) : {}
}
const atributo = (x: unknown, nombre: string): string => {
  const v = nodo(x)[`@_${nombre}`]
  return typeof v === 'string' ? v : ''
}
/** Todo el texto de un nodo (los <t> de una cadena, con o sin formato). */
function textoDe(x: unknown): string {
  if (typeof x === 'string') return x
  if (typeof x === 'number') return String(x)
  if (Array.isArray(x)) return x.map(textoDe).join('')
  if (x !== null && typeof x === 'object') {
    const n = x as Nodo
    if ('t' in n || 'r' in n) return textoDe(n.t) + lista(n.r).map((r) => textoDe(nodo(r).t)).join('')
    return textoDe(n['#text'])
  }
  return ''
}

const NO_ES_EXCEL = 'No pude abrir ese archivo de Excel. Ábrelo y guárdalo otra vez como «Libro de Excel (.xlsx)» o como CSV.'

function analizarXml(bytes: Uint8Array | undefined): Nodo {
  if (!bytes) return {}
  const xml = new TextDecoder('utf-8').decode(bytes)
  if (/<!DOCTYPE/i.test(xml)) throw new ErrorExtracto(NO_ES_EXCEL)
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
    processEntities: true,
  }).parse(xml) as Nodo
}

/** Formatos de número de Excel que son fechas (los que trae de fábrica). */
const FORMATOS_FECHA = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])

function esFormatoFecha(id: number, codigo: string | undefined): boolean {
  if (FORMATOS_FECHA.has(id)) return true
  if (!codigo) return false
  // Sin los textos entre comillas ni los corchetes ([Red], [$-409]).
  const limpio = codigo.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '')
  return /[dmyhs]/i.test(limpio) && !/general/i.test(limpio)
}

/** El número de serie de Excel como fecha «aaaa-mm-dd». */
function fechaDeSerie(serie: number, desde1904: boolean): string | null {
  const dias = Math.floor(serie) + (desde1904 ? 1462 : 0)
  if (!Number.isFinite(dias) || dias < 1 || dias > 2958465) return null
  return new Date(Date.UTC(1899, 11, 30) + dias * 86400000).toISOString().slice(0, 10)
}

function columnaDe(referencia: string): number {
  let n = 0
  for (const c of referencia) {
    const k = c.charCodeAt(0)
    if (k < 65 || k > 90) break
    n = n * 26 + (k - 64)
  }
  return n - 1
}

function leerXlsx(bytes: Uint8Array): TablaExtracto {
  let archivos: Record<string, Uint8Array>
  try {
    archivos = unzipSync(bytes, {
      filter: (a) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(a.name) && a.originalSize <= 5 * MAX_EXTRACTO,
    })
  } catch {
    throw new ErrorExtracto(NO_ES_EXCEL)
  }
  if (!archivos['xl/workbook.xml']) throw new ErrorExtracto(NO_ES_EXCEL)

  try {
    const libro = nodo(analizarXml(archivos['xl/workbook.xml']).workbook)
    const desde1904 = ['1', 'true'].includes(atributo(libro.workbookPr, 'date1904'))

    // La primera hoja, por su relación; si no se encuentra, la primera que haya.
    const idHoja = atributo(lista(nodo(libro.sheets).sheet)[0], 'id')
    const relaciones = lista(nodo(analizarXml(archivos['xl/_rels/workbook.xml.rels']).Relationships).Relationship)
    const destino = atributo(relaciones.find((r) => atributo(r, 'Id') === idHoja), 'Target').replace(/^\/?(xl\/)?/, '')
    const hojas = Object.keys(archivos).filter((n) => n.startsWith('xl/worksheets/')).sort()
    const rutaHoja = archivos[`xl/${destino}`] ? `xl/${destino}` : hojas[0]
    if (!rutaHoja) throw new ErrorExtracto(NO_ES_EXCEL)

    const cadenas = lista(nodo(analizarXml(archivos['xl/sharedStrings.xml']).sst).si).map(textoDe)

    const estilos = nodo(analizarXml(archivos['xl/styles.xml']).styleSheet)
    const propios = new Map<number, string>()
    for (const f of lista(nodo(estilos.numFmts).numFmt)) propios.set(Number(atributo(f, 'numFmtId')), atributo(f, 'formatCode'))
    const estiloEsFecha = lista(nodo(estilos.cellXfs).xf).map((xf) => {
      const id = Number(atributo(xf, 'numFmtId') || 0)
      return esFormatoFecha(id, propios.get(id))
    })

    const tabla: TablaExtracto = []
    for (const fila of lista(nodo(nodo(analizarXml(archivos[rutaHoja]).worksheet).sheetData).row)) {
      const celdas: Celda[] = []
      let siguiente = 0
      for (const c of lista(nodo(fila).c)) {
        const ref = atributo(c, 'r')
        const col = ref ? columnaDe(ref) : siguiente
        siguiente = col + 1
        if (col < 0 || col > 200) continue
        const tipo = atributo(c, 't')
        const crudo = textoDe(nodo(c).v)
        let valor: Celda = ''
        if (tipo === 's') valor = (cadenas[Number(crudo)] ?? '').trim()
        else if (tipo === 'inlineStr') valor = textoDe(nodo(c).is).trim()
        else if (tipo === 'str' || tipo === 'b' || tipo === 'e') valor = crudo.trim()
        else if (crudo.trim() !== '') {
          const n = Number(crudo)
          if (!Number.isFinite(n)) valor = crudo.trim()
          else if (estiloEsFecha[Number(atributo(c, 's') || 0)]) valor = fechaDeSerie(n, desde1904) ?? crudo.trim()
          else valor = n
        }
        while (celdas.length < col) celdas.push('')
        celdas[col] = valor
      }
      tabla.push(celdas)
    }
    return tabla
  } catch (e) {
    if (e instanceof ErrorExtracto) throw e
    throw new ErrorExtracto(NO_ES_EXCEL)
  }
}

// -----------------------------------------------------------------------------
// Fechas y números como los escriben los bancos
// -----------------------------------------------------------------------------
const MESES: Record<string, number> = {
  ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8,
  sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
}

function armarFecha(a: number, m: number, d: number): string | null {
  if (a < 100) a += 2000
  if (a < 1990 || a > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const f = new Date(Date.UTC(a, m - 1, d))
  if (f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Una fecha del archivo como «aaaa-mm-dd», o null si no es una fecha. */
export function leerFecha(celda: Celda | undefined, orden: FormatoExtracto['orden_fecha']): string | null {
  if (celda === undefined) return null
  // Sin la hora, si la trae. Un número solo sirve si es «aaaammdd».
  const t = String(celda).trim().replace(/[T\s]+\d{1,2}:\d{2}.*$/, '').trim()
  if (!t) return null
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t)
  if (m) return armarFecha(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(t)
  if (m) return armarFecha(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{1,2})[-/. ]+([a-záéíóú]{3,})\.?[-/. ]+(\d{2}|\d{4})$/i.exec(t)
  if (m) {
    const mes = MESES[m[2].slice(0, 3).toLowerCase()]
    return mes ? armarFecha(Number(m[3]), mes, Number(m[1])) : null
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t)
  if (!m) return null
  if (orden === 'mda') return armarFecha(Number(m[3]), Number(m[1]), Number(m[2]))
  return armarFecha(Number(m[3]), Number(m[2]), Number(m[1]))
}

/** Un valor del archivo como número, o null si la celda no trae un número. */
export function leerNumero(celda: Celda | undefined, decimal: FormatoExtracto['decimal']): number | null {
  if (celda === undefined) return null
  if (typeof celda === 'number') return Number.isFinite(celda) ? Math.round(celda * 100) / 100 : null
  let t = celda.replace(/[\s $]/g, '').replace(/^(cop|col\$?)/i, '').replace(/(cop)$/i, '')
  if (!t) return null
  let negativo = false
  if (/^\(.*\)$/.test(t)) {
    negativo = true
    t = t.slice(1, -1)
  }
  if (/^[-−–]/.test(t) || /[-−–]$/.test(t)) {
    negativo = !negativo
    t = t.replace(/^[-−–]/, '').replace(/[-−–]$/, '')
  }
  t = t.replace(/^\+/, '')
  const miles = decimal === ',' ? '.' : ','
  t = t.split(miles).join('').replace(/'/g, '')
  if (decimal === ',') t = t.replace(',', '.')
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(t)) return null
  const n = Math.round(Number(t) * 100) / 100
  return negativo ? -n : n
}

// -----------------------------------------------------------------------------
// Qué es cada columna
// -----------------------------------------------------------------------------
const sinTildes = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()

const TITULOS: { campo: 'fecha' | 'descripcion' | 'referencia' | 'valor' | 'entra' | 'sale' | 'saldo'; patron: RegExp }[] = [
  { campo: 'saldo', patron: /saldo|balance/ },
  { campo: 'fecha', patron: /fecha|date/ },
  { campo: 'descripcion', patron: /descripcion|concepto|detalle|transaccion|description|observacion/ },
  { campo: 'entra', patron: /credito|abono|deposito|consignacion|ingreso|entrada|credit/ },
  { campo: 'sale', patron: /debito|cargo|retiro|egreso|salida|debit/ },
  { campo: 'valor', patron: /valor|monto|importe|amount/ },
  { campo: 'referencia', patron: /referencia|documento|numero|comprobante|ref\b|nro|cheque/ },
]

const VACIO: FormatoExtracto = {
  encabezado: -1, fecha: null, descripcion: null, referencia: null, valor: null, entra: null, sale: null, saldo: null,
  orden_fecha: 'dma', decimal: ',',
}

/** Los renglones con datos, sin los títulos. */
function cuerpo(tabla: TablaExtracto, formato: FormatoExtracto): { fila: Celda[]; numero: number }[] {
  return tabla.map((fila, i) => ({ fila, numero: i + 1 })).slice(formato.encabezado + 1)
}

/** Día-mes o mes-día: lo dice el primer número mayor que 12. */
function ordenDeFechas(muestras: Celda[]): FormatoExtracto['orden_fecha'] {
  let orden: FormatoExtracto['orden_fecha'] = 'dma'
  for (const c of muestras) {
    if (typeof c !== 'string') continue
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(c.trim())
    if (!m) continue
    if (Number(m[1]) > 12) return 'dma'
    if (Number(m[2]) > 12) orden = 'mda'
  }
  return orden
}

/** Coma o punto decimal: lo dice un valor con uno o dos decimales al final. */
function decimalDe(muestras: Celda[]): FormatoExtracto['decimal'] {
  let puntos = 0
  let comas = 0
  for (const c of muestras) {
    if (typeof c !== 'string') continue
    const t = c.replace(/[^\d.,]/g, '')
    if (t.includes('.') && t.includes(',')) {
      // «1.234,5» o «1,234.5»: manda el último separador.
      if (t.lastIndexOf('.') > t.lastIndexOf(',')) puntos += 2
      else comas += 2
    } else if (/\.\d{1,2}$/.test(t)) puntos++
    else if (/,\d{1,2}$/.test(t)) comas++
  }
  return puntos > comas ? '.' : ','
}

/** Una primera propuesta, por los títulos de las columnas. Quien concilia la corrige. */
export function adivinarFormato(tabla: TablaExtracto): FormatoExtracto {
  const formato: FormatoExtracto = { ...VACIO }
  // Los títulos: el primer renglón donde se reconocen la fecha y algo más.
  for (let i = 0; i < Math.min(tabla.length, 40); i++) {
    const hallados: Partial<Record<(typeof TITULOS)[number]['campo'], number>> = {}
    tabla[i].forEach((celda, col) => {
      if (typeof celda !== 'string' || celda.length > 40) return
      const t = sinTildes(celda)
      const titulo = TITULOS.find((x) => x.patron.test(t))
      if (titulo && hallados[titulo.campo] === undefined) hallados[titulo.campo] = col
    })
    if (hallados.fecha !== undefined && Object.keys(hallados).length >= 2) {
      formato.encabezado = i
      Object.assign(formato, hallados)
      break
    }
  }
  // Con las dos columnas de entra y sale, la de «valor» sobra.
  if (formato.entra !== null && formato.sale !== null) formato.valor = null
  else if (formato.valor === null && (formato.entra !== null || formato.sale !== null)) {
    formato.valor = formato.entra ?? formato.sale
    formato.entra = null
    formato.sale = null
  } else {
    formato.entra = null
    formato.sale = null
  }

  const filas = cuerpo(tabla, formato).slice(0, 200).map((f) => f.fila)
  if (formato.fecha !== null) formato.orden_fecha = ordenDeFechas(filas.map((f) => f[formato.fecha as number]))
  const numericas = [formato.valor, formato.entra, formato.sale, formato.saldo].filter((c): c is number => c !== null)
  formato.decimal = decimalDe(filas.flatMap((f) => numericas.map((c) => f[c])))
  return formato
}

/** Un formato guardado sirve para este archivo si sus columnas existen. */
export function formatoSirve(formato: FormatoExtracto | null | undefined, tabla: TablaExtracto): formato is FormatoExtracto {
  if (!formato || typeof formato !== 'object') return false
  const ancho = Math.max(...tabla.map((f) => f.length))
  const columnas = [formato.fecha, formato.descripcion, formato.referencia, formato.valor, formato.entra, formato.sale, formato.saldo]
  return typeof formato.encabezado === 'number' && formato.encabezado < tabla.length
    && ['dma', 'mda'].includes(formato.orden_fecha) && [',', '.'].includes(formato.decimal)
    && columnas.every((c) => c === null || (Number.isInteger(c) && c >= 0 && c < ancho))
}

/** Lo que le falta al formato para poder leer el archivo, dicho en una frase. */
export function faltaEnFormato(formato: FormatoExtracto): string | null {
  if (formato.fecha === null) return 'Di cuál columna trae la fecha.'
  if (formato.descripcion === null) return 'Di cuál columna trae la descripción.'
  if (formato.valor === null && formato.entra === null && formato.sale === null) return 'Di cuál columna trae el valor.'
  if (formato.valor === null && (formato.entra === null || formato.sale === null)) {
    return 'Si el valor viene en dos columnas, di cuál trae lo que entra y cuál lo que sale.'
  }
  return null
}

const redondear = (n: number) => Math.round(n * 100) / 100

/** Los movimientos del archivo, ya con el formato aplicado y en orden de fecha. */
export function aplicarFormato(tabla: TablaExtracto, formato: FormatoExtracto): ExtractoLeido {
  const lineas: (LineaExtracto & { saldo: number | null })[] = []
  const errores: string[] = []
  let ignorados = 0
  if (faltaEnFormato(formato)) return { lineas, ignorados, errores, desde: null, hasta: null, saldo_inicial: null, saldo_final: null }

  for (const { fila, numero } of cuerpo(tabla, formato)) {
    if (!fila.some((c) => String(c).trim() !== '')) continue
    const fecha = leerFecha(fila[formato.fecha as number], formato.orden_fecha)
    let valor: number | null
    if (formato.valor !== null) valor = leerNumero(fila[formato.valor], formato.decimal)
    else {
      const entra = leerNumero(fila[formato.entra as number], formato.decimal)
      const sale = leerNumero(fila[formato.sale as number], formato.decimal)
      valor = entra === null && sale === null ? null : redondear(Math.abs(entra ?? 0) - Math.abs(sale ?? 0))
    }
    // Sin fecha no es un movimiento: son títulos, totales o notas del banco.
    if (fecha === null) {
      const celdaFecha = fila[formato.fecha as number]
      if (valor !== null && valor !== 0 && typeof celdaFecha === 'string' && /\d/.test(celdaFecha)) {
        errores.push(`Renglón ${numero}: no entiendo la fecha «${celdaFecha}».`)
      } else ignorados++
      continue
    }
    if (valor === null) {
      const crudo = formato.valor !== null ? fila[formato.valor] : `${fila[formato.entra as number] ?? ''} ${fila[formato.sale as number] ?? ''}`
      if (String(crudo ?? '').trim() === '') ignorados++
      else errores.push(`Renglón ${numero}: no entiendo el valor «${String(crudo).trim()}».`)
      continue
    }
    if (valor === 0) {
      ignorados++
      continue
    }
    const referencia = formato.referencia !== null ? String(fila[formato.referencia] ?? '').trim() : ''
    lineas.push({
      fecha,
      descripcion: String(fila[formato.descripcion as number] ?? '').replace(/\s+/g, ' ').trim() || 'Sin descripción',
      referencia: referencia || null,
      valor,
      saldo: formato.saldo !== null ? leerNumero(fila[formato.saldo], formato.decimal) : null,
    })
  }

  // Algunos bancos entregan lo más reciente primero: se deja en orden de fecha.
  if (lineas.length > 1 && lineas[0].fecha > lineas[lineas.length - 1].fecha) lineas.reverse()
  const ordenadas = lineas.every((l, i) => i === 0 || lineas[i - 1].fecha <= l.fecha)

  let saldoInicial: number | null = null
  let saldoFinal: number | null = null
  if (ordenadas && lineas.length > 0) {
    const primera = lineas[0]
    const ultima = lineas[lineas.length - 1]
    if (primera.saldo !== null && ultima.saldo !== null) {
      // Solo si la columna de saldo es coherente con los movimientos.
      const inicial = redondear(primera.saldo - primera.valor)
      const suma = redondear(lineas.reduce((s, l) => s + l.valor, 0))
      if (redondear(inicial + suma) === ultima.saldo) {
        saldoInicial = inicial
        saldoFinal = ultima.saldo
      }
    }
  }
  if (!ordenadas) lineas.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))

  return {
    lineas: lineas.map(({ fecha, descripcion, referencia, valor }) => ({ fecha, descripcion, referencia, valor })),
    ignorados,
    errores,
    desde: lineas[0]?.fecha ?? null,
    hasta: lineas[lineas.length - 1]?.fecha ?? null,
    saldo_inicial: saldoInicial,
    saldo_final: saldoFinal,
  }
}

const finDeMes = (fecha: string) => {
  const [a, m] = fecha.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
}
const diaSiguiente = (fecha: string) => {
  const [a, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10)
}

/**
 * El periodo que se propone para el extracto: meses completos (así el cierre de
 * mes sabe hasta dónde está conciliado), desde donde terminó el anterior.
 */
export function periodoSugerido(leido: Pick<ExtractoLeido, 'desde' | 'hasta'>, anteriorHasta: string | null, hoy: string): { desde: string; hasta: string } | null {
  const desde = anteriorHasta ? diaSiguiente(anteriorHasta) : leido.desde ? `${leido.desde.slice(0, 8)}01` : null
  if (!desde) return null
  const fin = finDeMes(leido.hasta && leido.hasta > desde ? leido.hasta : desde)
  return { desde, hasta: fin <= hoy ? fin : hoy }
}

/** Lo que falta o sobra para que saldo inicial + movimientos dé el saldo final. */
export function descuadreExtracto(saldoInicial: number, saldoFinal: number, lineas: Pick<LineaExtracto, 'valor'>[]): number {
  return redondear(saldoFinal - saldoInicial - lineas.reduce((s, l) => s + l.valor, 0))
}
