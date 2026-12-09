import { Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { esPendiente, textoAviso } from '@/lib/impuestos'

/**
 * Los avisos de impuestos de una compra, en palabras sencillas. Los que están
 * por resolver van con alerta; las marcas que se quedan, como información.
 */
export function AvisosCompra({
  avisos,
  breve = false,
  accion,
}: {
  avisos: string[]
  /** Solo el título de cada aviso. */
  breve?: boolean
  /** Lo que se puede hacer con cada aviso (botones). */
  accion?: (aviso: string) => ReactNode
}) {
  if (avisos.length === 0) return null
  return (
    <ul className="flex flex-col gap-3" aria-label="Avisos de la compra">
      {avisos.map((a) => {
        const t = textoAviso(a)
        const pendiente = esPendiente(a)
        const Icono = pendiente ? TriangleAlert : Info
        return (
          <li key={a} className="flex gap-2.5">
            <Icono className={pendiente ? 'mt-0.5 size-5 shrink-0 text-warning' : 'mt-0.5 size-5 shrink-0 text-muted-foreground'} aria-hidden="true" />
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="font-medium">{t.titulo}</p>
              {!breve && <p className="text-sm text-muted-foreground">{t.detalle}</p>}
              {accion?.(a)}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
