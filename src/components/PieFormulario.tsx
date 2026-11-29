import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { mensajeError } from '@/lib/errores'

/** Botones de un formulario y el error de guardado, si lo hubo. */
export function PieFormulario({
  pendiente,
  error,
  alCancelar,
  textoGuardar = 'Guardar',
  extra,
}: {
  pendiente: boolean
  error: unknown
  alCancelar: () => void
  textoGuardar?: string
  extra?: ReactNode
}) {
  return (
    <div className="mt-2 flex flex-col gap-3">
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>No se guardó. {mensajeError(error)}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>{extra}</div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={alCancelar} disabled={pendiente}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pendiente}>
            {pendiente && <Loader2 className="animate-spin" data-icon="inline-start" />}
            {pendiente ? 'Guardando…' : textoGuardar}
          </Button>
        </div>
      </div>
    </div>
  )
}
