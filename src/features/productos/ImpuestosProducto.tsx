import { Link } from 'react-router'
import { usePerfil } from '@/lib/auth'
import { textoImpuestosProducto } from '@/lib/impuestos'
import { editaContabilidad, veContabilidad } from '@/lib/permisos'
import { useImpuestosPorProducto, useImpuestosVenta } from '@/lib/queries/impuestos'

/** Qué impuestos lleva el producto en sus ventas. Se define en Contabilidad; aquí solo se ve. */
export function ImpuestosProducto({ productoId }: { productoId: number }) {
  const perfil = usePerfil().data
  const ve = veContabilidad(perfil)
  const edita = editaContabilidad(perfil)
  const impuestos = useImpuestosVenta(ve)
  const porProducto = useImpuestosPorProducto(ve)
  const producto = porProducto.data?.productos.find((p) => p.id === productoId)
  if (!ve || !impuestos.data || !porProducto.data || !producto) return null

  return (
    <section aria-label="Impuestos de venta" className="mt-4 rounded-xl border border-border bg-card px-3 py-2 text-sm">
      <h3 className="font-semibold">Impuestos de venta</h3>
      <p className="py-1 text-muted-foreground">{textoImpuestosProducto(producto, impuestos.data, porProducto.data.hoy)}</p>
      <p className="pb-1 text-muted-foreground">
        El precio ya los incluye.
        {edita && (
          <>
            {' '}
            <Link className="font-medium text-foreground underline underline-offset-4" to="/contabilidad?vista=configuracion&apartado=impuestos&de=ventas">
              {producto.pendiente ? 'Definir' : 'Cambiar'}
            </Link>
          </>
        )}
      </p>
    </section>
  )
}
