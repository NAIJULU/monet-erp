import { ChevronsUpDown, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { coincide } from '@/lib/texto'
import { cn } from '@/lib/utils'

export interface OpcionBuscable {
  valor: string
  texto: string
  /** Segunda línea, más discreta (documento, unidad…). */
  detalle?: string | null
}

/**
 * Lista para elegir escribiendo. Si lo buscado no existe, ofrece crearlo ahí
 * mismo ("Crear «texto»") sin salir de lo que se estaba haciendo.
 */
export function SelectorBuscable({
  id,
  opciones,
  valor,
  alCambiar,
  marcador,
  etiquetaBuscar,
  alCrear,
  invalido,
}: {
  id: string
  opciones: OpcionBuscable[]
  valor: string | null
  alCambiar: (valor: string) => void
  /** Lo que se lee cuando no hay nada elegido. */
  marcador: string
  etiquetaBuscar: string
  alCrear?: (texto: string) => void
  invalido?: boolean
}) {
  const [abierto, setAbierto] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const elegida = opciones.find((o) => o.valor === valor)
  const texto = busqueda.trim()
  const visibles = useMemo(
    () => (texto ? opciones.filter((o) => coincide(o.texto, texto) || coincide(o.detalle, texto)) : opciones).slice(0, 60),
    [opciones, texto],
  )
  const yaExiste = opciones.some((o) => o.texto.trim().toLowerCase() === texto.toLowerCase())

  const cerrar = () => {
    setAbierto(false)
    setBusqueda('')
  }

  return (
    <Popover open={abierto} onOpenChange={(v) => (v ? setAbierto(true) : cerrar())}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={abierto}
          aria-invalid={invalido}
          className={cn('h-auto min-h-10 w-full justify-between text-left font-normal', !elegida && 'text-muted-foreground')}
        >
          <span className="min-w-0 truncate">{elegida ? elegida.texto : marcador}</span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput value={busqueda} onValueChange={setBusqueda} placeholder={etiquetaBuscar} aria-label={etiquetaBuscar} />
          <CommandList>
            {visibles.length === 0 && !(alCrear && texto) && <CommandEmpty>No hay nada con ese nombre.</CommandEmpty>}
            {visibles.length > 0 && (
              <CommandGroup>
                {visibles.map((o) => (
                  <CommandItem
                    key={o.valor}
                    value={o.valor}
                    data-checked={o.valor === valor}
                    onSelect={() => {
                      alCambiar(o.valor)
                      cerrar()
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{o.texto}</span>
                      {o.detalle && <span className="block truncate text-xs text-muted-foreground">{o.detalle}</span>}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {alCrear && texto && !yaExiste && (
              <CommandGroup>
                <CommandItem
                  value={`crear:${texto}`}
                  onSelect={() => {
                    alCrear(texto)
                    cerrar()
                  }}
                >
                  <Plus aria-hidden="true" />
                  <span className="truncate">Crear «{texto}»</span>
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
