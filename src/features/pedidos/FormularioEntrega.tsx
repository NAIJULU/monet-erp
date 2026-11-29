import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useActualizarPedido } from '@/lib/queries/pedidos'
import { textoONulo } from '@/lib/texto'
import type { Pedido } from '@/lib/tipos'

export function FormularioEntrega({ abierta, alCambiar, pedido }: { abierta: boolean; alCambiar: (v: boolean) => void; pedido: Pedido }) {
  const actualizar = useActualizarPedido()
  const [fecha, setFecha] = useState('')
  const [notas, setNotas] = useState('')

  useEffect(() => {
    if (!abierta) return
    setFecha(pedido.fecha_solicitada ?? '')
    setNotas(pedido.notas ?? '')
    actualizar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo="Entrega y notas">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          actualizar.mutate(
            { id: pedido.id, fecha_solicitada: fecha || null, notas: textoONulo(notas) },
            {
              onSuccess: () => {
                toast.success('Pedido actualizado.')
                alCambiar(false)
              },
            },
          )
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="pe-fecha">Fecha de entrega</FieldLabel>
            <Input id="pe-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="pe-notas">Notas para el cliente</FieldLabel>
            <Textarea id="pe-notas" rows={3} value={notas} onChange={(e) => setNotas(e.target.value)} />
            <FieldDescription>El cliente las ve. Lo interno va en las notas internas.</FieldDescription>
          </Field>
          <PieFormulario pendiente={actualizar.isPending} error={actualizar.error} alCancelar={() => alCambiar(false)} />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
