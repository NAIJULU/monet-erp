import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CapaCosto, CostoRealProducto, FilaKardex, InventarioValorizado, PrecioActivo } from '@/lib/costeo'
import type { DetalleProduccion, LineaPlan, TipoMovimiento } from '@/lib/inventario'
import { supabase } from '@/lib/supabase'
import type { Unidad } from '@/lib/tipos'
import { num, uno } from './normalizar'

export const CLAVES_INVENTARIO = {
  todo: ['inventario'] as const,
  existencias: ['inventario', 'existencias'] as const,
  movimientos: ['inventario', 'movimientos'] as const,
  produccion: (id: number) => ['inventario', 'produccion', id] as const,
  plan: (presentacionId: number, cantidad: number) => ['inventario', 'plan', presentacionId, cantidad] as const,
  valorizado: (fecha: string | null) => ['inventario', 'valorizado', fecha] as const,
  kardex: (tipo: string, id: number, desde: string | null, hasta: string | null) => ['inventario', 'kardex', tipo, id, desde, hasta] as const,
  capas: (tipo: string, id: number) => ['inventario', 'capas', tipo, id] as const,
  costoReal: ['inventario', 'costo-real'] as const,
  // Cuelga de las reglas de precio para refrescarse cuando alguna cambia.
  preciosActivos: ['reglas-precio', 'activos'] as const,
}

export interface ItemInventario {
  clave: string
  tipo: 'producto' | 'insumo'
  id: number
  nombre: string
  detalle: string
  unidad: Unidad | null
  existencia: number
  minimo: number | null
  bajoMinimo: boolean
}

export function useExistencias({ habilitado = true }: { habilitado?: boolean } = {}) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.existencias,
    enabled: habilitado,
    queryFn: async () => {
      const [productos, insumos] = await Promise.all([
        supabase.from('existencias_productos').select('presentacion_id, producto, presentacion, stock_minimo, existencia, bajo_minimo').order('producto'),
        supabase.from('existencias_insumos').select('insumo_id, nombre, tipo, unidad_base, stock_minimo, existencia, bajo_minimo').order('nombre'),
      ])
      if (productos.error) throw productos.error
      if (insumos.error) throw insumos.error
      return {
        productos: (productos.data ?? []).map(
          (p): ItemInventario => ({
            clave: `p-${p.presentacion_id}`,
            tipo: 'producto',
            id: p.presentacion_id,
            nombre: p.producto,
            detalle: p.presentacion,
            unidad: 'und',
            existencia: num(p.existencia) ?? 0,
            minimo: num(p.stock_minimo),
            bajoMinimo: Boolean(p.bajo_minimo),
          }),
        ),
        insumos: (insumos.data ?? []).map(
          (i): ItemInventario => ({
            clave: `i-${i.insumo_id}`,
            tipo: 'insumo',
            id: i.insumo_id,
            nombre: i.nombre,
            detalle: i.tipo,
            unidad: i.unidad_base,
            existencia: num(i.existencia) ?? 0,
            minimo: num(i.stock_minimo),
            bajoMinimo: Boolean(i.bajo_minimo),
          }),
        ),
      }
    },
  })
}

export interface Movimiento {
  id: number
  fecha: string
  tipo: TipoMovimiento
  clave: string
  nombre: string
  unidad: Unidad | null
  cantidad: number
  motivo: string | null
  produccion_id: number | null
  /** La producción de la que viene se anuló. */
  produccion_anulada: boolean
  pedido_id: number | null
  /** La compra que originó la entrada (o el ajuste, si se anuló). */
  compra_id: number | null
  /** Solo en mermas. Las anteriores a la pregunta no la tienen. */
  clase_merma: 'normal' | 'accidente' | null
  creado_en: string
}

export function useMovimientos() {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.movimientos,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('movimientos_inventario')
        .select(
          'id, fecha, tipo, insumo_id, presentacion_id, cantidad, motivo, clase_merma, produccion_id, pedido_id, compra_id, creado_en, insumos(nombre, unidad_base), presentaciones(nombre, productos(nombre)), producciones(anulada_en)',
        )
        .order('creado_en', { ascending: false })
        .limit(200)
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return (data ?? []).map((m: any): Movimiento => {
        const insumo = uno(m.insumos) as { nombre: string; unidad_base: Unidad | null } | null
        const pr = uno(m.presentaciones) as { nombre: string; productos: unknown } | null
        const producto = uno(pr?.productos as { nombre: string } | null)
        return {
          id: m.id,
          fecha: m.fecha,
          tipo: m.tipo,
          clave: m.insumo_id ? `i-${m.insumo_id}` : `p-${m.presentacion_id}`,
          nombre: insumo?.nombre ?? `${producto?.nombre ?? 'Producto'} · ${pr?.nombre ?? ''}`,
          unidad: insumo ? insumo.unidad_base : 'und',
          cantidad: num(m.cantidad) ?? 0,
          motivo: m.motivo,
          produccion_id: m.produccion_id,
          produccion_anulada: Boolean((uno(m.producciones) as { anulada_en: string | null } | null)?.anulada_en),
          pedido_id: m.pedido_id,
          compra_id: m.compra_id ?? null,
          clase_merma: m.clase_merma ?? null,
          creado_en: m.creado_en,
        }
      })
    },
  })
}

