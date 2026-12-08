import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { NOMBRE_CLASE, type CuentaContable } from '@/lib/contabilidad'

/** Elegir una cuenta que recibe movimientos, agrupadas por clase. */
export function SelectorCuenta({
  id,
  cuentas,
  valor,
  alCambiar,
  invalido,
  clases,
  etiqueta = 'Elige la cuenta',
  permitirVacio = false,
  vacio = 'Sin asignar',
}: {
  id: string
  cuentas: CuentaContable[]
  valor: number | null
  alCambiar: (cuentaId: number | null) => void
  invalido?: boolean
  /** Limita las clases que se ofrecen (p. ej. [5, 6, 7] para un gasto). */
  clases?: number[]
  etiqueta?: string
  permitirVacio?: boolean
  /** Cómo se llama la opción de no elegir ninguna. */
  vacio?: string
}) {
  const opciones = cuentas.filter(
    (c) => (c.activo && c.acepta_movimiento && (!clases || clases.includes(c.clase))) || c.id === valor,
  )
  const porClase = [...new Set(opciones.map((c) => c.clase))].sort()
  return (
    <Select
      value={valor === null ? (permitirVacio ? 'ninguna' : undefined) : String(valor)}
      onValueChange={(v) => alCambiar(v === 'ninguna' ? null : Number(v))}
    >
      <SelectTrigger id={id} className="w-full" aria-invalid={invalido} aria-label={etiqueta}>
        <SelectValue placeholder={etiqueta} />
      </SelectTrigger>
      <SelectContent>
        {permitirVacio && <SelectItem value="ninguna">{vacio}</SelectItem>}
        {porClase.map((clase) => (
          <SelectGroup key={clase}>
            <SelectLabel>{NOMBRE_CLASE[clase] ?? `Clase ${clase}`}</SelectLabel>
            {opciones
              .filter((c) => c.clase === clase)
              .map((c) => (
                <SelectItem key={c.id} value={String(c.id)}>
                  {c.codigo} · {c.nombre}
                </SelectItem>
              ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}
