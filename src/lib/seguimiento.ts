// Seguimiento diario de la práctica y lista de arranque (fase 12 de contabilidad).
// Funciones puras: las usan las pantallas y sus pruebas.
import { formatoPesos } from './formato'

export interface Conteo {
  n: number
  total: number
}

export type MarcaDia = 'revisado' | 'sin_movimiento'

export interface DiaSeguimiento {
  fecha: string
  ventas_pedidos: Conteo
  ventas_feria: Conteo
  ingresos: Conteo
  gastos: Conteo
  compras: Conteo
  producciones: number
  mermas: number
  conteos: number
  arqueos: number
  marca: { estado: MarcaDia; nota: string | null; en: string; por: string | null } | null
}

export interface Seguimiento {
  hoy: string
  inicio: string
  dias: DiaSeguimiento[]
}

export type EstadoDia = 'revisado' | 'sin_movimiento' | 'con_registros' | 'sin_registros'

export const NOMBRE_ESTADO_DIA: Record<EstadoDia, string> = {
  revisado: 'Revisado',
  sin_movimiento: 'Sin movimiento',
  con_registros: 'Sin revisar',
  sin_registros: 'Sin registros',
}

/** Cuántas cosas se registraron ese día (cada venta, gasto, compra, producción, merma, conteo o arqueo). */
export function registrosDelDia(d: DiaSeguimiento): number {
  return (
    d.ventas_pedidos.n + d.ventas_feria.n + d.ingresos.n + d.gastos.n + d.compras.n + d.producciones + d.mermas + d.conteos + d.arqueos
  )
}

/** La marca de la administración manda; si no hay, se ve si hubo registros. */
export function estadoDia(d: DiaSeguimiento): EstadoDia {
  if (d.marca) return d.marca.estado
  return registrosDelDia(d) > 0 ? 'con_registros' : 'sin_registros'
}