export function useVistaPreviaProduccion(presentacionId: number | null, cantidad: number | null) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.plan(presentacionId ?? 0, cantidad ?? 0),
    enabled: presentacionId !== null && cantidad !== null && cantidad > 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('vista_previa_produccion', {
        p_presentacion_id: presentacionId,
        p_cantidad: cantidad,
      })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return (data ?? []).map((l: any): LineaPlan => ({ ...l, cantidad: num(l.cantidad) }))
    },
  })
}

function useInvalidarInventario() {
  const qc = useQueryClient()
  return () =>
    Promise.all([qc.invalidateQueries({ queryKey: CLAVES_INVENTARIO.todo }), qc.invalidateQueries({ queryKey: ['inicio'] })])
}

export interface ResultadoProduccion {
  produccion_id: number
  descontados?: number
  omitidos?: number
  repetido: boolean
}

export function useRegistrarProduccion() {
  const invalidar = useInvalidarInventario()
  return useMutation({
    mutationFn: async (d: {
      presentacionId: number
      cantidad: number
      procesosPor: 'propios' | 'delegados' | 'no_aplica'
      fecha: string | null
      nota: string | null
      clientUuid: string
    }) => {
      const { data, error } = await supabase.rpc('registrar_produccion', {
        p_presentacion_id: d.presentacionId,
        p_cantidad: d.cantidad,
        p_procesos_por: d.procesosPor,
        p_fecha: d.fecha,
        p_nota: d.nota,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      return data as ResultadoProduccion
    },
    onSuccess: invalidar,
  })
}

/** Lo que se registró en una producción y qué pasaría al anularla. `null` si no existe. */
export function useDetalleProduccion(id: number | null) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.produccion(id ?? 0),
    enabled: id !== null,
    // Lo que se advierte antes de anular depende de lo que se haya vendido o contado: siempre al día.
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('detalle_produccion', { p_id: id })
      if (error) throw error
      if (!data) return null
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const d = data as any
      return {
        ...d,
        cantidad: num(d.cantidad) ?? 0,
        existencia: num(d.existencia) ?? 0,
        contados_despues: d.contados_despues ?? [],
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        insumos: (d.insumos ?? []).map((i: any) => ({ ...i, cantidad: num(i.cantidad) ?? 0 })),
      } as DetalleProduccion
    },
  })
}

export function useAnularProduccion() {
  const qc = useQueryClient()
  const invalidar = useInvalidarInventario()
  return useMutation({
    mutationFn: async (d: { id: number; motivo: string }) => {
      const { data, error } = await supabase.rpc('anular_produccion', { p_id: d.id, p_motivo: d.motivo })
      if (error) throw error
      const r = data as { insumos?: number; existencia?: number | string; repetido?: boolean }
      return { insumos: Number(r.insumos ?? 0), existencia: num(r.existencia) ?? 0, repetido: Boolean(r.repetido) }
    },
    onSuccess: () => Promise.all([invalidar(), qc.invalidateQueries({ queryKey: ['contabilidad'] })]),
  })
}

export function useRegistrarMovimiento() {
  const invalidar = useInvalidarInventario()
  return useMutation({
    mutationFn: async (d: {
      tipo: 'entrada' | 'merma' | 'ajuste'
      item: Pick<ItemInventario, 'tipo' | 'id'>
      cantidad: number
      motivo: string | null
      /** Solo en la merma: «normal» o «accidente». */
      claseMerma?: 'normal' | 'accidente' | null
      fecha: string | null
      clientUuid: string
    }) => {
      const { error } = await supabase.from('movimientos_inventario').insert({
        tipo: d.tipo,
        insumo_id: d.item.tipo === 'insumo' ? d.item.id : null,
        presentacion_id: d.item.tipo === 'producto' ? d.item.id : null,
        cantidad: d.cantidad,
        motivo: d.motivo,
        ...(d.tipo === 'merma' && d.claseMerma ? { clase_merma: d.claseMerma } : {}),
        ...(d.fecha ? { fecha: d.fecha } : {}),
        client_uuid: d.clientUuid,
      })
      // Un reintento con el mismo identificador ya quedó guardado: no es error.
      if (error && error.code !== '23505') throw error
    },
    onSuccess: invalidar,
  })
}

