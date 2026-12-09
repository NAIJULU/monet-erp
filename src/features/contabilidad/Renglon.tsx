import { Download } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { CardAction } from '@/components/ui/card'

/** Un renglón «qué es · cuánto». */
export function Renglon({ nombre, valor, fuerte = false, nota }: { nombre: string; valor: ReactNode; fuerte?: boolean; nota?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-2 ${fuerte ? 'font-semibold' : ''}`}>
      <span className="min-w-0">
        {nombre}
        {nota && <span className="block text-sm font-normal text-muted-foreground">{nota}</span>}
      </span>
      <span className="shrink-0 tabular-nums">{valor}</span>
    </div>
  )
}

/** El botón de descargar que va en el encabezado de una tarjeta. */
export function Descargar({ nombre, alDescargar }: { nombre: string; alDescargar: () => void }) {
  return (
    <CardAction>
      <Button variant="outline" size="sm" onClick={alDescargar}>
        <Download data-icon="inline-start" />
        {nombre}
      </Button>
    </CardAction>
  )
}
