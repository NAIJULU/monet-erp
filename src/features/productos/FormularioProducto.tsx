import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { CampoCantidad } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useActualizarProducto, useCrearProducto } from '@/lib/queries/catalogo'
import { textoONulo } from '@/lib/texto'
import type { Presentacion, Producto } from '@/lib/tipos'

const esquema = z.object({
  nombre: z.string().trim().min(1, 'Escribe el nombre.').max(120),
  descripcion: z.string().max(500),
  presentacion: z.string().trim().min(1, 'Escribe la presentación (por ejemplo, Unidad).').max(80),
  activo: z.boolean(),
  stock_minimo: z.number().min(0, 'No puede ser negativo.').nullable(),
})
type Datos = z.infer<typeof esquema>

export function FormularioProducto({
  abierta,
  alCambiar,
  producto,
  presentacion,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  producto?: Producto
  presentacion?: Presentacion
}) {
  const crear = useCrearProducto()
  const actualizar = useActualizarProducto()
  const navigate = useNavigate()
  const editando = Boolean(producto && presentacion)
  const mutacion = editando ? actualizar : crear

  const form = useForm<Datos>({ resolver: zodResolver(esquema) })
  useEffect(() => {
    if (!abierta) return
    form.reset({
      nombre: producto?.nombre ?? '',
      descripcion: producto?.descripcion ?? '',
      presentacion: presentacion?.nombre ?? 'Unidad',
      activo: producto?.activo ?? true,
      stock_minimo: presentacion?.stock_minimo ?? null,
    })
    crear.reset()
    actualizar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const guardar = form.handleSubmit((d) => {
    if (producto && presentacion) {
      actualizar.mutate(
        {
          productoId: producto.id,
          presentacionId: presentacion.id,
          nombre: d.nombre,
          descripcion: textoONulo(d.descripcion),
          activo: d.activo,
          presentacion: d.presentacion,
          stockMinimo: d.stock_minimo,
        },
        {
          onSuccess: () => {
            toast.success('Producto guardado.')
            alCambiar(false)
          },
        },
      )
    } else {
      crear.mutate(
        { nombre: d.nombre, descripcion: textoONulo(d.descripcion), presentacion: d.presentacion },
        {
          onSuccess: (presentacionId) => {
            toast.success('Producto creado. Ahora agrega su receta.')
            alCambiar(false)
            navigate(`/productos/${presentacionId}`)
          },
        },
      )
    }
  })

  const e = form.formState.errors
  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={editando ? 'Editar producto' : 'Nuevo producto'}>
      <form onSubmit={guardar} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(e.nombre)}>
            <FieldLabel htmlFor="p-nombre">Nombre</FieldLabel>
            <Input id="p-nombre" aria-invalid={Boolean(e.nombre)} {...form.register('nombre')} />
            <FieldError errors={[e.nombre]} />
          </Field>
          <Field data-invalid={Boolean(e.presentacion)}>
            <FieldLabel htmlFor="p-presentacion">Presentación</FieldLabel>
            <Input id="p-presentacion" aria-invalid={Boolean(e.presentacion)} {...form.register('presentacion')} />
            <FieldDescription>Cómo se vende: Unidad, Caja x 6…</FieldDescription>
            <FieldError errors={[e.presentacion]} />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-descripcion">Descripción (opcional)</FieldLabel>
            <Textarea id="p-descripcion" rows={2} {...form.register('descripcion')} />
          </Field>
          {editando && (
            <Controller
              control={form.control}
              name="stock_minimo"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="p-minimo">Existencia mínima (alerta)</FieldLabel>
                  <CampoCantidad id="p-minimo" decimales={0} valor={field.value} alCambiar={field.onChange} sufijo="und" />
                  <FieldDescription>Opcional. Avisa en Inventario cuando queden menos unidades.</FieldDescription>
                </Field>
              )}
            />
          )}
          {editando && (
            <Controller
              control={form.control}
              name="activo"
              render={({ field }) => (
                <Field orientation="horizontal">
                  <Switch id="p-activo" checked={field.value} onCheckedChange={field.onChange} />
                  <FieldLabel htmlFor="p-activo">Activo (visible para pedidos y ventas)</FieldLabel>
                </Field>
              )}
            />
          )}
          <PieFormulario
            pendiente={mutacion.isPending}
            error={mutacion.error}
            alCancelar={() => alCambiar(false)}
            textoGuardar={editando ? 'Guardar' : 'Crear producto'}
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
