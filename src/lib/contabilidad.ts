// Contabilidad: tipos y cálculos de presentación. Los libros y sus reglas viven
// en la base de datos; aquí solo se leen, se ordenan y se exportan.

export type Naturaleza = 'debito' | 'credito'

export interface CuentaContable {
  id: number
  codigo: string
  nombre: string
  clase: number
  naturaleza: Naturaleza
  cuenta_padre_id: number | null
  acepta_movimiento: boolean
  exige_tercero: boolean
  activo: boolean
  /** Solo cuentas de ingresos: si entra a la base del ICA. Nulo: por definir. */
  suma_ica?: boolean | null
}

export type TipoDocumento = 'NIT' | 'CC' | 'CE' | 'PAS' | 'OTRO'

export interface Tercero {
  id: number
  tipo_documento: TipoDocumento | null
  numero_documento: string | null
  digito_verificacion: number | null
  nombre: string
  direccion: string | null
  municipio: string | null
  /** Código del municipio (cinco números), para los documentos electrónicos. */
  municipio_codigo?: string | null
  /** Para la exógena: los nombres de una persona natural, por partes, y el código del país. */
  primer_apellido?: string | null
  segundo_apellido?: string | null
  primer_nombre?: string | null
  otros_nombres?: string | null
  pais_codigo?: string | null
  telefono: string | null
  correo: string | null
  es_cliente: boolean
  es_proveedor: boolean
  es_socio: boolean
  es_empleado: boolean
  notas: string | null
  activo: boolean
  /** Datos para impuestos; nulo es «no se sabe». */
  tipo_persona: 'natural' | 'juridica' | null
  regimen: 'ordinario' | 'simple' | null
  declarante: boolean | null
  responsable_iva: boolean | null
  facturador_electronico: boolean | null
  /** Fecha que trae el RUT guardado (se adjunta desde Compras). */
  rut_fecha: string | null
}

export interface CuentaTesoreria {
  id: number
  nombre: string
  tipo: 'caja' | 'banco' | 'billetera'
  cuenta_id: number
  orden: number
  activo: boolean
  /** Qué columna del archivo del banco es cada cosa (lo guarda la conciliación). */
  formato_extracto?: unknown
}

export interface AjustesContables {
  estado: 'practica' | 'oficial'
  fecha_inicio_contable: string
  cuenta_tesoreria_defecto_id: number | null
  /** Días que el efectivo puede estar en caja antes de avisar. */
  dias_max_efectivo: number
  /** Plata que siempre se deja en la caja; no cuenta para el aviso. */
  fondo_caja: number
  /** Grupo 2 o Grupo 3: decide qué estados financieros se presentan. */
  marco_contable: 'por_definir' | 'grupo3' | 'grupo2'
  /** Días de diferencia con que la conciliación empareja sola un movimiento del banco. */
  dias_conciliacion: number
}

export interface LineaComprobante {
  id: number
  cuenta_id: number
  cuenta: string
  tercero: string | null
  debito: number
  credito: number
  detalle: string | null
}

export interface Comprobante {
  id: number
  tipo: string
  numero: number
  fecha: string
  descripcion: string
  evento: string | null
  origen_tabla: string | null
  origen_id: number | null
  reversa_de: number | null
  creado_en: string
  lineas: LineaComprobante[]
}

export interface ItemCola {
  id: number
  evento: string
  origen_tabla: string
  origen_id: number
  accion: 'contabilizar' | 'reversar'
  resumen: string | null
  estado: 'pendiente' | 'error'
  motivo: string | null
  creado_en: string
}

export interface PeriodoContable {
  id: number
  anio: number
  mes: number
  estado: 'abierto' | 'cerrado'
  cerrado_en: string | null
}

export interface EventoContable {
  codigo: string
  nombre: string
  descripcion: string | null
  tipo_comprobante: string
  orden: number
}

