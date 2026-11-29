import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ItemInventario } from '@/lib/queries/inventario'

/** Elegir un producto terminado o un insumo con unidad definida. */
export function SelectorItem({
  id,
  items,
  valor,
  alCambiar,
  invalido,
  soloProductos = false,
}: {
  id: string
  items: { productos: ItemInventario[]; insumos: ItemInventario[] }
  valor: string | null
  alCambiar: (clave: string) => void
  invalido?: boolean
  soloProductos?: boolean
}) {
  return (
    <Select value={valor ?? undefined} onValueChange={alCambiar}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalido}>
        <SelectValue placeholder="Elige producto o insumo" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Producto terminado</SelectLabel>
          {items.productos.map((p) => (
            <SelectItem key={p.clave} value={p.clave}>
              {p.nombre} · {p.detalle}
            </SelectItem>
          ))}
        </SelectGroup>
        {!soloProductos && (
          <SelectGroup>
            <SelectLabel>Ingredientes y empaques</SelectLabel>
            {items.insumos.map((i) => (
              <SelectItem key={i.clave} value={i.clave} disabled={i.unidad === null}>
                {i.nombre}
                {i.unidad === null && ' (sin unidad)'}
              </SelectItem>
            ))}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  )
}
