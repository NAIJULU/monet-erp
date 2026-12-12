import { useState, type ReactNode } from 'react'
import { EstadoCtx, FijarCtx, INICIAL } from './useEncabezado'

export function ProveedorEncabezado({ children }: { children: ReactNode }) {
  const [estado, setEstado] = useState(INICIAL)
  return (
    <FijarCtx.Provider value={setEstado}>
      <EstadoCtx.Provider value={estado}>{children}</EstadoCtx.Provider>
    </FijarCtx.Provider>
  )
}
