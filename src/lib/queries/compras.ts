import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  Compra,
  CompraResumen,
  DatosCompra,
  ItemProveedor,
  PagoPeriodo,
  ResultadoCompra,
  SaldoProveedor,
  UltimoPrecio,
} from '@/lib/compras'
import { supabase } from '@/lib/supabase'
import type { TipoInsumo, Unidad } from '@/lib/tipos'
import { subirComprobante } from './finanzas'
import { num } from './normalizar'

export const CLAVES_COMPRAS = {
  todo: ['compras'] as const,
  lista: (filtro: { desde: string; hasta: string } | 'por_pagar') => ['compras', 'lista', filtro] as const,
  detalle: (id: number | null) => ['compras', 'detalle', id] as const,
  saldos: ['compras', 'saldos'] as const,
  items: (terceroId: number | null) => ['compras', 'items', terceroId] as const,
  precios: ['compras', 'precios'] as const,
  pagos: (desde: string, hasta: string) => ['compras', 'pagos', desde, hasta] as const,
  proveedores: ['compras', 'proveedores'] as const,
  insumos: ['compras', 'insumos'] as const,
}

/** Una compra mueve inventario, plata, libros y los avisos de Inicio. */
function useInvalidarCompras() {
  const qc = useQueryClient()
  return () =>
    Promise.all(
      [CLAVES_COMPRAS.todo, ['inventario'], ['insumos'], ['catalogo'], ['finanzas'], ['tesoreria'], ['contabilidad'], ['inicio']].map((queryKey) =>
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
  }
}

/** Compras de un periodo, o todas las que tienen saldo ("por pagar"). */
export function useCompras(filtro: { desde: string; hasta: string } | 'por_pagar', habilitado = true) {
  return useQuery({
    queryKey: CLAVES_COMPRAS.lista(filtro),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        'lista_compras',
        filtro === 'por_pagar' ? { p_por_pagar: true } : { p_desde: filtro.desde, p_hasta: filtro.hasta, p_por_pagar: false },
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
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        lineas: ((c.lineas ?? []) as any[]).map((l) => ({
          ...l,
          cantidad: num(l.cantidad),
          cantidad_base: num(l.cantidad_base),
          valor: num(l.valor) ?? 0,
          costo_unitario: num(l.costo_unitario),
        })),
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        pagos: ((c.pagos ?? []) as any[]).map((p) => ({ ...p, valor: num(p.valor) ?? 0 })),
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

export interface Proveedor {
  id: number
  nombre: string
  numero_documento: string | null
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
        .select('id, nombre, numero_documento, es_proveedor')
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
    repetido: Boolean(r.repetido),
    contabilizada: r.contabilizada !== false,
  }
}

async function adjuntarSoporte(id: number, archivo: File) {
  const ruta = await subirComprobante(archivo)
  const { error } = await supabase.rpc('adjuntar_soporte_compra', { p_id: id, p_path: ruta })
  if (error) throw error
}

export interface EnvioCompra {
  datos: DatosCompra
  pago: { valor: number; metodo_pago_id: number } | null
  clientUuid: string
  archivo: File | null
}

/**
 * Registra la compra (con su pago, si lo hubo) y después sube la foto del
 * soporte. Si lo segundo falla, la compra sigue guardada y se avisa aparte.
 */
export function useRegistrarCompra() {
  const invalidar = useInvalidarCompras()
  return useMutation({
    mutationFn: async (d: EnvioCompra): Promise<ResultadoCompra & { soporteFallido: boolean }> => {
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

/** Crea el proveedor (o devuelve el que ya existía con ese nombre o documento). */
export function useCrearProveedor() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { nombre: string; tipo_documento: string | null; numero_documento: string | null; telefono: string | null }) => {
      const { data, error } = await supabase.rpc('crear_proveedor', {
        p_nombre: d.nombre,
        p_tipo_documento: d.tipo_documento,
        p_numero_documento: d.numero_documento,
        p_telefono: d.telefono,
      })
      if (error) throw error
      return data as number
    },
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: CLAVES_COMPRAS.proveedores }),
        qc.invalidateQueries({ queryKey: ['contabilidad'] }),
      ]),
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
