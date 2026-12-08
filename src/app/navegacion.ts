import {
  BookOpenText,
  Boxes,
  ChartColumn,
  CirclePlus,
  ClipboardList,
  House,
  IceCreamCone,
  Settings,
  ShoppingBasket,
  Tag,
  Tent,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { puedeVer, type Perfil, type Seccion } from '@/lib/permisos'

export interface ItemNavegacion {
  seccion: Seccion
  ruta: string
  etiqueta: string
  /** Texto de la barra inferior del celular (una palabra). */
  corta: string
  icono: LucideIcon
}

// Orden = prioridad en la barra inferior del celular.
const PERSONAL: ItemNavegacion[] = [
  { seccion: 'inicio', ruta: '/', etiqueta: 'Inicio', corta: 'Inicio', icono: House },
  { seccion: 'pedidos', ruta: '/pedidos', etiqueta: 'Pedidos', corta: 'Pedidos', icono: ClipboardList },
  { seccion: 'inventario', ruta: '/inventario', etiqueta: 'Inventario', corta: 'Inventario', icono: Boxes },
  { seccion: 'finanzas', ruta: '/finanzas', etiqueta: 'Finanzas', corta: 'Finanzas', icono: Wallet },
  { seccion: 'compras', ruta: '/compras', etiqueta: 'Compras', corta: 'Compras', icono: ShoppingBasket },
  { seccion: 'ferias', ruta: '/ferias', etiqueta: 'Ferias', corta: 'Ferias', icono: Tent },
  { seccion: 'productos', ruta: '/productos', etiqueta: 'Productos y recetas', corta: 'Productos', icono: IceCreamCone },
  { seccion: 'clientes', ruta: '/clientes', etiqueta: 'Clientes y precios', corta: 'Clientes', icono: Users },
  { seccion: 'informes', ruta: '/informes', etiqueta: 'Informes', corta: 'Informes', icono: ChartColumn },
  { seccion: 'contabilidad', ruta: '/contabilidad', etiqueta: 'Contabilidad', corta: 'Contable', icono: BookOpenText },
  { seccion: 'ajustes', ruta: '/ajustes', etiqueta: 'Ajustes', corta: 'Ajustes', icono: Settings },
]

const MAYORISTA: ItemNavegacion[] = [
  { seccion: 'portal', ruta: '/portal', etiqueta: 'Mis pedidos', corta: 'Pedidos', icono: ClipboardList },
  { seccion: 'portal-nuevo', ruta: '/portal/nuevo', etiqueta: 'Nuevo pedido', corta: 'Pedir', icono: CirclePlus },
  { seccion: 'portal-precios', ruta: '/portal/precios', etiqueta: 'Mis precios', corta: 'Precios', icono: Tag },
]

export const ITEM_CUENTA: ItemNavegacion = {
  seccion: 'cuenta',
  ruta: '/cuenta',
  etiqueta: 'Mi cuenta',
  corta: 'Cuenta',
  icono: UserRound,
}

export function navegacionPara(perfil: Perfil | null | undefined): ItemNavegacion[] {
  const base = perfil?.rol === 'mayorista' ? MAYORISTA : PERSONAL
  return base.filter((item) => puedeVer(perfil, item.seccion))
}

/** Barra inferior: hasta 4 accesos directos; el resto va en "Más". */
export function dividirNavegacion(items: ItemNavegacion[]) {
  if (items.length <= 4) return { principales: items, mas: [] as ItemNavegacion[] }
  return { principales: items.slice(0, 4), mas: items.slice(4) }
}
