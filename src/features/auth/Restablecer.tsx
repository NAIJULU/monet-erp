import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { PantallaCargando } from '@/components/PantallaCargando'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/lib/auth'
import { DisenoAcceso } from './DisenoAcceso'
import { FormularioContrasena } from './FormularioContrasena'
import { MARCA } from '@/lib/marca'

/**
 * Llega aquí desde el enlace de recuperación o de invitación. supabase-js toma
 * el token del enlace y abre una sesión temporal para poder fijar la contraseña.
 */
export function Restablecer() {
  const { sesion, cargandoSesion } = useAuth()
  const navigate = useNavigate()

  if (cargandoSesion) return <PantallaCargando />

  return (
    <DisenoAcceso
      titulo="Crea tu contraseña"
      descripcion={sesion ? `Para ${sesion.user.email}` : undefined}
      pie={
        <Link to="/ingresar" className="font-medium text-primary underline-offset-4 hover:underline">
          Volver a ingresar
        </Link>
      }
    >
      {sesion ? (
        <FormularioContrasena
          textoBoton="Guardar contraseña"
          alGuardar={() => {
            toast.success(`Contraseña guardada. Ya puedes usar ${MARCA.nombre}.`)
            navigate('/', { replace: true })
          }}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <Alert variant="destructive">
            <AlertTitle>El enlace no es válido</AlertTitle>
            <AlertDescription>Puede que haya vencido o que ya se haya usado. Pide uno nuevo.</AlertDescription>
          </Alert>
          <Button asChild size="lg">
            <Link to="/recuperar">Pedir un enlace nuevo</Link>
          </Button>
        </div>
      )}
    </DisenoAcceso>
  )
}
