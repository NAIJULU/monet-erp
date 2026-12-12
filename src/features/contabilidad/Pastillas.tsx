import { FilaPastillas, Pastilla } from '@/components/Pastilla'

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
    <FilaPastillas etiqueta={etiqueta} envuelve={envuelve}>
      {opciones.map(([v, texto]) => (
        <Pastilla key={v} activa={valor === v} onClick={() => alCambiar(v)}>
          {texto}
        </Pastilla>
      ))}
    </FilaPastillas>
  )
}
