import { TriangleAlert } from 'lucide-react'
import { Link, useRouteError } from 'react-router'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Button } from '@/components/ui/button'

/** Después de publicar una versión nueva, una sección vieja ya no se puede descargar. */
function esVersionVieja(error: unknown): boolean {
  const texto = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '')
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Failed to fetch/i.test(texto)
}

/** Lo que se ve si una pantalla falla: en español y con salida, nunca la página en blanco. */
export function ErrorRuta({ dentroDeApp = false }: { dentroDeApp?: boolean }) {
  const error = useRouteError()
  const vieja = esVersionVieja(error)
  // Dentro de la app ya hay un <main>; sola, la página trae el suyo.
  const Contenedor = dentroDeApp ? 'div' : 'main'
  return (
    <Contenedor className="mx-auto max-w-lg p-4">
      <h1 className="sr-only">Algo salió mal</h1>
      <EstadoVacio
        icono={TriangleAlert}
        titulo={vieja ? 'Hay una versión nueva de la app' : 'Algo salió mal en esta pantalla'}
        descripcion={
          vieja
            ? 'Vuelve a cargar para seguir con la versión nueva. Lo que ya guardaste no se pierde.'
            : 'Lo que ya guardaste no se pierde. Vuelve a cargar o regresa al inicio; si se repite, avísale a la administración.'
        }
        accion={
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => window.location.reload()}>Volver a cargar</Button>
            <Button asChild variant="outline">
              <Link to="/" reloadDocument>
                Ir al inicio
              </Link>
            </Button>
          </div>
        }
      />
    </Contenedor>
  )
}
