import { cn } from '@/lib/utils'

/** Fila de opciones excluyentes con forma de pastilla, como los filtros de periodo. */
export function Pastillas<T extends string>({
  etiqueta,
  opciones,
  valor,
  alCambiar,
  envuelve = false,
}: {
  etiqueta: string
  opciones: readonly (readonly [T, string])[]
  valor: T
  alCambiar: (valor: T) => void
  /** Dentro de una tarjeta angosta: las opciones bajan de renglón en vez de deslizarse. */
  envuelve?: boolean
}) {
  return (
    <div
      className={envuelve ? 'flex flex-wrap gap-2' : '-mx-4 flex gap-2 overflow-x-auto scrollbar-none px-4 pb-1 md:mx-0 md:flex-wrap md:px-0'}
      role="group"
      aria-label={etiqueta}
    >
      {opciones.map(([v, texto]) => (
        <button
          key={v}
          type="button"
          aria-pressed={valor === v}
          onClick={() => alCambiar(v)}
          className={cn(
            'inline-flex h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium',
            valor === v ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
          )}
        >
          {texto}
        </button>
      ))}
    </div>
  )
}
