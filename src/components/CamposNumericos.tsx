import { useEffect, useState, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { formatoNumero, parsearPesos } from '@/lib/formato'
import { cn } from '@/lib/utils'

type PropsBase = Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type' | 'defaultValue'> & {
  valor: number | null
  alCambiar: (valor: number | null) => void
}

function texto(valor: number | null, decimales: number) {
  return valor === null ? '' : formatoNumero(valor, decimales)
}

/**
 * Campo de número con formato colombiano (punto de miles, coma decimal).
 * Se escribe libremente y se formatea al salir del campo.
 */
function CampoNumericoBase({
  valor,
  alCambiar,
  decimales,
  prefijo,
  sufijo,
  className,
  onBlur,
  ...props
}: PropsBase & { decimales: number; prefijo?: string; sufijo?: string }) {
  const [borrador, setBorrador] = useState(texto(valor, decimales))
  const [editando, setEditando] = useState(false)

  useEffect(() => {
    if (!editando) setBorrador(texto(valor, decimales))
  }, [valor, decimales, editando])

  return (
    <div className="relative">
      {prefijo && (
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">{prefijo}</span>
      )}
      <Input
        {...props}
        type="text"
        inputMode={decimales > 0 ? 'decimal' : 'numeric'}
        autoComplete="off"
        value={borrador}
        className={cn(prefijo && 'pl-7', sufijo && 'pr-14', 'tabular-nums', className)}
        onFocus={() => setEditando(true)}
        onChange={(e) => {
          setBorrador(e.target.value)
          alCambiar(parsearPesos(e.target.value))
        }}
        onBlur={(e) => {
          setEditando(false)
          setBorrador(texto(parsearPesos(e.target.value), decimales))
          onBlur?.(e)
        }}
      />
      {sufijo && (
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
          {sufijo}
        </span>
      )}
    </div>
  )
}

/** Pesos colombianos. Los costos unitarios pueden llevar decimales (ej. 166,67). */
export function CampoMoneda({ decimales = 2, ...props }: PropsBase & { decimales?: number }) {
  return <CampoNumericoBase {...props} decimales={decimales} prefijo="$" />
}

export function CampoCantidad({ sufijo, decimales = 3, ...props }: PropsBase & { sufijo?: string; decimales?: number }) {
  return <CampoNumericoBase {...props} decimales={decimales} sufijo={sufijo} />
}