/** Lo contado de un ítem, en su unidad base. */
export interface LineaConteo {
  item: Pick<ItemInventario, 'tipo' | 'id'>
  contado: number
}

/** El conteo de todo el inventario: un ajuste por cada diferencia, en un solo paso. */
export function useRegistrarTomaFisica() {
  const qc = useQueryClient()
  const invalidar = useInvalidarInventario()
  return useMutation({
    mutationFn: async (d: { fecha: string; lineas: LineaConteo[]; clientUuid: string }) => {
      const { data, error } = await supabase.rpc('registrar_toma_fisica', {
        p_fecha: d.fecha,
        p_lineas: d.lineas.map((l) =>
          l.item.tipo === 'insumo' ? { insumo_id: l.item.id, contado: l.contado } : { presentacion_id: l.item.id, contado: l.contado },
        ),
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      return data as { toma_id: number; ajustes: number; repetido: boolean }
    },
    onSettled: () => Promise.all([invalidar(), qc.invalidateQueries({ queryKey: ['contabilidad'] })]),
  })
}

// -----------------------------------------------------------------------------
// Inventario valorizado (fase 4 de contabilidad). Solo administración y contabilidad.
// -----------------------------------------------------------------------------

/** Cuánto hay y cuánto vale a una fecha (hoy si no se indica), y cómo va contra los libros. */
export function useInventarioValorizado(fecha: string | null = null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.valorizado(fecha),
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('inventario_valorizado', { p_fecha: fecha })
      if (error) throw error
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const d = data as any
      return {
        fecha: d.fecha,
        inicio: d.inicio ?? null,
        items: (d.items ?? []).map((i: any) => ({ ...i, cantidad: num(i.cantidad) ?? 0, valor: num(i.valor) ?? 0 })),
        cuentas: (d.cuentas ?? []).map((c: any) => ({
          ...c,
          capas: num(c.capas) ?? 0,
          libros: num(c.libros) ?? 0,
          inicial: num(c.inicial) ?? 0,
          diferencia: num(c.diferencia) ?? 0,
        })),
        por_contabilizar: num(d.por_contabilizar) ?? 0,
        sin_valorizar: num(d.sin_valorizar) ?? 0,
      } as InventarioValorizado
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
  })
}

type ItemCosteado = Pick<ItemInventario, 'tipo' | 'id'>
const parametrosItem = (item: ItemCosteado) => ({
  p_insumo_id: item.tipo === 'insumo' ? item.id : null,
  p_presentacion_id: item.tipo === 'producto' ? item.id : null,
})

/** Movimientos de un ítem con su valor y el saldo que va quedando. */
export function useKardexValorizado(item: ItemCosteado | null, desde: string | null = null, hasta: string | null = null) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.kardex(item?.tipo ?? '', item?.id ?? 0, desde, hasta),
    enabled: item !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('kardex_valorizado', { ...parametrosItem(item!), p_desde: desde, p_hasta: hasta })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (f): FilaKardex => ({
          ...f,
          cantidad: num(f.cantidad) ?? 0,
          valor: num(f.valor) ?? 0,
          saldo_cantidad: num(f.saldo_cantidad) ?? 0,
          saldo_valor: num(f.saldo_valor) ?? 0,
        }),
      )
    },
  })
}

/** Historial de costo de un ítem: cada entrada con lo que costó, cuánto queda y cuándo se acabó. */
export function useCapasDeItem(item: ItemCosteado | null, habilitado = true) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.capas(item?.tipo ?? '', item?.id ?? 0),
    enabled: habilitado && item !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('capas_de_item', parametrosItem(item!))
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (c): CapaCosto => ({
          ...c,
          cantidad: num(c.cantidad) ?? 0,
          saldo: num(c.saldo) ?? 0,
          costo_total: num(c.costo_total) ?? 0,
          costo_unitario: num(c.costo_unitario),
        }),
      )
    },
  })
}

/** Costo real por unidad de cada producto: el de su último lote y el de la capa que se está vendiendo. */
export function useCostoRealProductos(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.costoReal,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('costo_real_productos')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (c): CostoRealProducto => ({
          ...c,
          ultimo_costo: num(c.ultimo_costo),
          en_uso_costo: num(c.en_uso_costo),
          ultimo_estimado: Boolean(c.ultimo_estimado),
          ultimo_incompleto: Boolean(c.ultimo_incompleto),
          existencia_valor: num(c.existencia_valor) ?? 0,
        }),
      )
    },
  })
}

/** Precios de venta activos, para compararlos con el costo real. Solo para quien ve costos. */
export function usePreciosActivos(habilitado = true) {
  return useQuery({
    queryKey: CLAVES_INVENTARIO.preciosActivos,
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('precios_activos')
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map((p): PrecioActivo => ({ ...p, precio_unitario: num(p.precio_unitario) ?? 0 }))
    },
  })
}
