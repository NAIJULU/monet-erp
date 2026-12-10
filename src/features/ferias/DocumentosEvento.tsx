import { EstadoDocumento } from '@/components/facturacion/EstadoDocumento'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { formatoPesos } from '@/lib/formato'
import { useDocumentosDe } from '@/lib/queries/facturacion'

/** Los documentos electrónicos de los cobros de una feria: cuántos van y cuáles piden atención. */
export function DocumentosEvento({ eventoId, habilitado }: { eventoId: number; habilitado: boolean }) {
  const documentos = useDocumentosDe('evento', eventoId, habilitado)
  const vivos = (documentos.data ?? []).filter((d) => d.anulado_en === null)
  if (vivos.length === 0) return null

  const listos = vivos.filter((d) => d.estado === 'aceptado').length
  const enCamino = vivos.filter((d) => d.estado === 'por_solicitar' || d.estado === 'pendiente').length
  const conProblema = vivos.filter((d) => d.estado === 'rechazado' || d.estado === 'falta_dato')
  const partes = [
    `${listos} ${listos === 1 ? 'lista' : 'listas'}`,
    enCamino > 0 ? `${enCamino} en camino` : null,
    conProblema.length > 0 ? `${conProblema.length} por revisar` : null,
  ].filter(Boolean)

  return (
    <Card data-tarjeta="facturas-evento">
      <CardHeader>
        <CardTitle className="text-lg">Facturas de los cobros</CardTitle>
        <CardDescription>{partes.join(' · ')}. Se piden solas después de cada cobro.</CardDescription>
      </CardHeader>
      {conProblema.length > 0 && (
        <CardContent className="flex flex-col gap-4">
          {conProblema.map((d) => (
            <div key={d.id} className="flex flex-col gap-1">
              {d.total !== null && <p className="text-sm text-muted-foreground">Cobro de {formatoPesos(d.total)}</p>}
              <EstadoDocumento doc={d} puedeReintentar />
            </div>
          ))}
        </CardContent>
      )}
    </Card>
  )
}
