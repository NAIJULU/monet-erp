import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  Compra,
  CompraResumen,
  DatosCompra,
  ItemProveedor,
  PagoInicial,
  PagoPeriodo,
  ResultadoCompra,
  SaldoProveedor,
  UltimoPrecio,
} from '@/lib/compras'
import type { Equivalencia } from '@/lib/factura'
import type { DatosTributarios, ImpuestosCompra } from '@/lib/impuestos'
import { supabase } from '@/lib/supabase'
import type { TipoInsumo, Unidad } from '@/lib/tipos'
import { subirComprobante } from './finanzas'
import { num } from './normalizar'

export const CLAVES_COMPRAS = {
  todo: ['compras'] as const,
  lista: (filtro: FiltroCompras) => ['compras', 'lista', filtro] as const,
  impuestos: (datos: string) => ['compras', 'impuestos', datos] as const,
  detalle: (id: number | null) => ['compras', 'detalle', id] as const,
  saldos: ['compras', 'saldos'] as const,
  items: (terceroId: number | null) => ['compras', 'items', terceroId] as const,
  precios: ['compras', 'precios'] as const,
  pagos: (desde: string, hasta: string) => ['compras', 'pagos', desde, hasta] as const,
  proveedores: ['compras', 'proveedores'] as const,
  insumos: ['compras', 'insumos'] as const,
  equivalencias: (terceroId: number | null) => ['compras', 'equivalencias', terceroId] as const,
  porCufe: (cufe: string | null, terceroId: number | null, numero: string | null) => ['compras', 'cufe', cufe, terceroId, numero] as const,
  soportes: (comprobanteId: number | null) => ['compras', 'soportes', comprobanteId] as const,
}

/** Un periodo, las que tienen saldo o las que tienen algún aviso por resolver. */
export type FiltroCompras = { desde: string; hasta: string } | 'por_pagar' | 'pendientes'

const textos = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

/** Una compra mueve inventario, plata, libros y los avisos de Inicio. */
export function useInvalidarCompras() {
  const qc = useQueryClient()
  return () =>
    Promise.all(
      [CLAVES_COMPRAS.todo, ['inventario'], ['insumos'], ['catalogo'], ['finanzas'], ['tesoreria'], ['contabilidad'], ['impuestos'], ['inicio'], ['facturacion']].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    )
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function aResumen(c: any): CompraResumen {
  return {
    id: c.id,
    fecha: c.fecha,
    tercero_id: c.tercero_id,
    proveedor: c.proveedor,
    tipo_soporte: c.tipo_soporte,
    numero_soporte: c.numero_soporte,
    tiene_soporte: Boolean(c.tiene_soporte),
    total: num(c.total) ?? 0,
    pagado: num(c.pagado) ?? 0,
    saldo: num(c.saldo) ?? 0,
    estado: c.estado,
    resumen: c.resumen,
    retenido: num(c.retenido) ?? 0,
    iva: num(c.iva) ?? 0,
    avisos: textos(c.avisos),
  }
}

/** Compras de un periodo, todas las que tienen saldo ("por pagar") o las que tienen pendientes. */
export function useCompras(filtro: FiltroCompras, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.lista(filtro),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        'lista_compras',
        filtro === 'por_pagar'
          ? { p_por_pagar: true }
          : filtro === 'pendientes'
            ? { p_pendientes: true }
            : { p_desde: filtro.desde, p_hasta: filtro.hasta, p_por_pagar: false },
      )
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(aResumen)
    },
  })
}

