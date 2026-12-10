import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CampoMoneda } from '@/components/CamposNumericos'
import { HojaFormulario } from '@/components/HojaFormulario'
import { PieFormulario } from '@/components/PieFormulario'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cuadre, type CuentaContable, type Tercero } from '@/lib/contabilidad'
import { formatoPesos, hoyBogota } from '@/lib/formato'
import {
  useAjustesContables,
  useCuentas,
  useCuentasTesoreria,
  useRegistrarAporte,
  useRegistrarNota,
  useTerceros,
} from '@/lib/queries/contabilidad'
import { cn } from '@/lib/utils'
import { SelectorCuenta } from './SelectorCuenta'

export function SelectorTercero({
  id,
  terceros,
  valor,
  alCambiar,
  invalido,
  etiqueta,
  opcional = false,
}: {
  id: string
  terceros: Tercero[]
  valor: number | null
  alCambiar: (id: number | null) => void
  invalido?: boolean
  etiqueta: string
  opcional?: boolean
}) {
  const opciones = terceros.filter((t) => t.activo || t.id === valor)
  return (
    <Select
      value={valor === null ? (opcional ? 'ninguno' : undefined) : String(valor)}
      onValueChange={(v) => alCambiar(v === 'ninguno' ? null : Number(v))}
    >
      <SelectTrigger id={id} className="w-full" aria-invalid={invalido} aria-label={etiqueta}>
        <SelectValue placeholder={etiqueta} />
      </SelectTrigger>
      <SelectContent>
        {opcional && <SelectItem value="ninguno">Sin tercero</SelectItem>}
        {opciones.map((t) => (
          <SelectItem key={t.id} value={String(t.id)}>
            {t.nombre}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Aporte de capital: quién, cuánto y a dónde entró. La partida doble la arma la base. */
export function FormularioAporte({
  abierta,
  alCambiar,
  socioId,
  alCrearSocio,
}: {
  abierta: boolean
  alCambiar: (v: boolean) => void
  /** Socio recién creado, para dejarlo elegido. */
  socioId?: number | null
  alCrearSocio: () => void
}) {
  const terceros = useTerceros()
  const tesoreria = useCuentasTesoreria()
  const ajustes = useAjustesContables()
  const registrar = useRegistrarAporte()
  const [uuid, setUuid] = useState('')
  const [tercero, setTercero] = useState<number | null>(null)
  const [valor, setValor] = useState<number | null>(null)
  const [destino, setDestino] = useState<number | null>(null)
  const [fecha, setFecha] = useState(hoyBogota())
  const [descripcion, setDescripcion] = useState('')
  const [intentado, setIntentado] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setUuid(crypto.randomUUID())
    setTercero(socioId ?? null)
    setValor(null)
    setDestino(null)
    setFecha(hoyBogota())
    setDescripcion('')
    setIntentado(false)
    registrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const cajas = (tesoreria.data ?? []).filter((c) => c.activo)
  const socios = [...(terceros.data ?? [])].sort((a, b) => Number(b.es_socio) - Number(a.es_socio))
  const falta = { tercero: tercero === null, valor: !valor || valor <= 0, destino: destino === null }

  const enviar = (ev: React.FormEvent) => {
    ev.preventDefault()
    setIntentado(true)
    if (falta.tercero || falta.valor || falta.destino) return
    registrar.mutate(
      { tercero_id: tercero!, valor: valor!, cuenta_tesoreria_id: destino!, fecha, descripcion: descripcion.trim() || null, clientUuid: uuid },
      {
        onSuccess: () => {
          toast.success('Aporte registrado.')
          alCambiar(false)
        },
      },
    )
  }

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo="Aporte de capital"
      descripcion="Plata que un socio pone en la empresa. No es una venta ni un préstamo."
    >
      <form onSubmit={enviar} noValidate>
        <FieldGroup>
          <Field data-invalid={intentado && falta.tercero}>
            <FieldLabel htmlFor="ap-socio">Socio que aporta</FieldLabel>
            <SelectorTercero id="ap-socio" terceros={socios} valor={tercero} alCambiar={setTercero} invalido={intentado && falta.tercero} etiqueta="Elige el socio" />
            <FieldDescription>
              ¿No está en la lista?{' '}
              <button type="button" className="font-medium text-primary underline underline-offset-4" onClick={alCrearSocio}>
                Crear socio
              </button>
            </FieldDescription>
            {intentado && falta.tercero && <FieldError>Elige el socio que hace el aporte.</FieldError>}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field data-invalid={intentado && falta.valor}>
              <FieldLabel htmlFor="ap-valor">Valor</FieldLabel>
              <CampoMoneda id="ap-valor" valor={valor} alCambiar={setValor} decimales={0} aria-invalid={intentado && falta.valor} />
              {intentado && falta.valor && <FieldError>Escribe el valor del aporte.</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor="ap-fecha">Fecha</FieldLabel>
              <Input
                id="ap-fecha"
                type="date"
                value={fecha}
                min={ajustes.data?.fecha_inicio_contable}
                max={hoyBogota()}
                onChange={(e) => e.target.value && setFecha(e.target.value)}
              />
            </Field>
          </div>
          <Field data-invalid={intentado && falta.destino}>
            <FieldLabel htmlFor="ap-destino">¿A dónde entró la plata?</FieldLabel>
            <Select value={destino === null ? undefined : String(destino)} onValueChange={(v) => setDestino(Number(v))}>
              <SelectTrigger id="ap-destino" className="w-full" aria-invalid={intentado && falta.destino}>
                <SelectValue placeholder="Elige la caja o el banco" />
              </SelectTrigger>
              <SelectContent>
                {cajas.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.nombre}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {intentado && falta.destino && <FieldError>Elige a qué caja o banco entró el aporte.</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="ap-descripcion">Nota (opcional)</FieldLabel>
            <Input id="ap-descripcion" value={descripcion} maxLength={200} onChange={(e) => setDescripcion(e.target.value)} />
          </Field>
          <PieFormulario pendiente={registrar.isPending} error={registrar.error} alCancelar={() => alCambiar(false)} textoGuardar="Registrar aporte" />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}

interface Renglon {
  clave: string
  cuenta_id: number | null
  tercero_id: number | null
  debito: number | null
  credito: number | null
}

const renglonVacio = (): Renglon => ({ clave: crypto.randomUUID(), cuenta_id: null, tercero_id: null, debito: null, credito: null })

/** Asiento a mano para quien sabe de contabilidad: nota contable o saldos de apertura. */
export function FormularioNota({ abierta, alCambiar }: { abierta: boolean; alCambiar: (v: boolean) => void }) {
  const cuentas = useCuentas()
  const terceros = useTerceros()
  const ajustes = useAjustesContables()
  const registrar = useRegistrarNota()
  const [uuid, setUuid] = useState('')
  const [tipo, setTipo] = useState<'NC' | 'AP'>('NC')
  const [fecha, setFecha] = useState(hoyBogota())
  const [descripcion, setDescripcion] = useState('')
  const [renglones, setRenglones] = useState<Renglon[]>([])
  const [intentado, setIntentado] = useState(false)

  useEffect(() => {
    if (!abierta) return
    setUuid(crypto.randomUUID())
    setTipo('NC')
    setFecha(hoyBogota())
    setDescripcion('')
    setRenglones([renglonVacio(), renglonVacio()])
    setIntentado(false)
    registrar.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta])

  const porId = new Map<number, CuentaContable>((cuentas.data ?? []).map((c) => [c.id, c]))
  const cambiar = (clave: string, cambio: Partial<Renglon>) =>
    setRenglones((rs) => rs.map((r) => (r.clave === clave ? { ...r, ...cambio } : r)))
  const usados = renglones.filter((r) => r.cuenta_id !== null || r.debito || r.credito)
  const sumas = cuadre(usados)
  const problema = (r: Renglon): string | null => {
    if (r.cuenta_id === null) return 'Elige la cuenta.'
    if (!r.debito && !r.credito) return 'Escribe el valor en débito o en crédito.'
    if (porId.get(r.cuenta_id)?.exige_tercero && r.tercero_id === null) return 'Esta cuenta pide un tercero.'
    return null
  }
  const valido = descripcion.trim().length > 0 && usados.length >= 2 && usados.every((r) => !problema(r)) && sumas.cuadra

  const enviar = (ev: React.FormEvent) => {
    ev.preventDefault()
    setIntentado(true)
    if (!valido) return
    registrar.mutate(
      {
        tipo,
        fecha,
        descripcion: descripcion.trim(),
        clientUuid: uuid,
        lineas: usados.map((r) => ({
          cuenta_id: r.cuenta_id!,
          tercero_id: r.tercero_id,
          debito: r.debito ?? 0,
          credito: r.credito ?? 0,
          detalle: null,
        })),
      },
      {
        onSuccess: () => {
          toast.success(tipo === 'AP' ? 'Apertura registrada.' : 'Nota contable registrada.')
          alCambiar(false)
        },
      },
    )
  }

  return (
    <HojaFormulario
      abierta={abierta}
      alCambiar={alCambiar}
      titulo="Asiento a mano"
      descripcion="Para ajustes y saldos iniciales que no salen de la operación. Lo que se vende, se cobra o se gasta se contabiliza solo."
    >
      <form onSubmit={enviar} noValidate>
        <FieldGroup>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="nc-tipo">Tipo</FieldLabel>
              <Select value={tipo} onValueChange={(v) => setTipo(v as 'NC' | 'AP')}>
                <SelectTrigger id="nc-tipo" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NC">Nota contable</SelectItem>
                  <SelectItem value="AP">Apertura (saldos iniciales)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="nc-fecha">Fecha</FieldLabel>
              <Input
                id="nc-fecha"
                type="date"
                value={fecha}
                min={ajustes.data?.fecha_inicio_contable}
                max={hoyBogota()}
                onChange={(e) => e.target.value && setFecha(e.target.value)}
              />
            </Field>
          </div>
          <Field data-invalid={intentado && !descripcion.trim()}>
            <FieldLabel htmlFor="nc-descripcion">Descripción</FieldLabel>
            <Input
              id="nc-descripcion"
              value={descripcion}
              maxLength={200}
              aria-invalid={intentado && !descripcion.trim()}
              onChange={(e) => setDescripcion(e.target.value)}
            />
            {intentado && !descripcion.trim() && <FieldError>Escribe de qué se trata el asiento.</FieldError>}
          </Field>

          <div className="flex flex-col gap-3">
            {renglones.map((r, i) => {
              const cuenta = r.cuenta_id === null ? undefined : porId.get(r.cuenta_id)
              const error = intentado && usados.includes(r) ? problema(r) : null
              return (
                <fieldset key={r.clave} className={cn('rounded-xl border border-border p-3', error && 'border-destructive')}>
                  <legend className="px-1 text-xs text-muted-foreground">Renglón {i + 1}</legend>
                  <div className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      <div className="min-w-0 flex-1">
                        <SelectorCuenta
                          id={`nc-cuenta-${r.clave}`}
                          cuentas={cuentas.data ?? []}
                          valor={r.cuenta_id}
                          alCambiar={(id) => cambiar(r.clave, { cuenta_id: id, tercero_id: null })}
                        />
                      </div>
                      {renglones.length > 2 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Quitar el renglón ${i + 1}`}
                          onClick={() => setRenglones((rs) => rs.filter((x) => x.clave !== r.clave))}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                    {cuenta?.exige_tercero && (
                      <SelectorTercero
                        id={`nc-tercero-${r.clave}`}
                        terceros={terceros.data ?? []}
                        valor={r.tercero_id}
                        alCambiar={(id) => cambiar(r.clave, { tercero_id: id })}
                        etiqueta="Elige el tercero"
                      />
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <CampoMoneda
                        aria-label={`Débito del renglón ${i + 1}`}
                        placeholder="Débito"
                        valor={r.debito}
                        alCambiar={(v) => cambiar(r.clave, { debito: v, ...(v ? { credito: null } : {}) })}
                      />
                      <CampoMoneda
                        aria-label={`Crédito del renglón ${i + 1}`}
                        placeholder="Crédito"
                        valor={r.credito}
                        alCambiar={(v) => cambiar(r.clave, { credito: v, ...(v ? { debito: null } : {}) })}
                      />
                    </div>
                    {error && <p className="text-sm text-destructive">{error}</p>}
                  </div>
                </fieldset>
              )
            })}
            <Button type="button" variant="outline" onClick={() => setRenglones((rs) => [...rs, renglonVacio()])}>
              <Plus data-icon="inline-start" />
              Agregar renglón
            </Button>
          </div>

          <div
            className={cn(
              'grid grid-cols-3 gap-2 rounded-xl px-3 py-2 text-sm tabular-nums',
              sumas.cuadra ? 'bg-success-soft text-success' : 'bg-muted text-foreground',
            )}
            role="status"
          >
            <span>Débitos {formatoPesos(sumas.debitos)}</span>
            <span>Créditos {formatoPesos(sumas.creditos)}</span>
            <span className="text-right font-medium">
              {sumas.cuadra ? 'Cuadra' : `Diferencia ${formatoPesos(Math.abs(sumas.diferencia))}`}
            </span>
          </div>
          {intentado && !sumas.cuadra && (
            <p className="text-sm text-destructive">Los débitos y los créditos deben sumar lo mismo para poder guardar.</p>
          )}
          <PieFormulario pendiente={registrar.isPending} error={registrar.error} alCancelar={() => alCambiar(false)} textoGuardar="Registrar asiento" />
        </FieldGroup>
      </form>
    </HojaFormulario>
  )
}
