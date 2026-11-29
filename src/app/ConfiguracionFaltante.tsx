import { Settings } from 'lucide-react'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Marca } from '@/components/Marca'

/** Se muestra si faltan las variables públicas de Supabase en el despliegue. */
export function ConfiguracionFaltante() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background px-4">
      <Marca />
      <div className="w-full max-w-md">
        <EstadoVacio
          icono={Settings}
          titulo="Falta conectar Supabase"
          descripcion={
            <>
              Define <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> en el archivo{' '}
              <code>.env</code> (o en tu servicio de hosting) y vuelve a publicar. Ver <code>docs/SUPABASE.md</code>.
            </>
          }
        />
      </div>
    </div>
  )
}
