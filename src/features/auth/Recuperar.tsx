import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Loader2, MailCheck } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { z } from 'zod'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { mensajeError } from '@/lib/errores'
import { supabase } from '@/lib/supabase'
import { DisenoAcceso } from './DisenoAcceso'
import { MARCA } from '@/lib/marca'

const esquema = z.object({
  correo: z.string().trim().min(1, 'Escribe tu correo.').email('Revisa el correo; no parece válido.'),
})
type Datos = z.infer<typeof esquema>

export function Recuperar() {
  const form = useForm<Datos>({ resolver: zodResolver(esquema), defaultValues: { correo: '' } })

  const enviar = useMutation({
    mutationFn: async ({ correo }: Datos) => {
      const { error } = await supabase.auth.resetPasswordForEmail(correo, {
        redirectTo: `${window.location.origin}/restablecer`,
      })
      if (error) throw error
    },
  })

  return (
    <DisenoAcceso
      titulo="Recuperar acceso"
      descripcion="Te enviaremos un enlace para crear una nueva contraseña."
      pie={
        <Link to="/ingresar" className="font-medium text-primary underline-offset-4 hover:underline">
          Volver a ingresar
        </Link>
      }
    >
      {enviar.isSuccess ? (
        <Alert>
          <MailCheck />
          <AlertTitle>Revisa tu correo</AlertTitle>
          <AlertDescription>
            Si <strong>{form.getValues('correo')}</strong> tiene una cuenta en {MARCA.nombre}, recibirás un enlace en unos
            minutos. Revisa también la carpeta de spam.
          </AlertDescription>
        </Alert>
      ) : (
        <form onSubmit={form.handleSubmit((d) => enviar.mutate(d))} noValidate>
          <FieldGroup>
            {enviar.isError && (
              <Alert variant="destructive">
                <AlertDescription>{mensajeError(enviar.error)}</AlertDescription>
              </Alert>
            )}
            <Field data-invalid={Boolean(form.formState.errors.correo)}>
              <FieldLabel htmlFor="correo">Correo de tu cuenta</FieldLabel>
              <Input
                id="correo"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                aria-invalid={Boolean(form.formState.errors.correo)}
                {...form.register('correo')}
              />
              <FieldDescription>El enlace vence en una hora.</FieldDescription>
              <FieldError errors={[form.formState.errors.correo]} />
            </Field>
            <Button type="submit" size="lg" className="w-full" disabled={enviar.isPending}>
              {enviar.isPending && <Loader2 className="animate-spin" data-icon="inline-start" />}
              {enviar.isPending ? 'Enviando…' : 'Enviar enlace'}
            </Button>
          </FieldGroup>
        </form>
      )}
    </DisenoAcceso>
  )
}
