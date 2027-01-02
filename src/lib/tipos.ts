// Tipos del dominio, tal como llegan de Supabase (ya normalizados).

import type { Descuento } from './descuentos'

export type Unidad = 'g' | 'kg' | 'ml' | 'l' | 'und'
export type EstadoDato = 'confirmado' | 'aproximado' | 'pendiente'
export type BaseValor = 'por_helado' | 'por_lote' | 'desde_insumo' | 'pendiente'
export type TipoInsumo = 'ingrediente' | 'empaque' | 'proceso' | 'otro'

export interface CostoInsumo {
  costo_unitario: number | null
  estado_dato: EstadoDato
  nota: string | null
}

export interface Insumo {
  id: number
  nombre: string
  tipo: TipoInsumo
  unidad_base: Unidad | null
  stock_minimo: number | null
  activo: boolean
  nota: string | null
  costo: CostoInsumo | null
}

export interface LineaReceta {
  id: number
  receta_id: number
  insumo_id: number
  orden: number
  cantidad: number | null
  unidad: Unidad | null
  valor_registrado: number | null
  base_valor: BaseValor
  estado_dato: EstadoDato
  delegable: boolean
  nota: string | null
  insumo: Insumo
}

export interface Receta {
  id: number
  presentacion_id: number
  rendimiento_cantidad: number | null
  rendimiento_unidad: string
  nota: string | null
  lineas: LineaReceta[]
}

export interface Presentacion {
  id: number
  producto_id: number
  nombre: string
  unidad_venta: string
  activo: boolean
  stock_minimo: number | null
  receta: Receta | null
}

export interface Producto {
  id: number
  nombre: string
  descripcion: string | null
  activo: boolean
  presentaciones: Presentacion[]
}

export type TipoCliente = 'mayorista' | 'minorista' | 'otro'

export interface Cliente {
  id: number
  nombre: string
  tipo: TipoCliente
  contacto: string | null
  telefono: string | null
  correo: string | null
  direccion: string | null
  ciudad: string | null
  condiciones: string | null
  /** Días para pagar una venta a crédito; nulo usa el plazo general. */
  plazo_dias?: number | null
  activo: boolean
}

export type EstadoRegla = 'activa' | 'pendiente_confirmar' | 'inactiva'
export type CanalPrecio = 'mayorista' | 'feria'

export interface ReglaPrecio {
  id: number
  nombre: string
  descripcion: string | null
  cliente_id: number | null
  presentacion_id: number | null
  canal: CanalPrecio
  cantidad_min: number | null
  cantidad_max: number | null
  periodo: 'pedido' | 'semanal'
  precio_unitario: number | null
  estado: EstadoRegla
  aplica_automaticamente: boolean
}

export interface NotaInterna {
  id: number
  entidad: 'cliente' | 'regla_precio' | 'pedido' | 'evento' | 'producto'
  entidad_id: number
  texto: string
  creado_en: string
  actualizado_en: string
}

export interface EstadoPedido {
  codigo: string
  nombre: string
  orden: number
  color: 'neutral' | 'info' | 'warning' | 'success' | 'danger' | 'primary'
  es_final: boolean
  activo: boolean
  descuenta_inventario?: boolean
}

export interface LineaPedido {
  id: number
  presentacion_id: number
  producto: string
  presentacion: string
  cantidad: number
  precio_unitario: number | null
  precio_manual: boolean
  regla: string | null
  /** Su parte del descuento del pedido, en pesos. */
  descuento: number
  /** Lo que vale el renglón, ya con el descuento restado. */
  subtotal: number | null
}

export interface EventoPedido {
  id: number
  estado_anterior: string | null
  estado_nuevo: string
  nota: string | null
  creado_en: string
}

export interface Pedido {
  id: number
  cliente_id: number
  cliente: string
  fecha_pedido: string
  fecha_solicitada: string | null
  estado: string
  notas: string | null
  origen: 'interno' | 'portal'
  /** El descuento del pedido completo, como se escribió. */
  descuento: Descuento | null
  total: number
  precio_pendiente: boolean
  /** A nombre de quién va la factura; nulo mientras no se elija. */
  facturar_a?: 'cliente' | 'consumidor_final' | null
  lineas: LineaPedido[]
  historial: EventoPedido[]
}
