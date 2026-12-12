import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { mensajeError } from '@/lib/errores'
import { formatoPesos } from '@/lib/formato'
import { useRegistrarArqueo } from '@/lib/queries/tesoreria'
import { diferenciaArqueo, resultadoArqueo, textoDiferencia, type SaldoTesoreria } from '@/lib/tesoreria'
import { cn } from '@/lib/utils'

/** El color y el texto de una diferencia de conteo. */
export function ResultadoConteo({ diferencia, className }: { diferencia: number; className?: string }) {
  const r = resultadoArqueo(diferencia)
  return (
    <p
      className={cn(
        'rounded-xl px-3 py-2 font-semibold',
        r === 'cuadra' ? 'bg-success-soft text-success' : r === 'sobra' ? 'bg-info-soft text-info' : 'bg-danger-soft text-destructive',
        className,
      )}
    >
      {textoDiferencia(diferencia)}
    </p>
  )
}

/** Contar la plata de una caja y dejar registrada la diferencia. */
export function FormularioArqueo({
  abierta,
  alCambiar,
  caja,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  caja: SaldoTesoreria | null
}) {
  const registrar = useRegistrarArqueo()
  const [contado, setContado] = useState<number | null>(null)
  const [nota, setNota] = useState('')
  const [uuid, setUuid] = useState('')
  const [confirmando, setConfirmando] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setContado(null)
    setNota('')
    setUuid(crypto.randomUUID())
    setConfirmando(false)
    registrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const esperado = caja?.saldo ?? 0
  const diferencia = contado === null ? null : diferenciaArqueo(contado, esperado)

  const guardar = () => {
    if (!caja || contado === null) return
    registrar.mutate(
      { cuenta_tesoreria_id: caja.id, contado, nota: nota.trim() || null, clientUuid: uuid },
      {
        onSuccess: (r) => {
          toast.success(`Conteo guardado. ${textoDiferencia(r.diferencia)}.`)
          setConfirmando(false)
          alCambiar(false)
        },
      },
    )
  }

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={alCambiar}
        titulo={caja ? `Contar ${caja.nombre}` : 'Contar la caja'}
        descripcion="Cuenta los billetes y las monedas y escribe el total. La app lo compara con lo registrado."
      >
        <form
          noValidate
          onSubmit={(ev) => {
            ev.preventDefault()
            if (contado !== null) setConfirmando(true)
          }}
        >
          <FieldGroup>
            <div className="rounded-xl border border-border p-3">
              <p className="text-sm text-muted-foreground">Según lo registrado debería haber</p>
              <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatoPesos(esperado)}</p>
            </div>
            <Field>
              <FieldLabel htmlFor="arq-contado">Plata que contaste</FieldLabel>
              <CampoMoneda id="arq-contado" valor={contado} alCambiar={setContado} decimales={0} />
              <FieldDescription>Todo el efectivo que hay en la caja, incluido el fondo para vueltas.</FieldDescription>
            </Field>
            {diferencia !== null && <ResultadoConteo diferencia={diferencia} />}
            <Field>
              <FieldLabel htmlFor="arq-nota">Nota (opcional)</FieldLabel>
              <Input id="arq-nota" value={nota} maxLength={200} onChange={(ev) => setNota(ev.target.value)} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => alCambiar(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={contado === null}>
                Revisar
              </Button>
            </div>
          </FieldGroup>
        </form>
      </HojaFormulario>
      <ConfirmarAccion
        abierta={confirmando}
        alCambiar={(v) => !v && setConfirmando(false)}
        titulo="¿Guardar este conteo?"
        textoConfirmar="Guardar conteo"
        pendiente={registrar.isPending}
        error={registrar.isError ? mensajeError(registrar.error) : null}
        alConfirmar={guardar}
        descripcion={
          <div className="flex flex-col gap-2 text-foreground">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">Debería haber</dt>
              <dd>{formatoPesos(esperado)}</dd>
              <dt className="text-muted-foreground">Contaste</dt>
              <dd className="font-semibold">{formatoPesos(contado ?? 0)}</dd>
            </dl>
            {diferencia !== null && <ResultadoConteo diferencia={diferencia} />}
            {diferencia !== null && diferencia !== 0 && (
              <Alert>
                <AlertDescription>
                  La diferencia queda registrada como {diferencia > 0 ? 'sobrante' : 'faltante'} y la caja queda en{' '}
                  {formatoPesos(contado ?? 0)}. Si crees que falta registrar un ingreso o un gasto, hazlo antes de guardar.
                </AlertDescription>
              </Alert>
            )}
          </div>
        }
      />
    </>
  )
}