export type OrigenCuenta =
  | 'fija'
  | 'categoria'
  | 'tesoreria'
  | 'producto_ingreso'
  | 'producto_costo'
  | 'insumo_inventario'
  | 'cuenta_del_item'

export interface ReglaContable {
  id: number
  evento: string
  orden: number
  lado: Naturaleza
  origen_cuenta: OrigenCuenta
  cuenta_id: number | null
  importe: string
  con_tercero: boolean
  activo: boolean
  /** La cuenta sembrada es provisional: no se usa hasta que alguien la confirme. */
  por_confirmar: boolean
}

export interface MapaContable {
  categorias: {
    id: number
    nombre: string
    tipo: 'ingreso' | 'gasto'
    uso: 'libre' | 'cobro_pedido' | 'venta_feria' | 'compra'
    activo: boolean
    cuenta_id: number | null
    /** Qué tipo de retención le aplica a lo que se compra en esta categoría. */
    concepto_retencion: 'compras' | 'servicios' | 'honorarios' | null
    /** «costo_indirecto»: lo pagado se reparte entre lo producido, a tantos pesos por unidad. */
    tratamiento: 'gasto' | 'costo_indirecto'
    /** Pesos por unidad producida. Vacía: todavía no se reparte nada. */
    tasa_por_unidad: number | null
  }[]
  metodos_pago: { id: number; nombre: string; activo: boolean; cuenta_tesoreria_id: number | null }[]
  /** cuenta_id: ingresos por venderlo; cuenta_costo_id: costo de lo vendido. */
  productos: { id: number; nombre: string; activo: boolean; cuenta_id: number | null; cuenta_costo_id: number | null }[]
  /** A qué cuenta de inventario entra lo comprado; un insumo puede tener la suya. */
  inventario: {
    insumos_cuenta_id: number | null
    empaques_cuenta_id: number | null
    /** A qué cuenta entra el producto terminado al producirlo. */
    productos_cuenta_id: number | null
    insumos: { id: number; nombre: string; tipo: 'ingrediente' | 'empaque' | 'otro'; activo: boolean; cuenta_id: number | null }[]
  }
  /** A qué cuenta entran los equipos comprados. */
  activos_cuenta_id: number | null
}

export interface FilaBalance {
  cuenta_id: number
  codigo: string
  nombre: string
  clase: number
  naturaleza: Naturaleza
  /** Saldos con signo débito: positivo = saldo débito. */
  saldo_inicial: number
  debitos: number
  creditos: number
  saldo_final: number
}

export interface FilaAuxiliar {
  fecha: string | null
  comprobante_id: number | null
  comprobante: string | null
  descripcion: string
  cuenta: string | null
  tercero: string | null
  debito: number | null
  credito: number | null
  saldo: number
}

export const NOMBRE_CLASE: Record<number, string> = {
  1: 'Activo',
  2: 'Pasivo',
  3: 'Patrimonio',
  4: 'Ingresos',
  5: 'Gastos',
  6: 'Costo de ventas',
  7: 'Costos de producción',
  8: 'Cuentas de orden deudoras',
  9: 'Cuentas de orden acreedoras',
}

export const NOMBRE_TIPO_DOCUMENTO: Record<TipoDocumento, string> = {
  NIT: 'NIT',
  CC: 'Cédula de ciudadanía',
  CE: 'Cédula de extranjería',
  PAS: 'Pasaporte',
  OTRO: 'Otro',
}

export const NOMBRE_ORIGEN_CUENTA: Record<OrigenCuenta, string> = {
  fija: 'Cuenta fija',
  categoria: 'La cuenta de la categoría',
  tesoreria: 'La caja o banco del método de pago',
  producto_ingreso: 'La cuenta de ingresos del producto',
  insumo_inventario: 'La cuenta de inventario de lo comprado',
  producto_costo: 'La cuenta de costo de ventas del producto',
  cuenta_del_item: 'La cuenta del equipo, de la retención, del impuesto de la venta o del inventario que se mueve',
}