export function useCompra(id: number | null) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.detalle(id),
    enabled: id !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('detalle_compra', { p_id: id })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const c = data as any
      return {
        ...c,
        total: num(c.total) ?? 0,
        pagado: num(c.pagado) ?? 0,
        saldo: num(c.saldo) ?? 0,
        por_contabilizar: Boolean(c.por_contabilizar),
        iva: num(c.iva) ?? 0,
        iva_descontable: Boolean(c.iva_descontable),
        retenido: num(c.retenido) ?? 0,
        avisos: textos(c.avisos),
        avisos_resueltos: Array.isArray(c.avisos_resueltos) ? c.avisos_resueltos : [],
        documento_soporte_numero: c.documento_soporte_numero ?? null,
        cufe: c.cufe ?? null,
        xml_path: c.xml_path ?? null,
        adquirente_documento: c.adquirente_documento ?? null,
        adquirente_nombre: c.adquirente_nombre ?? null,
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        retenciones: ((c.retenciones ?? []) as any[]).map((x) => ({
          concepto: x.concepto,
          base: num(x.base) ?? 0,
          tarifa: num(x.tarifa) ?? 0,
          valor: num(x.valor) ?? 0,
          descontada: Boolean(x.descontada),
        })),
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        lineas: ((c.lineas ?? []) as any[]).map((l) => ({
          ...l,
          cantidad: num(l.cantidad),
          cantidad_base: num(l.cantidad_base),
          valor: num(l.valor) ?? 0,
          iva: num(l.iva) ?? 0,
          costo_unitario: num(l.costo_unitario),
        })),
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        pagos: ((c.pagos ?? []) as any[]).map((p) => ({ ...p, valor: num(p.valor) ?? 0, sobre_tope_efectivo: Boolean(p.sobre_tope_efectivo) })),
      } as Compra
    },
  })
}

/** Lo que se le debe a cada proveedor (solo los que tienen saldo). */
export function useSaldosProveedores(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.saldos,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('saldos_proveedores')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (s): SaldoProveedor => ({
          tercero_id: s.tercero_id,
          nombre: s.nombre,
          compras: num(s.compras) ?? 0,
          pagado: num(s.pagado) ?? 0,
          saldo: num(s.saldo) ?? 0,
          compras_abiertas: Number(s.compras_abiertas ?? 0),
        }),
      )
    },
  })
}

/** Lo que ya se le ha comprado a un proveedor, con la última compra de cada cosa. */
export function useItemsProveedor(terceroId: number | null) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.items(terceroId),
    enabled: terceroId !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('items_de_proveedor', { p_tercero_id: terceroId })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (i): ItemProveedor => ({
          destino: i.destino,
          insumo_id: i.insumo_id,
          categoria_id: i.categoria_id,
          nombre: i.nombre,
          descripcion: i.descripcion,
          unidad: i.unidad,
          cantidad: num(i.cantidad),
          valor: num(i.valor) ?? 0,
          costo_unitario: num(i.costo_unitario),
          unidad_base: i.unidad_base,
          fecha: i.fecha,
        }),
      )
    },
  })
}

/** Último precio pagado por cada insumo, a cualquier proveedor. */
export function useUltimosPrecios(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.precios,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('ultimos_precios_insumos')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (p): UltimoPrecio => ({
          insumo_id: p.insumo_id,
          costo_unitario: num(p.costo_unitario) ?? 0,
          unidad_base: p.unidad_base,
          fecha: p.fecha,
          proveedor: p.proveedor,
        }),
      )
    },
  })
}

/** Pagos de compras del periodo: se muestran junto a los gastos. */
export function usePagosCompras(desde: string, hasta: string, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.pagos(desde, hasta),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pagos_compras', { p_desde: desde, p_hasta: hasta })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (p): PagoPeriodo => ({
          id: p.id,
          compra_id: p.compra_id,
          fecha: p.fecha,
          valor: num(p.valor) ?? 0,
          metodo_pago_id: p.metodo_pago_id,
          metodo: p.metodo,
          proveedor: p.proveedor,
          resumen: p.resumen,
        }),
      )
    },
  })
}

export interface Proveedor extends DatosTributarios {
  id: number
  nombre: string
  tipo_documento: string | null
  numero_documento: string | null
  telefono: string | null
  es_proveedor: boolean
}

