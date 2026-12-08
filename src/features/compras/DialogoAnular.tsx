import { useEffect, useState, type ReactNode } from 'react'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

/** Confirmación para anular algo, con el motivo escrito (queda en el rastro). */
export function DialogoAnular({
  abierta,
  alCambiar,
  titulo,
  explicacion,
  pendiente,
  error,
  alConfirmar,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  titulo: string
  explicacion: ReactNode
  pendiente: boolean
  error: string | null
  alConfirmar: (motivo: string) => void
}) {
  const [motivo, setMotivo] = useState('')
  const [falta, setFalta] = useState(false)

  useEffect(() => {
    if (abierta) {
      setMotivo('')
      setFalta(false)
    }
  }, [abierta])

  return (
    <ConfirmarAccion
      abierta={abierta}
      alCambiar={alCambiar}
      titulo={titulo}
      textoConfirmar="Anular"
      peligrosa
      pendiente={pendiente}
      error={falta ? 'Escribe por qué se anula.' : error}
      alConfirmar={() => {
        if (motivo.trim().length < 3) return setFalta(true)
        setFalta(false)
        alConfirmar(motivo.trim())
      }}
      descripcion={
        <div className="flex flex-col gap-3">
          <div>{explicacion}</div>
          <div className="flex flex-col gap-1.5 text-foreground">
            <Label htmlFor="anular-motivo">¿Por qué se anula?</Label>
            <Textarea id="anular-motivo" value={motivo} maxLength={200} rows={2} onChange={(ev) => setMotivo(ev.target.value)} />
          </div>
        </div>
      }
    />
  )
}
