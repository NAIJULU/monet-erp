import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { mensajeError } from '@/lib/errores'
import { formatoPesos } from '@/lib/formato'
import { precioAplicable } from '@/lib/precios'
import { useReglasPrecio } from '@/lib/queries/clientes'
import { useEliminarLineaPedido, useGuardarLineaPedido, usePresentacionesActivas } from '@/lib/queries/pedidos'
import type { LineaPedido, Pedido } from '@/lib/tipos'

export function FormularioLineaPedido({
  abierta,
  alCambiar,
  pedido,
  linea,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  pedido: Pedido
  linea?: LineaPedido
}) {
  const presentaciones = usePresentacionesActivas()
  const reglas = useReglasPrecio()
  const guardar = useGuardarLineaPedido()
  const eliminar = useEliminarLineaPedido()
  const [presentacionId, setPresentacionId] = useState<number | null>(null)
  const [cantidad, setCantidad] = useState<number | null>(null)
  const [manual, setManual] = useState(false)
  const [precio, setPrecio] = useState<number | null>(null)
  const [errores, setErrores] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!abierta) return
    setPresentacionId(linea?.presentacion_id ?? null)
    setCantidad(linea?.cantidad ?? null)
    setManual(linea?.precio_manual ?? false)
    setPrecio(linea?.precio_unitario ?? null)
    setErrores({})
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const enUso = new Set(pedido.lineas.filter((l) => l.id !== linea?.id).map((l) => l.presentacion_id))
  const opciones = (presentaciones.data ?? []).filter((p) => !enUso.has(p.id))
  const sugerida =
    presentacionId !== null && cantidad
      ? precioAplicable(reglas.data ?? [], { clienteId: pedido.cliente_id, presentacionId, cantidad, canal: 'mayorista' })
      : null

  // Quitar un producto se puede deshacer: se quita y el aviso ofrece «Deshacer», sin diálogo de por medio.
  const quitar = () => {
    if (!linea) return
    const { producto, cantidad: cant } = linea
    const devolver = {
      pedido_id: pedido.id,
      presentacion_id: linea.presentacion_id,
      cantidad: linea.cantidad,
      precio_unitario: linea.precio_unitario,
      precio_manual: linea.precio_manual,
    }
    eliminar.mutate(linea.id, {
      onSuccess: () => {
        alCambiar(false)
        toast.success(`${producto} (${cant}) se quitó del pedido.`, {
          action: {
            label: 'Deshacer',
            onClick: () =>
              guardar.mutate(devolver, {
                onSuccess: () => toast.success(`${producto} volvió al pedido.`),
                onError: (err) => toast.error(`No se pudo devolver ${producto}: ${mensajeError(err)}`),
              }),
          },
        })
      },
      onError: (err) => toast.error(`No se pudo quitar ${producto}: ${mensajeError(err)}`),
    })
  }

  const enviar = (ev: React.FormEvent) => {
    ev.preventDefault()
    const e: Record<string, string> = {}
    if (presentacionId === null) e.producto = 'Elige el producto.'
    if (!cantidad || cantidad <= 0 || !Number.isInteger(cantidad)) e.cantidad = 'Escribe una cantidad entera mayor que cero.'
    if (manual && (precio === null || precio < 0)) e.precio = 'Escribe el precio.'
    setErrores(e)
    if (Object.keys(e).length) return
    guardar.mutate(
      {
        id: linea?.id,
        pedido_id: pedido.id,
        presentacion_id: presentacionId!,
        cantidad: cantidad!,
        precio_unitario: manual ? precio : null,
        precio_manual: manual,
      },
      {
        onSuccess: () => {
          toast.success(linea ? 'Producto actualizado.' : 'Producto agregado al pedido.')
          alCambiar(false)
        },
      },
    )
  }

  return (
    <>
      <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={linea ? `Editar ${linea.producto}` : 'Agregar producto'}>
        <form onSubmit={enviar} noValidate>
          <FieldGroup>
            <Field data-invalid={Boolean(errores.producto)}>
              <FieldLabel htmlFor="lp-producto">Producto</FieldLabel>
              <Select value={presentacionId === null ? undefined : String(presentacionId)} onValueChange={(v) => setPresentacionId(Number(v))}>
                <SelectTrigger id="lp-producto" className="w-full">
                  <SelectValue placeholder="Elige el producto" />
                </SelectTrigger>
                <SelectContent>
                  {opciones.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.producto} · {p.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errores.producto && <FieldError>{errores.producto}</FieldError>}
            </Field>
            <Field data-invalid={Boolean(errores.cantidad)}>
              <FieldLabel htmlFor="lp-cantidad">Unidades</FieldLabel>
              <CampoCantidad id="lp-cantidad" decimales={0} valor={cantidad} alCambiar={setCantidad} sufijo="und" />
              {errores.cantidad && <FieldError>{errores.cantidad}</FieldError>}
            </Field>
            <Field orientation="horizontal">
              <Switch id="lp-manual" checked={manual} onCheckedChange={setManual} />
              <FieldLabel htmlFor="lp-manual">Escribir el precio a mano</FieldLabel>
            </Field>
            {manual ? (
              <Field data-invalid={Boolean(errores.precio)}>
                <FieldLabel htmlFor="lp-precio">Precio por unidad</FieldLabel>
                <CampoMoneda id="lp-precio" decimales={0} valor={precio} alCambiar={setPrecio} />
                {errores.precio && <FieldError>{errores.precio}</FieldError>}
              </Field>
            ) : (
              <FieldDescription>
                {sugerida
                  ? `Precio acordado: ${formatoPesos(sugerida.precio_unitario)} c/u (${sugerida.nombre}). El servidor lo confirma al guardar.`
                  : 'No hay precio acordado para esta cantidad: quedará "por confirmar".'}
              </FieldDescription>
            )}
            <PieFormulario
              pendiente={guardar.isPending}
              error={guardar.error}
              alCancelar={() => alCambiar(false)}
              extra={
                linea && pedido.lineas.length > 1 ? (
                  <Button type="button" variant="ghost" className="text-destructive" disabled={eliminar.isPending} onClick={quitar}>
                    <Trash2 data-icon="inline-start" />
                    Quitar del pedido
                  </Button>
                ) : null
              }
            />
          </FieldGroup>
        </form>
      </HojaFormulario>
    </>
  )
}
