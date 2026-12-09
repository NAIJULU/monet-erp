// La factura electrónica de un proveedor, ya leída, y cómo se convierte en una
// compra: a qué proveedor corresponde, qué es cada renglón y cuánto trae.
// Aquí no se lee el archivo (eso es lib/ubl, que se carga solo al elegirlo).
import type { DestinoLinea, LineaBorrador } from './compras'
import type { Unidad } from './tipos'
import { compatibles } from './unidades'

export type TipoDocumento = 'NIT' | 'CC' | 'CE' | 'PAS' | 'OTRO'

export const NOMBRE_DOCUMENTO: Record<TipoDocumento, string> = {
  NIT: 'NIT',
  CC: 'Cédula',
  CE: 'Cédula de extranjería',
  PAS: 'Pasaporte',
  OTRO: 'Documento',
}

/** Quien expidió la factura. */
export interface EmisorFactura {
  tipo_documento: TipoDocumento
  numero_documento: string
  /** Dígito de verificación, si la factura lo trae. */
  dv: number | null
  nombre: string
  tipo_persona: 'natural' | 'juridica' | null
}

export interface RenglonFactura {
  orden: number
  /** Con esto se reconoce el mismo ítem en la siguiente factura del proveedor. */
  clave: string
  codigo: string | null
  descripcion: string
  cantidad: number
  /** La unidad tal como la escribe la factura (código UN/ECE). */
  unidadFactura: string | null
  /** La misma unidad, cuando es de peso o de volumen. */
  unidad: Unidad | null
  /** Lo pagado por el renglón, con sus impuestos y su parte de descuentos y cargos. */
  valor: number
  /** El IVA del renglón (ya está dentro del valor). */
  iva: number
}

export interface FacturaLeida {
  cufe: string
  numero: string
  fecha: string
  formaPago: 'contado' | 'credito' | null
  emisor: EmisorFactura
  /** A nombre de quién salió. */
  adquirente: { numero_documento: string | null; nombre: string | null }
  renglones: RenglonFactura[]
  /** Renglones sin valor (obsequios): no entran a la compra. */
  obsequios: string[]
  iva: number
  total: number
}

/** El adquirente genérico de la DIAN cuando no se identifica al comprador. */
export const CONSUMIDOR_FINAL = '222222222222'

