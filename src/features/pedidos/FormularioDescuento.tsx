import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoDescuento, FilasDescuento } from '@/components/CampoDescuento'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { FieldGroup } from '@/components/ui/field'
import { descuentoDe, errorDescuento, etiquetaDescuento, valorDescuento, type DescuentoEscrito } from '@/lib/descuentos'
import { formatoPesos } from '@/lib/formato'
import { totalBorrador } from '@/lib/pedidos'
import { useGuardarDescuentoPedido } from '@/lib/queries/pedidos'
import type { Pedido } from '@/lib/tipos'

/** Descuento de un pedido que ya existe. Dejarlo vacío lo quita. */
export function FormularioDescuento({ abierta, alCambiar, pedido }: { abierta: boolean; alCambiar: (v: boolean) => void; pedido: Pedido }) {
  const guardar = useGuardarDescuentoPedido()
  const [escrito, setEscrito] = useState<DescuentoEscrito>(null)

  useEffect(() => {
    if (!abierta) return
    setEscrito(pedido.descuento ?? { tipo: 'porcentaje', valor: null })
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const subtotal = totalBorrador(pedido.lineas).total
  const error = errorDescuento(escrito, subtotal)
  const descuento = error ? null : descuentoDe(escrito)
  const rebaja = valorDescuento(subtotal, descuento)

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo="Descuento del pedido" descripcion="Se aplica a todo el pedido. El cliente lo ve en su resumen.">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (error) return
          guardar.mutate(
            { id: pedido.id, descuento },
            {
              onSuccess: () => {
                toast.success(descuento ? 'Descuento guardado.' : 'El pedido quedó sin descuento.')
                alCambiar(false)
              },
            },
          )
        }}
      >
        <FieldGroup className="pt-1">
          <CampoDescuento id="pd-descuento" valor={escrito} alCambiar={setEscrito} subtotal={subtotal} />
          <div className="flex flex-col gap-1 rounded-xl bg-secondary/50 p-3">
            <FilasDescuento subtotal={subtotal} descuento={rebaja} etiqueta={etiquetaDescuento(descuento)} />
            <p className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-muted-foreground">Total</span>
              <span className="text-xl font-semibold tracking-tight tabular-nums">{formatoPesos(subtotal - rebaja)}</span>
            </p>
          </div>
          <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => alCambiar(false)} />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
