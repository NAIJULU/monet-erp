import { Pencil, Plus, SearchX, Tag } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { EncabezadoPagina } from '@/components/EncabezadoPagina'
import { useVolver } from '@/components/layout/useEncabezado'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { DetalleLineas } from '@/components/pedidos/DetalleLineas'
import { HistorialPedido } from '@/components/pedidos/HistorialPedido'
import { InsigniaEstadoPedido } from '@/components/pedidos/InsigniaEstadoPedido'
import { ResumenImprimible } from '@/components/pedidos/ResumenImprimible'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { NotasInternas } from '@/features/clientes/NotasInternas'
import { formatoFecha, formatoFechaHora } from '@/lib/formato'
import { etiquetaEntrega, textoResumenPedido } from '@/lib/pedidos'
import { usePerfil } from '@/lib/auth'
import { esAdmin, tienePermiso } from '@/lib/permisos'
import { useClientes, useEstadosPedido } from '@/lib/queries/clientes'
import { usePedido } from '@/lib/queries/pedidos'
import type { LineaPedido } from '@/lib/tipos'
import { CambioEstado } from './CambioEstado'
import { Compartir } from './Compartir'
import { TarjetaFactura } from './TarjetaFactura'
import { TarjetaPagos } from './TarjetaPagos'
import { FormularioDescuento } from './FormularioDescuento'
import { FormularioEntrega } from './FormularioEntrega'
import { FormularioLineaPedido } from './FormularioLineaPedido'
import { MARCA } from '@/lib/marca'

export function DetallePedido() {
  useVolver('/pedidos', 'Pedidos')
  const { pedidoId } = useParams()
  const pedido = usePedido(Number(pedidoId))
  const estados = useEstadosPedido()
  const clientes = useClientes()
  const [linea, setLinea] = useState<LineaPedido | 'nueva' | null>(null)
  const [editandoEntrega, setEditandoEntrega] = useState(false)
  const [editandoDescuento, setEditandoDescuento] = useState(false)
  const { data: perfil } = usePerfil()
  const admin = esAdmin(perfil)
  const puedeFinanzas = tienePermiso(perfil, 'finanzas')

  if (pedido.isPending) return <ListaCargando />
  if (pedido.isError) return <ErrorCarga error={pedido.error} alReintentar={() => pedido.refetch()} />
  const p = pedido.data
  if (!p) {
    return (
      <EstadoVacio
        icono={SearchX}
        titulo="No encontramos este pedido"
        accion={
          <Button asChild>
            <Link to="/pedidos">Ver pedidos</Link>
          </Button>
        }
      />
    )
  }

  const estado = estados.data?.find((e) => e.codigo === p.estado)
  const cerrado = Boolean(estado?.es_final)
  const entrega = etiquetaEntrega(p.fecha_solicitada, { cerrado })
  const telefono = clientes.data?.find((c) => c.id === p.cliente_id)?.telefono ?? null
  const resumen = textoResumenPedido(p, estado?.nombre ?? p.estado)

  return (
    <>
      <div className="print:hidden">
        <EncabezadoPagina
          titulo={`Pedido #${p.id}`}
          descripcion={
            <span className="flex flex-wrap items-center gap-2">
              <Link to={`/clientes/${p.cliente_id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                {p.cliente}
              </Link>
              <InsigniaEstadoPedido codigo={p.estado} />
              {p.origen === 'portal' && <Badge variant="outline">Llegó por el portal</Badge>}
            </span>
          }
        />

        <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Estado</CardTitle>
                <CardDescription>
                  <span
                    className={
                      entrega.tono === 'danger' ? 'font-medium text-destructive' : entrega.tono === 'warning' ? 'font-medium text-warning' : ''
                    }
                  >
                    {entrega.texto}
                  </span>
                  {' · '}pedido el {formatoFechaHora(p.fecha_pedido)}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <CambioEstado pedido={p} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Productos</CardTitle>
                {cerrado ? (
                  <CardDescription>Pedido cerrado: los productos y precios ya no cambian.</CardDescription>
                ) : (
                  <CardDescription>Toca un producto para cambiar la cantidad o el precio.</CardDescription>
                )}
                {!cerrado && (
                  <CardAction>
                    <Button size="sm" variant="outline" onClick={() => setLinea('nueva')}>
                      <Plus data-icon="inline-start" />
                      Producto
                    </Button>
                  </CardAction>
                )}
              </CardHeader>
              <CardContent>
                <DetalleLineas
                  pedido={p}
                  mostrarOrigenPrecio
                  alEditar={cerrado ? undefined : (id) => setLinea(p.lineas.find((l) => l.id === id) ?? null)}
                />
                {!cerrado && (
                  <Button variant="ghost" className="mt-2 -ml-2 text-primary" onClick={() => setEditandoDescuento(true)}>
                    <Tag data-icon="inline-start" />
                    {p.descuento ? 'Cambiar descuento' : 'Agregar descuento'}
                  </Button>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Entrega y notas para el cliente</CardTitle>
                <CardAction>
                  <Button size="sm" variant="outline" onClick={() => setEditandoEntrega(true)}>
                    <Pencil data-icon="inline-start" />
                    Editar
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p>
                  <span className="text-muted-foreground">Fecha de entrega: </span>
                  {p.fecha_solicitada ? formatoFecha(p.fecha_solicitada, 'larga') : 'Sin definir'}
                </p>
                <p className="whitespace-pre-wrap">
                  <span className="text-muted-foreground">Notas: </span>
                  {p.notas ?? 'Sin notas'}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Enviar al cliente</CardTitle>
                <CardDescription>Resumen con productos, precios y total. No incluye notas internas.</CardDescription>
              </CardHeader>
              <CardContent>
                <Compartir texto={resumen} telefono={telefono} />
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-4">
            <TarjetaFactura pedido={p} />
            {puedeFinanzas && <TarjetaPagos pedido={p} admin={admin} />}
            <NotasInternas
              entidad="pedido"
              entidadId={p.id}
              descripcion={`Solo las ve el equipo de ${MARCA.nombre}. Nunca aparecen en el portal ni en el resumen del cliente.`}
            />
            <Card>
              <CardHeader>
                <CardTitle>Historial</CardTitle>
              </CardHeader>
              <CardContent>
                <HistorialPedido historial={p.historial} />
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      <ResumenImprimible pedido={p} nombreEstado={estado?.nombre ?? p.estado} />

      <FormularioLineaPedido
        abierta={linea !== null}
        alCambiar={(v) => !v && setLinea(null)}
        pedido={p}
        linea={linea === 'nueva' || linea === null ? undefined : linea}
      />
      <FormularioDescuento abierta={editandoDescuento} alCambiar={setEditandoDescuento} pedido={p} />
      <FormularioEntrega abierta={editandoEntrega} alCambiar={setEditandoEntrega} pedido={p} />
    </>
  )
}