/** Personas y empresas a las que se les puede comprar (los proveedores primero). */
export function useProveedores(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.proveedores,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('terceros')
        .select(
          'id, nombre, tipo_documento, numero_documento, telefono, es_proveedor, tipo_persona, regimen, declarante, responsable_iva, facturador_electronico, rut_path, rut_fecha',
        )
        .eq('activo', true)
        .order('nombre')
      if (error) throw error
      return ((data ?? []) as Proveedor[]).sort((a, b) => Number(b.es_proveedor) - Number(a.es_proveedor))
    },
  })
}

export interface InsumoCompra {
  id: number
  nombre: string
  tipo: TipoInsumo
  unidad_base: Unidad | null
}

/** Insumos y empaques que se pueden comprar (los procesos no llevan inventario). */
export function useInsumosCompra(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.insumos,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('insumos')
        .select('id, nombre, tipo, unidad_base')
        .eq('activo', true)
        .neq('tipo', 'proceso')
        .order('nombre')
      if (error) throw error
      return (data ?? []) as InsumoCompra[]
    },
  })
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function aResultado(r: any): ResultadoCompra {
  return {
    compra_id: Number(r.compra_id),
    total: num(r.total) ?? 0,
    pagado: num(r.pagado) ?? 0,
    saldo: num(r.saldo) ?? 0,
    retenido: num(r.retenido) ?? 0,
    avisos: textos(r.avisos),
    repetido: Boolean(r.repetido),
    contabilizada: r.contabilizada !== false,
  }
}

async function adjuntarSoporte(id: number, archivo: File) {
  const ruta = await subirComprobante(archivo)
  const { error } = await supabase.rpc('adjuntar_soporte_compra', { p_id: id, p_path: ruta })
  if (error) throw error
}

/**
 * Guarda el XML de la factura en la carpeta de quien la carga, con el CUFE por
 * nombre. No avisa si falla (p. ej. porque ya estaba de un intento anterior):
 * al registrar, la base comprueba que el archivo esté; si no está, no registra.
 */
async function guardarXmlFactura(cufe: string, xml: Uint8Array) {
  const { data: usuario } = await supabase.auth.getUser()
  if (!usuario.user) throw new Error('Inicia sesión de nuevo.')
  await supabase.storage
    .from('facturas')
    .upload(`${usuario.user.id}/${cufe}.xml`, new Blob([xml as BlobPart], { type: 'application/xml' }), { contentType: 'application/xml', upsert: false })
    .catch(() => null)
}

export interface EnvioCompra {
  datos: DatosCompra
  pago: PagoInicial | null
  clientUuid: string
  archivo: File | null
  /** El XML de la factura electrónica, cuando la compra sale de ella. */
  xml?: Uint8Array | null
}

/**
 * Registra la compra (con su pago, si lo hubo) y después sube la foto del
 * soporte. Si lo segundo falla, la compra sigue guardada y se avisa aparte.
 * Con factura electrónica, primero se guarda su XML: sin él no se registra.
 */
export function useRegistrarCompra() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: EnvioCompra): Promise<ResultadoCompra & { soporteFallido: boolean }> => {
      if (d.datos.cufe && d.xml) await guardarXmlFactura(d.datos.cufe, d.xml)
      const { data, error } = await supabase.rpc('registrar_compra', {
        p_datos: { ...d.datos, pago: d.pago },
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      const r = aResultado(data)
      if (!d.archivo) return { ...r, soporteFallido: false }
      try {
        await adjuntarSoporte(r.compra_id, d.archivo)
        return { ...r, soporteFallido: false }
      } catch {
        return { ...r, soporteFallido: true }
      }
    },
    onSettled: invalidar,
  })
}

