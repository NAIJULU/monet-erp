import { Minus, Plus } from 'lucide-react'
import { CampoMoneda } from '@/components/CamposNumericos'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatoPesos } from '@/lib/formato'
import type { PresentacionVenta } from '@/lib/queries/pedidos'
import { cn } from '@/lib/utils'

export interface PrecioSugerido {
  precio: number | null
  regla: string | null
}

/**
 * Lista de productos con botones − / + para pedir rápido desde el celular.
 * El precio que se muestra es una vista previa: el definitivo lo fija el servidor.
 */
export function SelectorCantidades({
  presentaciones,
  cantidades,
  alCambiarCantidad,
  precioDe,
  manuales,
  alCambiarManual,
  textoSinPrecio = 'Sin precio acordado',
}: {
  presentaciones: PresentacionVenta[]
  cantidades: Record<number, number>
  alCambiarCantidad: (presentacionId: number, cantidad: number) => void
  precioDe: (presentacionId: number, cantidad: number) => PrecioSugerido
  /** Solo para el personal: precios escritos a mano (null = automático). */
  manuales?: Record<number, number | null | undefined>
  alCambiarManual?: (presentacionId: number, precio: number | null | undefined) => void
  textoSinPrecio?: string
}) {
  return (
    <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
      {presentaciones.map((p) => {
        const cantidad = cantidades[p.id] ?? 0
        const manual = manuales?.[p.id]
        const sugerido = precioDe(p.id, Math.max(cantidad, 1))
        const usaManual = manual !== undefined
        const precio = usaManual ? manual : sugerido.precio
        const etiqueta = `${p.producto} · ${p.nombre}`
        return (
          <li key={p.id} className={cn('flex flex-col gap-3 p-3 sm:flex-row sm:items-center', cantidad > 0 && 'bg-secondary/40')}>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{etiqueta}</p>
              <p className="text-sm text-muted-foreground">
                {usaManual ? (
                  'Precio escrito a mano'
                ) : precio !== null ? (
                  <>
                    {formatoPesos(precio)} c/u{sugerido.regla && <span className="hidden sm:inline"> · {sugerido.regla}</span>}
                  </>
                ) : (
                  <span className="text-warning">{textoSinPrecio}</span>
                )}
                {cantidad > 0 && precio !== null && precio !== undefined && (
                  <strong className="ml-1 text-foreground">= {formatoPesos(precio * cantidad)}</strong>
                )}
              </p>
              {alCambiarManual && cantidad > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {usaManual ? (
                    <>
                      <div className="w-36">
                        <CampoMoneda
                          aria-label={`Precio manual de ${etiqueta}`}
                          decimales={0}
                          valor={manual ?? null}
                          alCambiar={(v) => alCambiarManual(p.id, v)}
                        />
                      </div>
                      <Button type="button" variant="ghost" size="sm" onClick={() => alCambiarManual(p.id, undefined)}>
                        Usar precio acordado
                      </Button>
                    </>
                  ) : (
                    <Button type="button" variant="outline" size="sm" onClick={() => alCambiarManual(p.id, sugerido.precio ?? null)}>
                      {sugerido.precio === null ? 'Escribir precio' : 'Cambiar precio'}
                    </Button>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1 self-end sm:self-center" role="group" aria-label={`Cantidad de ${etiqueta}`}>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={`Quitar uno de ${etiqueta}`}
                disabled={cantidad <= 0}
                onClick={() => alCambiarCantidad(p.id, Math.max(0, cantidad - 1))}
              >
                <Minus />
              </Button>
              <Input
                aria-label={`Unidades de ${etiqueta}`}
                inputMode="numeric"
                className="w-16 text-center tabular-nums"
                value={cantidad === 0 ? '' : String(cantidad)}
                placeholder="0"
                onChange={(e) => {
                  const n = Number(e.target.value.replace(/\D/g, ''))
                  alCambiarCantidad(p.id, Number.isFinite(n) ? Math.min(n, 100000) : 0)
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={`Agregar uno de ${etiqueta}`}
                onClick={() => alCambiarCantidad(p.id, cantidad + 1)}
              >
                <Plus />
              </Button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
