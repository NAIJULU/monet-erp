import { ChevronRight, Package, Plus } from 'lucide-react'
import { useState } from 'react'
import { EstadoVacio } from '@/components/EstadoVacio'
import { Buscador, ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { InsigniaDato } from '@/components/Insignias'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatoCosto } from '@/lib/formato'
import { useInsumos } from '@/lib/queries/catalogo'
import { NOMBRE_TIPO, UNIDAD_SINGULAR } from '@/lib/etiquetas'
import { coincide } from '@/lib/texto'
import type { Insumo } from '@/lib/tipos'
import { NOMBRE_UNIDAD } from '@/lib/unidades'
import { FormularioInsumo } from './FormularioInsumo'

export function Insumos() {
  const insumos = useInsumos()
  const [busqueda, setBusqueda] = useState('')
  const [editando, setEditando] = useState<Insumo | 'nuevo' | null>(null)

  if (insumos.isPending) return <ListaCargando />
  if (insumos.isError) return <ErrorCarga error={insumos.error} alReintentar={() => insumos.refetch()} />

  const visibles = insumos.data.filter((i) => coincide(`${i.nombre} ${NOMBRE_TIPO[i.tipo]}`, busqueda))
  const sinUnidad = insumos.data.filter((i) => i.tipo !== 'proceso' && i.unidad_base === null).length

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar insumo" />
        </div>
        <Button onClick={() => setEditando('nuevo')}>
          <Plus data-icon="inline-start" />
          Nuevo insumo
        </Button>
      </div>
      {sinUnidad > 0 && (
        <p className="rounded-xl bg-warning-soft/60 px-3 py-2 text-sm text-warning">
          {sinUnidad} insumos sin unidad: no se pueden inventariar ni costear desde su precio de compra.
        </p>
      )}
      {insumos.data.length === 0 ? (
        <EstadoVacio icono={Package} titulo="Aún no hay insumos" accion={<Button onClick={() => setEditando('nuevo')}>Crear insumo</Button>} />
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {visibles.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                onClick={() => setEditando(i)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted focus-visible:outline-none"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {i.nombre}
                    {!i.activo && <Badge variant="neutral">Inactivo</Badge>}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {NOMBRE_TIPO[i.tipo]}
                    {i.tipo !== 'proceso' && ` · ${i.unidad_base ? NOMBRE_UNIDAD[i.unidad_base] : 'sin unidad'}`}
                  </p>
                </div>
                <div className="shrink-0 text-right text-sm">
                  {i.costo?.costo_unitario != null && i.unidad_base ? (
                    <>
                      <p className="font-semibold tabular-nums">
                        {formatoCosto(i.costo.costo_unitario)} / {UNIDAD_SINGULAR[i.unidad_base]}
                      </p>
                      <InsigniaDato estado={i.costo.estado_dato} />
                    </>
                  ) : (
                    <p className="text-muted-foreground">Sin costo de compra</p>
                  )}
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            </li>
          ))}
          {visibles.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-muted-foreground">Ningún insumo coincide con “{busqueda}”.</li>
          )}
        </ul>
      )}
      <FormularioInsumo
        abierta={editando !== null}
        alCambiar={(v) => !v && setEditando(null)}
        insumo={editando === 'nuevo' || editando === null ? undefined : editando}
      />
    </div>
  )
}
