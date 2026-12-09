import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { validarPago, type Compra } from '@/lib/compras'
import { formatoCosto, formatoPesos, hoyBogota } from '@/lib/formato'
import { useRegistrarPagoCompra } from '@/lib/queries/compras'
import { useMetodosPago } from '@/lib/queries/finanzas'
import { textoONulo } from '@/lib/texto'
import { AvisoSaldoPago } from '@/features/tesoreria/AvisoSaldoPago'

/** Pagar (toda o una parte de) una compra que quedó debiendo. */
export function FormularioPagoCompra({
  abierta,
  alCambiar,
  compra,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  compra: Compra
}) {
  const metodos = useMetodosPago()
  const pagar = useRegistrarPagoCompra()
  const activos = (metodos.data ?? []).filter((m) => m.activo)
  const [valor, setValor] = useState<number | null>(null)
  const [metodoId, setMetodoId] = useState<number | null>(null)
  const [fecha, setFecha] = useState(hoyBogota())
  const [nota, setNota] = useState('')
  const [uuid, setUuid] = useState('')
  const [falta, setFalta] = useState<string | null>(null)

  useEffect(() => {
    if (!abierta) return
    setValor(compra.saldo)
    setFecha(hoyBogota())
    setNota('')
    setUuid(crypto.randomUUID())
    setFalta(null)
    pagar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  useEffect(() => {
    if (abierta && metodoId === null && activos.length > 0) setMetodoId(activos[0].id)
  }, [abierta, metodoId, activos])

  const guardar = (ev: React.FormEvent) => {
    ev.preventDefault()
    const problema = validarPago({ valor, saldo: compra.saldo, fecha, fechaCompra: compra.fecha, metodo_pago_id: metodoId })
    if (problema) return setFalta(problema)
    setFalta(null)
    pagar.mutate(
      { compra_id: compra.id, valor: valor!, metodo_pago_id: metodoId!, fecha, nota: textoONulo(nota), clientUuid: uuid },
      {
        onSuccess: (r) => {
          toast.success(
            r.saldo > 0 ? `Pago guardado. Quedan por pagar ${formatoPesos(r.saldo)}.` : `Pago guardado. La compra quedó pagada.`,
          )
          alCambiar(false)
        },
      },
    )
  }

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo="Registrar pago"
      descripcion={`A ${compra.proveedor}. Se deben ${formatoCosto(compra.saldo)} de esta compra.`}
    >
      <form onSubmit={guardar} noValidate>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="pago-valor">¿Cuánto pagaste?</FieldLabel>
            {/* Una compra cargada desde su factura puede traer centavos. */}
            <CampoMoneda id="pago-valor" valor={valor} alCambiar={setValor} decimales={Number.isInteger(compra.saldo) ? 0 : 2} />
            {valor !== null && valor > 0 && valor < compra.saldo && (
              <FieldDescription>Quedarían por pagar {formatoCosto(compra.saldo - valor)}.</FieldDescription>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="pago-metodo">¿Con qué pagaste?</FieldLabel>
              <Select value={metodoId === null ? undefined : String(metodoId)} onValueChange={(v) => setMetodoId(Number(v))}>
                <SelectTrigger id="pago-metodo" className="w-full">
                  <SelectValue placeholder="Elige" />
                </SelectTrigger>
                <SelectContent>
                  {activos.map((m) => (
                    <SelectItem key={m.id} value={String(m.id)}>
                      {m.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="pago-fecha">Fecha</FieldLabel>
              <Input id="pago-fecha" type="date" min={compra.fecha} max={hoyBogota()} value={fecha} onChange={(ev) => setFecha(ev.target.value)} />
            </Field>
          </div>
          <AvisoSaldoPago metodoId={metodoId} valor={valor} habilitado={abierta} fecha={fecha} />
          <Field>
            <FieldLabel htmlFor="pago-nota">Nota (opcional)</FieldLabel>
            <Input id="pago-nota" value={nota} maxLength={200} onChange={(ev) => setNota(ev.target.value)} />
          </Field>
          {falta && (
            <Alert variant="destructive">
              <AlertDescription>{falta}</AlertDescription>
            </Alert>
          )}
          <PieFormulario pendiente={pagar.isPending} error={pagar.error} alCancelar={() => alCambiar(false)} textoGuardar="Guardar pago" />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
