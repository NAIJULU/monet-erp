import { CircleHelp } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTituloPagina } from '@/components/layout/useEncabezado'

export function EncabezadoPagina({
  titulo,
  descripcion,
  acciones,
  ayuda,
}: {
  titulo: string
  descripcion?: ReactNode
  acciones?: ReactNode
  /** Sección del manual (id del ancla en public/manual) que explica esta pantalla. */
  ayuda?: string
}) {
  const ref = useTituloPagina(titulo)
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 ref={ref} className="tipo-titulo-grande text-foreground">{titulo}</h1>
        {descripcion && <p className="mt-1 text-sm text-muted-foreground">{descripcion}</p>}
        {ayuda && (
          <a
            href={`/manual/#${ayuda}`}
            target="_blank"
            rel="noopener"
            className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            <CircleHelp className="size-4" aria-hidden="true" />
            ¿Cómo se hace?
            <span className="sr-only"> (abre el manual en otra pestaña)</span>
          </a>
        )}
      </div>
      {acciones && <div className="flex shrink-0 gap-2">{acciones}</div>}
    </div>
  )
}
