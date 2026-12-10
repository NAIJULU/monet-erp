import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

/** Confirmación explícita antes de acciones importantes, con resumen legible. */
export function ConfirmarAccion({
  abierta,
  alCambiar,
  titulo,
  descripcion,
  textoConfirmar,
  peligrosa = false,
  pendiente = false,
  bloqueada = false,
  error,
  alConfirmar,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  titulo: string
  descripcion: ReactNode
  textoConfirmar: string
  peligrosa?: boolean
  pendiente?: boolean
  /** Deja el botón de confirmar apagado (por ejemplo, hasta marcar una casilla de la descripción). */
  bloqueada?: boolean
  error?: string | null
  alConfirmar: () => void
}) {
  return (
    <AlertDialog open={abierta} onOpenChange={(v) => !pendiente && alCambiar(v)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="font-heading">{titulo}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="text-left text-sm text-muted-foreground">{descripcion}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pendiente}>Cancelar</AlertDialogCancel>
          <Button variant={peligrosa ? 'destructive' : 'default'} onClick={alConfirmar} disabled={pendiente || bloqueada}>
            {pendiente && <Loader2 className="animate-spin" data-icon="inline-start" />}
            {pendiente ? 'Guardando…' : textoConfirmar}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
