import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ResultadoConteo } from '@/features/tesoreria/FormularioArqueo'
import { mensajeError } from '@/lib/errores'
import { formatoPesos } from '@/lib/formato'
import { useCerrarEvento, useEfectivoEvento } from '@/lib/queries/ferias'
import { diferenciaArqueo, textoDiferencia } from '@/lib/tesoreria'

/**
 * Cerrar la feria. Si se vendió o se pagó algo en efectivo, antes hay que
 * contar la plata: la diferencia queda registrada sola.
 */
export function CerrarEvento({
  abierta,
  alCambiar,
  eventoId,
  sinEnviar,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  eventoId: number
  /** Ventas o gastos de este dispositivo que aún no llegan al servidor. */
  sinEnviar: number
}) {
  const efectivo = useEfectivoEvento(eventoId, abierta)
  const cerrar = useCerrarEvento()
  const [base, setBase] = useState<number | null>(0)
  const [contado, setContado] = useState<number | null>(null)
  const [nota, setNota] = useState('')
  const [uuid, setUuid] = useState('')

  useEffect(() => {
    if (!abierta) return
    setBase(0)
    setContado(null)
    setNota('')
    setUuid(crypto.randomUUID())
    cerrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const e = efectivo.data
  const hubo = e?.hubo ?? false
  const diferencia = e && hubo && contado !== null ? diferenciaArqueo(contado, e.esperado, base ?? 0) : null
  const falta = sinEnviar > 0 || !e || (hubo && (contado === null || e.cuenta_tesoreria_id === null))

  const guardar = () => {
    if (!e || falta) return
    cerrar.mutate(
      {
        eventoId,
        contado: hubo ? contado : null,
        base: hubo ? (base ?? 0) : 0,
        nota: nota.trim() || null,
        esperado: hubo ? e.esperado : null,
        clientUuid: uuid,
      },
      {
        onSuccess: (r) => {
          toast.success(r.diferencia === null ? 'Evento cerrado.' : `Evento cerrado. ${textoDiferencia(r.diferencia)}.`)
          alCambiar(false)
        },
        // Si llegaron ventas mientras se contaba, se vuelve a traer lo que debería haber.
        onError: () => void efectivo.refetch(),
      },
    )
  }

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={(v) => !cerrar.isPending && alCambiar(v)}
      titulo="Cerrar el evento"
      descripcion="Ya no se aceptarán ventas ni gastos de esta feria."
    >
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          guardar()
        }}
      >
        <FieldGroup>
          {sinEnviar > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                En este dispositivo hay {sinEnviar} {sinEnviar === 1 ? 'registro' : 'registros'} sin enviar. Espera a que se envíen (o revisa los
                que tienen error) antes de cerrar.
              </AlertDescription>
            </Alert>
          )}
          {efectivo.isPending && <p className="text-sm text-muted-foreground">Revisando el efectivo de la feria…</p>}
          {efectivo.isError && (
            <Alert variant="destructive">
              <AlertDescription>{mensajeError(efectivo.error)}</AlertDescription>
            </Alert>
          )}
          {e && !hubo && (
            <p className="text-sm text-muted-foreground">
              Esta feria no tuvo ventas ni gastos en efectivo: no hay plata que contar. Las ventas que estén sin enviar en otro celular serán
              rechazadas y quedarán para revisión.
            </p>
          )}
          {e && hubo && e.cuenta_tesoreria_id === null && (
            <Alert variant="destructive">
              <AlertDescription>
                Falta decir en qué caja entra el efectivo. Defínela en Contabilidad › Configuración › Caja y bancos y vuelve a intentar.
              </AlertDescription>
            </Alert>
          )}
          {e && hubo && e.cuenta_tesoreria_id !== null && (
            <>
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-xl border border-border p-3 text-sm">
                <dt className="text-muted-foreground">Ventas en efectivo</dt>
                <dd className="text-right tabular-nums">{formatoPesos(e.ventas)}</dd>
                <dt className="text-muted-foreground">Gastos pagados en efectivo</dt>
                <dd className="text-right tabular-nums">− {formatoPesos(e.gastos)}</dd>
                <dt className="font-medium">La feria debió dejar</dt>
                <dd className="text-right font-semibold tabular-nums">{formatoPesos(e.esperado)}</dd>
              </dl>
              <Field>
                <FieldLabel htmlFor="cierre-base">Base con la que empezaste</FieldLabel>
                <CampoMoneda id="cierre-base" valor={base} alCambiar={setBase} decimales={0} />
                <FieldDescription>La plata para vueltas que llevaste. Si no llevaste, deja 0.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="cierre-contado">Efectivo que contaste</FieldLabel>
                <CampoMoneda id="cierre-contado" valor={contado} alCambiar={setContado} decimales={0} />
                <FieldDescription>Todo el efectivo que hay al terminar, incluida la base.</FieldDescription>
              </Field>
              {diferencia !== null && <ResultadoConteo diferencia={diferencia} />}
              {diferencia !== null && diferencia !== 0 && (
                <p className="text-sm text-muted-foreground">
                  La diferencia queda registrada como {diferencia > 0 ? 'sobrante' : 'faltante'}. Si falta anotar una venta o un gasto, hazlo
                  antes de cerrar.
                </p>
              )}
              <Field>
                <FieldLabel htmlFor="cierre-nota">Nota (opcional)</FieldLabel>
                <Input id="cierre-nota" value={nota} maxLength={200} onChange={(ev) => setNota(ev.target.value)} />
              </Field>
            </>
          )}
          {cerrar.isError && (
            <Alert variant="destructive">
              <AlertDescription>{mensajeError(cerrar.error)}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" disabled={cerrar.isPending} onClick={() => alCambiar(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="destructive" disabled={falta || cerrar.isPending}>
              {cerrar.isPending && <Loader2 className="animate-spin" data-icon="inline-start" />}
              {cerrar.isPending ? 'Cerrando…' : 'Cerrar evento'}
            </Button>
          </div>
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
