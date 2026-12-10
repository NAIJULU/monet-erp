import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AjustesContables,
  Comprobante,
  CuentaContable,
  CuentaImportada,
  CuentaTesoreria,
  EventoContable,
  FilaAuxiliar,
  FilaBalance,
  ItemCola,
  MapaContable,
  PeriodoContable,
  ReglaContable,
  Tercero,
} from '@/lib/contabilidad'
import { supabase } from '@/lib/supabase'
import { num, uno } from './normalizar'

export const CLAVES_CONTABILIDAD = {
  todo: ['contabilidad'] as const,
  ajustes: ['contabilidad', 'ajustes'] as const,
  cuentas: ['contabilidad', 'cuentas'] as const,
  terceros: ['contabilidad', 'terceros'] as const,
  tesoreria: ['contabilidad', 'tesoreria'] as const,
  cola: ['contabilidad', 'cola'] as const,
  periodos: ['contabilidad', 'periodos'] as const,
  matriz: ['contabilidad', 'matriz'] as const,
  mapa: ['contabilidad', 'mapa'] as const,
  comprobantes: (desde: string, hasta: string) => ['contabilidad', 'comprobantes', desde, hasta] as const,
  balance: (desde: string, hasta: string) => ['contabilidad', 'balance', desde, hasta] as const,
  auxiliar: (desde: string, hasta: string, cuenta: number | null, tercero: number | null) =>
    ['contabilidad', 'auxiliar', desde, hasta, cuenta, tercero] as const,
}

/** Todo lo contable depende de todo: tras cualquier cambio se vuelve a leer. */
function useInvalidarContabilidad() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: CLAVES_CONTABILIDAD.todo }),
      qc.invalidateQueries({ queryKey: ['tesoreria'] }),
    ])
}

export function useAjustesContables() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.ajustes,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ajustes_contables')
        .select('estado, fecha_inicio_contable, cuenta_tesoreria_defecto_id, dias_max_efectivo, fondo_caja, marco_contable, dias_conciliacion')
        .maybeSingle()
      if (error) throw error
      return data ? ({ ...data, fondo_caja: Number(data.fondo_caja) } as AjustesContables) : null
    },
  })
}

export function useCuentas() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.cuentas,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cuentas_contables')
        .select('id, codigo, nombre, clase, naturaleza, cuenta_padre_id, acepta_movimiento, exige_tercero, activo, suma_ica')
        .order('codigo')
      if (error) throw error
      return (data ?? []) as CuentaContable[]
    },
  })
}

const SELECT_TERCERO =
  'id, tipo_documento, numero_documento, digito_verificacion, nombre, direccion, municipio, municipio_codigo, primer_apellido, segundo_apellido, primer_nombre, otros_nombres, pais_codigo, telefono, correo, es_cliente, es_proveedor, es_socio, es_empleado, notas, activo, tipo_persona, regimen, declarante, responsable_iva, facturador_electronico, rut_fecha'

export function useTerceros() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.terceros,
    queryFn: async () => {
      const { data, error } = await supabase.from('terceros').select(SELECT_TERCERO).order('nombre')
      if (error) throw error
      return (data ?? []) as Tercero[]
    },
  })
}

export function useCuentasTesoreria() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.tesoreria,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cuentas_tesoreria')
        .select('id, nombre, tipo, cuenta_id, orden, activo, formato_extracto')
        .order('orden')
        .order('nombre')
      if (error) throw error
      return (data ?? []) as CuentaTesoreria[]
    },
  })
}

/** Lo que no se pudo contabilizar todavía, con su motivo. */
export function useColaPendiente() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.cola,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cola_contable')
        .select('id, evento, origen_tabla, origen_id, accion, resumen, estado, motivo, creado_en')
        .in('estado', ['pendiente', 'error'])
        .order('id')
      if (error) throw error
      return (data ?? []) as ItemCola[]
    },
  })
}

export function usePeriodos() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.periodos,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('periodos_contables')
        .select('id, anio, mes, estado, cerrado_en')
        .order('anio', { ascending: false })
        .order('mes', { ascending: false })
      if (error) throw error
      return (data ?? []) as PeriodoContable[]
    },
  })
}

export function useMatriz() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.matriz,
    queryFn: async () => {
      const [eventos, reglas] = await Promise.all([
        supabase.from('eventos_contables').select('codigo, nombre, descripcion, tipo_comprobante, orden').order('orden'),
        supabase
          .from('reglas_contables')
          .select('id, evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero, activo, por_confirmar')
          .order('orden')
          .order('id'),
      ])
      if (eventos.error) throw eventos.error
      if (reglas.error) throw reglas.error
      return { eventos: (eventos.data ?? []) as EventoContable[], reglas: (reglas.data ?? []) as ReglaContable[] }
    },
  })
}

