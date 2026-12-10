import { CircleCheck, Loader2, RefreshCw } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { EstadoVacio } from '@/components/EstadoVacio'
import { ErrorCarga, ListaCargando } from '@/components/EstadosCarga'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { nombreOrigen, rutaOrigen } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoFechaHora } from '@/lib/formato'
import { useColaPendiente, useMatriz, useProcesarCola } from '@/lib/queries/contabilidad'
import { contar } from '@/lib/texto'
import { DocumentosElectronicos } from './DocumentosElectronicos'

/** Registros que la operación ya guardó pero que aún no tienen comprobante, con su motivo. */
export function PorContabilizar({ edita }: { edita: boolean }) {
  const cola = useColaPendiente()
  const matriz = useMatriz()
  const procesar = useProcesarCola()

  if (cola.isPending) return <ListaCargando />
  if (cola.isError) return <ErrorCarga error={cola.error} alReintentar={() => cola.refetch()} />

  const nombreEvento = (codigo: string) => matriz.data?.eventos.find((e) => e.codigo === codigo)?.nombre ?? codigo
  const reintentar = () =>
    procesar.mutate(undefined, {
      onSuccess: (r) => {
        if (r.con_error === 0) toast.success(`Listo: ${contar(r.contabilizados, 'registro contabilizado', 'registros contabilizados')}.`)
        else toast.warning(`Se contabilizaron ${r.contabilizados}; ${contar(r.con_error, 'sigue pendiente', 'siguen pendientes')}.`)
      },
      onError: (e) => toast.error(mensajeError(e)),
    })

  if (cola.data.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <EstadoVacio
          icono={CircleCheck}
          titulo="Todo está contabilizado"
          descripcion="Cada gasto, pago, entrega y venta de feria ya tiene su comprobante."
        />
        <DocumentosElectronicos edita={edita} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {contar(cola.data.length, 'registro está guardado', 'registros están guardados')} en la operación pero todavía
            sin comprobante. {edita ? 'Resuelve el motivo y vuelve a intentar.' : 'Quien administra la contabilidad debe resolver el motivo.'}
          </span>
          {edita && (
            <Button size="sm" onClick={reintentar} disabled={procesar.isPending}>
              {procesar.isPending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
              Volver a intentar
            </Button>
          )}
        </AlertDescription>
      </Alert>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {cola.data.map((item) => {
          const ruta = rutaOrigen(item.origen_tabla, item.origen_id)
          return (
            <li key={item.id} className="flex flex-col gap-1 px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="font-medium">
                  {nombreEvento(item.evento)}
                  {item.resumen && <span className="font-normal text-muted-foreground"> · {item.resumen}</span>}
                </p>
                <p className="text-xs text-muted-foreground">{formatoFechaHora(item.creado_en)}</p>
              </div>
              <p className="text-sm text-destructive">{item.motivo ?? 'Aún no se ha procesado.'}</p>
              <p className="text-xs text-muted-foreground">
                {ruta ? (
                  <Link to={ruta} className="underline underline-offset-4">
                    {nombreOrigen(item.origen_tabla, item.origen_id)}
                  </Link>
                ) : (
                  nombreOrigen(item.origen_tabla, item.origen_id)
                )}
              </p>
            </li>
          )
        })}
      </ul>
      <DocumentosElectronicos edita={edita} />
    </div>
  )
}