export function useRegistrarPagoCompra() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: { compra_id: number; valor: number; metodo_pago_id: number; fecha: string; nota: string | null; clientUuid: string }) => {
      const { data, error } = await supabase.rpc('registrar_pago_compra', {
        p_compra_id: d.compra_id,
        p_valor: d.valor,
        p_metodo_pago_id: d.metodo_pago_id,
        p_fecha: d.fecha,
        p_nota: d.nota,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      return aResultado(data)
    },
    onSettled: invalidar,
  })
}

export function useAnularCompra() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: { id: number; motivo: string }) => {
      const { data, error } = await supabase.rpc('anular_compra', { p_id: d.id, p_motivo: d.motivo })
      if (error) throw error
      const r = data as { pagos_anulados?: number; quedaron_en_negativo?: string[] }
      return { pagosAnulados: Number(r.pagos_anulados ?? 0), enNegativo: r.quedaron_en_negativo ?? [] }
    },
    onSuccess: invalidar,
  })
}

export function useAnularPagoCompra() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: { pagoId: number; motivo: string }) => {
      const { data, error } = await supabase.rpc('anular_pago_compra', { p_pago_id: d.pagoId, p_motivo: d.motivo })
      if (error) throw error
      return aResultado(data)
    },
    onSuccess: invalidar,
  })
}

export function useAdjuntarSoporteCompra() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: (d: { id: number; archivo: File }) => adjuntarSoporte(d.id, d.archivo),
    onSuccess: invalidar,
  })
}

/**
 * Lo que la base calcula antes de guardar: retención sugerida y avisos. Es la
 * misma cuenta que hace al registrar; si la consulta falla, la compra se puede
 * guardar igual (la base vuelve a calcular).
 */
export function opcionesImpuestosCompra(datos: Record<string, unknown> | null) {
  const clave = datos === null ? '' : JSON.stringify(datos)
  return queryOptions({
    queryKey: CLAVES_COMPRAS.impuestos(clave),
    enabled: datos !== null,
    retry: false,
    staleTime: 30_000,
    queryFn: async (): Promise<ImpuestosCompra> => {
      const { data, error } = await supabase.rpc('sugerir_impuestos_compra', { p_datos: datos })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const r = data as any
      return {
        total: num(r.total) ?? 0,
        iva: num(r.iva) ?? 0,
        ivaDescontable: Boolean(r.iva_descontable),
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        retenciones: ((r.retenciones ?? []) as any[]).map((x) => ({
          concepto: x.concepto,
          base: num(x.base) ?? 0,
          tarifa: num(x.tarifa) ?? 0,
          valor: num(x.valor) ?? 0,
        })),
        retencion: num(r.retencion) ?? 0,
        avisos: textos(r.avisos),
        regimenEmpresa: r.regimen_empresa ?? 'por_definir',
      }
    },
  })
}

export function useImpuestosCompra(datos: Record<string, unknown> | null) {
  return useQuery(opcionesImpuestosCompra(datos))
}

/** La administración anota que el documento soporte ya se hizo (se hace por fuera de la app). */
export function useMarcarDocumentoSoporte() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: { id: number; numero: string }) => {
      const { error } = await supabase.rpc('marcar_documento_soporte', { p_compra_id: d.id, p_numero: d.numero })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

/** Dar por revisado un aviso pendiente, dejando escrito qué se revisó. */
export function useResolverAvisoCompra() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: { id: number; aviso: string; nota: string }) => {
      const { error } = await supabase.rpc('resolver_aviso_compra', { p_compra_id: d.id, p_aviso: d.aviso, p_nota: d.nota })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

/** Lo que ya se sabe de los ítems de las facturas de un proveedor. */
export function useEquivalencias(terceroId: number | null) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.equivalencias(terceroId),
    enabled: terceroId !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('equivalencias_proveedor', { p_tercero_id: terceroId })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map((e): Equivalencia => ({ ...e, contenido: num(e.contenido) }))
    },
  })
}