/** Categorías, métodos de pago y productos con la cuenta a la que van. */
export function useMapaContable() {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.mapa,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('mapa_contable')
      if (error) throw error
      return data as MapaContable
    },
  })
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function aComprobante(c: any): Comprobante {
  return {
    id: c.id,
    tipo: c.tipo,
    numero: c.numero,
    fecha: c.fecha,
    descripcion: c.descripcion,
    evento: c.evento,
    origen_tabla: c.origen_tabla,
    origen_id: c.origen_id,
    reversa_de: c.reversa_de,
    creado_en: c.creado_en,
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    lineas: ((c.comprobante_lineas ?? []) as any[])
      .sort((a, b) => a.orden - b.orden || a.id - b.id)
      .map((l) => {
        const cuenta = uno(l.cuentas_contables) as { codigo: string; nombre: string } | null
        return {
          id: l.id,
          cuenta_id: l.cuenta_id,
          cuenta: cuenta ? `${cuenta.codigo} ${cuenta.nombre}` : '',
          tercero: (uno(l.terceros) as { nombre: string } | null)?.nombre ?? null,
          debito: num(l.debito) ?? 0,
          credito: num(l.credito) ?? 0,
          detalle: l.detalle,
        }
      }),
  }
}

/** Libro diario del rango, del más reciente al más antiguo. */
export function useComprobantes(desde: string, hasta: string) {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.comprobantes(desde, hasta),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('comprobantes')
        .select(
          'id, tipo, numero, fecha, descripcion, evento, origen_tabla, origen_id, reversa_de, creado_en, comprobante_lineas(id, orden, cuenta_id, debito, credito, detalle, cuentas_contables(codigo, nombre), terceros(nombre))',
        )
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false })
        .order('id', { ascending: false })
      if (error) throw error
      return (data ?? []).map(aComprobante)
    },
  })
}

export function useBalancePrueba(desde: string, hasta: string) {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.balance(desde, hasta),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('informe_balance_prueba', { p_desde: desde, p_hasta: hasta })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (f): FilaBalance => ({
          cuenta_id: f.cuenta_id,
          codigo: f.codigo,
          nombre: f.nombre,
          clase: f.clase,
          naturaleza: f.naturaleza,
          saldo_inicial: num(f.saldo_inicial) ?? 0,
          debitos: num(f.debitos) ?? 0,
          creditos: num(f.creditos) ?? 0,
          saldo_final: num(f.saldo_final) ?? 0,
        }),
      )
    },
  })
}

export function useAuxiliar(desde: string, hasta: string, cuentaId: number | null, terceroId: number | null) {
  return useQuery({
    queryKey: CLAVES_CONTABILIDAD.auxiliar(desde, hasta, cuentaId, terceroId),
    enabled: cuentaId !== null || terceroId !== null,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('informe_auxiliar', {
        p_desde: desde,
        p_hasta: hasta,
        p_cuenta_id: cuentaId,
        p_tercero_id: terceroId,
      })
      if (error) throw error
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[]).map(
        (f): FilaAuxiliar => ({
          fecha: f.fecha,
          comprobante_id: f.comprobante_id,
          comprobante: f.comprobante,
          descripcion: f.descripcion,
          cuenta: f.cuenta,
          tercero: f.tercero,
          debito: num(f.debito),
          credito: num(f.credito),
          saldo: num(f.saldo) ?? 0,
        }),
      )
    },
  })
}

export interface ResultadoCola {
  contabilizados: number
  con_error: number
  /** Solo al reiniciar: si la apertura de ese día quedó registrada (null si no había). */
  apertura?: boolean | null
}

/** Vuelve a intentar todo lo que está por contabilizar. */
export function useProcesarCola() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('procesar_cola_contable')
      if (error) throw error
      return data as ResultadoCola
    },
    onSettled: invalidar,
  })
}

/** Cómo se lleva una categoría de gasto: al gasto del mes o repartida entre lo producido. */
export function useFijarTratamiento() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (d: { categoriaId: number; tratamiento: 'gasto' | 'costo_indirecto'; tasa: number | null }) => {
      const { error } = await supabase.rpc('fijar_tratamiento', {
        p_categoria_id: d.categoriaId,
        p_tratamiento: d.tratamiento,
        p_tasa: d.tasa,
      })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

/** Asigna la cuenta de una categoría o producto, o la caja/banco de un método de pago. */
export function useAsignarCuenta() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (d: {
      que:
        | 'categoria'
        | 'producto'
        | 'producto_costo'
        | 'metodo_pago'
        | 'inventario_insumos'
        | 'inventario_empaques'
        | 'inventario_productos'
        | 'insumo'
        | 'activos'
      id: number
      destino: number | null
    }) => {
      const { data, error } = await supabase.rpc('asignar_cuenta_contable', { p_que: d.que, p_id: d.id, p_destino: d.destino })
      if (error) throw error
      return data as ResultadoCola
    },
    onSettled: invalidar,
  })
}

export type DatosTercero = Omit<Tercero, 'id' | 'rut_fecha'> & { id?: number }

export function useGuardarTercero() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async ({ id, ...d }: DatosTercero) => {
      if (id) {
        const { error } = await supabase.from('terceros').update(d).eq('id', id)
        if (error) throw error
        return id
      }
      const { data, error } = await supabase.from('terceros').insert(d).select('id').single()
      if (error) throw error
      return data.id as number
    },
    onSuccess: invalidar,
  })
}