export const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** "febrero de 2027" */
export function nombreMes(anio: number, mes: number): string {
  return `${MESES[mes - 1] ?? mes} de ${anio}`
}

/** "CE-12" */
export function numeroComprobante(c: Pick<Comprobante, 'tipo' | 'numero'>): string {
  return `${c.tipo}-${c.numero}`
}

/** De dónde salió un comprobante, en palabras de la operación. */
export function nombreOrigen(tabla: string | null, id: number | null): string {
  if (!tabla) return 'Asiento hecho a mano'
  if (tabla === 'movimientos_financieros') return `Ingresos y gastos · registro #${id}`
  if (tabla === 'pedidos') return `Pedido #${id}`
  if (tabla === 'evento_ventas') return `Venta de feria #${id}`
  if (tabla === 'traslados_tesoreria') return `Caja y bancos · traslado #${id}`
  if (tabla === 'arqueos_caja') return `Caja y bancos · conteo #${id}`
  if (tabla === 'compras') return `Compra #${id}`
  if (tabla === 'compra_pagos') return `Pago de compra #${id}`
  if (tabla === 'producciones') return `Producción #${id}`
  if (tabla === 'movimientos_inventario') return `Inventario · movimiento #${id}`
  if (tabla === 'inventario_regularizaciones') return `Inventario · ajuste de costo #${id}`
  if (tabla === 'depreciaciones_mes') return 'Cierre del mes · depreciación de equipos'
  if (tabla === 'cierres_anuales') return 'Cierre del año'
  if (tabla === 'provisiones_renta') return 'Cierre del año · provisión de renta'
  if (tabla === 'extracto_clasificaciones') return 'Conciliación bancaria'
  if (tabla === 'aperturas') return 'Apertura de la empresa'
  return `${tabla} #${id}`
}

/** Ruta de la pantalla donde se corrige el registro que originó un comprobante. */
export function rutaOrigen(tabla: string | null, id: number | null): string | null {
  if (tabla === 'pedidos' && id) return `/pedidos/${id}`
  if (tabla === 'movimientos_financieros') return '/finanzas'
  if (tabla === 'evento_ventas') return '/ferias'
  if (tabla === 'traslados_tesoreria' || tabla === 'arqueos_caja') return '/finanzas?vista=caja'
  if (tabla === 'compras' && id) return `/compras/${id}`
  if (tabla === 'compra_pagos') return '/compras'
  if (tabla === 'producciones' || tabla === 'movimientos_inventario') return '/inventario?vista=movimientos'
  if (tabla === 'inventario_regularizaciones') return '/contabilidad?vista=libros&libro=inventario'
  if (tabla === 'depreciaciones_mes' || tabla === 'cierres_anuales' || tabla === 'provisiones_renta') return '/contabilidad?vista=cierre'
  if (tabla === 'extracto_clasificaciones') return '/contabilidad?vista=conciliacion'
  if (tabla === 'aperturas') return '/contabilidad?vista=configuracion'
  return null
}

export function totalComprobante(c: Pick<Comprobante, 'lineas'>): number {
  return redondear(c.lineas.reduce((s, l) => s + l.debito, 0))
}

const redondear = (n: number) => Math.round(n * 100) / 100

/** Sumas de un asiento en preparación y lo que falta para cuadrarlo. */
export function cuadre(lineas: { debito: number | null; credito: number | null }[]) {
  const debitos = redondear(lineas.reduce((s, l) => s + (l.debito ?? 0), 0))
  const creditos = redondear(lineas.reduce((s, l) => s + (l.credito ?? 0), 0))
  return { debitos, creditos, diferencia: redondear(debitos - creditos), cuadra: debitos === creditos && debitos > 0 }
}

/** Saldo de una cuenta como lo lee un contador: positivo cuando va por su lado natural. */
export function saldoNatural(saldoDebito: number, naturaleza: Naturaleza): number {
  return naturaleza === 'debito' ? saldoDebito : -saldoDebito || 0
}

