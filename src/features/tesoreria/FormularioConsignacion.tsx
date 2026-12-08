import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoComprobante } from '@/components/CampoComprobante'
import { CampoMoneda } from '@/components/CamposNumericos'
import { ConfirmarAccion } from '@/components/ConfirmarAccion'
import { HojaFormulario } from '@/components/HojaFormulario'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Pastillas } from '@/features/contabilidad/Pastillas'
import type { CuentaTesoreria } from '@/lib/contabilidad'
import { mensajeError } from '@/lib/errores'
import { formatoFecha, formatoPesos, hoyBogota } from '@/lib/formato'
import { useRegistrarTraslado } from '@/lib/queries/tesoreria'
import { nombreTraslado, type SaldoTesoreria } from '@/lib/tesoreria'

type Sentido = 'consignar' | 'retirar'

/**
 * Pasar plata de la caja al banco (consignación). La administración también
 * registra el camino contrario: sacar plata del banco para la caja.
 */
export function FormularioConsignacion({
  abierta,
  alCambiar,
  cuentas,
  saldos,
  puedeRetirar,
}: {
  abierta: boolean
  alCambiar: (abierta: boolean) => void
  /** Todas las cajas y bancos, para elegir de dónde sale y a dónde entra. */
  cuentas: CuentaTesoreria[]
  /** Los saldos que la persona puede ver; sirven para avisar si consigna de más. */
  saldos: SaldoTesoreria[]
  puedeRetirar: boolean
}) {
  const registrar = useRegistrarTraslado()
  const [sentido, setSentido] = useState<Sentido>('consignar')
  const [origenId, setOrigenId] = useState<number | null>(null)
  const [destinoId, setDestinoId] = useState<number | null>(null)
  const [valor, setValor] = useState<number | null>(null)
  const [fecha, setFecha] = useState(hoyBogota())
  const [nota, setNota] = useState('')
  const [archivo, setArchivo] = useState<File | null>(null)
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null)
  const [uuid, setUuid] = useState('')
  const [falta, setFalta] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState(false)

  const activas = cuentas.filter((c) => c.activo)
  const cajas = activas.filter((c) => c.tipo === 'caja')
  const bancos = activas.filter((c) => c.tipo !== 'caja')
  const origenes = sentido === 'consignar' ? cajas : bancos
  const destinos = sentido === 'consignar' ? bancos : cajas

  const elegirSentido = (s: Sentido) => {
    setSentido(s)
    setOrigenId((s === 'consignar' ? cajas : bancos)[0]?.id ?? null)
    setDestinoId((s === 'consignar' ? bancos : cajas)[0]?.id ?? null)
    setFalta(null)
  }

  useEffect(() => {
    if (!abierta) return
    elegirSentido('consignar')
    setValor(null)
    setFecha(hoyBogota())
    setNota('')
    setArchivo(null)
    setErrorArchivo(null)
    setUuid(crypto.randomUUID())
    setConfirmando(false)
    registrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, cuentas])

  const origen = activas.find((c) => c.id === origenId)
  const destino = activas.find((c) => c.id === destinoId)
  const saldoOrigen = saldos.find((s) => s.id === origenId)?.saldo
  const titulo = nombreTraslado(origen?.tipo, destino?.tipo)
  const deMas = valor !== null && saldoOrigen !== undefined && valor > saldoOrigen

  const revisar = (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!origen || !destino) return setFalta('Elige de dónde sale la plata y a dónde entra.')
    if (!valor || valor <= 0) return setFalta('Escribe el valor.')
    if (!fecha || fecha > hoyBogota()) return setFalta('La fecha no puede ser futura.')
    setFalta(null)
    setConfirmando(true)
  }

  const guardar = () => {
    registrar.mutate(
      { origen_id: origenId!, destino_id: destinoId!, valor: valor!, fecha, nota: nota.trim() || null, clientUuid: uuid, archivo },
      {
        onSuccess: (r) => {
          const texto = `Listo: ${titulo.toLowerCase()} de ${formatoPesos(valor!)}, de ${origen!.nombre} a ${destino!.nombre}.`
          if (r.soporteFallido) {
            toast.warning(`${texto} El soporte NO se pudo subir: abre el movimiento en la lista y vuelve a adjuntarlo.`, { duration: 12000 })
          } else {
            toast.success(texto)
          }
          setConfirmando(false)
          alCambiar(false)
        },
      },
    )
  }

  const selector = (id: string, etiqueta: string, opciones: CuentaTesoreria[], elegido: number | null, alElegir: (id: number) => void) => (
    <Field>
      <FieldLabel htmlFor={id}>{etiqueta}</FieldLabel>
      {opciones.length === 1 ? (
        <p id={id} className="rounded-xl border border-border bg-secondary/40 px-3 py-2 font-medium">
          {opciones[0].nombre}
        </p>
      ) : (
        <Select value={elegido === null ? undefined : String(elegido)} onValueChange={(v) => alElegir(Number(v))}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder="Elige" />
          </SelectTrigger>
          <SelectContent>
            {opciones.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.nombre}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  )

  return (
    <>
      <HojaFormulario
        abierta={abierta}
        alCambiar={alCambiar}
        titulo={sentido === 'consignar' ? 'Consignar al banco' : 'Sacar plata del banco'}
        descripcion={
          sentido === 'consignar'
            ? 'Cuando llevas efectivo de la caja al banco. La caja baja y el banco sube.'
            : 'Cuando sacas plata del banco para tenerla en la caja.'
        }
      >
        <form onSubmit={revisar} noValidate>
          <FieldGroup>
            {puedeRetirar && (
              <Pastillas
                etiqueta="Qué vas a registrar"
                opciones={[
                  ['consignar', 'Consignar al banco'],
                  ['retirar', 'Sacar del banco para la caja'],
                ]}
                valor={sentido}
                alCambiar={elegirSentido}
              />
            )}
            {origenes.length === 0 || destinos.length === 0 ? (
              <Alert variant="destructive">
                <AlertDescription>
                  Hace falta al menos una caja y un banco activos. Se crean en Contabilidad › Configuración › Caja y bancos.
                </AlertDescription>
              </Alert>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {selector('tr-origen', 'Sale de', origenes, origenId, setOrigenId)}
                {selector('tr-destino', 'Entra a', destinos, destinoId, setDestinoId)}
              </div>
            )}
            <Field>
              <FieldLabel htmlFor="tr-valor">Valor</FieldLabel>
              <CampoMoneda id="tr-valor" valor={valor} alCambiar={setValor} decimales={0} />
              {saldoOrigen !== undefined && (
                <FieldDescription>
                  En {origen?.nombre} hay {formatoPesos(saldoOrigen)} según lo registrado.
                </FieldDescription>
              )}
            </Field>
            {deMas && (
              <Alert>
                <AlertDescription>
                  Es más de lo que la app dice que hay en {origen?.nombre}. Puedes guardarla igual; si la plata sí estaba,
                  revisa qué ingreso falta por registrar.
                </AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor="tr-fecha">Fecha</FieldLabel>
              <Input id="tr-fecha" type="date" max={hoyBogota()} value={fecha} onChange={(ev) => setFecha(ev.target.value)} />
            </Field>
            <Field data-invalid={Boolean(errorArchivo)}>
              <FieldLabel>Soporte (opcional)</FieldLabel>
              <CampoComprobante archivo={archivo} alCambiar={setArchivo} alError={setErrorArchivo} etiqueta="Adjuntar foto del soporte" />
              {errorArchivo ? (
                <FieldError>{errorArchivo}</FieldError>
              ) : (
                <FieldDescription>La foto del recibo de consignación. La puedes adjuntar después.</FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="tr-nota">Nota (opcional)</FieldLabel>
              <Input id="tr-nota" value={nota} maxLength={200} onChange={(ev) => setNota(ev.target.value)} />
            </Field>
            {falta && (
              <Alert variant="destructive">
                <AlertDescription>{falta}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => alCambiar(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={origenes.length === 0 || destinos.length === 0}>
                Revisar
              </Button>
            </div>
          </FieldGroup>
        </form>
      </HojaFormulario>
      <ConfirmarAccion
        abierta={confirmando}
        alCambiar={(v) => !v && setConfirmando(false)}
        titulo={sentido === 'consignar' ? '¿Registrar esta consignación?' : '¿Registrar este retiro del banco?'}
        textoConfirmar={archivo ? 'Guardar y subir soporte' : 'Guardar'}
        pendiente={registrar.isPending}
        error={registrar.isError ? mensajeError(registrar.error) : null}
        alConfirmar={guardar}
        descripcion={
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-foreground">
            <dt className="text-muted-foreground">Valor</dt>
            <dd className="font-semibold">{formatoPesos(valor ?? 0)}</dd>
            <dt className="text-muted-foreground">Sale de</dt>
            <dd>{origen?.nombre}</dd>
            <dt className="text-muted-foreground">Entra a</dt>
            <dd>{destino?.nombre}</dd>
            <dt className="text-muted-foreground">Fecha</dt>
            <dd>{formatoFecha(fecha, 'larga')}</dd>
            {archivo && (
              <>
                <dt className="text-muted-foreground">Soporte</dt>
                <dd className="truncate">{archivo.name}</dd>
              </>
            )}
          </dl>
        }
      />
    </>
  )
}
