import { Tag, X } from 'lucide-react'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { Button } from '@/components/ui/button'
import { errorDescuento, type DescuentoEscrito, type TipoDescuento } from '@/lib/descuentos'
import { formatoPesos } from '@/lib/formato'

const TIPOS: { tipo: TipoDescuento; signo: string; nombre: string }[] = [
  { tipo: 'porcentaje', signo: '%', nombre: 'Por porcentaje' },
  { tipo: 'valor', signo: '$', nombre: 'En pesos' },
]

/** Descuento opcional: un botón discreto que, al tocarlo, se vuelve «% o $» y un solo campo. */
export function CampoDescuento({
  id,
  valor,
  alCambiar,
  subtotal,
}: {
  id: string
  valor: DescuentoEscrito
  alCambiar: (valor: DescuentoEscrito) => void
  /** Lo que vale la venta sin descuento. */
  subtotal: number
}) {
  if (valor === null) {
    return (
      <Button type="button" variant="ghost" className="-ml-2 self-start text-primary" onClick={() => alCambiar({ tipo: 'porcentaje', valor: null })}>
        <Tag data-icon="inline-start" />
        Agregar descuento
      </Button>
    )
  }
  const error = errorDescuento(valor, subtotal)
  const campo = {
    id,
    'aria-label': valor.tipo === 'porcentaje' ? 'Porcentaje de descuento' : 'Descuento en pesos',
    'aria-invalid': error !== null,
    'aria-describedby': error ? `${id}-error` : undefined,
    autoFocus: true,
    placeholder: '0',
    valor: valor.valor,
    alCambiar: (v: number | null) => alCambiar({ ...valor, valor: v }),
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div role="radiogroup" aria-label="Tipo de descuento" className="flex gap-1">
          {TIPOS.map((t) => (
            <Button
              key={t.tipo}
              type="button"
              role="radio"
              size="icon"
              aria-checked={valor.tipo === t.tipo}
              aria-label={t.nombre}
              variant={valor.tipo === t.tipo ? 'default' : 'outline'}
              // Un 10 en porcentaje no es un 10 en pesos: al cambiar se escribe de nuevo.
              onClick={() => valor.tipo !== t.tipo && alCambiar({ tipo: t.tipo, valor: null })}
            >
              {t.signo}
            </Button>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          {valor.tipo === 'porcentaje' ? (
            <CampoCantidad key="porcentaje" {...campo} decimales={2} sufijo="%" />
          ) : (
            <CampoMoneda key="valor" {...campo} decimales={0} />
          )}
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label="Quitar descuento" onClick={() => alCambiar(null)}>
          <X />
        </Button>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/** Subtotal y descuento, para que se vea de dónde sale el total. */
export function FilasDescuento({ subtotal, descuento, etiqueta }: { subtotal: number; descuento: number; etiqueta: string }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm text-muted-foreground tabular-nums">
      <dt>Subtotal</dt>
      <dd className="text-right">{formatoPesos(subtotal)}</dd>
      <dt>{etiqueta}</dt>
      <dd className="text-right">{formatoPesos(-descuento)}</dd>
    </dl>
  )
}
