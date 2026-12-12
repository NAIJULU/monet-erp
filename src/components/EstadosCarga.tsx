import { CloudOff, RotateCcw, Search, TriangleAlert } from 'lucide-react'
import { useEnLinea } from '@/hooks/use-en-linea'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { mensajeError } from '@/lib/errores'

/** Mismo formato que un estado vacío: ícono, qué pasó y un botón de tamaño normal para reintentar. */
export function ErrorCarga({ error, alReintentar }: { error: unknown; alReintentar: () => void }) {
  const enLinea = useEnLinea()
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-6 py-10 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-danger-soft text-destructive">
        {enLinea ? <TriangleAlert className="size-6" aria-hidden="true" /> : <CloudOff className="size-6" aria-hidden="true" />}
      </span>
      <h2 className="tipo-encabezado">{enLinea ? 'No se pudo cargar' : 'Sin conexión'}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">
        {enLinea ? mensajeError(error) : 'Esta información se cargará cuando vuelva la señal.'}
      </p>
      <Button variant="outline" onClick={alReintentar}>
        <RotateCcw data-icon="inline-start" />
        Reintentar
      </Button>
    </div>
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
  // El esqueleto imita una fila real (nombre, detalle y cifra a la derecha) para que la carga no salte al llegar los datos.
  return (
    <div className="flex flex-col gap-3" role="status" aria-label="Cargando">
      {Array.from({ length: filas }, (_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="h-5 w-16" />
        </div>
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
