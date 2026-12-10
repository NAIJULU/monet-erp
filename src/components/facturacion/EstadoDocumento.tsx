import { Ban, CircleCheck, Clock, RefreshCw, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { mensajeError } from '@/lib/errores'
import { type DocumentoElectronico, erroresParaMostrar, estadoParaMostrar, siglaCodigo, type TonoDocumento } from '@/lib/facturacion'
import { useReintentarDocumento } from '@/lib/queries/facturacion'

const ICONO: Record<TonoDocumento, { Icono: typeof Clock; clase: string }> = {
  listo: { Icono: CircleCheck, clase: 'text-success' },
  espera: { Icono: Clock, clase: 'text-muted-foreground' },
  atencion: { Icono: TriangleAlert, clase: 'text-warning' },
  apagado: { Icono: Ban, clase: 'text-muted-foreground' },
}

/**
 * Cómo va un documento electrónico, en palabras: lista, en camino, falta un
 * dato o la rechazó la DIAN, con lo que hay que hacer.
 */
export function EstadoDocumento({
  doc,
  puedeReintentar = false,
  mostrarReferencia = false,
  accion,
}: {
  doc: DocumentoElectronico
  /** Muestra «Volver a intentar» cuando sirve de algo. */
  puedeReintentar?: boolean
  mostrarReferencia?: boolean
  /** Botones propios de la pantalla (completar un dato, anular…). */
  accion?: ReactNode
}) {
  const reintentar = useReintentarDocumento()
  const { titulo, tono } = estadoParaMostrar(doc)
  const { Icono, clase } = ICONO[tono]
  const vivo = doc.anulado_en === null
  const enCamino = vivo && (doc.estado === 'por_solicitar' || doc.estado === 'pendiente')
  const conProblema = vivo && (doc.estado === 'rechazado' || doc.estado === 'falta_dato')
  const errores = conProblema ? erroresParaMostrar(doc.errores).slice(0, 5) : []

  return (
    <div className="flex gap-2.5" data-documento={doc.id} data-estado={doc.estado}>
      <Icono className={`mt-0.5 size-5 shrink-0 ${clase}`} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="font-medium">
          {mostrarReferencia && <span className="text-muted-foreground">{doc.referencia} · </span>}
          {titulo}
        </p>
        {enCamino && (
          <p className="text-sm text-muted-foreground">{doc.motivo ?? 'Se pide sola; no tienes que hacer nada.'}</p>
        )}
        {conProblema && doc.motivo && <p className="text-sm">{doc.motivo}</p>}
        {errores.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {errores.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
        {vivo && doc.estado === 'aceptado' && doc.cufe && (
          <p className="break-all text-xs text-muted-foreground">
            {siglaCodigo(doc.tipo, doc.origen)}: <span className="font-mono">{doc.cufe}</span>
          </p>
        )}
        {(accion || (puedeReintentar && (enCamino || conProblema))) && (
          <div className="flex flex-wrap gap-2">
            {accion}
            {puedeReintentar && (enCamino || conProblema) && (
              <Button
                size="sm"
                variant="outline"
                disabled={reintentar.isPending}
                onClick={() =>
                  reintentar.mutate(doc.id, {
                    onSuccess: (r) => {
                      if (!r.configurada) toast.error('Falta conectar InstaPOS (Contabilidad › Configuración › Facturación electrónica).')
                      else if (r.detenido) toast.error(r.detenido)
                    },
                    onError: (e) => toast.error(mensajeError(e)),
                  })
                }
              >
                <RefreshCw data-icon="inline-start" />
                {reintentar.isPending ? 'Intentando…' : 'Volver a intentar'}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
