import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { NOMBRE_TIPO_CLIENTE } from '@/lib/etiquetas'
import { useGuardarCliente } from '@/lib/queries/clientes'
import { useAjustesFacturacion } from '@/lib/queries/facturacion'
import { textoONulo } from '@/lib/texto'
import type { Cliente } from '@/lib/tipos'

const esquema = z.object({
  nombre: z.string().trim().min(1, 'Escribe el nombre del cliente.').max(120),
  tipo: z.enum(['mayorista', 'minorista', 'otro']),
  contacto: z.string().max(120),
  telefono: z.string().max(40),
  correo: z.union([z.literal(''), z.string().trim().email('Revisa el correo.')]),
  direccion: z.string().max(200),
  ciudad: z.string().max(80),
  condiciones: z.string().max(1000),
  plazo_dias: z.union([z.literal(''), z.string().trim().regex(/^\d{1,3}$/, 'Escribe los días en números.')]),
  activo: z.boolean(),
})
type Datos = z.infer<typeof esquema>

export function FormularioCliente({
  abierta,
  alCambiar,
  cliente,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  cliente?: Cliente
}) {
  const guardar = useGuardarCliente()
  const navigate = useNavigate()
  const form = useForm<Datos>({ resolver: zodResolver(esquema) })

  useEffect(() => {
    if (!abierta) return
    form.reset({
      nombre: cliente?.nombre ?? '',
      tipo: cliente?.tipo ?? 'mayorista',
      contacto: cliente?.contacto ?? '',
      telefono: cliente?.telefono ?? '',
      correo: cliente?.correo ?? '',
      direccion: cliente?.direccion ?? '',
      ciudad: cliente?.ciudad ?? '',
      condiciones: cliente?.condiciones ?? '',
      plazo_dias: cliente?.plazo_dias === null || cliente?.plazo_dias === undefined ? '' : String(cliente.plazo_dias),
      activo: cliente?.activo ?? true,
    })
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const e = form.formState.errors
  // El plazo solo se usa para la factura electrónica de las ventas a crédito.
  const ajustesFactura = useAjustesFacturacion().data
  const conFactura = Boolean(ajustesFactura?.activa)
  const enviar = form.handleSubmit((d) =>
    guardar.mutate(
      {
        id: cliente?.id,
        nombre: d.nombre,
        tipo: d.tipo,
        contacto: textoONulo(d.contacto),
        telefono: textoONulo(d.telefono),
        correo: textoONulo(d.correo),
        direccion: textoONulo(d.direccion),
        ciudad: textoONulo(d.ciudad),
        condiciones: textoONulo(d.condiciones),
        ...(conFactura ? { plazo_dias: d.plazo_dias === '' ? null : Number(d.plazo_dias) } : {}),
        activo: d.activo,
      },
      {
        onSuccess: (id) => {
          toast.success(cliente ? 'Cliente guardado.' : 'Cliente creado.')
          alCambiar(false)
          if (!cliente) navigate(`/clientes/${id}`)
        },
      },
    ),
  )

  return (
    <HojaFormulario abierta={abierta} alCambiar={alCambiar} titulo={cliente ? 'Editar cliente' : 'Nuevo cliente'}>
      <form onSubmit={enviar} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(e.nombre)}>
            <FieldLabel htmlFor="c-nombre">Nombre del negocio o cliente</FieldLabel>
            <Input id="c-nombre" aria-invalid={Boolean(e.nombre)} {...form.register('nombre')} />
            <FieldError errors={[e.nombre]} />
          </Field>
          <Controller
            control={form.control}
            name="tipo"
            render={({ field }) => (
              <Field>
                <FieldLabel htmlFor="c-tipo">Tipo</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="c-tipo" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(NOMBRE_TIPO_CLIENTE).map(([v, t]) => (
                      <SelectItem key={v} value={v}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="c-contacto">Persona de contacto</FieldLabel>
              <Input id="c-contacto" autoComplete="name" {...form.register('contacto')} />
            </Field>
            <Field>
              <FieldLabel htmlFor="c-telefono">Teléfono / WhatsApp</FieldLabel>
              <Input id="c-telefono" type="tel" inputMode="tel" autoComplete="tel" {...form.register('telefono')} />
            </Field>
          </div>
          <Field data-invalid={Boolean(e.correo)}>
            <FieldLabel htmlFor="c-correo">Correo</FieldLabel>
            <Input id="c-correo" type="email" inputMode="email" autoCapitalize="none" aria-invalid={Boolean(e.correo)} {...form.register('correo')} />
            <FieldError errors={[e.correo]} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field>
              <FieldLabel htmlFor="c-direccion">Dirección de entrega</FieldLabel>
              <Input id="c-direccion" autoComplete="street-address" {...form.register('direccion')} />
            </Field>
            <Field>
              <FieldLabel htmlFor="c-ciudad">Ciudad</FieldLabel>
              <Input id="c-ciudad" autoComplete="address-level2" {...form.register('ciudad')} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="c-condiciones">Condiciones comerciales</FieldLabel>
            <Textarea id="c-condiciones" rows={3} {...form.register('condiciones')} />
            <FieldDescription>
              El cliente <strong>las ve en su portal</strong> (forma de pago, días de entrega…). Lo interno va en las notas
              internas.
            </FieldDescription>
          </Field>
          {conFactura && (
            <Field data-invalid={Boolean(e.plazo_dias)}>
              <FieldLabel htmlFor="c-plazo">Días de plazo para pagar (opcional)</FieldLabel>
              <Input id="c-plazo" inputMode="numeric" maxLength={3} aria-invalid={Boolean(e.plazo_dias)} {...form.register('plazo_dias')} />
              <FieldDescription>
                Cuando se le entrega sin cobrar, la factura sale a crédito con este plazo.{' '}
                {ajustesFactura?.plazo_credito_dias !== null && ajustesFactura?.plazo_credito_dias !== undefined
                  ? `Vacío: ${ajustesFactura.plazo_credito_dias} días, el plazo general.`
                  : 'Vacío: el plazo general.'}
              </FieldDescription>
              <FieldError errors={[e.plazo_dias]} />
            </Field>
          )}
          {cliente && (
            <Controller
              control={form.control}
              name="activo"
              render={({ field }) => (
                <Field orientation="horizontal">
                  <Switch id="c-activo" checked={field.value} onCheckedChange={field.onChange} />
                  <FieldLabel htmlFor="c-activo">Cliente activo</FieldLabel>
                </Field>
              )}
            />
          )}
          <PieFormulario
            pendiente={guardar.isPending}
            error={guardar.error}
            alCancelar={() => alCambiar(false)}
            textoGuardar={cliente ? 'Guardar' : 'Crear cliente'}
          />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