export interface GrupoBalance {
  clase: number
  nombre: string
  filas: FilaBalance[]
  saldo_inicial: number
  debitos: number
  creditos: number
  saldo_final: number
}

/** Balance de prueba agrupado por clase, con totales. Un balance sano tiene débitos = créditos. */
export function agruparBalance(filas: FilaBalance[]) {
  const grupos: GrupoBalance[] = []
  for (const f of [...filas].sort((a, b) => a.codigo.localeCompare(b.codigo))) {
    let g = grupos.find((x) => x.clase === f.clase)
    if (!g) {
      g = { clase: f.clase, nombre: NOMBRE_CLASE[f.clase] ?? `Clase ${f.clase}`, filas: [], saldo_inicial: 0, debitos: 0, creditos: 0, saldo_final: 0 }
      grupos.push(g)
    }
    g.filas.push(f)
    g.saldo_inicial = redondear(g.saldo_inicial + f.saldo_inicial)
    g.debitos = redondear(g.debitos + f.debitos)
    g.creditos = redondear(g.creditos + f.creditos)
    g.saldo_final = redondear(g.saldo_final + f.saldo_final)
  }
  const debitos = redondear(filas.reduce((s, f) => s + f.debitos, 0))
  const creditos = redondear(filas.reduce((s, f) => s + f.creditos, 0))
  return { grupos, debitos, creditos, cuadra: debitos === creditos }
}

export interface CuentaImportada {
  codigo: string
  nombre: string
  naturaleza?: Naturaleza
}

/**
 * Lee un catálogo de cuentas pegado o cargado desde Excel/CSV: una cuenta por
 * renglón, "código;nombre" (también con coma o tabulador) y, opcional, una
 * tercera columna con la naturaleza (débito o crédito). Ignora el encabezado.
 */
