import { zodResolver } from '@hookform/resolvers/zod'
import { Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { CampoCantidad, CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { mensajeError } from '@/lib/errores'
import { seSolapan } from '@/lib/precios'
import { useCatalogo } from '@/lib/queries/catalogo'
import { useClientes, useEliminarRegla, useGuardarRegla, useReglasPrecio } from '@/lib/queries/clientes'
import { textoONulo } from '@/lib/texto'
import type { ReglaPrecio } from '@/lib/tipos'

const TODOS = 'todos'
const GENERAL = 'general'

const esquema = z
  .object({
    nombre: z.string().trim().min(1, 'Ponle un nombre (por ejemplo, "Pargo Rojo · cualquier cantidad").').max(120),
    descripcion: z.string().max(500),
    cliente_id: z.number().nullable(),
    presentacion_id: z.number().nullable(),
    canal: z.enum(['mayorista', 'feria']),
    cantidad_min: z.number().int('Usa números enteros.').positive('Debe ser mayor que cero.').nullable(),
    cantidad_max: z.number().int('Usa números enteros.').positive('Debe ser mayor que cero.').nullable(),
    periodo: z.enum(['pedido', 'semanal']),
    precio_unitario: z.number().positive('Debe ser mayor que cero.').nullable(),
    estado: z.enum(['activa', 'pendiente_confirmar', 'inactiva']),
    aplica_automaticamente: z.boolean(),
  })
  .superRefine((d, ctx) => {
    if (d.cantidad_min !== null && d.cantidad_max !== null && d.cantidad_max < d.cantidad_min) {
      ctx.addIssue({ code: 'custom', path: ['cantidad_max'], message: 'Debe ser mayor o igual a la mínima.' })
    }
    if (d.estado === 'activa' && d.precio_unitario === null) {
      ctx.addIssue({ code: 'custom', path: ['precio_unitario'], message: 'Una regla activa necesita precio.' })
    }
  })
type Datos = z.infer<typeof esquema>

export function FormularioRegla({
  abierta,
  alCambiar,
  regla,
  clienteFijo,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  regla?: ReglaPrecio
  /** Al crear desde la ficha de un cliente. */
  clienteFijo?: number
}) {
  const guardar = useGuardarRegla()
  const eliminar = useEliminarRegla()
  const clientes = useClientes()
  const catalogo = useCatalogo()
  const reglas = useReglasPrecio()
  const [borrando, setBorrando] = useState(false)
  const form = useForm<Datos>({ resolver: zodResolver(esquema) })

  useEffect(() => {
    if (!abierta) return
    const cliente = regla ? regla.cliente_id : (clienteFijo ?? null)
    form.reset({
      nombre: regla?.nombre ?? '',
      descripcion: regla?.descripcion ?? '',
      cliente_id: cliente,
      presentacion_id: regla?.presentacion_id ?? null,
      canal: regla?.canal ?? (cliente === null ? 'feria' : 'mayorista'),
      cantidad_min: regla?.cantidad_min ?? null,
      cantidad_max: regla?.cantidad_max ?? null,
      periodo: regla?.periodo ?? 'pedido',
      precio_unitario: regla?.precio_unitario ?? null,
      estado: regla?.estado ?? 'activa',
      aplica_automaticamente: regla?.aplica_automaticamente ?? true,
    })
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const valores = form.watch()
  const automaticaPosible = valores.estado === 'activa' && valores.periodo === 'pedido'
  const presentaciones = (catalogo.data ?? []).flatMap((p) =>
    p.presentaciones.map((pr) => ({ id: pr.id, nombre: `${p.nombre} · ${pr.nombre}` })),
  )
  const borrador: ReglaPrecio = {
    id: regla?.id ?? -1,
    ...valores,
    descripcion: textoONulo(valores.descripcion),
    aplica_automaticamente: automaticaPosible && valores.aplica_automaticamente,
  }
  const cruces = (reglas.data ?? []).filter((r) => seSolapan(borrador, r))
  const e = form.formState.errors

  const enviar = form.handleSubmit((d) =>
    guardar.mutate(
      {
        id: regla?.id,
        ...d,
        descripcion: textoONulo(d.descripcion),
        canal: d.cliente_id === null ? d.canal : 'mayorista',
        aplica_automaticamente: d.estado === 'activa' && d.periodo === 'pedido' && d.aplica_automaticamente,
      },
      {
        onSuccess: () => {
          toast.success(regla ? 'Regla de precio guardada.' : 'Regla de precio creada.')
          alCambiar(false)
        },
      },
    ),
  )

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={alCambiar}
        titulo={regla ? 'Editar regla de precio' : 'Nueva regla de precio'}
        descripcion="El precio de un pedido lo calcula el servidor con las reglas activas y automáticas."
      >
        <form onSubmit={enviar} noValidate>
          <FieldGroup>
            {regla?.estado === 'pendiente_confirmar' && regla.descripcion && (
              <Alert className="border-warning/30 bg-warning-soft/50">
                <TriangleAlert className="text-warning" />
                <AlertDescription>{regla.descripcion}</AlertDescription>
              </Alert>
            )}
            <Field data-invalid={Boolean(e.nombre)}>
              <FieldLabel htmlFor="r-nombre">Nombre</FieldLabel>
              <Input id="r-nombre" aria-invalid={Boolean(e.nombre)} {...form.register('nombre')} />
              <FieldError errors={[e.nombre]} />
            </Field>
            <Controller
              control={form.control}
              name="cliente_id"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="r-cliente">Cliente</FieldLabel>
                  <Select
                    value={field.value === null ? GENERAL : String(field.value)}
                    onValueChange={(v) => {
                      field.onChange(v === GENERAL ? null : Number(v))
                      if (v !== GENERAL) form.setValue('canal', 'mayorista')
                    }}
                    disabled={clienteFijo !== undefined}
                  >
                    <SelectTrigger id="r-cliente" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={GENERAL}>General (sin cliente)</SelectItem>
                      {(clientes.data ?? []).map((c) => (
                        <SelectItem key={c.id} value={String(c.id)}>
                          {c.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            {valores.cliente_id === null && (
              <Controller
                control={form.control}
                name="canal"
                render={({ field }) => (
                  <Field>
                    <FieldLabel htmlFor="r-canal">Canal</FieldLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="r-canal" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="feria">Ferias y eventos (público)</SelectItem>
                        <SelectItem value="mayorista">Todos los mayoristas</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              />
            )}
            <Controller
              control={form.control}
              name="presentacion_id"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="r-producto">Producto</FieldLabel>
                  <Select
                    value={field.value === null ? TODOS : String(field.value)}
                    onValueChange={(v) => field.onChange(v === TODOS ? null : Number(v))}
                  >
                    <SelectTrigger id="r-producto" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={TODOS}>Todos los productos</SelectItem>
                      {presentaciones.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>
                          {p.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            <div className="grid grid-cols-2 gap-3">
              <Controller
                control={form.control}
                name="cantidad_min"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.cantidad_min)}>
                    <FieldLabel htmlFor="r-min">Desde (unidades)</FieldLabel>
                    <CampoCantidad id="r-min" decimales={0} valor={field.value} alCambiar={field.onChange} placeholder="Sin mínimo" />
                    <FieldError errors={[e.cantidad_min]} />
                  </Field>
                )}
              />
              <Controller
                control={form.control}
                name="cantidad_max"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.cantidad_max)}>
                    <FieldLabel htmlFor="r-max">Hasta (unidades)</FieldLabel>
                    <CampoCantidad id="r-max" decimales={0} valor={field.value} alCambiar={field.onChange} placeholder="Sin máximo" />
                    <FieldError errors={[e.cantidad_max]} />
                  </Field>
                )}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Controller
                control={form.control}
                name="periodo"
                render={({ field }) => (
                  <Field>
                    <FieldLabel htmlFor="r-periodo">Cantidad contada</FieldLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="r-periodo" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pedido">Por pedido</SelectItem>
                        <SelectItem value="semanal">Por semana</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              />
              <Controller
                control={form.control}
                name="precio_unitario"
                render={({ field }) => (
                  <Field data-invalid={Boolean(e.precio_unitario)}>
                    <FieldLabel htmlFor="r-precio">Precio por unidad</FieldLabel>
                    <CampoMoneda
                      id="r-precio"
                      decimales={0}
                      valor={field.value}
                      alCambiar={field.onChange}
                      aria-invalid={Boolean(e.precio_unitario)}
                    />
                    <FieldError errors={[e.precio_unitario]} />
                  </Field>
                )}
              />
            </div>
            {valores.periodo === 'semanal' && (
              <p className="-mt-3 text-sm text-muted-foreground">
                Las condiciones semanales no se aplican solas en los pedidos: se revisan a mano.
              </p>
            )}
            <Controller
              control={form.control}
              name="estado"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="r-estado">Estado</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="r-estado" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="activa">Activa</SelectItem>
                      <SelectItem value="pendiente_confirmar">Por confirmar (no se aplica)</SelectItem>
                      <SelectItem value="inactiva">Inactiva</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="aplica_automaticamente"
              render={({ field }) => (
                <Field orientation="horizontal" data-disabled={!automaticaPosible}>
                  <Switch
                    id="r-auto"
                    checked={automaticaPosible && field.value}
                    onCheckedChange={field.onChange}
                    disabled={!automaticaPosible}
                  />
                  <FieldLabel htmlFor="r-auto">Aplicar automáticamente en los pedidos</FieldLabel>
                </Field>
              )}
            />
            {cruces.length > 0 && (
              <Alert variant="destructive">
                <AlertDescription>
                  Este tramo se cruza con: {cruces.map((r) => r.nombre).join(', ')}. Se usará el de cantidad mínima más alta;
                  revisa que sea lo que quieres.
                </AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor="r-descripcion">Descripción (opcional)</FieldLabel>
              <Textarea id="r-descripcion" rows={2} {...form.register('descripcion')} />
              <FieldDescription>
                Si la regla está activa y es de un cliente o de todos los mayoristas, el cliente ve en su portal el
                nombre, el producto, el tramo y el precio. Esta descripción no se le muestra; lo interno va en las notas
                internas.
              </FieldDescription>
            </Field>
            <PieFormulario
              pendiente={guardar.isPending}
              error={guardar.error}
              alCancelar={() => alCambiar(false)}
              extra={
                regla ? (
                  <Button type="button" variant="ghost" className="text-destructive" onClick={() => setBorrando(true)}>
                    <Trash2 data-icon="inline-start" />
                    Eliminar
                  </Button>
                ) : null
              }
            />
          </FieldGroup>
        </form>
      </HojaFormulario>
      {regla && (
        <ConfirmarAccion
          abierta={borrando}
          alCambiar={(v) => {
            setBorrando(v)
            if (!v) eliminar.reset()
          }}
          titulo="¿Eliminar esta regla de precio?"
          descripcion={
            <>
              <strong>{regla.nombre}</strong> dejará de aplicarse en pedidos nuevos. Los pedidos ya registrados conservan su
              precio. Si solo quieres pausarla, márcala como inactiva.
            </>
          }
          textoConfirmar="Eliminar"
          peligrosa
          pendiente={eliminar.isPending}
          error={eliminar.isError ? mensajeError(eliminar.error) : null}
          alConfirmar={() =>
            eliminar.mutate(regla.id, {
              onSuccess: () => {
                toast.success('Regla eliminada.')
                setBorrando(false)
                alCambiar(false)
              },
            })
          }
        />
      )}
    </>
  )
}
