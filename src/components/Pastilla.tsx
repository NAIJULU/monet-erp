import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * El único estilo de chip de la app: filtros de periodo, estado, tipo y cuenta.
 * Redondo, 44 px de alto; el elegido va en verde (color de selección).
 */
export function Pastilla({
  activa,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'type'> & { activa: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={activa}
      className={cn(
        'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        activa ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
        className,
      )}
      {...props}
    />
  )
}

/**
 * Fila de pastillas. En celular se desliza de lado y se desvanece en el borde derecho
 * para mostrar que hay más; en escritorio, o con `envuelve`, baja de renglón.
 */
export function FilaPastillas({
  etiqueta,
  envuelve = false,
  children,
}: {
  etiqueta: string
  envuelve?: boolean
  children: ReactNode
}) {
  return (
    <div
      role="group"
      aria-label={etiqueta}
      className={
        envuelve
          ? 'flex flex-wrap gap-2'
          : '-mx-4 flex gap-2 overflow-x-auto scrollbar-none px-4 pb-1 [mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)] md:mx-0 md:flex-wrap md:px-0 md:[mask-image:none]'
      }
    >
      {children}
    </div>
  )
}
