// Reglas de visibilidad en la interfaz. La seguridad real está en la RLS de
// Supabase; esto solo evita mostrar opciones que el servidor rechazaría.

export type Rol = 'admin' | 'operador' | 'mayorista' | 'contador'
export type Permiso = 'produccion' | 'inventario' | 'pedidos' | 'finanzas' | 'ferias' | 'contabilidad' | 'compras'

export interface Perfil {
  id: string
  nombre: string
  correo: string | null
  rol: Rol
  activo: boolean
  cliente_id: number | null
  perm_produccion: boolean
  perm_inventario: boolean
  perm_pedidos: boolean
  perm_finanzas: boolean
  perm_ferias: boolean
  perm_contabilidad: boolean
  perm_compras: boolean
}

export const NOMBRE_ROL: Record<Rol, string> = {
  admin: 'Propietaria / administración',
  operador: 'Operador',
  mayorista: 'Cliente mayorista',
  contador: 'Contador(a) o asesor(a) · solo lectura',
}

export function tienePermiso(perfil: Perfil | null | undefined, permiso: Permiso): boolean {
  if (!perfil?.activo) return false
  if (perfil.rol === 'admin') return true
  if (perfil.rol !== 'operador') return false
  return perfil[`perm_${permiso}`]
}

export function esAdmin(perfil: Perfil | null | undefined): boolean {
  return Boolean(perfil?.activo && perfil.rol === 'admin')
}

/** Puede leer la contabilidad: administración, permiso de contabilidad o rol contador. */
export function veContabilidad(perfil: Perfil | null | undefined): boolean {
  return Boolean(perfil?.activo && perfil.rol === 'contador') || tienePermiso(perfil, 'contabilidad')
}

/** Puede cambiar catálogo, matriz y asientos (el rol contador solo lee). */
export function editaContabilidad(perfil: Perfil | null | undefined): boolean {
  return tienePermiso(perfil, 'contabilidad')
}

/** Puede ver las compras: quien las registra y quien lleva la contabilidad. */
export function veCompras(perfil: Perfil | null | undefined): boolean {
  return tienePermiso(perfil, 'compras') || veContabilidad(perfil)
}

export function esMayorista(perfil: Perfil | null | undefined): boolean {
  return Boolean(perfil?.activo && perfil.rol === 'mayorista' && perfil.cliente_id !== null)
}

export type Seccion =
  | 'inicio'
  | 'pedidos'
  | 'inventario'
  | 'compras'
  | 'finanzas'
  | 'productos'
  | 'clientes'
  | 'ferias'
  | 'informes'
  | 'contabilidad'
  | 'ajustes'
  | 'portal'
  | 'portal-nuevo'
  | 'portal-precios'
  | 'cuenta'

/** ¿Puede este perfil abrir la sección? */
export function puedeVer(perfil: Perfil | null | undefined, seccion: Seccion): boolean {
  if (!perfil?.activo) return false
  switch (seccion) {
    case 'cuenta':
      return true
    case 'portal':
    case 'portal-nuevo':
    case 'portal-precios':
      return esMayorista(perfil)
    case 'inicio':
      return perfil.rol === 'admin' || perfil.rol === 'operador'
    case 'pedidos':
      return tienePermiso(perfil, 'pedidos')
    case 'inventario':
      return tienePermiso(perfil, 'inventario') || tienePermiso(perfil, 'produccion')
    case 'compras':
      return veCompras(perfil)
    case 'finanzas':
      return tienePermiso(perfil, 'finanzas')
    case 'ferias':
      return tienePermiso(perfil, 'ferias')
    case 'clientes':
      return tienePermiso(perfil, 'pedidos')
    case 'contabilidad':
      return veContabilidad(perfil)
    case 'productos':
    case 'informes':
    case 'ajustes':
      return esAdmin(perfil)
  }
}

/** Ruta de entrada según el rol. */
export function rutaInicial(perfil: Perfil | null | undefined): string {
  if (esMayorista(perfil)) return '/portal'
  if (perfil?.activo && perfil.rol === 'contador') return '/contabilidad'
  return '/'
}
