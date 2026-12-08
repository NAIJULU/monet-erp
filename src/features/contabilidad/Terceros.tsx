import { Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { documentoTercero, rolesTercero, type Tercero } from '@/lib/contabilidad'
import { useTerceros } from '@/lib/queries/contabilidad'
import { coincide } from '@/lib/texto'
import { FormularioTercero } from './FormularioTercero'

export function Terceros({ edita }: { edita: boolean }) {
  const terceros = useTerceros()
  const [busqueda, setBusqueda] = useState('')
  const [formulario, setFormulario] = useState<{ tercero?: Tercero } | null>(null)

  if (terceros.isPending) return <ListaCargando />
  if (terceros.isError) return <ErrorCarga error={terceros.error} alReintentar={() => terceros.refetch()} />

  const visibles = terceros.data.filter((t) => coincide(`${t.nombre} ${t.numero_documento ?? ''} ${t.municipio ?? ''}`, busqueda))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar por nombre o documento" />
        </div>
        {edita && (
          <Button onClick={() => setFormulario({})}>
            <Plus data-icon="inline-start" />
            Nuevo tercero
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Cada cliente que se crea en Clientes aparece aquí solo. Completa su documento para que los informes salgan con NIT o cédula.
      </p>
      {terceros.data.length === 0 ? (
        <EstadoVacio icono={Users} titulo="Aún no hay terceros" descripcion="Aquí van clientes, proveedores, socios y empleados." />
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {visibles.map((t) => {
            const contenido = (
              <>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{t.nombre}</p>
                  <p className="text-sm text-muted-foreground">
                    {documentoTercero(t)}
                    {t.municipio && ` · ${t.municipio}`}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  {rolesTercero(t).map((r) => (
                    <Badge key={r} variant="secondary">
                      {r}
                    </Badge>
                  ))}
                  {!t.numero_documento && <Badge variant="warning">Falta documento</Badge>}
                  {!t.activo && <Badge variant="neutral">Inactivo</Badge>}
                </div>
              </>
            )
            return (
              <li key={t.id}>
                {edita ? (
                  <button
                    type="button"
                    onClick={() => setFormulario({ tercero: t })}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    {contenido}
                  </button>
                ) : (
                  <div className="flex items-center gap-3 px-4 py-3">{contenido}</div>
                )}
              </li>
            )
          })}
          {visibles.length === 0 && (
            <li className="py-8 text-center text-sm text-muted-foreground">Ningún tercero coincide con “{busqueda}”.</li>
          )}
        </ul>
      )}
      <FormularioTercero abierta={formulario !== null} alCambiar={(v) => !v && setFormulario(null)} tercero={formulario?.tercero} />
    </div>
  )
}
