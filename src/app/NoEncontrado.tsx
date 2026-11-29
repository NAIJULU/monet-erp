import { SearchX } from 'lucide-react'
import { Link } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Button } from '@/components/ui/button'

export function NoEncontrado() {
  return (
    <EstadoVacio
      icono={SearchX}
      titulo="Esta página no existe"
      descripcion="Puede que el enlace esté incompleto o que la sección haya cambiado de lugar."
      accion={
        <Button asChild>
          <Link to="/">Ir al inicio</Link>
        </Button>
      }
    />
  )
}