/** Una compra que ya existe y se parece a la factura que se está cargando. */
export interface CompraParecida {
  id: number
  fecha: string
  proveedor: string
  total: number
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const aParecida = (c: any): CompraParecida | null => (c ? { id: Number(c.id), fecha: c.fecha, proveedor: c.proveedor, total: num(c.total) ?? 0 } : null)

/**
 * ¿Esa factura ya está registrada? ¿Hay una compra a mano del mismo proveedor
 * con el mismo número? Lo primero no deja guardar; lo segundo solo avisa.
 */
export function useCompraPorCufe(cufe: string | null, terceroId: number | null, numero: string | null) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.porCufe(cufe, terceroId, numero),
    enabled: cufe !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('compra_por_cufe', { p_cufe: cufe, p_tercero_id: terceroId, p_numero: numero })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const r = (data ?? {}) as any
      return { registrada: aParecida(r.registrada), parecida: aParecida(r.parecida) }
    },
  })
}

/** Los archivos de la compra de la que salió un comprobante (o su pago). */
export interface SoportesComprobante {
  compra_id: number
  numero_soporte: string | null
  xml_path: string | null
  soporte_path: string | null
}

export function useSoportesComprobante(comprobanteId: number | null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.soportes(comprobanteId),
    enabled: habilitado && comprobanteId !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('soportes_comprobante', { p_id: comprobanteId })
      if (error) throw error
      return (data ?? null) as SoportesComprobante | null
    },
  })
}

/** Lo que se pregunta de un proveedor. En los datos tributarios, nulo es «no sé». */
export interface DatosProveedor extends Omit<DatosTributarios, 'rut_path' | 'rut_fecha'> {
  nombre: string
  tipo_documento: string | null
  numero_documento: string | null
  telefono: string | null
}

async function adjuntarRut(terceroId: number, rut: { archivo: File; fecha: string }) {
  const ruta = await subirComprobante(rut.archivo)
  const { error } = await supabase.rpc('adjuntar_rut', { p_tercero_id: terceroId, p_path: ruta, p_fecha: rut.fecha })
  if (error) throw error
}

/**
 * Crea el proveedor (o devuelve el que ya existía con ese nombre o documento)
 * o completa los datos de uno existente, y después sube el RUT. Si la foto no
 * sube, el proveedor queda guardado y se avisa aparte.
 */
export function useGuardarProveedor() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { id: number | null; datos: DatosProveedor; rut: { archivo: File; fecha: string } | null }) => {
      let id = d.id
      if (id === null) {
        const { data, error } = await supabase.rpc('crear_proveedor', { p_datos: d.datos })
        if (error) throw error
        id = data as number
      } else {
        const { error } = await supabase.rpc('actualizar_proveedor', { p_id: id, p_datos: d.datos })
        if (error) throw error
      }
      if (!d.rut) return { id, rutFallido: false }
      try {
        await adjuntarRut(id, d.rut)
        return { id, rutFallido: false }
      } catch {
        return { id, rutFallido: true }
      }
    },
    // Los avisos de las compras de ese proveedor se revisan solos al cambiar sus datos.
    onSettled: () => Promise.all([CLAVES_COMPRAS.todo, ['contabilidad']].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  })
}

/** Crea un insumo o empaque en plena compra (o devuelve el que ya existía). */
export function useCrearInsumoCompra() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { nombre: string; tipo: Exclude<TipoInsumo, 'proceso'>; unidad_base: Unidad }) => {
      const { data, error } = await supabase.rpc('crear_insumo_compra', {
        p_nombre: d.nombre,
        p_tipo: d.tipo,
        p_unidad_base: d.unidad_base,
      })
      if (error) throw error
      return data as number
    },
    onSuccess: () =>
      Promise.all(
        [CLAVES_COMPRAS.insumos, ['insumos'], ['catalogo'], ['inventario']].map((queryKey) => qc.invalidateQueries({ queryKey })),
      ),
  })
}
