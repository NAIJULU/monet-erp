import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { z } from 'zod'
import { CampoContrasena } from '@/components/CampoContrasena'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { mensajeError } from '@/lib/errores'
import { supabase } from '@/lib/supabase'
import { DisenoAcceso } from './DisenoAcceso'
import { MARCA } from '@/lib/marca'

const esquema = z.object({
  correo: z.string().trim().min(1, 'Escribe tu correo.').email('Revisa el correo; no parece válido.'),
  contrasena: z.string().min(1, 'Escribe tu contraseña.'),
})
type Datos = z.infer<typeof esquema>

export function Ingresar() {
  const form = useForm<Datos>({ resolver: zodResolver(esquema), defaultValues: { correo: '', contrasena: '' } })

  const ingresar = useMutation({
    mutationFn: async ({ correo, contrasena }: Datos) => {
      const { error } = await supabase.auth.signInWithPassword({ email: correo, password: contrasena })
      if (error) throw error
    },
    // Al iniciar sesión, onAuthStateChange actualiza la sesión y la guardia redirige.
  })

  return (
    <DisenoAcceso
      titulo="Ingresar"
      descripcion={`Usa el correo y la contraseña que te asignó ${MARCA.nombre}.`}
      pie={`¿No tienes cuenta? Las cuentas las crea la administración de ${MARCA.nombre}.`}
    >
      <form onSubmit={form.handleSubmit((d) => ingresar.mutate(d))} noValidate>
        <FieldGroup>
          {ingresar.isError && (
            <Alert variant="destructive">
              <AlertDescription>{mensajeError(ingresar.error)}</AlertDescription>
            </Alert>
          )}
          <Field data-invalid={Boolean(form.formState.errors.correo)}>
            <FieldLabel htmlFor="correo">Correo</FieldLabel>
            <Input
              id="correo"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              aria-invalid={Boolean(form.formState.errors.correo)}
              {...form.register('correo')}
            />
            <FieldError errors={[form.formState.errors.correo]} />
          </Field>
          <Field data-invalid={Boolean(form.formState.errors.contrasena)}>
            <div className="flex items-center justify-between">
              <FieldLabel htmlFor="contrasena">Contraseña</FieldLabel>
              <Link to="/recuperar" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                ¿La olvidaste?
              </Link>
            </div>
            <CampoContrasena
              id="contrasena"
              autoComplete="current-password"
              aria-invalid={Boolean(form.formState.errors.contrasena)}
              {...form.register('contrasena')}
            />
            <FieldError errors={[form.formState.errors.contrasena]} />
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={ingresar.isPending}>
            {ingresar.isPending && <Loader2 className="animate-spin" data-icon="inline-start" />}
            {ingresar.isPending ? 'Ingresando…' : 'Ingresar'}
          </Button>
        </FieldGroup>
      </form>
    </DisenoAcceso>
  )
}
