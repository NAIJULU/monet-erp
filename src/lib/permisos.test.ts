import { describe, expect, it } from 'vitest'
import { puedeVer, rutaInicial, tienePermiso, type Perfil } from './permisos'

const base: Perfil = {
  id: 'u1',
  nombre: 'Prueba',
  correo: null,
  rol: 'operador',
  activo: true,
  cliente_id: null,
  perm_produccion: false,
  perm_inventario: false,
  perm_pedidos: false,
  perm_finanzas: false,
  perm_ferias: false,
  perm_contabilidad: false,
  perm_compras: false,
}

describe('permisos en la interfaz', () => {
  it('el admin ve todo', () => {
    const admin = { ...base, rol: 'admin' as const }
    expect(tienePermiso(admin, 'finanzas')).toBe(true)
    expect(puedeVer(admin, 'productos')).toBe(true)
    expect(puedeVer(admin, 'ajustes')).toBe(true)
  })

  it('el operador solo ve lo que se le habilita y nunca costos ni ajustes', () => {
    const feria = { ...base, perm_ferias: true }
    expect(puedeVer(feria, 'ferias')).toBe(true)
    expect(puedeVer(feria, 'finanzas')).toBe(false)
    expect(puedeVer(feria, 'productos')).toBe(false)
    expect(puedeVer(feria, 'ajustes')).toBe(false)
  })

  it('el mayorista solo entra a su portal', () => {
    const cliente = { ...base, rol: 'mayorista' as const, cliente_id: 3 }
    expect(puedeVer(cliente, 'portal')).toBe(true)
    expect(puedeVer(cliente, 'inicio')).toBe(false)
    expect(puedeVer(cliente, 'pedidos')).toBe(false)
    expect(rutaInicial(cliente)).toBe('/portal')
  })

  it('compras: la ve quien la registra y quien lleva la contabilidad; registrar exige el permiso', () => {
    const compradora = { ...base, perm_compras: true }
    const contadora = { ...base, rol: 'contador' as const }
    expect(puedeVer(compradora, 'compras')).toBe(true)
    expect(puedeVer(compradora, 'inventario')).toBe(false)
    expect(puedeVer(contadora, 'compras')).toBe(true)
    expect(tienePermiso(contadora, 'compras')).toBe(false)
    expect(puedeVer({ ...base, perm_finanzas: true }, 'compras')).toBe(false)
  })

  it('una cuenta inactiva no ve nada', () => {
    const inactivo = { ...base, rol: 'admin' as const, activo: false }
    expect(puedeVer(inactivo, 'inicio')).toBe(false)
    expect(tienePermiso(inactivo, 'pedidos')).toBe(false)
  })
})
