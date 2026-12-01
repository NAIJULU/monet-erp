import { useQuery } from '@tanstack/react-query'
import { Hand, Tag } from 'lucide-react'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { formatoPesos } from '@/lib/formato'
import { automatica, describirRango, reglasDelCliente } from '@/lib/precios'
import { num, uno } from '@/lib/queries/normalizar'
import { supabase } from '@/lib/supabase'
import type { ReglaPrecio } from '@/lib/tipos'
import { cn } from '@/lib/utils'

type ReglaVisible = Omit<ReglaPrecio, 'descripcion'> & {
  presentaciones: { nombre: string; productos: { nombre: string } | null } | null
}

/**
 * Lo que el mayorista ve de su acuerdo con Monet: sus condiciones comerciales,
 * sus precios y los precios para todos los mayoristas que le aplican. La RLS
 * solo deja leer su ficha y las reglas activas suyas o generales del canal.
 */
export function MisPrecios() {
  const { data: perfil } = usePerfil()
  // La guardia del portal solo deja entrar a mayoristas vinculados a un cliente.
  const clienteId = perfil?.cliente_id ?? -1
  const consulta = useQuery({
    queryKey: ['portal', 'precios', clienteId],
    enabled: clienteId !== -1,
    queryFn: async () => {
      const [reglas, ficha] = await Promise.all([
        supabase
          .from('reglas_precio')
          .select(
            'id, nombre, cliente_id, presentacion_id, canal, cantidad_min, cantidad_max, periodo, precio_unitario, estado, aplica_automaticamente, presentaciones(nombre, productos(nombre))',
          )
          .order('cantidad_min', { ascending: true, nullsFirst: true }),
        supabase.from('clientes').select('condiciones').eq('id', clienteId).maybeSingle(),
      ])
      if (reglas.error) throw reglas.error
      if (ficha.error) throw ficha.error
      const visibles = (reglas.data ?? [])
        .map((r) => {
          const pr = uno(r.presentaciones as unknown as ReglaVisible['presentaciones'] | ReglaVisible['presentaciones'][])
          return {
            ...r,
            precio_unitario: num(r.precio_unitario),
            cantidad_min: num(r.cantidad_min),
            cantidad_max: num(r.cantidad_max),
            presentaciones: pr ? { ...pr, productos: uno(pr.productos) } : null,
          } as ReglaVisible
        })
        // Un precio de un producto que ya no se vende no se muestra.
        .filter((r) => r.presentacion_id === null || r.presentaciones !== null)
      return { reglas: visibles, condiciones: ficha.data?.condiciones?.trim() || null }
    },
  })

  const encabezado = (
    <EncabezadoPagina titulo="Mis precios" descripcion="Precios y condiciones acordados con Monet para tu negocio." />
  )
  if (consulta.isPending) {
    return (
      <>
        {encabezado}
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </>
    )
  }
  if (consulta.isError) {
    return (
      <>
        {encabezado}
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            {mensajeError(consulta.error)}
            <Button size="sm" variant="outline" onClick={() => consulta.refetch()}>
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      </>
    )
  }

  const { condiciones } = consulta.data
  const { propias, generales } = reglasDelCliente(consulta.data.reglas, clienteId)
  const hayPrecios = propias.length + generales.length > 0

  return (
    <>
      {encabezado}
      <div className="flex flex-col gap-6">
        {condiciones && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Condiciones comerciales</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-wrap">{condiciones}</p>
            </CardContent>
          </Card>
        )}
        {!hayPrecios ? (
          <EstadoVacio
            icono={Tag}
            titulo="Aún no hay precios registrados"
            descripcion="Monet te confirmará el precio de cada pedido. Si tienes un acuerdo, pídele que lo registre."
          />
        ) : (
          <>
            {propias.length > 0 && (
              <section>
                {generales.length > 0 && <h2 className="mb-3 text-lg font-semibold">Acordados contigo</h2>}
                <ListaPrecios reglas={propias} />
              </section>
            )}
            {generales.length > 0 && (
              <section>
                <h2 className="text-lg font-semibold">Para todos los mayoristas</h2>
                {propias.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Se aplican cuando no tienes un precio propio para ese producto y cantidad.
                  </p>
                )}
                <ListaPrecios reglas={generales} className="mt-3" />
              </section>
            )}
          </>
        )}
      </div>
    </>
  )
}

function ListaPrecios({ reglas, className }: { reglas: ReglaVisible[]; className?: string }) {
  return (
    <ul className={cn('grid gap-3 sm:grid-cols-2', className)}>
      {reglas.map((regla) => (
        <li key={regla.id}>
          <Card>
            <CardContent className="flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">{regla.nombre}</p>
                <p className="text-sm text-muted-foreground">
                  {regla.presentaciones
                    ? `${regla.presentaciones.productos?.nombre ?? ''} · ${regla.presentaciones.nombre}`
                    : 'Todos los productos'}{' '}
                  · {describirRango(regla.cantidad_min, regla.cantidad_max)}
                  {regla.periodo === 'semanal' && ' por semana'}
                </p>
                {!automatica(regla) && (
                  <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Hand className="size-3.5" aria-hidden="true" /> Monet lo revisa y lo aplica al confirmar tu pedido.
                  </p>
                )}
              </div>
              <p className="shrink-0 text-xl font-semibold text-primary">
                {regla.precio_unitario !== null && formatoPesos(regla.precio_unitario)}
                <span className="block text-right text-xs font-normal text-muted-foreground">por unidad</span>
              </p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  )
}