export function parsearCatalogo(texto: string): { cuentas: CuentaImportada[]; errores: string[] } {
  const cuentas: CuentaImportada[] = []
  const errores: string[] = []
  const vistos = new Set<string>()
  const renglones = texto.replace(/^﻿/, '').split(/\r?\n/)

  renglones.forEach((renglon, i) => {
    if (!renglon.trim()) return
    const separador = renglon.includes('\t') ? '\t' : renglon.includes(';') ? ';' : ','
    const partes = renglon.split(separador).map((p) => p.trim().replace(/^"(.*)"$/, '$1').trim())
    // Excel suele escribir los códigos con puntos o espacios ("1105.05").
    const codigo = (partes[0] ?? '').replace(/[.\s-]/g, '')
    // Con coma como separador, un nombre con comas se parte: se vuelve a unir.
    const tercera = separador === ',' ? undefined : partes[2]
    const nombre = separador === ',' ? partes.slice(1).join(', ').trim() : (partes[1] ?? '')

    if (!/^\d+$/.test(codigo)) {
      // El primer renglón con texto en la columna del código es el encabezado.
      if (cuentas.length === 0 && errores.length === 0 && /[a-záéíóú]/i.test(partes[0] ?? '')) return
      errores.push(`Renglón ${i + 1}: "${partes[0] ?? ''}" no es un código de cuenta.`)
      return
    }
    if (codigo.startsWith('0')) {
      errores.push(`Renglón ${i + 1}: el código ${codigo} no puede empezar por cero.`)
      return
    }
    if (!nombre) {
      errores.push(`Renglón ${i + 1}: la cuenta ${codigo} no tiene nombre.`)
      return
    }
    if (vistos.has(codigo)) {
      errores.push(`Renglón ${i + 1}: la cuenta ${codigo} está repetida.`)
      return
    }
    vistos.add(codigo)
    const nat = (tercera ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    cuentas.push({
      codigo,
      nombre,
      ...(nat.startsWith('d') ? { naturaleza: 'debito' as const } : nat.startsWith('c') ? { naturaleza: 'credito' as const } : {}),
    })
  })

  if (cuentas.length === 0 && errores.length === 0) errores.push('El archivo no trae cuentas.')
  return { cuentas, errores }
}

/** Número para Excel en español: sin miles, coma decimal. */
export function numeroExcel(n: number | null | undefined): string {
  if (n === null || n === undefined) return ''
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')
}

function celda(v: string | number | null | undefined): string {
  const t = v === null || v === undefined ? '' : String(v)
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

/** CSV que Excel en español abre bien: separador ";" y BOM UTF-8. */
export function tablaCSV(encabezado: string[], filas: (string | number | null | undefined)[][]): string {
  return '﻿' + [encabezado, ...filas].map((f) => f.map(celda).join(';')).join('\r\n') + '\r\n'
}

export function csvDiario(comprobantes: Comprobante[]): string {
  const filas = comprobantes.flatMap((c) =>
    c.lineas.map((l) => [
      c.fecha,
      numeroComprobante(c),
      c.descripcion,
      l.cuenta.split(' ')[0],
      l.cuenta.split(' ').slice(1).join(' '),
      l.tercero ?? '',
      numeroExcel(l.debito),
      numeroExcel(l.credito),
      nombreOrigen(c.origen_tabla, c.origen_id),
    ]),
  )
  return tablaCSV(['Fecha', 'Comprobante', 'Descripción', 'Cuenta', 'Nombre de la cuenta', 'Tercero', 'Débito', 'Crédito', 'Origen'], filas)
}

export function csvBalance(filas: FilaBalance[]): string {
  return tablaCSV(
    ['Cuenta', 'Nombre', 'Saldo anterior', 'Débitos', 'Créditos', 'Saldo final'],
    filas.map((f) => [f.codigo, f.nombre, numeroExcel(f.saldo_inicial), numeroExcel(f.debitos), numeroExcel(f.creditos), numeroExcel(f.saldo_final)]),
  )
}

export function csvAuxiliar(filas: FilaAuxiliar[]): string {
  return tablaCSV(
    ['Fecha', 'Comprobante', 'Descripción', 'Cuenta', 'Tercero', 'Débito', 'Crédito', 'Saldo'],
    filas.map((f) => [f.fecha ?? '', f.comprobante ?? '', f.descripcion, f.cuenta ?? '', f.tercero ?? '', numeroExcel(f.debito), numeroExcel(f.credito), numeroExcel(f.saldo)]),
  )
}

/** Dígito de verificación del NIT (módulo 11 de la DIAN). null si el número no sirve. */
export function digitoVerificacion(nit: string): number | null {
  const digitos = nit.replace(/\D/g, '')
  if (!digitos || digitos.length > 15) return null
  const pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]
  const suma = [...digitos].reverse().reduce((s, d, i) => s + Number(d) * pesos[i], 0)
  const resto = suma % 11
  return resto > 1 ? 11 - resto : resto
}

/** "NIT 900123456-7", "CC 1020304050" o "Sin documento". */
export function documentoTercero(t: Pick<Tercero, 'tipo_documento' | 'numero_documento' | 'digito_verificacion'>): string {
  if (!t.tipo_documento || !t.numero_documento) return 'Sin documento'
  const dv = t.tipo_documento === 'NIT' && t.digito_verificacion !== null ? `-${t.digito_verificacion}` : ''
  return `${t.tipo_documento} ${t.numero_documento}${dv}`
}

/** "Proveedor", "Socio"… según lo que el tercero es para el negocio. */
export function rolesTercero(t: Pick<Tercero, 'es_proveedor' | 'es_cliente' | 'es_socio' | 'es_empleado'>): string[] {
  return [t.es_proveedor && 'Proveedor', t.es_cliente && 'Cliente', t.es_socio && 'Socio', t.es_empleado && 'Empleado'].filter(
    (r): r is string => Boolean(r),
  )
}
