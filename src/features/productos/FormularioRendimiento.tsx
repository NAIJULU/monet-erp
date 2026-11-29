import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoCantidad } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { useActualizarRendimiento } from '@/lib/queries/catalogo'
import type { Receta } from '@/lib/tipos'

export function FormularioRendimiento({
  abierta,
  alCambiar,
  receta,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  receta: Receta
}) {
  const [valor, setValor] = useState<number | null>(receta.rendimiento_cantidad)
  const [error, setError] = useState<string | null>(null)
  const guardar = useActualizarRendimiento()

  useEffect(() => {
    if (abierta) {
      setValor(receta.rendimiento_cantidad)
      setError(null)
      guardar.reset()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo="Rendimiento de la receta">
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          if (valor !== null && valor <= 0) return setError('Debe ser mayor que cero.')
          guardar.mutate(
            { recetaId: receta.id, rendimiento: valor },
            {
              onSuccess: () => {
                toast.success('Rendimiento guardado.')
                alCambiar(false)
              },
            },
          )
        }}
      >
        <FieldGroup>
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor="r-rendimiento">¿Cuántas unidades salen de una tanda?</FieldLabel>
            <CampoCantidad id="r-rendimiento" valor={valor} alCambiar={setValor} sufijo="und" aria-invalid={Boolean(error)} />
            <FieldDescription>
              Se usa para repartir los valores por tanda y para descontar inventario. Si las cantidades de la receta son por
              helado, escribe 1. Déjalo vacío si aún no lo sabes.
            </FieldDescription>
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => alCambiar(false)} />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