export interface DatosCuenta {
  id?: number
  codigo: string
  nombre: string
  naturaleza: 'debito' | 'credito'
  exige_tercero: boolean
  activo: boolean
}

/** Crea o edita una cuenta suelta. Para muchas a la vez, useImportarCatalogo. */
export function useGuardarCuenta() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async ({ id, codigo, ...d }: DatosCuenta) => {
      if (id) {
        const { error } = await supabase.from('cuentas_contables').update(d).eq('id', id)
        if (error) throw error
        return
      }
      // La carga ubica la cuenta bajo su agrupadora y ajusta cuáles reciben movimientos.
      const { error } = await supabase.rpc('importar_catalogo', {
        p_cuentas: [{ codigo, nombre: d.nombre, naturaleza: d.naturaleza, exige_tercero: d.exige_tercero }],
      })
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useImportarCatalogo() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (d: { cuentas: CuentaImportada[]; desactivarFaltantes: boolean }) => {
      const { data, error } = await supabase.rpc('importar_catalogo', {
        p_cuentas: d.cuentas,
        p_desactivar_faltantes: d.desactivarFaltantes,
      })
      if (error) throw error
      return data as { creadas: number; actualizadas: number; desactivadas: number }
    },
    onSuccess: invalidar,
  })
}

/** Cambia la cuenta fija de una regla, la confirma o la activa/desactiva. */
export function useGuardarRegla() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async ({ id, ...d }: { id: number; cuenta_id?: number; activo?: boolean; por_confirmar?: boolean }) => {
      const { error } = await supabase.from('reglas_contables').update(d).eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useGuardarCuentaTesoreria() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async ({ id, ...d }: { id?: number; nombre: string; tipo: CuentaTesoreria['tipo']; cuenta_id: number; activo: boolean }) => {
      const { error } = id
        ? await supabase.from('cuentas_tesoreria').update(d).eq('id', id)
        : await supabase.from('cuentas_tesoreria').insert(d)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useGuardarAjustesContables() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (
      d: Partial<Pick<AjustesContables, 'cuenta_tesoreria_defecto_id' | 'dias_max_efectivo' | 'fondo_caja' | 'marco_contable' | 'dias_conciliacion'>>,
    ) => {
      const { error } = await supabase.from('ajustes_contables').update(d).eq('id', 1)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export interface LineaNota {
  cuenta_id: number
  tercero_id: number | null
  debito: number
  credito: number
  detalle: string | null
}

/** Asiento a mano: nota contable (NC) o apertura (AP). */
export function useRegistrarNota() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (d: { tipo: 'NC' | 'AP'; fecha: string; descripcion: string; lineas: LineaNota[]; clientUuid: string }) => {
      const { data, error } = await supabase.rpc('registrar_nota_contable', {
        p_tipo: d.tipo,
        p_fecha: d.fecha,
        p_descripcion: d.descripcion,
        p_lineas: d.lineas,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      return data as number
    },
    onSettled: invalidar,
  })
}

export function useRegistrarAporte() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (d: { tercero_id: number; valor: number; cuenta_tesoreria_id: number; fecha: string; descripcion: string | null; clientUuid: string }) => {
      const { data, error } = await supabase.rpc('registrar_aporte_capital', {
        p_tercero_id: d.tercero_id,
        p_valor: d.valor,
        p_cuenta_tesoreria_id: d.cuenta_tesoreria_id,
        p_fecha: d.fecha,
        p_descripcion: d.descripcion,
        p_client_uuid: d.clientUuid,
      })
      if (error) throw error
      return data as number
    },
    onSettled: invalidar,
  })
}

export function useReversarComprobante() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (d: { id: number; motivo: string }) => {
      const { error } = await supabase.rpc('reversar_comprobante', { p_comprobante_id: d.id, p_motivo: d.motivo })
      if (error) throw error
    },
    onSettled: invalidar,
  })
}

export function useCambiarPeriodo() {
  const invalidar = useInvalidarContabilidad()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: { anio: number; mes: number; cerrar: boolean }) => {
      const { error } = await supabase.rpc(d.cerrar ? 'cerrar_periodo' : 'reabrir_periodo', { p_anio: d.anio, p_mes: d.mes })
      if (error) throw error
    },
    // Cerrar registra la depreciación: también cambia la lista de equipos.
    onSettled: () => Promise.all([invalidar(), qc.invalidateQueries({ queryKey: ['impuestos'] })]),
  })
}

/** Reinicia la práctica o inicia la contabilidad oficial (esto último no tiene vuelta atrás). */
export function useReiniciarContabilidad() {
  const invalidar = useInvalidarContabilidad()
  return useMutation({
    mutationFn: async (d: { fecha: string; oficial: boolean }) => {
      const { data, error } = await supabase.rpc('reiniciar_contabilidad', { p_fecha: d.fecha, p_oficial: d.oficial })
      if (error) throw error
      return data as ResultadoCola
    },
    onSettled: invalidar,
  })
}
