import { useEffect, useState, type ReactNode } from 'react'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

/** Confirmación con un motivo escrito (queda en el rastro). Por defecto, para anular algo. */
export function DialogoAnular({
  abierta,
  alCambiar,
  titulo,
  explicacion,
  pendiente,
  error,
  alConfirmar,
  pregunta = '¿Por qué se anula?',
  textoFalta = 'Escribe por qué se anula.',
  textoConfirmar = 'Anular',
  peligrosa = true,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  titulo: string
  explicacion: ReactNode
  pendiente: boolean
  error: string | null
  alConfirmar: (motivo: string) => void
  pregunta?: string
  textoFalta?: string
  textoConfirmar?: string
  peligrosa?: boolean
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
      textoConfirmar={textoConfirmar}
      peligrosa={peligrosa}
      pendiente={pendiente}
      error={falta ? textoFalta : error}
      alConfirmar={() => {
        if (motivo.trim().length < 3) return setFalta(true)
        setFalta(false)
        alConfirmar(motivo.trim())
      }}
      descripcion={
        <div className="flex flex-col gap-3">
          <div>{explicacion}</div>
          <div className="flex flex-col gap-1.5 text-foreground">
            <Label htmlFor="anular-motivo">{pregunta}</Label>
            <Textarea id="anular-motivo" value={motivo} maxLength={200} rows={2} onChange={(ev) => setMotivo(ev.target.value)} />
          </div>
        </div>
      }
    />
  )
}
