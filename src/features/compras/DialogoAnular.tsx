import { useEffect, useState, type ReactNode } from 'react'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const OTRO = 'Otro'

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
  motivos,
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
  /** Motivos frecuentes para elegir con un toque. «Otro» pide escribirlo. */
  motivos?: readonly string[]
}) {
  const [motivo, setMotivo] = useState('')
  const [elegido, setElegido] = useState<string | null>(null)
  const [falta, setFalta] = useState(false)

  useEffect(() => {
    if (abierta) {
      setMotivo('')
      setElegido(null)
      setFalta(false)
    }
  }, [abierta])

  const escribe = !motivos || elegido === OTRO
  const texto = (escribe ? motivo : (elegido ?? '')).trim()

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
        if (texto.length < 3) return setFalta(true)
        setFalta(false)
        alConfirmar(texto)
      }}
      descripcion={
        <div className="flex flex-col gap-3">
          <div>{explicacion}</div>
          <div className="flex flex-col gap-1.5 text-foreground">
            {motivos ? (
              <>
                <p id="anular-pregunta" className="text-sm font-medium">
                  {pregunta}
                </p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="anular-pregunta">
                  {[...motivos, OTRO].map((m) => (
                    <Button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={elegido === m}
                      variant={elegido === m ? 'default' : 'outline'}
                      onClick={() => {
                        setElegido(m)
                        setFalta(false)
                      }}
                    >
                      {m}
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <Label htmlFor="anular-motivo">{pregunta}</Label>
            )}
            {escribe && (
              <Textarea
                id="anular-motivo"
                aria-label={motivos ? 'Cuál fue el motivo' : undefined}
                value={motivo}
                maxLength={200}
                rows={2}
                onChange={(ev) => setMotivo(ev.target.value)}
              />
            )}
          </div>
        </div>
      }
    />
  )
}