/** Un día que todavía pide atención: tiene registros sin revisar o no tiene nada y no se ha dicho por qué. */
export function pideRevision(d: DiaSeguimiento): boolean {
  const e = estadoDia(d)
  return e === 'con_registros' || e === 'sin_registros'
}

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`
}

/** Lo registrado en el día, en frases cortas y en el orden en que se lee. */
export function resumenDia(d: DiaSeguimiento): string[] {
  const r: string[] = []
  const conPlata = (c: Conteo, uno: string, varios: string) => {
    if (c.n > 0) r.push(`${plural(c.n, uno, varios)} · ${formatoPesos(c.total)}`)
  }
  conPlata(d.ventas_pedidos, 'pedido entregado', 'pedidos entregados')
  conPlata(d.ventas_feria, 'venta en feria', 'ventas en feria')
  conPlata(d.ingresos, 'ingreso o cobro', 'ingresos o cobros')
  conPlata(d.gastos, 'gasto', 'gastos')
  conPlata(d.compras, 'compra', 'compras')
  if (d.producciones > 0) r.push(plural(d.producciones, 'producción', 'producciones'))
  if (d.mermas > 0) r.push(plural(d.mermas, 'merma', 'mermas'))
  if (d.conteos > 0) r.push(plural(d.conteos, 'ajuste por conteo', 'ajustes por conteo'))
  if (d.arqueos > 0) r.push(plural(d.arqueos, 'cierre de caja', 'cierres de caja'))
  return r
}

/** Suma un número de días a una fecha AAAA-MM-DD. */
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** Desde cuándo pedir días: la fecha de inicio, sin pasar de `maximo` días atrás. Nulo si el inicio aún no llega. */
export function rangoSeguimiento(inicio: string, hoy: string, maximo = 60): { desde: string; hasta: string } | null {
  if (inicio > hoy) return null
  const tope = sumarDias(hoy, -(maximo - 1))
  return { desde: inicio > tope ? inicio : tope, hasta: hoy }
}

// -----------------------------------------------------------------------------
// Lista de arranque
// -----------------------------------------------------------------------------

export type ClaveArranque =
  | 'nit'
  | 'marco'
  | 'uvt'
  | 'renta'
  | 'iva_descontable'
  | 'impuestos_productos'
  | 'reglas'
  | 'renglones'
  | 'por_contabilizar'
  | 'conteo'
  | 'catalogo'
  | 'regimen'
  | 'usuarios'
  | 'apertura'

export interface ItemArranque {
  clave: ClaveArranque
  manual: boolean
  hecho: boolean
  faltan?: number
  anio?: number
  en?: string | null
}

export interface ListaArranque {
  fecha: string
  estado: 'practica' | 'oficial'
  items: ItemArranque[]
  faltan: number
  manuales: number
}

const CONFIG = '/contabilidad?vista=configuracion&apartado='

/** Texto y enlace de cada punto. */
export const PUNTO_ARRANQUE: Record<ClaveArranque, { titulo: string; ayuda: string; enlace?: string }> = {
  nit: { titulo: 'NIT de la empresa', ayuda: 'El de la SAS, en Ajustes › Negocio.', enlace: '/ajustes?vista=negocio' },
  marco: { titulo: 'Marco contable', ayuda: 'Grupo 2 o Grupo 3, según decida la contadora.', enlace: `${CONFIG}estados` },
  uvt: { titulo: 'UVT del año', ayuda: 'La que publique la DIAN, confirmada.', enlace: `${CONFIG}impuestos` },
  renta: { titulo: 'Tarifa de renta', ayuda: 'Confirmada con la contadora.', enlace: `${CONFIG}impuestos` },
  iva_descontable: { titulo: 'IVA de las compras', ayuda: 'Si se descuenta o va al costo.', enlace: `${CONFIG}impuestos` },
  impuestos_productos: {
    titulo: 'Impuestos de cada producto',
    ayuda: 'Que ningún producto quede sin definir.',
    enlace: `${CONFIG}impuestos&de=ventas`,
  },
  reglas: { titulo: 'Reglas contables confirmadas', ayuda: 'Ninguna regla por confirmar.', enlace: `${CONFIG}matriz` },
  renglones: {
    titulo: 'Renglón de cada cuenta en los estados',
    ayuda: 'Las cuentas usadas no deben quedar en «Otros».',
    enlace: `${CONFIG}estados`,
  },
  por_contabilizar: { titulo: 'Nada por contabilizar', ayuda: 'La lista «Por contabilizar» vacía.', enlace: '/contabilidad' },
  conteo: {
    titulo: 'Conteo de todo el inventario',
    ayuda: 'Hecho en los 3 días antes de la fecha de inicio.',
    enlace: '/inventario?contar=todo',
  },
  catalogo: { titulo: 'Catálogo y reglas revisados con la contadora', ayuda: 'Lo marca la administración.', enlace: `${CONFIG}catalogo` },
  regimen: { titulo: 'Régimen confirmado con la contadora', ayuda: 'Ordinario o SIMPLE.', enlace: `${CONFIG}impuestos` },
  usuarios: {
    titulo: 'Usuarios revisados',
    ayuda: 'Desactivar las cuentas de prueba y la de revisión.',
    enlace: '/ajustes',
  },
  apertura: {
    titulo: 'Apertura preparada',
    ayuda: 'El dinero, el inventario y los equipos con que arranca, aportados por los socios. Se registra sola como AP-1.',
  },
}

/** El título con su dato: cuántos faltan o de qué año. */
export function tituloPunto(item: ItemArranque): string {
  const base = PUNTO_ARRANQUE[item.clave].titulo
  if (item.clave === 'uvt' && item.anio) return `UVT de ${item.anio}`
  if (!item.hecho && item.faltan && item.faltan > 0) return `${base} (faltan ${item.faltan})`
  return base
}

/** Lo que dice la confirmación de la oficial sobre lo que falta y lo que se borra. */
export function avisosOficial(lista: Pick<ListaArranque, 'faltan' | 'manuales'>): string[] {
  const r: string[] = []
  if (lista.faltan > 0) r.push(`Faltan ${plural(lista.faltan, 'punto', 'puntos')} de la lista de arranque.`)
  if (lista.manuales > 0) {
    r.push(
      `Se ${lista.manuales === 1 ? 'borra' : 'borran'} ${plural(lista.manuales, 'asiento hecho a mano', 'asientos hechos a mano')} en la práctica (notas o aportes). No se vuelven a crear solos; la apertura guiada sí.`,
    )
  }
  return r
}
