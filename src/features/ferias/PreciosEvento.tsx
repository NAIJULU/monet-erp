import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { ProductoEvento } from '@/lib/offline/db'
import { usePresentacionesActivas } from '@/lib/queries/pedidos'
import { useGuardarPreciosEvento } from '@/lib/queries/ferias'

/** Lista de precios del evento (solo administración). */
export function PreciosEvento({
  abierta,
  alCambiar,
  eventoId,
  actuales,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  eventoId: number
  actuales: ProductoEvento[]
}) {
  const presentaciones = usePresentacionesActivas()
  const guardar = useGuardarPreciosEvento()
  const [precios, setPrecios] = useState<Record<number, number | null>>({})
  const [incluidos, setIncluidos] = useState<Set<number>>(new Set())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!abierta) return
    setPrecios(Object.fromEntries(actuales.map((a) => [a.presentacion_id, a.precio_unitario])))
    setIncluidos(new Set(actuales.map((a) => a.presentacion_id)))
    setError(null)
    guardar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo="Precios del evento"
      descripcion="Las ventas solo se aceptan con estos precios. Si los cambias, las ventas pendientes en un celular con el precio anterior serán rechazadas y quedarán para revisión."
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const lista = [...incluidos].map((id) => ({ presentacion_id: id, precio_unitario: precios[id] ?? null }))
          if (lista.some((l) => l.precio_unitario === null || l.precio_unitario < 0)) return setError('Escribe el precio de cada producto incluido.')
          setError(null)
          guardar.mutate(
            {
              eventoId,
              precios: lista as { presentacion_id: number; precio_unitario: number }[],
              quitar: actuales.map((a) => a.presentacion_id).filter((id) => !incluidos.has(id)),
            },
            { onSuccess: () => (toast.success('Precios del evento guardados.'), alCambiar(false)) },
          )
        }}
      >
        <ul className="mb-4 divide-y divide-border rounded-xl border border-border">
          {(presentaciones.data ?? []).map((p) => {
            const dentro = incluidos.has(p.id)
            return (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <Checkbox
                  id={`ep-${p.id}`}
                  checked={dentro}
                  onCheckedChange={(v) =>
                    setIncluidos((s) => {
                      const n = new Set(s)
                      if (v) n.add(p.id)
                      else n.delete(p.id)
                      return n
                    })
                  }
                />
                <Label htmlFor={`ep-${p.id}`} className="flex-1">
                  {p.producto} · {p.nombre}
                </Label>
                <div className="w-32">
                  <CampoMoneda
                    aria-label={`Precio de ${p.producto} en el evento`}
                    decimales={0}
                    valor={precios[p.id] ?? null}
                    alCambiar={(v) => setPrecios((x) => ({ ...x, [p.id]: v }))}
                    disabled={!dentro}
                  />
                </div>
              </li>
            )
          })}
        </ul>
        {error && <p className="mb-2 text-sm text-destructive">{error}</p>}
        <PieFormulario pendiente={guardar.isPending} error={guardar.error} alCancelar={() => alCambiar(false)} />
      </form>
    </HojaFormulario>
  )
}
