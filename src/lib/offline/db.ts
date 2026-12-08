// Base de datos local del dispositivo (IndexedDB). Solo para el modo feria:
// el paquete del evento (para vender sin señal) y la cola de envíos pendientes.
import Dexie, { type Table } from 'dexie'
import type { EstadoLocal, GastoEvento, VentaEvento } from '@/lib/ferias'

export interface ProductoEvento {
  presentacion_id: number
  producto: string
  presentacion: string
  precio_unitario: number
}

export interface EventoLocal {
  id: number
  nombre: string
  lugar: string | null
  fecha_inicio: string
  fecha_fin: string | null
  estado: 'planeado' | 'en_curso' | 'cerrado'
  nota: string | null
}

/** El conteo de efectivo con el que se cerró la feria. */
export interface ArqueoEvento {
  base: number
  esperado: number
  contado: number
  diferencia: number
  nota: string | null
}

export interface PaqueteEvento {
  clave: string // `${usuarioId}:${eventoId}`
  usuarioId: string
  eventoId: number
  evento: EventoLocal
  productos: ProductoEvento[]
  metodos: { id: number; nombre: string }[]
  categorias: { id: number; nombre: string }[]
  ventas: VentaEvento[]
  gastos: GastoEvento[]
  /** Solo si la feria se cerró contando efectivo. */
  arqueo?: ArqueoEvento | null
  preparadoEn: string
}

export interface ItemCola {
  client_uuid: string
  usuarioId: string
  eventoId: number
  tipo: 'venta' | 'gasto'
  /** Fila tal como se insertará en Supabase. */
  datos: Record<string, unknown>
  estado: Exclude<EstadoLocal, 'guardada'>
  intentos: number
  error: string | null
  creadoEn: string
  siguienteIntento: number
}

class BaseLocal extends Dexie {
  paquetes!: Table<PaqueteEvento, string>
  cola!: Table<ItemCola, string>

  constructor() {
    super('monet-feria')
    this.version(1).stores({
      paquetes: 'clave, usuarioId, eventoId',
      cola: 'client_uuid, usuarioId, eventoId, estado',
    })
  }
}

export const baseLocal = new BaseLocal()
export const clavePaquete = (usuarioId: string, eventoId: number) => `${usuarioId}:${eventoId}`
