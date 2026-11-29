import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { CampoContrasena } from '@/components/CampoContrasena'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { mensajeError } from '@/lib/errores'
import { supabase } from '@/lib/supabase'

const esquema = z
  .object({
    contrasena: z
      .string()
      .min(8, 'Usa al menos 8 caracteres.')
      .regex(/[A-Za-z]/, 'Incluye al menos una letra.')
      .regex(/\d/, 'Incluye al menos un número.'),
    confirmacion: z.string(),
  })
  .refine((d) => d.contrasena === d.confirmacion, {
    path: ['confirmacion'],
    message: 'Las contraseñas no coinciden.',
  })
type Datos = z.infer<typeof esquema>

export function FormularioContrasena({ textoBoton, alGuardar }: { textoBoton: string; alGuardar: () => void }) {
  const form = useForm<Datos>({ resolver: zodResolver(esquema), defaultValues: { contrasena: '', confirmacion: '' } })

  const guardar = useMutation({
    mutationFn: async ({ contrasena }: Datos) => {
      const { error } = await supabase.auth.updateUser({ password: contrasena })
      if (error) throw error
    },
    onSuccess: () => {
      form.reset()
      alGuardar()
    },
  })

  return (
    <form onSubmit={form.handleSubmit((d) => guardar.mutate(d))} noValidate>
      <FieldGroup>
        {guardar.isError && (
          <Alert variant="destructive">
            <AlertDescription>{mensajeError(guardar.error)}</AlertDescription>
          </Alert>
        )}
        <Field data-invalid={Boolean(form.formState.errors.contrasena)}>
          <FieldLabel htmlFor="contrasena">Nueva contraseña</FieldLabel>
          <CampoContrasena
            id="contrasena"
            autoComplete="new-password"
            aria-invalid={Boolean(form.formState.errors.contrasena)}
            {...form.register('contrasena')}
          />
          <FieldDescription>Mínimo 8 caracteres, con letras y números.</FieldDescription>
          <FieldError errors={[form.formState.errors.contrasena]} />
        </Field>
        <Field data-invalid={Boolean(form.formState.errors.confirmacion)}>
          <FieldLabel htmlFor="confirmacion">Repite la contraseña</FieldLabel>
          <CampoContrasena
            id="confirmacion"
            autoComplete="new-password"
            aria-invalid={Boolean(form.formState.errors.confirmacion)}
            {...form.register('confirmacion')}
          />
          <FieldError errors={[form.formState.errors.confirmacion]} />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={guardar.isPending}>
          {guardar.isPending && <Loader2 className="animate-spin" data-icon="inline-start" />}
          {guardar.isPending ? 'Guardando…' : textoBoton}
        </Button>
      </FieldGroup>
    </form>
  )
}
