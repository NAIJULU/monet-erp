import { CloudOff, Search } from 'lucide-react'
import { useEnLinea } from '@/hooks/use-en-linea'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { mensajeError } from '@/lib/errores'

export function ErrorCarga({ error, alReintentar }: { error: unknown; alReintentar: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>No se pudo cargar. {mensajeError(error)}</span>
        <Button size="sm" variant="outline" onClick={alReintentar}>
          Reintentar
        </Button>
      </AlertDescription>
    </Alert>
  )
}

export function ListaCargando({ filas = 3 }: { filas?: number }) {
  const enLinea = useEnLinea()
  if (!enLinea) {
    return (
      <Alert>
        <CloudOff />
        <AlertDescription>
          Sin conexión. Esta información no está guardada en el dispositivo; se cargará cuando vuelva la señal. Las ventas
          de feria sí funcionan sin conexión si preparaste el evento.
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <div className="space-y-3" role="status" aria-label="Cargando">
      {Array.from({ length: filas }, (_, i) => (
        <Skeleton key={i} className="h-20 w-full rounded-xl" />
      ))}
    </div>
  )
}

export function Buscador({
  valor,
  alCambiar,
  etiqueta,
}: {
  valor: string
  alCambiar: (v: string) => void
  etiqueta: string
}) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={valor}
        onChange={(e) => alCambiar(e.target.value)}
        placeholder={etiqueta}
        aria-label={etiqueta}
        className="pl-10"
      />
    </div>
  )
}
