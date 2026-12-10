import { CirclePlus, ClipboardList } from 'lucide-react'
import { Link } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { TarjetaPedido } from '@/components/pedidos/TarjetaPedido'
import { Button } from '@/components/ui/button'
import { useEstadosPedido } from '@/lib/queries/clientes'
import { usePedidos } from '@/lib/queries/pedidos'
import { MARCA } from '@/lib/marca'

export function PortalPedidos() {
  const pedidos = usePedidos()
  const estados = useEstadosPedido()
  const finales = new Set((estados.data ?? []).filter((e) => e.es_final).map((e) => e.codigo))
  const nuevo = (
    <Button asChild>
      <Link to="/portal/nuevo">
        <CirclePlus data-icon="inline-start" />
        Hacer un pedido
      </Link>
    </Button>
  )

  const datos = pedidos.data ?? []
  const abiertos = datos.filter((p) => !finales.has(p.estado))
  const cerrados = datos.filter((p) => finales.has(p.estado))

  return (
    <>
      <EncabezadoPagina titulo="Mis pedidos" descripcion={`Tus pedidos a ${MARCA.nombre}, con totales y estados.`} acciones={datos.length ? nuevo : undefined} />
      {pedidos.isPending ? (
        <ListaCargando />
      ) : pedidos.isError ? (
        <ErrorCarga error={pedidos.error} alReintentar={() => pedidos.refetch()} />
      ) : datos.length === 0 ? (
        <EstadoVacio
          icono={ClipboardList}
          titulo="Aún no tienes pedidos"
          descripcion={`Pide en pocos toques; ${MARCA.nombre} te confirma por aquí.`}
          accion={nuevo}
        />
      ) : (
        <div className="flex flex-col gap-6">
          {abiertos.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">En curso</h2>
              <ul className="grid gap-3">
                {abiertos.map((p) => (
                  <li key={p.id}>
                    <TarjetaPedido pedido={p} enlace={`/portal/pedidos/${p.id}`} cerrado={false} mostrarCliente={false} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {cerrados.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">Anteriores</h2>
              <ul className="grid gap-3">
                {cerrados.map((p) => (
                  <li key={p.id}>
                    <TarjetaPedido pedido={p} enlace={`/portal/pedidos/${p.id}`} cerrado mostrarCliente={false} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </>
  )
}
