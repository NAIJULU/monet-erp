import { LogOut } from 'lucide-react'
import { useState, type ComponentProps } from 'react'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/lib/auth'
import { useEstadoCola } from '@/lib/offline/hooks'

/** Cierra sesión; si hay ventas o gastos sin enviar, lo advierte antes. */
export function BotonCerrarSesion({ texto = 'Cerrar sesión', ...props }: ComponentProps<typeof Button> & { texto?: string }) {
  const { cerrarSesion, sesion } = useAuth()
  const cola = useEstadoCola(sesion?.user.id)
  const [avisando, setAvisando] = useState(false)
  const total = cola.pendientes + cola.errores
  return (
    <>
      <Button {...props} onClick={() => (total > 0 ? setAvisando(true) : cerrarSesion())}>
        <LogOut data-icon="inline-start" />
        {texto}
      </Button>
      <ConfirmarAccion
        abierta={avisando}
        alCambiar={setAvisando}
        titulo={`Tienes ${total} ${total === 1 ? 'registro' : 'registros'} sin enviar`}
        descripcion="Quedan guardados en este dispositivo y se enviarán cuando vuelvas a ingresar con esta misma cuenta. Si borras los datos del navegador antes, se perderán."
        textoConfirmar="Cerrar sesión de todos modos"
        peligrosa
        alConfirmar={() => {
          setAvisando(false)
          cerrarSesion()
        }}
      />
    </>
  )
}