const soloAlfanumerico = (t: string | null | undefined) => (t ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()

/** Sin tildes, en minúscula y con un solo espacio entre palabras. */
export function normalizarTexto(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Por el código del vendedor; si la factura no lo trae, por la descripción. */
export function claveItem(codigo: string | null, descripcion: string): string {
  const c = codigo?.trim()
  return (c ? `c:${normalizarTexto(c)}` : `d:${normalizarTexto(descripcion)}`).slice(0, 200)
}

/** El mismo documento, se haya guardado con o sin el dígito de verificación. */
export function mismoDocumento(guardado: string | null | undefined, emisor: Pick<EmisorFactura, 'numero_documento' | 'dv'>): boolean {
  const g = soloAlfanumerico(guardado)
  const n = soloAlfanumerico(emisor.numero_documento)
  if (!g || !n) return false
  return g === n || (emisor.dv !== null && g === `${n}${emisor.dv}`)
}

interface ProveedorConocido {
  id: number
  nombre: string
  numero_documento: string | null
}

/**
 * El proveedor de la factura entre los que ya existen: por documento; y si no
 * aparece, los que se llaman parecido y no tienen documento (para no duplicarlo).
 */
export function buscarProveedor<P extends ProveedorConocido>(proveedores: P[], emisor: EmisorFactura): { exacto: P | null; parecidos: P[] } {
  const exacto = proveedores.find((p) => mismoDocumento(p.numero_documento, emisor)) ?? null
  if (exacto) return { exacto, parecidos: [] }
  const nombre = normalizarTexto(emisor.nombre)
  const parecidos = proveedores.filter((p) => {
    if (p.numero_documento) return false
    const n = normalizarTexto(p.nombre)
    return n.length >= 3 && nombre.length >= 3 && (n.includes(nombre) || nombre.includes(n))
  })
  return { exacto: null, parecidos: parecidos.slice(0, 3) }
}

/**
 * Por qué la factura no está a nombre del negocio, si es el caso. Con el NIT
 * del negocio sin escribir solo se reconoce al «consumidor final».
 */
export function aNombreDeOtro(adquirente: FacturaLeida['adquirente'], nitNegocio: string | null | undefined): 'consumidor_final' | 'otro' | null {
  const doc = soloAlfanumerico(adquirente.numero_documento)
  if (doc === CONSUMIDOR_FINAL) return 'consumidor_final'
  const nit = (nitNegocio ?? '').replace(/[^0-9]/g, '')
  if (!nit || !doc) return null
  // En Ajustes el NIT puede estar con o sin dígito de verificación.
  return nit === doc || nit.slice(0, -1) === doc ? null : 'otro'
}

/** Lo que ya se sabe de un ítem de la factura de un proveedor. */
export interface Equivalencia {
  clave: string
  codigo: string | null
  descripcion: string
  unidad_factura: string | null
  destino: 'insumo' | 'gasto'
  insumo_id: number | null
  categoria_id: number | null
  unidad: Unidad | null
  /** Cuánto trae cada unidad facturada, en `unidad`. */
  contenido: number | null
}

/** La respuesta a «¿qué es?» de un renglón de la factura. */
export interface Empareje {
  destino: DestinoLinea | null
  insumo_id: number | null
  categoria_id: number | null
  /** Solo para equipos. */
  descripcion: string
  contenido: number | null
  unidad: Unidad | null
  /** Vino de una factura anterior de este proveedor. */
  aprendido: boolean
  /** La factura anterior lo describía distinto o en otra unidad: conviene mirarlo. */
  cambio: string | null
}

export const emparejeVacio = (r: RenglonFactura): Empareje => ({
  destino: null,
  insumo_id: null,
  categoria_id: null,
  descripcion: r.descripcion.slice(0, 120),
  // Si la factura ya viene en kilos o litros, cada unidad facturada trae 1.
  contenido: r.unidad ? 1 : null,
  unidad: r.unidad,
  aprendido: false,
  cambio: null,
})

/** Lo aprendido de este proveedor, puesto en cada renglón que ya se conoce. */
export function emparejar(renglones: RenglonFactura[], equivalencias: Equivalencia[]): Empareje[] {
  return renglones.map((r) => {
    const e = equivalencias.find((x) => x.clave === r.clave)
    if (!e) return emparejeVacio(r)
    const otraUnidad = (e.unidad_factura ?? '') !== (r.unidadFactura ?? '')
    const otroTexto = normalizarTexto(e.descripcion) !== normalizarTexto(r.descripcion)
    return {
      destino: e.destino,
      insumo_id: e.insumo_id,
      categoria_id: e.categoria_id,
      descripcion: r.descripcion.slice(0, 120),
      contenido: e.contenido,
      unidad: e.unidad,
      aprendido: true,
      cambio: otraUnidad || otroTexto ? e.descripcion : null,
    }
  })
}

/** Al elegir el insumo: si su unidad no es la de la factura, hay que decir cuánto trae. */
export function emparejeConInsumo(e: Empareje, r: RenglonFactura, insumoId: number, unidadBase: Unidad | null, unidadSugerida: Unidad | null): Empareje {
  const sirve = r.unidad !== null && (unidadBase === null || compatibles(r.unidad, unidadBase))
  return {
    ...e,
    destino: 'insumo',
    insumo_id: insumoId,
    categoria_id: null,
    contenido: sirve ? 1 : unidadBase === 'und' ? 1 : null,
    unidad: sirve ? r.unidad : unidadBase === 'und' ? 'und' : unidadSugerida,
    aprendido: false,
    cambio: null,
  }
}

export function emparejeCompleto(e: Empareje): boolean {
  if (e.destino === 'insumo') return e.insumo_id !== null && e.unidad !== null && e.contenido !== null && e.contenido > 0
  if (e.destino === 'gasto') return e.categoria_id !== null
  if (e.destino === 'activo') return e.descripcion.trim().length >= 2
  return false
}

const redondear4 = (n: number) => Math.round(n * 10000) / 10000

/** Cuánto entra al inventario: lo facturado por lo que trae cada uno. */
export function cantidadQueEntra(r: RenglonFactura, e: Empareje): number | null {
  return e.contenido !== null && e.contenido > 0 ? redondear4(r.cantidad * e.contenido) : null
}

/**
 * Los renglones de la factura como líneas de la compra, con lo que la persona
 * respondió en cada uno. Los valores y el IVA son los de la factura.
 */
export function lineasDeFactura(factura: FacturaLeida, emparejes: Empareje[]): LineaBorrador[] {
  return factura.renglones.map((r, i): LineaBorrador => {
    const e = emparejes[i] ?? emparejeVacio(r)
    const comun = { clave: `factura-${r.orden}`, valor: r.valor, iva: r.iva }
    const alias = { clave: r.clave, codigo: r.codigo ?? undefined, descripcion: r.descripcion.slice(0, 200), unidad_factura: r.unidadFactura ?? undefined }
    if (e.destino === 'insumo') {
      return {
        ...comun,
        destino: 'insumo',
        insumo_id: e.insumo_id,
        categoria_id: null,
        descripcion: '',
        cantidad: cantidadQueEntra(r, e),
        unidad: e.unidad,
        alias: e.contenido !== null && e.contenido > 0 ? { ...alias, contenido: e.contenido } : undefined,
      }
    }
    if (e.destino === 'activo') {
      return { ...comun, destino: 'activo', insumo_id: null, categoria_id: null, descripcion: e.descripcion, cantidad: null, unidad: null }
    }
    return {
      ...comun,
      destino: 'gasto',
      insumo_id: null,
      categoria_id: e.destino === 'gasto' ? e.categoria_id : null,
      descripcion: r.descripcion.slice(0, 120),
      cantidad: null,
      unidad: null,
      alias,
    }
  })
}
