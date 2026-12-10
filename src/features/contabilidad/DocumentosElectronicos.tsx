import { Ban, Send, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { EstadoDocumento } from '@/components/facturacion/EstadoDocumento'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mensajeError } from '@/lib/errores'
import type { FacturaSinVenta, VentaSinFactura } from '@/lib/facturacion'
import { formatoFecha, formatoPesos } from '@/lib/formato'
import {
  useControlFacturacion,
  useDocumentosAbiertos,
  useMarcarDocumentoAnulado,
  usePedirFacturaVenta,
} from '@/lib/queries/facturacion'
import { contar } from '@/lib/texto'
import { MARCA } from '@/lib/marca'

const rutaVenta = (v: VentaSinFactura) => (v.origen === 'pedido' ? `/pedidos/${v.pedido_id}` : `/ferias/${v.evento_id}`)

/**
 * Lo que falta para que cada venta tenga su factura y cada factura su venta:
 * las dos listas que también revisa el cierre del mes, más los documentos
 * soporte que no han salido.
 */
export function DocumentosElectronicos({ edita }: { edita: boolean }) {
  const control = useControlFacturacion()
  const abiertos = useDocumentosAbiertos()
  const pedir = usePedirFacturaVenta()
  const anular = useMarcarDocumentoAnulado()
  const [porAnular, setPorAnular] = useState<FacturaSinVenta | null>(null)
  const [nota, setNota] = useState('')

  const ventas = control.data?.ventas_sin_factura ?? []
  const sinVenta = control.data?.facturas_sin_venta ?? []
  const soportes = (abiertos.data ?? []).filter((d) => d.origen === 'compra')
  if (ventas.length + sinVenta.length + soportes.length === 0) return null
  const documento = (id: number | null) => (id === null ? undefined : abiertos.data?.find((d) => d.id === id))

  return (
    <section id="documentos-electronicos" aria-labelledby="titulo-documentos-electronicos" className="flex flex-col gap-4 scroll-mt-24">
      <div>
        <h2 id="titulo-documentos-electronicos" className="font-heading text-lg font-semibold">
          Documentos electrónicos
        </h2>
        <p className="text-sm text-muted-foreground">
          Cada venta debe tener su factura y cada factura su venta. El mes no se cierra mientras quede algo en las dos primeras listas.
        </p>
      </div>

      {ventas.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{contar(ventas.length, 'venta sin factura', 'ventas sin factura')}</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-lista="ventas-sin-factura">
            {ventas.map((v) => {
              const doc = documento(v.documento_id)
              return (
                <li key={`${v.origen}-${v.pedido_id ?? v.grupo}`} className="flex flex-col gap-2 px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <Link to={rutaVenta(v)} className="font-medium underline-offset-4 hover:underline">
                      {v.referencia}
                    </Link>
                    <p className="text-sm text-muted-foreground tabular-nums">
                      {formatoFecha(v.fecha)} · {formatoPesos(v.total)}
                    </p>
                  </div>
                  {doc ? (
                    <EstadoDocumento doc={doc} puedeReintentar />
                  ) : v.documento_id === null ? (
                    <div className="flex gap-2.5">
                      <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
                      <div className="flex flex-col gap-1.5">
                        <p className="text-sm">
                          No se ha pedido su factura. Si ya se hizo por fuera de {MARCA.nombre}, cambia la fecha «desde» en Configuración; si no, pídela.
                        </p>
                        {edita && (
                          <div>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={pedir.isPending}
                              onClick={() =>
                                pedir.mutate(v, {
                                  onSuccess: () => toast.success(`${v.referencia}: factura pedida.`),
                                  onError: (e) => toast.error(mensajeError(e)),
                                })
                              }
                            >
                              <Send data-icon="inline-start" />
                              Pedir la factura
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">{v.motivo ?? 'En camino.'}</p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {sinVenta.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{contar(sinVenta.length, 'documento sin su venta o su compra', 'documentos sin su venta o su compra')}</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-lista="facturas-sin-venta">
            {sinVenta.map((f) => (
              <li key={f.documento_id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="font-medium">
                    {f.numero ?? 'Documento'} <span className="font-normal text-muted-foreground">· {f.referencia}</span>
                  </p>
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {formatoFecha(f.fecha)}
                    {f.total !== null && ` · ${formatoPesos(f.total)}`}
                  </p>
                </div>
                <p className="text-sm">
                  {f.motivo} El documento sigue vivo en la DIAN: se anula con una nota hecha en InstaPOS y aquí se anota su número.
                </p>
                {edita && (
                  <div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setNota('')
                        anular.reset()
                        setPorAnular(f)
                      }}
                    >
                      <Ban data-icon="inline-start" />
                      Ya se anuló con una nota
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {soportes.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{contar(soportes.length, 'documento soporte sin salir', 'documentos soporte sin salir')}</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-lista="soportes-abiertos">
            {soportes.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 px-4 py-3">
                <Link to={`/compras/${d.compra_id}`} className="font-medium underline-offset-4 hover:underline">
                  {d.referencia}
                </Link>
                <EstadoDocumento doc={d} puedeReintentar={edita} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <ConfirmarAccion
        abierta={porAnular !== null}
        alCambiar={(v) => !v && setPorAnular(null)}
        titulo={`¿Ya se anuló ${porAnular?.numero ?? 'el documento'}?`}
        textoConfirmar="Sí, anotar la nota"
        pendiente={anular.isPending}
        error={anular.isError ? mensajeError(anular.error) : null}
        alConfirmar={() => {
          if (!porAnular) return
          if (!nota.trim()) return toast.error('Escribe el número de la nota.')
          anular.mutate(
            { id: porAnular.documento_id, nota: nota.trim() },
            {
              onSuccess: () => {
                toast.success('Documento marcado como anulado.')
                setPorAnular(null)
              },
            },
          )
        }}
        descripcion={
          <div className="flex flex-col gap-3">
            <p>
              {MARCA.nombre} no hace notas crédito ni de ajuste: se hacen en InstaPOS. Aquí solo se anota su número para que el documento deje de
              contar. Si la venta sigue en pie, queda lista para pedir una factura nueva.
            </p>
            <div className="flex flex-col gap-1.5 text-foreground">
              <Label htmlFor="nota-numero">Número de la nota</Label>
              <Input id="nota-numero" value={nota} maxLength={40} onChange={(ev) => setNota(ev.target.value)} />
            </div>
          </div>
        }
      />
    </section>
  )
}
