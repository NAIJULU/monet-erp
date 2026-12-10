import { Link } from 'react-router'
import { toast } from 'sonner'
import { EstadoDocumento } from '@/components/facturacion/EstadoDocumento'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { usePerfil } from '@/lib/auth'
import { mensajeError } from '@/lib/errores'
import { tienePermiso } from '@/lib/permisos'
import { documentoVigente, useDocumentosDe, useElegirDestinatario, useFacturar } from '@/lib/queries/facturacion'
import type { Pedido } from '@/lib/tipos'

/** La factura electrónica del pedido: cómo va, a nombre de quién y qué hacer si falta algo. */
export function TarjetaFactura({ pedido }: { pedido: Pedido }) {
  const documentos = useDocumentosDe('pedido', pedido.id)
  const elegir = useElegirDestinatario()
  const facturar = useFacturar()
  const { data: perfil } = usePerfil()
  const puede = tienePermiso(perfil, 'pedidos')

  const todos = documentos.data ?? []
  if (todos.length === 0) return null
  const vigente = documentoVigente(todos)
  const anulados = todos.filter((d) => d.anulado_en !== null)
  const sinEnviar = vigente !== null && ['por_solicitar', 'falta_dato', 'rechazado'].includes(vigente.estado)
  const otro = pedido.facturar_a === 'cliente' ? 'consumidor_final' : 'cliente'
  const nombres = { cliente: pedido.cliente, consumidor_final: 'Consumidor final' }

  const cambiar = (facturarA: 'cliente' | 'consumidor_final') =>
    elegir.mutate(
      { pedidoId: pedido.id, facturarA },
      {
        onSuccess: () => {
          toast.success(`La factura va a nombre de ${nombres[facturarA]}.`)
          // Se pide de una vez con el nuevo destinatario.
          if (vigente) facturar.mutate(vigente.id)
        },
        onError: (e) => toast.error(mensajeError(e)),
      },
    )

  return (
    <Card data-tarjeta="factura">
      <CardHeader>
        <CardTitle className="text-lg">Factura</CardTitle>
        {vigente && (
          <CardDescription>
            {pedido.facturar_a ? `A nombre de ${nombres[pedido.facturar_a]}.` : 'Falta elegir a nombre de quién va.'}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {vigente && (
          <EstadoDocumento
            doc={vigente}
            puedeReintentar={puede}
            accion={
              puede && sinEnviar ? (
                <>
                  {pedido.facturar_a ? (
                    <Button size="sm" variant="outline" disabled={elegir.isPending} onClick={() => cambiar(otro)}>
                      Cambiar a {nombres[otro]}
                    </Button>
                  ) : (
                    (['cliente', 'consumidor_final'] as const).map((v) => (
                      <Button key={v} size="sm" variant="outline" disabled={elegir.isPending} onClick={() => cambiar(v)}>
                        {nombres[v]}
                      </Button>
                    ))
                  )}
                  {vigente.estado === 'falta_dato' && pedido.facturar_a === 'cliente' && (
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/clientes/${pedido.cliente_id}`}>Completar datos del cliente</Link>
                    </Button>
                  )}
                </>
              ) : undefined
            }
          />
        )}
        {anulados.map((d) => (
          <EstadoDocumento key={d.id} doc={d} />
        ))}
      </CardContent>
    </Card>
  )
}
