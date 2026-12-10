import { useQuery } from '@tanstack/react-query'
import { Tag } from 'lucide-react'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { formatoPesos } from '@/lib/formato'
import { describirRango } from '@/lib/precios'
import { supabase } from '@/lib/supabase'
import { MARCA } from '@/lib/marca'

interface ReglaVisible {
  id: number
  nombre: string
  cantidad_min: number | null
  cantidad_max: number | null
  precio_unitario: number
  presentaciones: { nombre: string; productos: { nombre: string } | null } | null
}

/** Solo muestra precios activos del propio cliente (lo garantiza la RLS). */
export function MisPrecios() {
  const { data: perfil } = usePerfil()
  const precios = useQuery({
    queryKey: ['portal', 'precios', perfil?.cliente_id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reglas_precio')
        .select('id, nombre, cantidad_min, cantidad_max, precio_unitario, presentaciones(nombre, productos(nombre))')
        .order('cantidad_min', { ascending: true, nullsFirst: true })
      if (error) throw error
      return data as unknown as ReglaVisible[]
    },
  })

  return (
    <>
      <EncabezadoPagina titulo="Mis precios" descripcion={`Precios acordados con ${MARCA.nombre} para tu negocio.`} />
      {precios.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : precios.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            {mensajeError(precios.error)}
            <Button size="sm" variant="outline" onClick={() => precios.refetch()}>
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      ) : precios.data.length === 0 ? (
        <EstadoVacio
          icono={Tag}
          titulo="Aún no hay precios registrados"
          descripcion={`${MARCA.nombre} te confirmará el precio de cada pedido. Si tienes un acuerdo, pídele que lo registre.`}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {precios.data.map((regla) => (
            <li key={regla.id}>
              <Card>
                <CardContent className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {regla.presentaciones
                        ? `${regla.presentaciones.productos?.nombre ?? ''} · ${regla.presentaciones.nombre}`
                        : 'Todos los productos'}
                    </p>
                    <p className="text-sm text-muted-foreground">{describirRango(regla.cantidad_min, regla.cantidad_max)}</p>
                  </div>
                  <p className="shrink-0 text-xl font-semibold text-primary">
                    {formatoPesos(regla.precio_unitario)}
                    <span className="block text-right text-xs font-normal text-muted-foreground">por unidad</span>
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
